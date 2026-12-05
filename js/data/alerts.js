// NWS active alerts for the metro, as GeoJSON for the map.
// Storm-based warnings (tornado, flash flood, severe t-storm) come with their own polygon.
// County- or zone-based alerts (flood watch, freeze, winter storm) have no polygon, so we
// fetch the county/zone outline from the NWS zones API and cache it for the session.

import { fetchJSON } from "./fetch.js";
import { loadCounties, loadStateCounties } from "./counties.js";
import { geomInArea, inState, outlineReady } from "../statearea.js";
import { STATES } from "../states.js";

const NWS = "https://api.weather.gov";

// Severity ranking + colors, following NWS map colors where they're well known.
// Higher rank draws on top and wins the banner color.
const STYLE = [
  { match: /tornado emergency|flash flood emergency/i, color: "#ff2fa8", rank: 100 },
  { match: /^tsunami warning/i, color: "#fd6347", rank: 95 },
  { match: /^tornado warning/i, color: "#ff2b2b", rank: 90 },
  { match: /^flash flood warning/i, color: "#e0352b", rank: 85 },
  { match: /^severe thunderstorm warning/i, color: "#ffa500", rank: 80 },
  { match: /^ice storm warning/i, color: "#b34dff", rank: 75 },
  { match: /^winter storm warning|^blizzard warning/i, color: "#ff69b4", rank: 74 },
  { match: /^flood warning/i, color: "#22c55e", rank: 70 },
  { match: /^tsunami advisory/i, color: "#d2691e", rank: 65 },
  { match: /^extreme cold warning|^hard freeze warning|^freeze warning/i, color: "#6a5acd", rank: 60 },
  { match: /^tornado watch/i, color: "#ffe14d", rank: 55 },
  { match: /^tsunami watch/i, color: "#ff00ff", rank: 54 },
  { match: /^severe thunderstorm watch/i, color: "#db7093", rank: 50 },
  { match: /^flood watch|^flash flood watch/i, color: "#2e8b57", rank: 45 },
  { match: /watch$/i, color: "#7d8fa3", rank: 30 },
  { match: /advisory$/i, color: "#6b7f94", rank: 20 },
  { match: /./, color: "#5a6b7d", rank: 10 },
];
export function alertStyle(event) {
  return STYLE.find((s) => s.match.test(event || "")) || STYLE[STYLE.length - 1];
}

// What a Watch/Warning/Advisory/etc. actually means, generalized across every hazard (tornado,
// flood, winter storm, heat, you name it) rather than hardcoded per hazard — NWS uses the same
// handful of alert "kinds" for all of them, so one small lookup on the last word of the event name
// covers every alert this app will ever show.
const KIND_INFO = {
  Warning: "This is happening, about to happen, or very likely — take action now.",
  Watch: "Conditions are coming together for this to happen. It hasn't yet — stay alert and be ready to act.",
  Advisory: "Expected to cause inconvenience and could be hazardous if you're not careful — less serious than a warning.",
  Emergency: "The most serious level: a severe, life-threatening situation already happening — take action immediately.",
  Statement: "An update on an alert already in effect, not a new hazard by itself.",
  Outlook: "An early heads-up that conditions may turn favorable for this later — not yet a watch or a warning.",
};
export function explainKind(event) {
  const m = /\b(Warning|Watch|Advisory|Emergency|Statement|Outlook)\s*$/i.exec(event || "");
  if (!m) return null;
  const kind = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  return KIND_INFO[kind] ? { kind, text: KIND_INFO[kind] } : null;
}

// Storm-based warnings carry a free-text "TIME...MOT...LOC <HHMM>Z <DDD>DEG <SS>KT <lat*100> <lon*100>"
// line in their description (not a structured field). <DDD> is the compass heading the storm is
// COMING FROM, same convention as wind direction, so the arrow drawn on the map points the
// opposite way (+180) to show where the storm is actually headed.
function parseMotion(desc) {
  const m = /TIME\.\.\.MOT\.\.\.LOC\s+\d{3,4}Z\s+(\d{1,3})DEG\s+(\d{1,3})KT\s+(\d{3,4})\s+(\d{3,5})/.exec(desc || "");
  if (!m) return null;
  const from = Number(m[1]), kt = Number(m[2]), lat = Number(m[3]) / 100, lon = -(Number(m[4]) / 100);
  if (![from, kt, lat, lon].every(Number.isFinite)) return null;
  return { deg: (from + 180) % 360, kt, at: [lon, lat] };
}

const zoneCache = new Map(); // zone URL -> geometry | null

async function zoneGeometry(url) {
  if (zoneCache.has(url)) return zoneCache.get(url);
  try {
    const z = await fetchJSON(url, { timeout: 12000 });
    zoneCache.set(url, z.geometry || null);
  } catch (_) {
    zoneCache.set(url, null); // don't hammer a failing zone
  }
  return zoneCache.get(url);
}

function bboxOfGeometry(g) {
  let w = 180, s = 90, e = -180, n = -90;
  const walk = (c) => {
    if (typeof c[0] === "number") {
      w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]);
    } else c.forEach(walk);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => walk(x.coordinates));
  else walk(g.coordinates);
  return [w, s, e, n];
}
const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// Storms don't stop at state lines (Phase 19). Besides the picked state's own alerts, this keeps:
//   "near"      another state's storm-based warning (tornado, severe t-storm, flash flood…) within
//               ~25 mi of the border
//   "incoming"  another state's storm-based warning whose storm, at the speed and heading NWS gives
//               in its TIME...MOT...LOC line, could cross into this state within LOOKAHEAD_MIN
//   "watch"     the other states' parts of a tornado or severe thunderstorm watch that also covers
//               this state — SPC numbers each watch once nationally (VTEC TO.A.0123), and every
//               state's NWS office reissues it under that number
//   "beyond"    with "Show beyond <state>" on: everything else active in the states around it
// Neighbor zone-based alerts outside those cases are left out: if one covers this state too, NWS
// lists it under this state's own zones as well.
const LOOKAHEAD_MIN = 60;
const REACH_DEG = 1.3; // ~80 mi: far enough that a 60-kt storm an hour out is still in a listed state
const ugcState = (p) => (p.geocode?.UGC?.[0] || "").slice(0, 2);
const watchKey = (p) => {
  const m = /\.(TO|SV)\.A\.(\d{4})\./.exec(p.parameters?.VTEC?.[0] || "");
  return m ? `${m[1]}.A.${m[2]}` : null;
};
export function reachStates(metro) {
  const [w, s, e, n] = metro.bounds;
  return STATES.filter((st) => st.abbr !== metro.stateAbbr && st.bounds[0] - REACH_DEG <= e && st.bounds[2] + REACH_DEG >= w
    && st.bounds[1] - REACH_DEG <= n && st.bounds[3] + REACH_DEG >= s).map((st) => st.abbr);
}
// Slide the warning polygon along the storm's motion in 5-minute steps; the first step where any
// corner is inside the state is the ETA. Returns { eta, box } (box = the swept area's bounds) or null.
function sweep(geom, mot) {
  const pts = geom.type === "Polygon" ? geom.coordinates.flat() : geom.type === "MultiPolygon" ? geom.coordinates.flat(2) : [];
  const brg = (mot.deg * Math.PI) / 180, mph = mot.kt * 1.15078;
  let eta = null, box = bboxOfGeometry(geom);
  for (let t = 5; t <= LOOKAHEAD_MIN; t += 5) {
    const d = (mph * t) / 60;
    const moved = pts.map(([x, y]) => [x + (d * Math.sin(brg)) / (69.17 * Math.cos((y * Math.PI) / 180)), y + (d * Math.cos(brg)) / 69.17]);
    for (const [x, y] of moved) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    if (eta == null && moved.some(inState)) eta = t;
  }
  return eta == null ? null : { eta, box };
}

export async function loadAlerts(metro, { beyond = false } = {}) {
  const areas = [metro.nwsAlertArea, ...reachStates(metro)].join(",");
  const [data, counties] = await Promise.all([
    fetchJSON(`${NWS}/alerts/active?area=${areas}`, { timeout: 15000 }),
    loadCounties(metro).catch(() => []),
    outlineReady,
  ]);
  const own = (p) => (p.geocode?.UGC || []).some((c) => c.startsWith(metro.nwsAlertArea));
  // Zone-based alerts (watches, winter, heat, flood watches) carry county FIPS codes ("SAME"
  // codes like 048113); we draw them with the county outline instead of fetching each zone.
  const byFips = new Map(counties.map((c) => [`0${c.geoid}`, c.geometry]));
  const ownWatches = new Set((data.features || []).filter((f) => own(f.properties || {})).map((f) => watchKey(f.properties)).filter(Boolean));
  // Other states' county outlines, loaded only when one of their zone-based alerts is being shown.
  const countyGeom = async (code) => {
    if (byFips.has(code)) return byFips.get(code);
    const fips = code.slice(1, 3);
    for (const c of await loadStateCounties(fips)) byFips.set(`0${c.geoid}`, c.geometry);
    return byFips.get(code) || null;
  };
  const out = [];
  const reachBoxes = {};

  for (const f of data.features || []) {
    const p = f.properties || {};
    if (p.status && p.status !== "Actual") continue;          // skip tests/exercises
    if (p.messageType === "Cancel") continue;

    let geometries = [];
    const mine = own(p);
    let scope = mine ? "own" : null, eta = null, reachBox = null;
    const mot = f.geometry ? parseMotion(p.description) : null;
    if (!scope && f.geometry && geomInArea(f.geometry)) scope = "near";
    if (!scope && f.geometry && mot) {
      const sw = sweep(f.geometry, mot);
      if (sw) { scope = "incoming"; eta = sw.eta; reachBox = sw.box; }
    }
    if (!scope && watchKey(p) && ownWatches.has(watchKey(p))) scope = "watch";
    if (!scope && beyond) scope = "beyond";
    if (!scope) continue;
    if (f.geometry) {
      if (!overlaps(bboxOfGeometry(f.geometry), metro.maxBounds)) continue;
      geometries = [f.geometry];
    } else {
      const same = p.geocode?.SAME || [];
      geometries = scope === "own" ? same.map((code) => byFips.get(code)).filter(Boolean)
        : (await Promise.all(same.map(countyGeom))).filter(Boolean);
      if (!geometries.length) {
        // No county codes we know (marine zones, or the county list didn't load): fall back to
        // the NWS zone outlines, a few at most.
        const zones = (p.affectedZones || []).slice(0, 12);
        const geoms = await Promise.all(zones.map(zoneGeometry));
        geometries = geoms.filter((g) => g && overlaps(bboxOfGeometry(g), metro.maxBounds));
      }
      if (!geometries.length) continue;
    }

    const st = alertStyle(p.event);
    const props = {
      id: p.id,
      event: p.event,
      headline: p.headline || p.event,
      severity: p.severity,
      urgency: p.urgency,
      areaDesc: p.areaDesc,
      sent: p.sent,
      onset: p.onset || p.effective,
      expires: p.ends || p.expires,
      description: p.description || "",
      instruction: p.instruction || "",
      sender: p.senderName,
      color: st.color,
      rank: st.rank,
      storm: !!f.geometry, // true = storm-based polygon
      scope,               // own | near | incoming | watch | beyond (see above)
      fromState: ugcState(p),
      ...(eta != null ? { etaMin: eta } : {}),
    };
    // Kept beside the features, not on them: MapLibre tiles GeoJSON properties as plain values.
    if (reachBox) reachBoxes[p.id] = reachBox;
    for (const g of geometries) out.push({ type: "Feature", geometry: g, properties: props });

    // Storm motion arrow: a separate point feature in the same source, independent of the
    // warning polygon's shape, so the arrow sits where the storm itself was actually reported.
    if (f.geometry) {
      if (mot) out.push({
        type: "Feature", geometry: { type: "Point", coordinates: mot.at },
        properties: { id: p.id, motionDeg: mot.deg, motionKt: mot.kt, color: st.color, rank: st.rank },
      });
    }
  }

  // Lower rank first so higher-rank polygons draw on top.
  out.sort((a, b) => a.properties.rank - b.properties.rank);
  return { type: "FeatureCollection", features: out, reachBoxes };
}

// One entry per alert (polygons for multi-zone alerts collapsed), highest rank first.
export function uniqueAlerts(fc) {
  const seen = new Map();
  for (const f of fc.features) if (!seen.has(f.properties.id)) seen.set(f.properties.id, f.properties);
  return [...seen.values()].sort((a, b) => b.rank - a.rank);
}

// Alerts issued in the last `hours` for the metro, newest first (for the "What's happened" feed).
// Lighter than loadAlerts: no zone outlines; a zone alert counts if it names one of our counties.
export async function loadRecentAlerts(metro, hours = 24) {
  const start = new Date(Date.now() - hours * 3600e3).toISOString().replace(/\.\d+Z$/, "Z");
  const data = await fetchJSON(`${NWS}/alerts?area=${metro.nwsAlertArea}&start=${start}&limit=500`, { timeout: 15000 });
  const names = metro.counties;
  const countyRe = names.length ? new RegExp(`\\b(${names.join("|")})\\b`, "i") : /$^/;
  const out = [];
  for (const f of data.features || []) {
    const p = f.properties || {};
    if (p.status && p.status !== "Actual") continue;
    const inMetro = f.geometry ? overlaps(bboxOfGeometry(f.geometry), metro.maxBounds) && countyRe.test(p.areaDesc || "") : countyRe.test(p.areaDesc || "");
    if (!inMetro) continue;
    const st = alertStyle(p.event);
    out.push({
      id: p.id, event: p.event, headline: p.headline || p.event, areaDesc: p.areaDesc,
      sent: p.sent, expires: p.ends || p.expires, messageType: p.messageType,
      description: p.description || "", color: st.color, rank: st.rank,
    });
  }
  return out.sort((a, b) => Date.parse(b.sent) - Date.parse(a.sent));
}
