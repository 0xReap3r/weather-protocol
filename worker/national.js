// Any-state sources (Phase 19), same caching as geo.js:
//   GET /api/geo/geocode?state=TX&q=   street address -> point, U.S. Census Bureau geocoder, matches in that
//                                      state only (edge cache 1 day, never stored in D1)
//   GET /api/geo/shelters?state=TX     FEMA ESF#6 Shelter System "Open Shelters" in that state (10 min).
//                                      Empty most days — it only fills while a shelter is activated.
// /api/tx/geocode and /api/tx/shelters (texas.js) stay as Texas aliases for pages still running
// the pre-Phase-19 script.
import { cached } from "./geo.js";
import { stateByAbbr } from "../js/states.js";

const UA = "StormFront/1.0 (public severe-weather map; https://weather-protocol.protocolxv-dev.workers.dev)";
const n = (v, d = 2) => {
  const x = typeof v === "string" ? Number(v) : v;
  return Number.isFinite(x) && x > -900 ? Number(x.toFixed(d)) : null;
};

async function geocode(q, st) {
  const re = new RegExp(`\\b(${st.abbr}|${st.name})\\b`, "i");
  const addr = re.test(q) ? q : `${q}, ${st.abbr}`;
  const r = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(addr)}&benchmark=Public_AR_Current&format=json`, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`Census geocoder ${r.status}`);
  const j = await r.json();
  // Rows: [label, lng, lat]; the picked state only
  return {
    matches: (j.result?.addressMatches || []).filter((m) => m.addressComponents?.state === st.abbr).slice(0, 5)
      .map((m) => [m.matchedAddress, n(m.coordinates.x, 5), n(m.coordinates.y, 5)]),
  };
}

async function shelters(st) {
  const fields = "shelter_name,address_1,city,county_parish,evacuation_capacity,org_organization_name,pet_accommodations_desc,shelter_open_date,latitude,longitude";
  const q = `https://gis.fema.gov/arcgis/rest/services/NSS/FEMA_NSS/FeatureServer/0/query?where=${encodeURIComponent(`state='${st.abbr}'`)}&outFields=${fields}&returnGeometry=false&f=json`;
  const r = await fetch(q, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`FEMA NSS ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error("FEMA NSS service error");
  const feats = j.features || [];
  // Rows: [name, address, city, county, lng, lat, evacCap, org, petsDesc, openedDate]
  return {
    at: new Date().toISOString(),
    open: feats.filter((f) => Number.isFinite(f.attributes?.longitude) && Number.isFinite(f.attributes?.latitude)).map(({ attributes: a }) => [
      a.shelter_name, a.address_1, a.city, a.county_parish, n(a.longitude, 4), n(a.latitude, 4),
      a.evacuation_capacity ?? null, a.org_organization_name || null, a.pet_accommodations_desc || null,
      a.shelter_open_date ? new Date(a.shelter_open_date).toISOString() : null,
    ]),
  };
}

export async function geocodeRoute(req, ctx, json, abbr, q) {
  const st = stateByAbbr(abbr);
  if (!st) return json({ error: "Unknown state" }, 400);
  q = (q || "").trim().slice(0, 120);
  if (q.length < 5) return json({ matches: [] });
  // Edge cache only (no D1 copy): addresses people look up aren't kept on our side.
  const cache = caches.default;
  const ck = new Request(new URL(`/__cache/geo/${st.abbr}/${encodeURIComponent(q.toLowerCase())}`, req.url).toString());
  const hit = await cache.match(ck);
  if (hit) return hit;
  try {
    const res = json(await geocode(q, st), 200, { "Cache-Control": "public, max-age=86400" });
    ctx.waitUntil(cache.put(ck, res.clone()));
    return res;
  } catch (_) { return json({ error: "Address search is unavailable right now." }, 502); }
}

export async function sheltersRoute(req, env, ctx, json, abbr) {
  const st = stateByAbbr(abbr);
  if (!st) return json({ error: "Unknown state" }, 400);
  // Texas keeps its old cache key so the D1 fallback copy carries over.
  const key = st.abbr === "TX" ? "tx-shelters" : `shelters-${st.abbr}`;
  return (await cached(env, ctx, req, key, 600, () => shelters(st))) || json({ error: "Shelter status is unavailable right now." }, 502);
}

// FEMA National Flood Hazard Layer through the Worker (Dec 4). FEMA's server allows browser calls
// normally, but when it throttles (fast map panning sends a burst of lookups) its refusals carry no
// CORS header, so the page saw "blocked" instead of a clean error. Both routes are cached at the
// edge for a week — flood maps change rarely — so repeat views never reach FEMA. No D1 copy: these
// are lookups of places people look at, kept no longer than the edge cache.
//   GET /api/geo/floodzone?lat=&lng=     { zone: {FLD_ZONE, ZONE_SUBTY, SFHA_TF} | null }
//   GET /api/geo/floodzones.png?bbox=    a 256 px map tile of FEMA's zones (Web Mercator bbox)
const NFHL = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer";
const WEEK = "public, max-age=604800";

async function edge(req, ctx, key, make) {
  const cache = caches.default;
  const ck = new Request(new URL(`/__cache/nfhl/${key}`, req.url).toString());
  const hit = await cache.match(ck);
  if (hit) return hit;
  const res = await make();
  if (res.ok) ctx.waitUntil(cache.put(ck, res.clone()));
  return res;
}

export async function floodZoneRoute(req, ctx, json, url) {
  const lat = Number(url.searchParams.get("lat")), lng = Number(url.searchParams.get("lng"));
  if (!(lat > 17 && lat < 72 && lng >= -180 && lng < -64)) return json({ error: "Outside the area FEMA maps" }, 400);
  const la = lat.toFixed(4), ln = lng.toFixed(4);
  return edge(req, ctx, `zone/${la},${ln}`, async () => {
    try {
      const q = `${NFHL}/28/query?geometry=${ln},${la}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects` +
        `&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF&returnGeometry=false&f=json`;
      const r = await fetch(q, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (j.error) throw new Error("NFHL error");
      const a = j.features?.[0]?.attributes || null;
      return json({ zone: a && { FLD_ZONE: a.FLD_ZONE, ZONE_SUBTY: a.ZONE_SUBTY, SFHA_TF: a.SFHA_TF } }, 200, { "Cache-Control": WEEK });
    } catch (_) {
      return json({ error: "FEMA's flood map isn't responding right now." }, 502, { "Cache-Control": "no-store" });
    }
  });
}

export async function floodZoneTileRoute(req, ctx, cors, url) {
  const bbox = (url.searchParams.get("bbox") || "").split(",").map(Number);
  if (bbox.length !== 4 || !bbox.every(Number.isFinite)) return new Response("bad bbox", { status: 400, headers: cors });
  const b = bbox.map((v) => v.toFixed(2)).join(",");
  return edge(req, ctx, `tile/${b}`, async () => {
    try {
      const r = await fetch(`${NFHL}/export?bbox=${b}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:28&f=image`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
      if (!r.ok || !/image/.test(r.headers.get("content-type") || "")) throw new Error(String(r.status));
      return new Response(r.body, { headers: { ...cors, "Content-Type": "image/png", "Cache-Control": WEEK } });
    } catch (_) {
      return new Response("unavailable", { status: 502, headers: { ...cors, "Cache-Control": "no-store" } });
    }
  });
}

// Army Corps of Engineers reservoirs, every state (Dec 4; Texas keeps its TWDB lakes): the Corps
// Water Management System via the Internet of Water's Access2Water proxy (one request lists all
// ~540 Corps projects with their latest readings). Trimmed and cached an hour, D1 fallback.
//   GET /api/geo/corps-lakes   { at, lakes: [[name, state, lng, lat, office, slug, elevFt, guideCurveFt,
//                                 pctFloodPool, outflowCfs, readingTime], …] }
// Only "Percent Flood Pool" and elevation vs. the "Elevation Rule Curve" (guide curve) say a lake is
// holding floodwater; the feed's "Flood Storage" can't be read that way (Jennings Randolph reports
// 80,000 ac-ft of it at 0% of flood pool), so it isn't passed along.
const A2W = "https://api.wwdh.internetofwater.app/collections/usace-edr/locations?f=json&limit=1000";
async function corpsLakes() {
  const r = await fetch(A2W, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`Access2Water ${r.status}`);
  const j = await r.json();
  const lakes = [];
  for (const f of j.features || []) {
    const p = f.properties || {};
    const [lng, lat] = f.geometry?.coordinates || [];
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const ts = (label, unit) => (p.timeseries || []).find((t) => t.label === label && (!unit || t.unit === unit));
    const elev = ts("Elevation", "ft"), rule = ts("Elevation Rule Curve", "ft"), pct = ts("Percent Flood Pool", "%"), out = ts("Outflow", "cfs");
    if (!elev && !pct && !out) continue; // nothing current to show
    const time = [elev, pct, out].map((t) => t?.latest_time).filter(Boolean).sort().pop() || null;
    lakes.push([p.public_name || p.name, p.state || null, n(lng, 4), n(lat, 4), p.provider || null, p.slug || null,
      n(elev?.latest_value), n(rule?.latest_value), n(pct?.latest_value), n(out?.latest_value, 0), time]);
  }
  return { at: new Date().toISOString(), lakes };
}
export async function corpsLakesRoute(req, env, ctx, json) {
  return (await cached(env, ctx, req, "corps-lakes", 3600, corpsLakes)) || json({ error: "Army Corps lake levels are unavailable right now." }, 502);
}
