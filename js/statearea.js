// The picked state's outline (Phase 19): what "only your state" means everywhere in the app.
//   inArea([lng, lat])  inside the state, or within STATE.bufferMiles (~25 mi) of its border
//   geomInArea(geom)    any part of a point/line/polygon geometry is in that area
//   addStateMask(map)   a soft dark veil over everything outside the state plus a crisp state line,
//                       so national rasters (radar, SPC outlines, rain totals) read as background
//                       outside the border while the map can still pan out to follow a hurricane.
// Before the outline loads (data/states/<abbr>.json, generated from Census boundaries), the tests
// fall back to the state's padded bounding box, which only ever lets a little too much through.
import { STATE } from "./config.js";

let outline = null; // GeoJSON MultiPolygon coordinates
let rings = [];     // flat list of outer + inner rings, for distance checks
export const outlineReady = fetch(`./data/states/${STATE.abbr.toLowerCase()}.json`)
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then((f) => {
    outline = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    rings = outline.flat();
    return f;
  })
  .catch(() => null);

const [BW, BS, BE, BN] = STATE.bufferBounds;
const inBox = ([x, y]) => x >= BW && x <= BE && y >= BS && y <= BN;
// Alaska's outline uses longitudes west of -180 for the far Aleutians; compare in the same frame.
const norm = ([x, y]) => (STATE.abbr === "AK" && x > 0 ? [x - 360, y] : [x, y]);

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPoly = (pt, poly) => inRing(pt, poly[0]) && !poly.slice(1).some((h) => inRing(pt, h));
export const inState = (pt) => (outline ? outline.some((poly) => inPoly(norm(pt), poly)) : inBox(norm(pt)));

// Miles from a point to the nearest border segment (equirectangular; fine at ~25 mi scale).
function milesToBorder([x, y]) {
  const kx = 69.17 * Math.cos((y * Math.PI) / 180), ky = 69.17;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - x) * kx, ay = (ring[i - 1][1] - y) * ky;
      const bx = (ring[i][0] - x) * kx, by = (ring[i][1] - y) * ky;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) best = d;
    }
  }
  return best;
}

export function inArea(pt) {
  const p = norm(pt);
  if (!inBox(p)) return false;
  if (!outline) return true;
  return inState(p) || milesToBorder(p) <= STATE.bufferMiles;
}

const coordsOf = (g) => {
  if (!g) return [];
  if (g.type === "Point") return [g.coordinates];
  if (g.type === "GeometryCollection") return g.geometries.flatMap(coordsOf);
  const out = [];
  const walk = (c) => (typeof c[0] === "number" ? out.push(c) : c.forEach(walk));
  walk(g.coordinates);
  return out;
};
// A polygon can cover the state without any vertex near it (a huge watch area): also check
// whether the state's own center falls inside the geometry.
export function geomInArea(g) {
  const pts = coordsOf(g);
  if (pts.some(inArea)) return true;
  if (g?.type !== "Polygon" && g?.type !== "MultiPolygon") return false;
  const c = STATE.view.center;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.some((poly) => inPoly(c, poly));
}

// "Nearby states" on: the veil goes almost clear so neighbors' storms read at full strength.
export function setMaskStrength(map, beyond) {
  if (map.getLayer("state-mask")) map.setPaintProperty("state-mask", "fill-opacity", beyond ? 0.12 : 0.5);
}

export function addStateMask(map) {
  map.addSource("state-mask", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addSource("state-line", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  // Top of the stack: outside the state, labels and data dim along with the basemap.
  map.addLayer({ id: "state-mask", type: "fill", source: "state-mask", paint: { "fill-color": "#070c12", "fill-opacity": 0.5 } });
  map.addLayer({ id: "state-line", type: "line", source: "state-line",
    paint: { "line-color": "#c9d6e2", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1, 9, 1.8], "line-opacity": 0.55 } });
  outlineReady.then((f) => {
    if (!f) return;
    // The veil is exactly one world wide: MapLibre's tiler wraps anything past ±180° back onto the map
    // as a copy without the holes, which would cover the state again. Alaska's Aleutians run past
    // -180°, so its world starts a little further west.
    const west = Math.min(-180, Math.floor(Math.min(...rings.map((r) => Math.min(...r.map((p) => p[0]))))) - 1);
    const world = [[west, -85], [west + 360, -85], [west + 360, 85], [west, 85], [west, -85]];
    // One polygon: the world with every piece of the state cut out as a hole. MapLibre only treats a
    // ring as a hole when it winds the opposite way to the outer ring, so force that.
    const area = (r) => r.reduce((a, [x1, y1], i) => { const [x2, y2] = r[(i + 1) % r.length]; return a + (x1 * y2 - x2 * y1); }, 0);
    const worldSign = Math.sign(area(world));
    const holes = outline.map((poly) => (Math.sign(area(poly[0])) === worldSign ? poly[0].slice().reverse() : poly[0]));
    map.getSource("state-mask")?.setData({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [world, ...holes] } });
    map.getSource("state-line")?.setData(f);
  });
  return ["state-mask", "state-line"];
}
