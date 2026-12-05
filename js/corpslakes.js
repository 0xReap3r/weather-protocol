// Lakes chip outside Texas (Dec 4): Army Corps of Engineers reservoirs in and near the picked state,
// from the Corps Water Management System (worker/national.js `/api/geo/corps-lakes`). Texas keeps
// js/lakes.js (TWDB, % full). Same map layers, badges, card and sheet as the Texas version, but the
// Corps feed has no "% full" for most lakes, so the one question it answers is the one that matters
// in a storm: is this lake holding floodwater (and may release it downstream)? That's flagged only
// from the Corps' own readings that say so — % of the flood pool in use, or feet above the lake's
// seasonal guide curve. Lakes without either show their level and release, unflagged either way.
import { badge, ICON_SIZE } from "./markers.js";
import { LAKE_COLORS } from "./lakes.js";
import { APP } from "./config.js";
import { fetchJSON } from "./data/fetch.js";
import { inArea, outlineReady } from "./statearea.js";
import { t } from "./i18n.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const API = /workers\.dev$|^stormline/.test(location.hostname) ? "/api" : `${APP.apiBase}/api`;
const TTL = 60 * 60 * 1000;
const STALE_MS = 2 * 86400000;
const ft = (v) => (Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v)).toString();
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "unknown time");
// The Corps' public lake-level site (project page paths vary by district, so link the front door).
const a2wUrl = () => "https://water.usace.army.mil/";

export function initCorpsLakes({ map, beforeId, openSheet }) {
  let on = false, lakes = [], loadedAt = null, err = null;

  map.addSource("lakes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "lakes-over", type: "circle", source: "lakes", filter: ["get", "flag"],
    paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 11, 10, 18], "circle-color": LAKE_COLORS.over, "circle-blur": 0.9, "circle-opacity": 0.5 } }, beforeId);
  for (const [k, c] of Object.entries(LAKE_COLORS)) badge(map, `lake-${k}`, { glyph: "lake", ring: c, ink: k === "over" ? LAKE_COLORS.over : "#f2f6fa" });
  map.addLayer({ id: "lakes-dot", type: "symbol", source: "lakes",
    layout: { "icon-image": ["concat", "mk-lake-", ["get", "bucket"]], "icon-size": ICON_SIZE, "icon-allow-overlap": true, "symbol-sort-key": ["case", ["get", "flag"], 0, 1] },
    paint: { "icon-opacity": ["case", ["get", "stale"], 0.45, 1] } });
  map.addLayer({ id: "lakes-label", type: "symbol", source: "lakes", minzoom: 7,
    layout: {
      "text-field": ["format", ["get", "short"], {}, "\n", {}, ["get", "line"], { "font-scale": 0.85 }],
      "text-font": ["Montserrat SemiBold", "Open Sans Bold", "Noto Sans Regular"],
      "text-size": 11.5, "text-line-height": 1.2, "text-offset": [0, 1.45], "text-anchor": "top", "text-max-width": 10, "text-optional": true,
    },
    paint: { "text-color": ["case", ["get", "flag"], LAKE_COLORS.over, "#a9c7de"], "text-halo-color": "#0a1119", "text-halo-width": 1.6 } });
  map.on("mouseenter", "lakes-dot", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "lakes-dot", () => (map.getCanvas().style.cursor = ""));

  const card = document.createElement("div");
  card.id = "lakes-legend";
  card.className = "radar-legend lake-card";
  card.hidden = true;
  document.getElementById("legend-dock").append(card);

  // % of flood pool is the Corps' direct answer, so it wins when a lake reports both.
  const flagLine = (l) => (l.pct != null ? (l.pct >= 2 ? `${Math.round(l.pct)}% of flood pool in use` : null) : l.overCurve != null && l.overCurve >= 1 ? `${ft(l.overCurve)} ft above guide curve` : null);
  const lineFor = (l) => flagLine(l) || (l.outflow != null ? `releasing ${Math.round(l.outflow).toLocaleString()} cfs` : l.elev != null ? `level ${Math.round(l.elev).toLocaleString()} ft` : "no reading");

  async function load() {
    try {
      const [j] = await Promise.all([fetchJSON(`${API}/geo/corps-lakes`, { timeout: 20000 }), outlineReady]);
      const now = Date.now();
      lakes = (j.lakes || [])
        .map(([name, state, lng, lat, office, slug, elev, rule, pct, outflow, time]) => ({ name, state, at: [lng, lat], office, slug, elev, rule, pct, outflow, time }))
        .filter((l) => Number.isFinite(l.at[0]) && inArea(l.at))
        .map((l) => {
          const overCurve = l.elev != null && l.rule != null ? l.elev - l.rule : null;
          const stale = !l.time || now - Date.parse(l.time) > STALE_MS;
          const flag = !stale && (l.pct != null ? l.pct >= 2 : overCurve != null && overCurve >= 1);
          return { ...l, overCurve, stale, flag, short: l.name.replace(/\s+(Lake|Reservoir|Dam)(\s*&.*)?$/i, "").slice(0, 28) };
        });
      err = null; loadedAt = Date.now();
    } catch (e) { err = e; }
    map.getSource("lakes")?.setData({ type: "FeatureCollection", features: lakes.map((l, i) => ({
      type: "Feature", geometry: { type: "Point", coordinates: l.at },
      properties: { i, short: l.short, flag: l.flag, stale: l.stale, line: t(lineFor(l)), bucket: l.flag ? "over" : l.stale ? "flood" : "mid" },
    })) });
    render();
  }

  function render() {
    if (!on) return;
    const flagged = lakes.filter((l) => l.flag);
    const reporting = lakes.filter((l) => l.pct != null || l.rule != null).length;
    card.innerHTML = `
      <div class="rl-head"><span class="rl-title">Lakes</span><span class="rl-time">${loadedAt ? "Army Corps" : err ? "unavailable" : "loading…"}</span></div>
      <p class="fc-head">${err && !loadedAt ? "Lake levels aren't loading right now." : !loadedAt ? "Loading lakes…" :
        !lakes.length ? "No Army Corps lakes in or near this state" :
        flagged.length ? `${flagged.length} lake${flagged.length === 1 ? " is" : "s are"} holding floodwater and may be releasing it` : "No Army Corps lake reports holding floodwater"}</p>
      ${flagged.length ? `<ul class="fc-list">${flagged.slice(0, 4).map((l) => `<li><button type="button" class="fc-row" data-lake="${lakes.indexOf(l)}" style="--c:${LAKE_COLORS.over}">
        <span class="fc-dot" aria-hidden="true"></span><span class="fc-name" translate="no">${esc(l.name)}</span><span class="fc-meta">${esc(t(flagLine(l)))}</span></button></li>`).join("")}</ul>` : ""}
      <p class="rl-note">${lakes.length ? `${reporting} of ${lakes.length} lakes report a flood-pool or guide-curve reading; only those can be flagged.` : "Army Corps of Engineers reservoirs."}</p>`;
  }

  function openLake(i) {
    const l = lakes[i];
    if (!l) return;
    const flag = flagLine(l);
    document.getElementById("lake-body").innerHTML = `
      <p class="fire-kind" style="--c:${l.flag ? LAKE_COLORS.over : LAKE_COLORS.mid}">Army Corps of Engineers reservoir${l.state ? ` · ${esc(l.state)}` : ""}</p>
      <div class="near-stats">
        <div><span class="st-l">Level</span><span class="st-v fire-v">${l.elev == null ? "—" : Math.round(l.elev).toLocaleString()}<small>ft</small></span></div>
        ${l.pct != null ? `<div><span class="st-l">Flood pool used</span><span class="st-v fire-v${l.pct >= 2 ? " lake-over" : ""}">${l.pct < 10 ? l.pct.toFixed(1) : Math.round(l.pct)}<small>%</small></span></div>` : ""}
        ${l.overCurve != null ? `<div><span class="st-l">${l.overCurve >= 0 ? "Above guide curve" : "Below guide curve"}</span><span class="st-v fire-v${l.overCurve >= 1 ? " lake-over" : ""}">${ft(Math.abs(l.overCurve))}<small>ft</small></span></div>` : ""}
        <div><span class="st-l">Releasing</span><span class="st-v fire-v">${l.outflow == null ? "—" : Math.round(l.outflow).toLocaleString()}<small>cfs</small></span></div>
      </div>
      <p class="near-note" style="margin-top:12px">${l.flag
        ? "This lake is holding floodwater. Dam operators may release water downstream, raising the river below. Follow the Army Corps and the National Weather Service."
        : l.pct != null || l.overCurve != null
          ? "The Corps' readings don't show this lake holding floodwater right now."
          : "This lake doesn't report a flood-pool or guide-curve reading, so StormFront can't tell whether it's holding floodwater. Its level and release are shown as reported."}</p>
      <p class="sheet-small"><span>${esc(`Reading from ${when(l.time)}`)}</span>${l.stale ? ` <span>(more than 2 days old)</span>` : ""}</p>
      <p class="sheet-small">The guide curve is the level the Corps aims to hold this time of year. From the U.S. Army Corps of Engineers: <a href="${a2wUrl()}" target="_blank" rel="noopener">Access to Water</a></p>`;
    openSheet("lake", l.name);
  }
  card.addEventListener("click", (e) => {
    const b = e.target.closest("[data-lake]");
    if (b) { const l = lakes[+b.dataset.lake]; map.flyTo({ center: l.at, zoom: Math.max(map.getZoom(), 9) }); openLake(+b.dataset.lake); }
  });

  load();
  setInterval(() => on && !document.hidden && load(), TTL);

  return {
    layerIds: ["lakes-over", "lakes-dot", "lakes-label"],
    onToggle(v) { on = v; card.hidden = !v; if (v) render(); },
    openLake,
  };
}
