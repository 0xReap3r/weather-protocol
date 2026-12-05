// Tsunami zones chip (Dec 4–5): each Pacific state's own official tsunami map data, so it differs by state:
//   HI  Hawaiʻi Statewide GIS (Hazards MapServer 11): Tsunami Evacuation Zone (red, leave in any tsunami
//       warning) + Extreme Tsunami Evacuation Zone (amber, leave only for an extreme tsunami warning)
//   CA  California Geological Survey Tsunami Hazard Area (red, leave it in a tsunami warning)
//   OR  DOGAMI evacuation zones: Distant (red, leave in a tsunami warning for a far-away earthquake) and
//       Local (amber, the larger zone: leave it right away after a strong earthquake you feel)
//   AK  Alaska DGGS maximum inundation lines for ~40 mapped communities (lines, not zones, so the area
//       panel can't say whether a spot is inside; the card says so)
//   WA  Washington DNR publishes its hazard areas only behind a login, so the map outlines the areas that
//       have an official evacuation map (walk-time maps, brochures); tapping one opens that map
// Areas a source marks as "safe" or "outside hazard area" are never fetched or drawn: StormFront never labels
// a place safe, and being outside every zone is shown as nothing at all, not as an all-clear.
// Zone states load a few seconds after start whether or not the chip is on, so the area panel can say when a
// spot is inside a zone (and lead with it during a tsunami warning). AK and WA load only with the chip on.
import { fetchJSON } from "./data/fetch.js";
import { contains } from "./near.js";
import { STATE } from "./config.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const TSUNAMI_COLORS = { evac: "#ff5a3c", extreme: "#ffc04d", maps: "#9fc6e6" };
export const TSUNAMI_ALERT = /^Tsunami (Warning|Advisory|Watch)/i;
export const TSUNAMI_STATES = ["HI", "CA", "OR", "WA", "AK"];
const Q = { outSR: "4326", geometryPrecision: "5", f: "geojson" };

const SOURCES = {
  HI: {
    from: "State of Hawaiʻi", more: ["Hawaiʻi EMA zone maps", "https://dod.hawaii.gov/hiema/public-resources/tsunami-evacuation-zone/"],
    zones: true,
    rows: [["evac", "Evacuation zone: leave it in any tsunami warning"], ["extreme", "Extreme zone: leave it only for an extreme tsunami warning"]],
    quiet: { evac: "In the tsunami evacuation zone · leave it in any tsunami warning", extreme: "In the extreme tsunami evacuation zone · leave it only for an extreme tsunami warning" },
    async load() {
      const j = await fetchJSON(`https://geodata.hawaii.gov/arcgis/rest/services/Hazards/MapServer/11/query?${new URLSearchParams({
        ...Q, where: "zone_type <> 'Tsunami Safe Zone'", outFields: "zone_type", maxAllowableOffset: "0.0002" })}`, { timeout: 30000 });
      return (j.features || []).filter((f) => /Evacuation Zone/.test(f.properties?.zone_type || ""))
        .map((f) => [f.geometry, /Extreme/i.test(f.properties.zone_type) ? "extreme" : "evac"]);
    },
  },
  CA: {
    from: "California Geological Survey", more: ["California tsunami maps", "https://www.conservation.ca.gov/cgs/tsunami/maps"],
    zones: true,
    rows: [["evac", "Tsunami hazard area: leave it in a tsunami warning"]],
    quiet: { evac: "In the tsunami hazard area · leave it in a tsunami warning" },
    async load() {
      const j = await fetchJSON(`https://gis.conservation.ca.gov/server/rest/services/CGS/IW_Tsunami_Hazard_Area/FeatureServer/0/query?${new URLSearchParams({
        ...Q, where: "Evacuate = 'Yes, Tsunami Hazard Area'", outFields: "Evacuate", maxAllowableOffset: "0.0003" })}`, { timeout: 30000 });
      return (j.features || []).map((f) => [f.geometry, "evac"]);
    },
  },
  OR: {
    from: "Oregon DOGAMI", more: ["Oregon tsunami evacuation maps", "https://www.oregon.gov/dogami/tsuclearinghouse/Pages/maps.aspx"],
    zones: true,
    rows: [["evac", "Distant zone: leave it in a tsunami warning for a far-away earthquake"], ["extreme", "Local zone: leave it right away after a strong earthquake you feel"]],
    quiet: { evac: "In the distant tsunami evacuation zone · leave it in a tsunami warning", extreme: "In the local tsunami evacuation zone · leave it right after a strong earthquake you feel" },
    async load() {
      const j = await fetchJSON(`https://services8.arcgis.com/8PAo5HGmvRMlF2eU/ArcGIS/rest/services/DOGAMI_Tsunami_Evacuation_Zones_2013/FeatureServer/0/query?${new URLSearchParams({
        ...Q, where: "1=1", outFields: "Type", maxAllowableOffset: "0.0003" })}`, { timeout: 30000 });
      return (j.features || []).filter((f) => /Evacuation Zone/.test(f.properties?.Type || ""))
        .map((f) => [f.geometry, /Distant/i.test(f.properties.Type) ? "evac" : "extreme"]);
    },
  },
  AK: {
    from: "Alaska DGGS", more: ["Alaska tsunami hazard app", "https://earthquake.alaska.edu/tsunamiapp"],
    zones: false,
    rows: [["line", "Farthest a modeled tsunami reaches inland, for mapped communities"]],
    note: "Lines, not zones: the water side of a line could flood. Only some communities are mapped.",
    async load() {
      const base = "https://geoportal.dggs.dnr.alaska.gov/arcgis/rest/services/tsunami/tsunami_communities/MapServer";
      const meta = await fetchJSON(`${base}/layers?f=json`, { timeout: 20000 });
      const ids = (meta.layers || []).filter((l) => /Max Inundation Line/i.test(l.name) && l.geometryType === "esriGeometryPolyline").map((l) => l.id);
      const parts = await Promise.all(ids.map((id) => fetchJSON(`${base}/${id}/query?${new URLSearchParams({ ...Q, where: "1=1", outFields: "", maxAllowableOffset: "0.0006" })}`, { timeout: 30000 })
        .then((j) => j.features || [], () => [])));
      return parts.flat().map((f) => [f.geometry, "line"]);
    },
  },
  WA: {
    from: "Washington DNR", more: ["Washington tsunami evacuation maps", "https://mil.wa.gov/tsunami-resources"],
    zones: false,
    rows: [["maps", "Area with an official evacuation map: tap it to open the map"]],
    note: "Washington's tsunami zones aren't published as open map data, so the outlines show where an official evacuation map exists.",
    async load() {
      const base = "https://services.arcgis.com/4x406oNViizbGo13/ArcGIS/rest/services/tsu_evacuation_routes/FeatureServer";
      const [walk, broch] = await Promise.all([0, 1].map((id) => fetchJSON(`${base}/${id}/query?${new URLSearchParams({ ...Q, where: "1=1", outFields: "study_area_name,hyperlink", maxAllowableOffset: "0.0005" })}`, { timeout: 30000 })));
      // Walk-time maps replace brochures where both exist, so walk maps go first.
      return [...(walk.features || []), ...(broch.features || [])].filter((f) => f.geometry)
        .map((f) => [f.geometry, "maps", { name: f.properties.study_area_name || "", url: f.properties.hyperlink || "" }]);
    },
  },
};
const SRC = SOURCES[STATE.abbr] || null;
// For the map key: this state's legend rows, [kind, color, text].
export const tsunamiRows = () => (SRC?.rows || []).map(([k, text]) => [k, k === "line" ? TSUNAMI_COLORS.evac : TSUNAMI_COLORS[k], text]);

export function initTsunami({ map, beforeId, getAlertsFC }) {
  let on = false, zones = null, err = null, loading = null;

  map.addSource("tsunami", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const color = ["match", ["get", "kind"], "evac", TSUNAMI_COLORS.evac, "line", TSUNAMI_COLORS.evac, "maps", TSUNAMI_COLORS.maps, TSUNAMI_COLORS.extreme];
  map.addLayer({ id: "tsunami-fill", type: "fill", source: "tsunami",
    paint: { "fill-color": color, "fill-opacity": ["match", ["get", "kind"], "evac", 0.32, "maps", 0.08, 0.16] } }, beforeId);
  map.addLayer({ id: "tsunami-line", type: "line", source: "tsunami", filter: ["!=", ["get", "kind"], "maps"],
    paint: {
      "line-color": color,
      "line-width": ["interpolate", ["linear"], ["zoom"], 8, ["match", ["get", "kind"], "line", 1.4, 0.6], 13, ["match", ["get", "kind"], "line", 2.6, 1.6]],
      "line-opacity": 0.85,
    } }, beforeId);
  // line-dasharray can't vary per feature, so Washington's map outlines get their own dashed layer.
  map.addLayer({ id: "tsunami-maps", type: "line", source: "tsunami", filter: ["==", ["get", "kind"], "maps"],
    paint: { "line-color": TSUNAMI_COLORS.maps, "line-width": 1.2, "line-opacity": 0.8, "line-dasharray": [3, 2] } }, beforeId);
  // Washington: tap an outlined area to open its official evacuation map.
  map.on("click", "tsunami-fill", (e) => {
    const f = e.features?.[0];
    if (f?.properties?.kind === "maps" && f.properties.url) window.open(f.properties.url, "_blank", "noopener");
  });

  const card = document.createElement("div");
  card.id = "tsunami-legend";
  card.className = "radar-legend tsunami-card";
  card.hidden = true;
  document.getElementById("legend-dock").append(card);

  function load() {
    if (!SRC || zones || loading) return loading;
    loading = SRC.load()
      .then((rows) => {
        zones = rows.filter(([g]) => g).map(([geometry, kind, extra]) => ({ type: "Feature", geometry, properties: { kind, ...(extra || {}) } }));
        err = null;
        map.getSource("tsunami")?.setData({ type: "FeatureCollection", features: zones });
        render();
      })
      .catch((e) => { err = e; render(); })
      .finally(() => (loading = null));
    return loading;
  }

  const activeAlerts = () => (getAlertsFC()?.features || []).filter((f) => TSUNAMI_ALERT.test(f.properties?.event || "") && f.properties?.scope !== "beyond");
  const zoneAt = (pt) => {
    if (!zones || !SRC?.zones) return null;
    if (zones.some((z) => z.properties.kind === "evac" && contains(z.geometry, pt))) return "evac";
    if (zones.some((z) => z.properties.kind === "extreme" && contains(z.geometry, pt))) return "extreme";
    return null;
  };
  const sw = (kind) => kind === "line" ? `<span class="sl-sw sl-line" style="--c:${TSUNAMI_COLORS.evac}"></span>`
    : `<span class="sl-sw" style="--c:${TSUNAMI_COLORS[kind]}${kind === "evac" ? "" : ";opacity:.7"}"></span>`;

  function render() {
    if (!on || !SRC) return;
    const alerts = activeAlerts();
    const warn = alerts.find((a) => /Warning/i.test(a.properties.event));
    card.innerHTML = `
      <div class="rl-head"><span class="rl-title">Tsunami zones</span><span class="rl-time">${zones ? esc(SRC.from) : err ? "unavailable" : "loading…"}</span></div>
      <p class="fc-head">${warn ? (SRC.zones ? "Tsunami warning: leave the red zone now" : "Tsunami warning: move inland or to high ground now")
        : alerts.length ? `${esc(alerts[0].properties.event)} in effect` : err && !zones ? "Tsunami zones aren't loading right now." : "No tsunami alert right now"}</p>
      <ul class="fc-facts">${SRC.rows.map(([k, text]) => `<li>${sw(k)}<span>${esc(text)}</span></li>`).join("")}</ul>
      ${SRC.note ? `<p class="rl-note">${esc(SRC.note)}</p>` : ""}
      <p class="rl-note">If you feel a strong earthquake near the coast, move inland or uphill right away. Don't wait for a warning. <a href="${SRC.more[1]}" target="_blank" rel="noopener">${esc(SRC.more[0])}</a></p>`;
  }

  // Area panel (zone states only). "top": only during a tsunami warning while the spot is in the red zone;
  // otherwise a quiet line. Outside every zone: nothing.
  function nearHTML(pt, where) {
    const z = zoneAt(pt);
    if (!z) return "";
    const warn = activeAlerts().some((a) => /Warning/i.test(a.properties.event));
    const urgent = z === "evac" && warn;
    if (where === "top") {
      return urgent ? `<p class="near-911" style="border-color:${TSUNAMI_COLORS.evac}">This spot is in the tsunami evacuation zone and a tsunami warning is in effect. Move out of the red zone now: inland or to high ground. If you can't get out in time, go to the 4th floor or higher of a concrete building.</p>` : "";
    }
    return urgent ? "" : `<p class="near-quiet">${esc(SRC.quiet[z])}</p>`;
  }

  if (SRC?.zones) setTimeout(load, 4000);

  return {
    layerIds: ["tsunami-fill", "tsunami-line", "tsunami-maps"],
    onToggle(v) { on = v; card.hidden = !v; if (v) { load(); render(); } },
    refresh: render,
    nearHTML,
  };
}
