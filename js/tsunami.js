// Tsunami zones chip (Dec 4, Hawaii only): the state's official tsunami evacuation zones from the
// Hawaiʻi Statewide GIS Program (Hazards MapServer layer 11, the same zones as the counties' maps and
// HI-EMA's Tsunami Aware app). Two kinds are drawn:
//   red    Tsunami Evacuation Zone          leave it for any tsunami warning
//   amber  Extreme Tsunami Evacuation Zone  leave it only when an *extreme* tsunami warning is announced
// The layer's third kind, "Tsunami Safe Zone", is never fetched or drawn: StormFront never labels a place
// safe. Being outside both zones is shown as nothing at all, not as an all-clear.
// Loads (lazily, a few seconds after start) whether or not the chip is on, so the area panel can say
// when a spot is inside a zone, and so a tsunami warning can put that line at the top of the panel.
import { fetchJSON } from "./data/fetch.js";
import { contains } from "./near.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const URL_ZONES = "https://geodata.hawaii.gov/arcgis/rest/services/Hazards/MapServer/11/query";
export const TSUNAMI_COLORS = { evac: "#ff5a3c", extreme: "#ffc04d" };
export const TSUNAMI_ALERT = /^Tsunami (Warning|Advisory|Watch)/i;
const HIEMA = "https://dod.hawaii.gov/hiema/public-resources/tsunami-evacuation-zone/";

export function initTsunami({ map, beforeId, getAlertsFC }) {
  let on = false, zones = null, err = null, loading = null;

  map.addSource("tsunami", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "tsunami-fill", type: "fill", source: "tsunami",
    paint: {
      "fill-color": ["match", ["get", "kind"], "evac", TSUNAMI_COLORS.evac, TSUNAMI_COLORS.extreme],
      "fill-opacity": ["match", ["get", "kind"], "evac", 0.32, 0.16],
    } }, beforeId);
  map.addLayer({ id: "tsunami-line", type: "line", source: "tsunami",
    paint: {
      "line-color": ["match", ["get", "kind"], "evac", TSUNAMI_COLORS.evac, TSUNAMI_COLORS.extreme],
      "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 13, 1.6],
      "line-opacity": 0.85,
    } }, beforeId);

  const card = document.createElement("div");
  card.id = "tsunami-legend";
  card.className = "radar-legend tsunami-card";
  card.hidden = true;
  document.getElementById("legend-dock").append(card);

  function load() {
    if (zones || loading) return loading;
    loading = fetchJSON(`${URL_ZONES}?${new URLSearchParams({ where: "zone_type <> 'Tsunami Safe Zone'", outFields: "zone_type,island",
      outSR: "4326", maxAllowableOffset: "0.0002", geometryPrecision: "5", f: "geojson" })}`, { timeout: 30000 })
      .then((j) => {
        zones = (j.features || []).filter((f) => f.geometry && /Evacuation Zone/.test(f.properties?.zone_type || "")).map((f) => ({
          type: "Feature", geometry: f.geometry, properties: { kind: /Extreme/i.test(f.properties.zone_type) ? "extreme" : "evac" },
        }));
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
    if (!zones) return null;
    if (zones.some((z) => z.properties.kind === "evac" && contains(z.geometry, pt))) return "evac";
    if (zones.some((z) => z.properties.kind === "extreme" && contains(z.geometry, pt))) return "extreme";
    return null;
  };

  function render() {
    if (!on) return;
    const alerts = activeAlerts();
    const warn = alerts.find((a) => /Warning/i.test(a.properties.event));
    card.innerHTML = `
      <div class="rl-head"><span class="rl-title">Tsunami zones</span><span class="rl-time">${zones ? "State of Hawaiʻi" : err ? "unavailable" : "loading…"}</span></div>
      <p class="fc-head">${warn ? "Tsunami warning: leave the red zone now" : alerts.length ? `${esc(alerts[0].properties.event)} in effect` : err && !zones ? "Tsunami zones aren't loading right now." : "No tsunami alert right now"}</p>
      <ul class="fc-facts">
        <li><span class="sl-sw" style="--c:${TSUNAMI_COLORS.evac}"></span><span>Evacuation zone: leave it in any tsunami warning</span></li>
        <li><span class="sl-sw" style="--c:${TSUNAMI_COLORS.extreme};opacity:.7"></span><span>Extreme zone: leave it only for an extreme tsunami warning</span></li>
      </ul>
      <p class="rl-note">If you feel a strong earthquake near the coast, move inland or uphill right away. Don't wait for a warning. <a href="${HIEMA}" target="_blank" rel="noopener">Hawaiʻi EMA zone maps</a></p>`;
  }

  // Area panel. "top": only while a tsunami warning or advisory is in effect and the spot is in a zone that
  // must leave; otherwise a quiet line. Outside both zones: nothing.
  function nearHTML(pt, where) {
    const z = zoneAt(pt);
    if (!z) return "";
    const alerts = activeAlerts();
    const warn = alerts.some((a) => /Warning/i.test(a.properties.event));
    const urgent = z === "evac" && warn;
    if (where === "top") {
      return urgent ? `<p class="near-911" style="border-color:${TSUNAMI_COLORS.evac}">This spot is in the tsunami evacuation zone and a tsunami warning is in effect. Move out of the red zone now: inland or to high ground. If you can't get out in time, go to the 4th floor or higher of a concrete building.</p>` : "";
    }
    if (urgent) return "";
    return `<p class="near-quiet">${z === "evac" ? "In the tsunami evacuation zone · leave it in any tsunami warning" : "In the extreme tsunami evacuation zone · leave it only for an extreme tsunami warning"}</p>`;
  }

  setTimeout(load, 4000);

  return {
    layerIds: ["tsunami-fill", "tsunami-line"],
    onToggle(v) { on = v; card.hidden = !v; if (v) { load(); render(); } },
    refresh: render,
    nearHTML,
  };
}
