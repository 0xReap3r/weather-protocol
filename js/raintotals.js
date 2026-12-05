// "Rain totals" layer: how much rain has fallen in the last 1 hour, 24 hours or 3 days, from the
// NWS Multi-Radar Multi-Sensor (MRMS) radar estimates (1 km, updated hourly), via NOAA's
// mapservices ImageServer. Map colors and legend come from NOAA's own rendering, so they match.
// County labels show the average and the most rain anywhere in the county.
import { badge } from "./markers.js";
import { fetchJSON } from "./data/fetch.js";
import { t, isEs } from "./i18n.js";
import { loadCounties, countiesIn } from "./data/counties.js";
import { loadMesonet } from "./data/texas.js";
import { IS_TEXAS, STATE } from "./config.js";
import { inArea, outlineReady } from "./statearea.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const B = "https://mapservices.weather.noaa.gov/raster/rest/services/obs/mrms_qpe/ImageServer";
export const PERIODS = [
  { id: "1h", label: "1 hour", rf: "rft_1hr", item: "conus_QPE_01H" },
  { id: "24h", label: "24 hours", rf: "rft_24hr", item: "conus_QPE_24H" },
  { id: "72h", label: "3 days", rf: "rft_72hr", item: "conus_QPE_72H" },
];
const enc = (o) => encodeURIComponent(JSON.stringify(o));
const hourStamp = () => new Date().toISOString().slice(0, 13);
const tiles = (p) =>
  [`${B}/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&renderingRule=${enc({ rasterFunction: p.rf })}&f=image&t=${hourStamp()}`];
const inches = (v) => (v == null ? "—" : v < 0.01 ? "0" : v < 1 ? v.toFixed(2).replace(/^0/, "") : v.toFixed(1));

// Rain totals at one spot, every period in one request: { "1h": in, "24h": in, "72h": in, at }
const spotCache = new Map();
export async function rainTotalsAt([lng, lat]) {
  const key = `${lng.toFixed(2)},${lat.toFixed(2)}|${hourStamp()}`;
  if (spotCache.has(key)) return spotCache.get(key);
  const p = (async () => {
    const geom = enc({ x: lng, y: lat, spatialReference: { wkid: 4326 } });
    const j = await fetchJSON(`${B}/identify?geometry=${geom}&geometryType=esriGeometryPoint&returnCatalogItems=true&returnGeometry=false&f=json`, { timeout: 12000 });
    const names = j.catalogItems?.features?.map((f) => f.attributes.name) || [];
    const vals = j.properties?.Values || [];
    const ends = j.catalogItems?.features?.map((f) => f.attributes.idp_validendtime) || [];
    const out = { at: ends.length ? Math.max(...ends.filter(Boolean)) : null };
    for (const per of PERIODS) {
      const i = names.indexOf(per.item);
      const v = i >= 0 ? Number(vals[i]) : null;
      out[per.id] = Number.isFinite(v) && v >= 0 ? v : null;
    }
    return out;
  })().catch((e) => { spotCache.delete(key); throw e; });
  spotCache.set(key, p);
  return p;
}

// County average and most rain for one period: [{ ...county, mean, max }], cached per county per hour.
// Statewide there are 254 counties, so callers pass only the counties in view (see countiesIn).
const statsCache = new Map(); // "period|hour|geoid" -> Promise<{ mean, max }>
export async function countyRain(metro, periodId, counties) {
  const p = PERIODS.find((x) => x.id === periodId);
  const list = counties || (await loadCounties(metro));
  const mr = enc({ mosaicMethod: "esriMosaicAttribute", where: `name='${p.item}'` });
  const hour = hourStamp();
  return Promise.all(list.map(async (c) => {
    const key = `${p.id}|${hour}|${c.geoid}`;
    if (!statsCache.has(key)) {
      statsCache.set(key, (async () => {
        const rings = c.geometry.type === "Polygon" ? c.geometry.coordinates : c.geometry.coordinates.flat();
        const j = await fetchJSON(`${B}/computeStatisticsHistograms?geometry=${enc({ rings, spatialReference: { wkid: 4326 } })}&geometryType=esriGeometryPolygon&mosaicRule=${mr}&f=json`, { timeout: 15000 });
        const st = j.statistics?.[0];
        return { mean: st ? st.mean : null, max: st ? st.max : null };
      })().catch(() => { statsCache.delete(key); return { mean: null, max: null }; }));
    }
    return { ...c, ...(await statsCache.get(key)) };
  }));
}

export function initRainTotals({ map, metro, beforeId, openSheet }) {
  let on = false, period = PERIODS[1], legend = {};
  let stations = [], stationsAt = null; // TexMesonet ground gauges (measured rain), Texas only
  let stamp = hourStamp();

  map.addSource("raintotal", { type: "raster", tiles: tiles(period), tileSize: 256,
    attribution: 'Rain totals: <a href="https://mrms.nssl.noaa.gov/" target="_blank" rel="noopener">NOAA MRMS</a>' });
  map.addLayer({ id: "raintotal", type: "raster", source: "raintotal", paint: { "raster-opacity": 0.6, "raster-fade-duration": 0 } }, beforeId);
  map.addSource("raintotal-labels", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  // County labels: counties with half an inch or more always show; dry ones only from zoom 8.
  const rtLabel = (id, filter, minzoom) => map.addLayer({
    id, type: "symbol", source: "raintotal-labels", maxzoom: 11, minzoom, filter,
    layout: {
      "text-field": ["format", ["get", "name"], {}, "\n", {}, ["get", "line"], { "font-scale": 0.85 }],
      "text-font": ["Montserrat SemiBold", "Open Sans Bold", "Noto Sans Regular"],
      "text-size": 12, "text-line-height": 1.2, "text-max-width": 14,
    },
    paint: { "text-color": ["case", [">=", ["get", "max"], 1], "#7fd4ff", "#9aa7b4"], "text-halo-color": "#0b0f14", "text-halo-width": 1.8 },
  });
  rtLabel("raintotal-label", [">=", ["get", "max"], 0.5], 0);
  rtLabel("raintotal-label-quiet", ["<", ["get", "max"], 0.5], 8);

  // TexMesonet weather stations: rain actually measured in a gauge, to check the radar estimate.
  map.addSource("mesonet", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const addStationLayers = () => {
    // Rain-gauge badges: a raindrop ringed by how much fell (gray dry, blue wet, bright blue 1"+).
    badge(map, "rain-dry", { glyph: "drop", ring: "#5d7690", ink: "#a9b9c9" });
    badge(map, "rain-wet", { glyph: "drop", ring: "#4f8fbf" });
    badge(map, "rain-heavy", { glyph: "drop", ring: "#7fd4ff", ink: "#7fd4ff" });
    map.addLayer({ id: "mesonet-dot", type: "symbol", source: "mesonet", filter: ["!=", ["get", "show"], false],
      layout: {
        "icon-image": ["case", [">=", ["coalesce", ["get", "r"], 0], 1], "mk-rain-heavy", [">", ["coalesce", ["get", "r"], 0], 0], "mk-rain-wet", "mk-rain-dry"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 9, 0.85, 13, 1.05, 17, 1.2], "icon-allow-overlap": true,
      },
      paint: { "icon-opacity": ["case", ["get", "stale"], 0.4, 1] } });
    map.addLayer({ id: "mesonet-label", type: "symbol", source: "mesonet", minzoom: 7,
      filter: ["all", ["!=", ["get", "show"], false], [">", ["coalesce", ["get", "r"], 0], 0]],
      layout: { "text-field": ["concat", ["get", "rt"], "\""], "text-font": ["Montserrat SemiBold", "Open Sans Bold", "Noto Sans Regular"], "text-size": 11.5, "text-offset": [0, 1.25], "text-anchor": "top" },
      paint: { "text-color": "#bfe6ff", "text-halo-color": "#0a1119", "text-halo-width": 1.6 } });
  };
  addStationLayers();
  map.on("mouseenter", "mesonet-dot", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "mesonet-dot", () => (map.getCanvas().style.cursor = ""));
  map.on("click", "mesonet-dot", (e) => {
    const st = stations.find((x) => x.id === e.features?.[0]?.properties?.id);
    if (st && openSheet) openStation(st);
  });
  function setStations() {
    const key = period.id === "72h" ? "r72" : "r24";
    map.getSource("mesonet")?.setData({ type: "FeatureCollection", features: stations.map((st) => ({
      type: "Feature", geometry: { type: "Point", coordinates: st.at },
      properties: { id: st.id, r: st[key], rt: st[key] == null ? "" : inches(st[key]), stale: st.stale, show: st.today ? period.id === "24h" : period.id !== "1h" },
    })) });
  }
  // Outside Texas (Dec 4): airport (ASOS/AWOS), climate-reference and state-mesonet gauges from the Iowa
  // Environmental Mesonet. Their only reliable running total is rain since local midnight, so they show
  // on the 24-hr period only, worded as "today"; a reading over 3 hours old is dropped (its "today" may be yesterday). River-office (DCP), co-op (once-a-morning) and road
  // (RWIS) sensors are left out: their daily totals often read 0 while it's raining.
  const IEM_NETS = /_ASOS$|AWOS|^USCRN$|^SCAN$|MESONET/i;
  async function loadIemStations() {
    const states = [STATE.abbr, ...(STATE.near || [])];
    const [lists] = await Promise.all([Promise.all(states.map((st) =>
      fetchJSON(`https://mesonet.agron.iastate.edu/api/1/currents.json?state=${st}`, { timeout: 15000 }).then((j) => j.data || [], () => []))), outlineReady]);
    return lists.flat()
      .filter((x) => IEM_NETS.test(x.network || "") && Number.isFinite(x.lon) && Number.isFinite(x.lat) && x.pday != null && Date.now() - Date.parse(x.utc_valid) < 3 * 3600000 && inArea([x.lon, x.lat]))
      .map((x) => ({ id: x.station, name: x.name ? x.name.replace(/\b([A-Z])([A-Z]+)\b/g, (_, a, b) => a + b.toLowerCase()) : x.station, at: [x.lon, x.lat],
        r24: Math.max(0, x.pday), today: true, tempF: x.tmpf == null ? null : Math.round(x.tmpf),
        wind: x.sknt == null ? null : Math.round(x.sknt * 1.15078), gust: x.gust == null ? null : Math.round(x.gust * 1.15078),
        time: x.utc_valid, net: x.network }));
  }
  async function loadStations() {
    try {
      const rows = IS_TEXAS ? await loadMesonet() : await loadIemStations();
      const now = Date.now();
      stations = rows.map((st) => ({ ...st, stale: !st.time || now - Date.parse(st.time) > 2 * 3600000 }));
      stationsAt = now;
      setStations();
      if (on) card.querySelector(".rl-note") && render();
    } catch (_) { /* gauges are a bonus on top of the radar estimate */ }
  }
  function openStation(st) {
    const v = (x, u) => (x == null ? "—" : `${x}<small>${u}</small>`);
    if (st.today) {
      document.getElementById("wxstation-body").innerHTML = `
      <p class="fire-kind" style="--c:#7fd4ff">${/ASOS|AWOS/.test(st.net) ? "Airport weather station" : "Weather station"} · ${esc(st.id)}</p>
      <div class="near-stats">
        <div><span class="st-l">Rain today</span><span class="st-v">${v(inches(st.r24), "in")}</span></div>
        <div><span class="st-l">Temperature</span><span class="st-v">${v(st.tempF, "°F")}</span></div>
        <div><span class="st-l">Wind</span><span class="st-v">${v(st.wind, "mph")}</span></div>
      </div>
      <p class="near-note" style="margin-top:10px">Rain today is what this gauge has measured since midnight local time.${st.gust ? ` <span>${esc(`Gusts to ${st.gust} mph.`)}</span>` : ""}</p>
      <p class="sheet-small"><span>${esc(`Reading from ${st.time ? new Date(st.time).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "unknown time"}`)}</span>${st.stale ? " <span>(over 2 hours old)</span>" : ""}</p>
      <p class="sheet-small">Measured by a rain gauge at this station, collected by the <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a></p>`;
      return openSheet("wxstation", st.name);
    }
    document.getElementById("wxstation-body").innerHTML = `
      <p class="fire-kind" style="--c:#7fd4ff">TexMesonet weather station · ${esc(st.id)}</p>
      <div class="near-stats">
        <div><span class="st-l">Rain, 24 hr</span><span class="st-v">${v(st.r24 == null ? null : inches(st.r24), "in")}</span></div>
        <div><span class="st-l">48 hr</span><span class="st-v">${v(st.r48 == null ? null : inches(st.r48), "in")}</span></div>
        <div><span class="st-l">3 days</span><span class="st-v">${v(st.r72 == null ? null : inches(st.r72), "in")}</span></div>
      </div>
      <table class="ladder fire-facts"><tbody>
        <tr><th>Temperature</th><td>${st.tempF == null ? "—" : `${st.tempF}°F`}</td></tr>
        <tr><th>Wind</th><td>${st.wind == null ? "—" : `${st.wind} mph`}${st.gust ? `, gusts ${st.gust} mph` : ""}</td></tr>
        ${st.soil != null ? `<tr><th>Soil water</th><td>${st.soil}% of the soil by volume</td></tr>` : ""}
        <tr><th>Reading</th><td>${st.time ? esc(new Date(st.time).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) : "—"}${st.stale ? " (over 2 hours old)" : ""}</td></tr>
      </tbody></table>
      ${st.soil != null ? `<p class="near-note" style="margin-top:10px">Wetter soil soaks up less rain, so more runs off into streets and creeks. What counts as wet depends on the soil type at this station.</p>` : ""}
      <p class="sheet-small">Measured by a rain gauge at this station, run by the Texas Water Development Board. <a href="https://www.texmesonet.org/" target="_blank" rel="noopener">TexMesonet</a></p>`;
    openSheet("wxstation", st.name);
  }

  const card = document.createElement("div");
  card.id = "rt-legend";
  card.className = "radar-legend storms-legend rt-legend";
  card.hidden = true;
  document.getElementById("storms-legend").after(card);

  async function loadLegend(p) {
    if (legend[p.id]) return legend[p.id];
    const j = await fetchJSON(`${B}/legend?renderingRule=${enc({ rasterFunction: p.rf })}&f=json`, { timeout: 12000 });
    const rows = j.layers?.[0]?.legend || [];
    // Show a handful of steps so the card stays small: 0.1, 0.5, 1, 2, 4, 8 in and up.
    const want = ["0.10 - 0.25", "0.50 - 1.00", "1.00 - 1.50", "2.00 - 3.00", "4.00 - 5.00", "8.00 - 10.00"];
    legend[p.id] = rows.filter((r) => want.includes(r.label)).map((r) => ({ label: r.label.split(" - ")[0].replace(/\.00$/, "").replace(/^0/, ""), img: `data:${r.contentType};base64,${r.imageData}` }));
    return legend[p.id];
  }

  // Only the counties in view get labels (statewide is 254 counties).
  const loadStats = async (p) => {
    const b = map.getBounds();
    return countyRain(metro, p.id, countiesIn(await loadCounties(metro), [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], 30));
  };
  let moveTimer = null;
  map.on("moveend", () => { if (!on) return; clearTimeout(moveTimer); moveTimer = setTimeout(labels, 500); });

  async function render() {
    if (!on) return;
    card.innerHTML = `
      <div class="rl-head"><span class="rl-title">Rain totals</span><span class="rl-time">NOAA radar · last ${esc(period.label)}</span></div>
      <div class="sl-days" role="group" aria-label="Time period">${PERIODS.map((p) => `<button type="button" class="sl-day" data-rt="${p.id}" aria-pressed="${p.id === period.id}">${p.label}</button>`).join("")}</div>
      <ul class="rl-drops sl-levels rt-steps"><li class="on">loading…</li></ul>
      <p class="rl-note">${!stationsAt || !stations.length ? "Radar estimate, updated hourly." : IS_TEXAS ? (period.id !== "1h" ? "Radar estimate. Circles are rain gauges." : "Radar estimate, updated hourly.")
        : period.id === "24h" ? "Radar estimate. Circles are rain gauges: rain since midnight." : "Radar estimate. Rain gauges show on 24 hr."}</p>`;
    const p = period;
    try {
      const lg = await loadLegend(p);
      if (p !== period || !on) return;
      card.querySelector(".rt-steps").innerHTML = lg.map((r) => `<li class="on"><img class="rt-sw" src="${r.img}" alt="">${esc(r.label)}"</li>`).join("") + "<li class=\"on\">and up</li>";
    } catch (_) {
      card.querySelector(".rt-steps").innerHTML = `<li class="on">Legend unavailable</li>`;
    }
    labels();
  }

  async function labels() {
    const p = period;
    try {
      const rows = await loadStats(p);
      if (p !== period || !on) return;
      map.getSource("raintotal-labels")?.setData({
        type: "FeatureCollection",
        features: rows.filter((r) => r.mean != null).map((r) => ({
          type: "Feature", geometry: { type: "Point", coordinates: r.center },
          properties: { name: isEs ? `CONDADO ${r.name.toUpperCase()}` : `${r.name.toUpperCase()} CO.`, max: r.max, line: t(r.max < 0.01 ? `no rain, last ${p.label}` : `${inches(r.mean)}" avg · ${inches(r.max)}" most`) },
        })),
      });
    } catch (_) { /* labels are a bonus; the map layer still shows */ }
  }

  card.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rt]");
    if (!b) return;
    period = PERIODS.find((p) => p.id === b.dataset.rt);
    map.getSource("raintotal")?.setTiles(tiles(period));
    setStations();
    render();
  });

  // New estimates land a few minutes after each hour.
  setInterval(() => {
    if (hourStamp() === stamp) return;
    stamp = hourStamp();
    map.getSource("raintotal")?.setTiles(tiles(period));
    if (on) render();
  }, 5 * 60 * 1000);

  return {
    layerIds: ["raintotal", "raintotal-label", "raintotal-label-quiet", "mesonet-dot", "mesonet-label"],
    onToggle(v) {
      on = v; card.hidden = !v;
      if (v) { render(); if (!stationsAt || Date.now() - stationsAt > 5 * 60 * 1000) loadStations(); }
    },
  };
}

export { inches as formatInches };
