// Rough downwind projection for an "Unusual activity" incident: not a real dispersion model (no
// release-rate physics, no atmospheric stability class) — just a wind-driven wedge that shows
// roughly which way and how far airborne contamination could be carried, widening with distance
// the way a real plume does. Always labeled as an approximation; never a boundary to plan around.
// Wind direction from Open-Meteo/NWS is the compass heading the wind blows FROM; a release travels
// the opposite way (+180), same convention js/data/alerts.js already uses for storm motion.

const EARTH_MI = 3958.8;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

// Spherical destination point: start [lng,lat], true bearing in degrees, distance in miles.
function destinationPoint([lng, lat], bearingDeg, distanceMi) {
  const br = toRad(bearingDeg), d = distanceMi / EARTH_MI;
  const lat1 = toRad(lat), lon1 = toRad(lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [toDeg(lon2), toDeg(lat2)];
}

// A pie-slice from `center` pointing toward `bearingDeg`, +/- halfAngleDeg wide, out to radiusMi.
function sectorPolygon(center, bearingDeg, halfAngleDeg, radiusMi, steps = 20) {
  const ring = [center];
  for (let i = 0; i <= steps; i++) {
    const a = bearingDeg - halfAngleDeg + (2 * halfAngleDeg * i) / steps;
    ring.push(destinationPoint(center, a, radiusMi));
  }
  ring.push(center);
  return [ring];
}

export const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const compassLabel = (bearingDeg) => COMPASS[Math.round(((bearingDeg % 360) + 360) % 360 / 22.5) % 16];

// Two bands (near/far), each a widening wedge, so the shape reads like a real plume growing more
// uncertain with distance rather than a single hard-edged cone. Distance is capped so a very windy
// day doesn't draw a wedge across half the state.
const MAX_MI = 60;
export function buildPlume(incident, wind) {
  if (wind?.speedMph == null || wind?.dirDeg == null) return null;
  const toward = (wind.dirDeg + 180) % 360; // direction the release actually travels
  const center = [incident.lng, incident.lat];
  const mph = Math.max(wind.speedMph, 3); // a near-calm wind still carries dust/gas slowly, not zero
  const near = Math.min(mph * 1, MAX_MI);
  const far = Math.min(mph * 3, MAX_MI);
  const features = [
    { type: "Feature", properties: { band: "far", hours: 3, miles: Math.round(far) },
      geometry: { type: "Polygon", coordinates: sectorPolygon(center, toward, 30, far) } },
    { type: "Feature", properties: { band: "near", hours: 1, miles: Math.round(near) },
      geometry: { type: "Polygon", coordinates: sectorPolygon(center, toward, 20, near) } },
  ];
  return {
    fc: { type: "FeatureCollection", features },
    towardDeg: toward,
    towardLabel: compassLabel(toward),
    speedMph: Math.round(wind.speedMph),
    gustMph: wind.gustMph != null ? Math.round(wind.gustMph) : null,
    nearMi: Math.round(near),
    farMi: Math.round(far),
    observedAt: wind.observedAt,
  };
}
