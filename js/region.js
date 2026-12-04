// Statewide map with a "current region" (Phase 9; any state since Phase 19). Everything that used to
// read the DFW config reads this object instead, so the same code works in whichever state is picked:
//   metro.name / id / center / zoom   the region nearest the map center (or the state's name)
//   metro.bounds / maxBounds          the whole state
//   metro.cities                      every town of 2,500+ in the state [name, lat, lng, pop]
//   metro.regionCities                the biggest towns in the current region (What's coming, polling)
//   metro.counties                    county names in the current region (feed wording)
//   metro.gridErcot                   false where ERCOT doesn't run the grid (always false outside Texas)
// Texas has 20 hand-tuned regions (config.js). Other states get theirs from their biggest cities once
// the town list loads: cities of 40,000+ at least ~70 km apart, up to 14, each with an 80 km radius.
import { APP, STATE, REGIONS, IS_TEXAS } from "./config.js";
import { fetchJSON } from "./data/fetch.js";

const API = /workers\.dev$|^stormline/.test(location.hostname) ? "/api" : `${APP.apiBase}/api`;
const KEY = "stormline.region.v1";

const km = ([lng1, lat1], [lng2, lat2]) => {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

// Regions for a state without hand-tuned ones: its biggest cities, spread out. rows = [name, lat, lng, pop], biggest first.
function autoRegions(rows) {
  const out = [];
  for (const [name, lat, lng, pop] of rows) {
    if (pop < 40000 && out.length >= 3) break;
    if (out.some((r) => km(r.center, [lng, lat]) < 70)) continue;
    out.push({ id: `${STATE.id}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, center: [lng, lat], zoom: 9.3, radius: 80, grid: null });
    if (out.length >= 14) break;
  }
  return out;
}

export function createRegion() {
  let cities = [];
  let countyRows = []; // [{ name, geoid, center }]
  let current = null;  // a REGIONS entry, or null when the map center isn't near one
  let center = null;
  const listeners = new Set();

  let regions = REGIONS.slice();
  let savedId = null;
  try { savedId = localStorage.getItem(KEY); } catch (_) {}
  current = regions.find((r) => r.id === savedId) || (IS_TEXAS ? regions[0] : null);
  center = current?.center || STATE.view.center;

  function pick(pt) {
    let best = null, bestD = Infinity;
    for (const r of regions) {
      const d = km(pt, r.center);
      if (d <= r.radius * 1.4 && d < bestD) { best = r; bestD = d; }
    }
    return best;
  }

  const metro = {
    get id() { return current?.id || STATE.id; },
    get name() { return current?.name || STATE.name; },
    get center() { return current?.center || center; },
    get zoom() { return current?.zoom || STATE.view.zoom; },
    get radius() { return current?.radius || 120; },
    get gridErcot() { return IS_TEXAS && (current ? current.grid !== null : true); },
    get gridMixed() { return IS_TEXAS && current?.grid === "mixed"; },
    bounds: STATE.bounds,
    maxBounds: STATE.maxBounds,
    bufferBounds: STATE.bufferBounds,
    near: STATE.near,
    conus: STATE.conus,
    nwsAlertArea: STATE.nwsAlertArea,
    stateFips: STATE.fips,
    stateName: STATE.name,
    stateAbbr: STATE.abbr,
    refresh: STATE.refresh,
    get cities() { return cities; },
    // Biggest towns within the region (or near the map center when outside every region).
    get regionCities() {
      const c = metro.center, r = metro.radius;
      return cities.filter((x) => km(c, [x[2], x[1]]) <= r).slice(0, 30);
    },
    get counties() {
      const c = metro.center, r = metro.radius + 30;
      return countyRows.filter((x) => km(c, x.center) <= r).map((x) => x.name);
    },
    get regions() { return regions; },
    state: STATE,
    // Called on map moves: switches the current region when the center moves into another.
    // Zoomed out past a region (below zoom 7), the whole state is the "region".
    setCenter(pt, zoom = 9) {
      center = pt;
      const next = zoom < 7 ? null : pick(pt);
      if (next?.id === current?.id && (next || !current)) return;
      current = next;
      try { if (current) localStorage.setItem(KEY, current.id); } catch (_) {}
      listeners.forEach((f) => f(metro));
    },
    onChange(f) { listeners.add(f); },
    km,
  };

  // Towns load once (cached a week at the edge); counties come from data/counties.js.
  metro.ready = fetchJSON(`${API}/geo/cities?state=${STATE.fips}`, { timeout: 15000 })
    .then((rows) => {
      cities = rows;
      if (!IS_TEXAS) {
        regions = autoRegions(rows);
        if (!current && savedId) current = regions.find((r) => r.id === savedId) || null;
      }
      listeners.forEach((f) => f(metro));
    })
    .catch(() => {});
  metro.setCounties = (rows) => { countyRows = rows.map((c) => ({ name: c.name, geoid: c.geoid, center: c.center })); };

  return metro;
}
