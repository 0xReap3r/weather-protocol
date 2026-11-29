// "Unusual activity" chip: one-off hazards that don't come from a weather feed — an explosive
// detonation, a chemical release, a hazmat spill, an industrial fire — entered by hand once
// there's a real official announcement (see js/data/incidents.js). Each incident gets a rough,
// clearly-labeled downwind wedge from current wind (js/plume.js), so "which way would this drift"
// has an answer without pretending to be a real dispersion model. Loads even with the chip off, the
// same way js/fires.js does, so the area panel can warn about something within range.
import { loadIncidents, kindLabel } from "./data/incidents.js";
import { loadWindAt } from "./data/wind.js";
import { buildPlume } from "./plume.js";
import { badge, badgeSVG } from "./markers.js";
import { t } from "./i18n.js";
import { milesBetween } from "./near.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function ago(iso) {
  if (!iso) return "unknown";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
}
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "unknown");

const TTL = 10 * 60 * 1000;
const NEAR_MI = 50;
export const HAZMAT = "#d7e021"; // hazard yellow-green: distinct from fire orange, flood green, tornado magenta

const WARN_BADGE = { glyph: "warn", ring: HAZMAT, ink: HAZMAT, filledGlyph: true, ringWidth: 1.6 };
export function incidentIconSVG(size = 16) { return badgeSVG(WARN_BADGE, size); }

export function initIncidents({ map, beforeId, openSheet, onChange }) {
  let on = false;
  let rows = []; // raw incident rows (title, kind, description, source_url, …)
  let fc = { type: "FeatureCollection", features: [] };
  let plumeFC = { type: "FeatureCollection", features: [] };
  const plumeInfo = new Map(); // incident id -> plume summary for the sheet
  let loadedAt = null, err = null;

  badge(map, "incident-warn", WARN_BADGE);

  map.addSource("incident-plumes", { type: "geojson", data: plumeFC });
  map.addLayer({ id: "incident-plume-far", type: "fill", source: "incident-plumes", filter: ["==", ["get", "band"], "far"],
    paint: { "fill-color": HAZMAT, "fill-opacity": 0.07 } }, beforeId);
  map.addLayer({ id: "incident-plume-near", type: "fill", source: "incident-plumes", filter: ["==", ["get", "band"], "near"],
    paint: { "fill-color": HAZMAT, "fill-opacity": 0.16 } }, beforeId);
  map.addLayer({ id: "incident-plume-outline", type: "line", source: "incident-plumes", filter: ["==", ["get", "band"], "far"],
    paint: { "line-color": HAZMAT, "line-width": 1, "line-opacity": 0.4, "line-dasharray": [2, 2] } }, beforeId);

  map.addSource("incidents", { type: "geojson", data: fc });
  map.addLayer({ id: "incidents-glow", type: "circle", source: "incidents",
    paint: { "circle-color": HAZMAT, "circle-radius": 22, "circle-blur": 1, "circle-opacity": 0.35 } });
  // Storm-pulse ring (shares the app's one animation clock, app.js's STORM_PULSE_LAYERS) while this
  // is tagged a "warning"-severity incident — same visual language as gauges and crossings.
  map.addLayer({ id: "incidents-stormpulse", type: "circle", source: "incidents", filter: ["get", "warn"],
    paint: { "circle-color": "#ffffff", "circle-radius": 8, "circle-opacity": 0 } });
  map.addLayer({ id: "incidents-point", type: "symbol", source: "incidents",
    layout: { "icon-image": "mk-incident-warn", "icon-size": 1.15, "icon-allow-overlap": true, "icon-ignore-placement": true } });
  map.addLayer({ id: "incidents-label", type: "symbol", source: "incidents", minzoom: 6,
    layout: {
      "text-field": ["get", "title"],
      "text-font": ["Montserrat SemiBold", "Open Sans Bold", "Noto Sans Regular"],
      "text-size": 12, "text-offset": [0, 1.6], "text-anchor": "top", "text-max-width": 14,
    },
    paint: { "text-color": HAZMAT, "text-halo-color": "#0a1119", "text-halo-width": 1.6 } });

  map.on("mouseenter", "incidents-point", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "incidents-point", () => (map.getCanvas().style.cursor = ""));
  map.on("click", "incidents-point", (e) => { const id = e.features[0]?.properties?.id; if (id) openIncident(id, false); });

  const card = document.createElement("div");
  card.id = "incidents-legend";
  card.className = "radar-legend incident-card";
  card.hidden = true;
  document.getElementById("legend-dock").append(card);

  async function load() {
    try {
      rows = (await loadIncidents()).filter((r) => Number.isFinite(r.lng) && Number.isFinite(r.lat));
      const winds = await Promise.all(rows.map((r) => loadWindAt([r.lng, r.lat]).catch(() => null)));
      plumeInfo.clear();
      const plumeFeatures = [];
      fc = {
        type: "FeatureCollection",
        features: rows.map((r, i) => {
          const plume = buildPlume(r, winds[i]);
          if (plume) { plumeInfo.set(r.id, plume); plumeFeatures.push(...plume.fc.features.map((f) => ({ ...f, properties: { ...f.properties, incidentId: r.id } }))); }
          return {
            type: "Feature", geometry: { type: "Point", coordinates: [r.lng, r.lat] },
            properties: { id: r.id, title: t(r.title), kind: r.kind, warn: (r.severity || "warning") === "warning", startedAt: r.started_at },
          };
        }),
      };
      plumeFC = { type: "FeatureCollection", features: plumeFeatures };
      err = null; loadedAt = Date.now();
    } catch (e) { err = e; }
    map.getSource("incidents")?.setData(fc);
    map.getSource("incident-plumes")?.setData(plumeFC);
    render();
    onChange?.();
  }

  function render() {
    if (!on) return;
    card.innerHTML = `
      <div class="rl-head"><span class="rl-title">Unusual activity</span><span class="rl-time">${loadedAt ? ago(new Date(loadedAt).toISOString()) : err ? "unavailable" : "loading…"}</span></div>
      <p class="fc-head">${err && !loadedAt ? "Couldn't load right now." : !loadedAt ? "Loading…" :
        fc.features.length ? `${fc.features.length} active incident${fc.features.length === 1 ? "" : "s"} in Texas` : "No unusual activity reported right now"}</p>
      ${fc.features.length ? `<ul class="fc-list">${fc.features.map((f) => `<li><button type="button" class="fc-row" data-incident="${esc(f.properties.id)}">
        <span class="fc-dot" style="--c:${HAZMAT}" aria-hidden="true"></span><span class="fc-name">${esc(f.properties.title)}</span><span class="fc-meta">${esc(kindLabel(f.properties.kind))} · ${esc(ago(f.properties.startedAt))}</span></button></li>`).join("")}</ul>` : ""}
      <p class="rl-note">Added by hand once there's an official announcement — not an automated feed. The shaded wedge is a rough downwind guess from current wind, not a real dispersion model or a safety boundary.</p>`;
  }
  card.addEventListener("click", (e) => { const b = e.target.closest("[data-incident]"); if (b) openIncident(b.dataset.incident, true); });

  function openIncident(id, fly) {
    const f = fc.features.find((x) => x.properties.id === id);
    const row = rows.find((x) => String(x.id) === String(id));
    if (!f || !row) return;
    const p = f.properties;
    const plume = plumeInfo.get(id);
    if (fly) map.flyTo({ center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 9) });
    document.getElementById("incident-body").innerHTML = `
      <p class="fire-kind" style="--c:${HAZMAT}">${esc(kindLabel(p.kind))} · started ${esc(when(p.startedAt))}</p>
      ${row.description ? `<p class="near-quiet">${esc(t(row.description))}</p>` : ""}
      ${plume ? `<p class="near-quiet">Wind now: ${plume.speedMph} mph${plume.gustMph ? `, gusting ${plume.gustMph}` : ""} toward the ${esc(plume.towardLabel)}. If that holds, a release here could reach roughly <strong>${plume.nearMi} mi</strong> in an hour and <strong>${plume.farMi} mi</strong> in three.</p>
        <p class="sheet-small">This is a rough wind-driven guess, not a real dispersion model (no release rate or atmospheric stability) and not a safety boundary. Wind from Open-Meteo's forecast, ${esc(ago(plume.observedAt))}.</p>` :
        `<p class="near-quiet">Wind data isn't available for this spot right now, so no downwind projection is shown.</p>`}
      <p class="near-911">Follow evacuation, shelter-in-place or other guidance from local officials and emergency management — this map doesn't replace that. In danger now? Call <strong>911</strong>.</p>
      <p class="sheet-small">Added by hand after a real official announcement; this layer has no automated feed.${row.source_url ? ` <a href="${esc(row.source_url)}" target="_blank" rel="noopener">Source</a>` : ""}</p>`;
    openSheet("incident", p.title);
  }

  function nearHTML(pt) {
    if (!loadedAt || !fc.features.length) return "";
    const near = fc.features.map((f) => ({ f, mi: milesBetween(pt, f.geometry.coordinates) })).filter((x) => x.mi <= NEAR_MI).sort((a, b) => a.mi - b.mi).slice(0, 3);
    if (!near.length) return "";
    return `<h3 class="near-h">Unusual activity nearby</h3><ul class="near-list">${near.map(({ f, mi }) => `<li><button type="button" class="near-alert" data-incident="${esc(f.properties.id)}" style="--alert:${HAZMAT}">
      <span class="na-event">${esc(f.properties.title)}<span class="ng-gap" style="display:block;font-weight:400">${esc(kindLabel(f.properties.kind))}</span></span><span class="ng-dist">${mi < 1 ? "<1" : Math.round(mi)} mi</span></button></li>`).join("")}</ul>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".near [data-incident]");
    if (b) openIncident(b.dataset.incident, true);
  });

  load();
  setInterval(() => !document.hidden && load(), TTL);

  return {
    layerIds: ["incident-plume-far", "incident-plume-near", "incident-plume-outline", "incidents-glow", "incidents-stormpulse", "incidents-point", "incidents-label"],
    onToggle(v) { on = v; card.hidden = !v; if (v) render(); },
    nearHTML,
    list: () => fc.features,
  };
}
