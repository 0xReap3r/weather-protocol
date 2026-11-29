// Wind at a point, for the "Unusual activity" plume projection: current speed/direction plus the
// next few hours, from the same free Open-Meteo HRRR-backed forecast js/data/rain.js already uses
// for rain-now (non-commercial use; no key). Open-Meteo's wind_direction_10m is the compass heading
// the wind is blowing FROM (standard meteorological convention) — js/plume.js turns that into the
// heading a release would actually travel (+180), the same convention js/data/alerts.js already
// uses for the storm-motion arrow.
import { fetchJSON } from "./fetch.js";

const cache = new Map(); // "lat,lng" -> { at, data }
const TTL = 10 * 60 * 1000;

export async function loadWindAt([lng, lat]) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=wind_speed_10m,wind_direction_10m&forecast_hours=6&wind_speed_unit=mph&timezone=auto`;
  const j = await fetchJSON(url, { timeout: 10000 });

  const hourly = (j.hourly?.time || []).map((t, i) => ({
    t,
    speedMph: j.hourly.wind_speed_10m?.[i] ?? null,
    dirDeg: j.hourly.wind_direction_10m?.[i] ?? null,
  })).filter((h) => h.speedMph != null && h.dirDeg != null);

  const data = {
    speedMph: j.current?.wind_speed_10m ?? null,
    gustMph: j.current?.wind_gusts_10m ?? null,
    dirDeg: j.current?.wind_direction_10m ?? null, // FROM-direction
    observedAt: j.current?.time || null,
    hourly, // next up-to-6 hours, same FROM-direction convention
  };
  cache.set(key, { at: Date.now(), data });
  return data;
}
