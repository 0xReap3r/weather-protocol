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
