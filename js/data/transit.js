// DART rail lines and stations (light rail, TRE, Silver Line, streetcar, M-Line trolley).
// Source: DART's GTFS, published as a public layer on the City of Dallas ArcGIS Online.
// Loaded once per visit; rail lines don't change hour to hour.
import { fetchJSON } from "./fetch.js";

const BASE = "https://services2.arcgis.com/rwnOSbfKSwyTBcwN/ArcGIS/rest/services/dart_rail/FeatureServer";
export const DART_ALERTS_URL = "https://www.dart.org/trip/trip-planner/service-alerts";
export const DART_WINTER_URL = "https://www.dart.org/trip/trip-planner/severe-winter-weather-operating-plans";

const LINE_NAMES = { BLUE: "Blue", RED: "Red", GREEN: "Green", ORANGE: "Orange", SILVER: "Silver", TRE: "TRE", 620: "Streetcar", 425: "M-Line" };
const ACRONYMS = new Set(["DFW", "UNT", "TRE", "UTD", "UTSW", "CBD", "VA", "II", "NW", "TC"]);

const titleCase = (s) =>
  s.toLowerCase().replace(/[a-z0-9]+/g, (w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : /^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));

const query = (layer, extra = "") =>
  `${BASE}/${layer}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&geometryPrecision=5${extra}`;

// Distance in meters from a point to a polyline, using a flat projection (fine at city scale).
function metersToLine([lng, lat], coords) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let best = Infinity;
  const walk = (line) => {
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1][0] - lng) * kx, ay = (line[i - 1][1] - lat) * ky;
      const bx = (line[i][0] - lng) * kx, by = (line[i][1] - lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  };
  if (typeof coords[0][0] === "number") walk(coords); else coords.forEach(walk);
  return best;
}

let cached = null;
export function loadTransit() {
  if (!cached) {
    cached = (async () => {
      const [lines, stops] = await Promise.all([
        fetchJSON(query(1, "&maxAllowableOffset=0.00003"), { timeout: 20000 }),
        fetchJSON(query(0), { timeout: 20000 }),
      ]);
      const lineFeatures = (lines.features || []).map((f) => {
        const p = f.properties;
        return {
          type: "Feature",
          geometry: f.geometry,
          properties: {
            line: LINE_NAMES[p.route_short_name] || titleCase(p.route_long_name || ""),
            color: `#${p.route_color || "8899aa"}`,
            rail: p.route_type !== 5, // 5 = streetcar / trolley
          },
        };
      });
      const stations = [];
      const seen = new Set();
      for (const f of stops.features || []) {
        const raw = f.properties.stop_name || "";
        if (/ @ |YARD|POCKET TRACK/i.test(raw)) continue; // trolley curb stops and rail yards
        const name = titleCase(raw);
        const at = f.geometry.coordinates;
        const key = name.replace(/ Station$/, "");
        if (seen.has(key)) continue;
        seen.add(key);
        const served = [];
        for (const l of lineFeatures) {
          if (served.some((s) => s.line === l.properties.line)) continue;
          if (metersToLine(at, l.geometry.coordinates) < 120) served.push({ line: l.properties.line, color: l.properties.color });
        }
        stations.push({ id: String(f.properties.stop_id), name, at, lines: served });
      }
      return { lines: { type: "FeatureCollection", features: lineFeatures }, stations };
    })().catch((e) => { cached = null; throw e; });
  }
  return cached;
}

// Every other state (Dec 4): passenger rail from the Bureau of Transportation Statistics' National
// Transit Map (agencies' own GTFS, gathered nationally): light rail, subway, commuter rail, streetcar,
// cable car, funicular, monorail. Buses and ferries are left out, as in the Texas layer. Loaded once
// per visit when the Rail layer is turned on.
const NTM = "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services";
const RAIL_TYPES = new Set(["0", "1", "2", "5", "7", "12"]);
const STREET = new Set(["0", "5"]); // drawn thinner, like DART's streetcar
const RAIL_NAMES = { 0: "Light rail", 1: "Subway", 2: "Commuter rail", 5: "Cable car", 7: "Funicular", 12: "Monorail" };

// GTFS repeats a line once per trip pattern (NY state alone: 4,000+ shapes for 85 routes, 3.5 MB).
// So: list the shapes without geometry, keep each route's 4 longest distinct ones (covers branches),
// then fetch just those geometries, 300 per request.
async function ntmRouteShapes(params) {
  const rows = (await ntmQuery("NTAD_National_Transit_Map_Routes", { ...params, f: "json", returnGeometry: "false", outFields: "OBJECTID,ntd_id,route_id,Shape__Length" }))
    .map((f) => f.attributes || {});
  const by = new Map();
  for (const r of rows) { const k = `${r.ntd_id}|${r.route_id}`; (by.get(k) || by.set(k, []).get(k)).push(r); }
  const pick = [];
  for (const list of by.values()) {
    list.sort((a, b) => b.Shape__Length - a.Shape__Length);
    const seen = new Set();
    for (const r of list) {
      const len = Math.round(r.Shape__Length * 50);
      if (seen.has(len)) continue;
      seen.add(len); pick.push(r.OBJECTID);
      if (seen.size >= 4) break;
    }
  }
  const chunks = Array.from({ length: Math.ceil(pick.length / 300) }, (_, i) => pick.slice(i * 300, i * 300 + 300));
  const pages = await Promise.all(chunks.map(async (ids) => {
    const body = new URLSearchParams({ f: "geojson", outSR: "4326", geometryPrecision: "5", objectIds: ids.join(","), maxAllowableOffset: "0.0006",
      outFields: "agency_id,ntd_id,route_short_name,route_long_name,route_type,route_color" });
    const r = await fetch(`${NTM}/NTAD_National_Transit_Map_Routes/FeatureServer/0/query`, { method: "POST", body, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`National Transit Map ${r.status}`);
    return (await r.json()).features || [];
  }));
  return pages.flat();
}

async function ntmQuery(layer, params) {
  const out = [];
  for (let offset = 0; offset < 40000; offset += 2000) {
    const q = new URLSearchParams({ f: "geojson", outSR: "4326", geometryPrecision: "5", resultOffset: String(offset), resultRecordCount: "2000", ...params });
    if (q.get("returnGeometry") === "false") { q.delete("outSR"); q.delete("geometryPrecision"); }
    const j = await fetchJSON(`${NTM}/${layer}/FeatureServer/0/query?${q}`, { timeout: 30000 });
    out.push(...(j.features || []));
    if (!j.properties?.exceededTransferLimit && !j.exceededTransferLimit && (j.features || []).length < 2000) break;
  }
  return out;
}

let nationalCached = null;
export function loadNationalRail({ bbox, inArea, geomInArea }) {
  if (!nationalCached) {
    nationalCached = (async () => {
      const env = JSON.stringify({ xmin: bbox[0], ymin: bbox[1], xmax: bbox[2], ymax: bbox[3], spatialReference: { wkid: 4326 } });
      const geo = { geometry: env, geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects" };
      const [routes, stops] = await Promise.all([
        ntmRouteShapes({ ...geo, where: `route_type in (${[...RAIL_TYPES].map((t) => `'${t}'`).join(",")})` }),
        ntmQuery("NTAD_National_Transit_Map_Stops", { ...geo,
          where: "stop_type like '%0%' or stop_type like '%1%' or stop_type like '%2%' or stop_type like '%5%' or stop_type like '%7%'",
          outFields: "stop_id,stop_name,stop_type,location_type,parent_station,ntd_id" }),
      ]);
      // One feature per route: GTFS lists a shape per trip pattern, so the same line repeats many times.
      const byRoute = new Map();
      for (const f of routes) {
        const p = f.properties || {};
        if (!f.geometry || !RAIL_TYPES.has(String(p.route_type)) || !geomInArea(f.geometry)) continue;
        const key = `${p.ntd_id}|${p.agency_id}|${p.route_short_name}|${p.route_long_name}`;
        const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates;
        let r = byRoute.get(key);
        if (!r) byRoute.set(key, (r = { p, lines: [], seen: new Set() }));
        for (const l of lines) {
          const sig = `${l.length}|${l[0]}|${l[l.length - 1]}`;
          if (l.length > 1 && !r.seen.has(sig)) { r.seen.add(sig); r.lines.push(l); }
        }
      }
      const lineFeatures = [...byRoute.values()].map(({ p, lines }) => {
        const tidy = (x) => { x = (x || "").trim(); return x.length > 4 && x === x.toUpperCase() && /[A-Z]/.test(x) ? titleCase(x) : x; };
        const long = tidy(p.route_long_name), short = (p.route_short_name || "").trim();
        const name = long && short && !long.includes(short) && short.length <= 4 ? `${short} · ${long}` : long || short || RAIL_NAMES[p.route_type] || "Rail";
        const color = /^[0-9a-f]{6}$/i.test(p.route_color || "") && !/^(ffffff|000000)$/i.test(p.route_color) ? `#${p.route_color}` : "#8899aa";
        let box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const l of lines) for (const [x, y] of l) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        return { type: "Feature", geometry: { type: "MultiLineString", coordinates: lines }, properties: { line: name, color, rail: !STREET.has(String(p.route_type)) }, box };
      });
      // Stations: prefer parent stations; skip platforms of a station already listed and same-named stops close together.
      const stations = [];
      const rank = (f) => (String(f.properties.location_type) === "1" ? 0 : 1);
      for (const f of stops.sort((a, b) => rank(a) - rank(b))) {
        const p = f.properties || {};
        const types = String(p.stop_type || "").split(";");
        if (!types.some((t) => RAIL_TYPES.has(t)) || !f.geometry) continue;
        const at = f.geometry.coordinates;
        if (!inArea(at)) continue;
        const raw = (p.stop_name || "").trim();
        const name = raw.length > 4 && raw === raw.toUpperCase() && /[A-Z]/.test(raw) ? titleCase(raw) : raw;
        if (!name || stations.some((s) => s.name === name && milesApart(s.at, at) < 0.3)) continue;
        const served = [];
        const kx = 0.004; // ~400 m box prefilter before the exact distance
        for (const l of lineFeatures) {
          if (at[0] < l.box[0] - kx || at[0] > l.box[2] + kx || at[1] < l.box[1] - kx || at[1] > l.box[3] + kx) continue;
          if (served.some((s) => s.line === l.properties.line)) continue;
          if (metersToLine(at, l.geometry.coordinates) < 150) served.push({ line: l.properties.line, color: l.properties.color });
        }
        if (!served.length) continue; // a rail-tagged stop with no rail line near it is usually a bus bay
        stations.push({ id: `${p.ntd_id}-${p.stop_id}`, name, at, lines: served.slice(0, 8) });
      }
      for (const l of lineFeatures) delete l.box;
      return { lines: { type: "FeatureCollection", features: lineFeatures }, stations, national: true };
    })().catch((e) => { nationalCached = null; throw e; });
  }
  return nationalCached;
}
const milesApart = ([a, b], [c, d]) => Math.hypot((a - c) * 53, (b - d) * 69);
