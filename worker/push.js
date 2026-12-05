// Push alerts for saved places (Phase 7). Free-tier friendly:
//   - Subscriptions live in Cloudflare D1 (binding DB), created on first use.
//   - Every minute (cron) we check NWS for NEW storm-based warnings and match them to saved places.
//   - Pushes carry no payload (no encryption needed): the service worker wakes up and fetches its
//     waiting messages from /api/push/inbox. VAPID private key is a Worker secret, never in the repo.
// Saved places are stored rounded to ~100 m, with their county name for zone-based alerts.

import { recordHealth } from "./health.js";

const NWS = "https://api.weather.gov/alerts/active";
const UA = "StormFront/1.0 (public severe-weather map; https://weather-protocol.protocolxv-dev.workers.dev)";
const MAX_PUSHES_PER_RUN = 33;   // free plan allows 50 subrequests per invocation (NWS + up to 2 rain-forecast calls + pushes)
const MAX_PLACES = 10;

// Alert kinds people can choose, and the NWS events in each.
export const KINDS = {
  tornado: ["Tornado Warning", "Tornado Emergency", "Extreme Wind Warning"],
  flood: ["Flash Flood Warning", "Flash Flood Emergency", "Flood Warning"],
  severe: ["Severe Thunderstorm Warning"],
  winter: ["Winter Storm Warning", "Ice Storm Warning", "Blizzard Warning", "Extreme Cold Warning", "Hard Freeze Warning"],
  rain: [], // not an NWS warning: our own heavy-rain-coming check below (checkRain)
};
const ALL_EVENTS = [...new Set(Object.values(KINDS).flat())];
// Spanish push text (NWS's own Spanish event names) for subscribers who use the app in Spanish.
const EV_ES = {
  "Tornado Warning": "Aviso de Tornado", "Tornado Emergency": "Emergencia de Tornado", "Extreme Wind Warning": "Aviso de Vientos Extremos",
  "Flash Flood Warning": "Aviso de Inundación Repentina", "Flash Flood Emergency": "Emergencia de Inundación Repentina", "Flood Warning": "Aviso de Inundación",
  "Severe Thunderstorm Warning": "Aviso de Tormenta Eléctrica Severa", "Winter Storm Warning": "Aviso de Tormenta Invernal", "Ice Storm Warning": "Aviso de Tormenta de Hielo",
  "Blizzard Warning": "Aviso de Ventisca", "Extreme Cold Warning": "Aviso de Frío Extremo", "Hard Freeze Warning": "Aviso de Congelación Severa",
};
function pushText(lang, p, names, until, covers) {
  if (lang === "es") {
    const ev = EV_ES[p.event] || p.event;
    const what = p.event.startsWith("Tornado") ? "Refúgiese ahora." : p.event.startsWith("Flash Flood") ? "Suba a un lugar alto. Nunca maneje hacia el agua." : "Vea el mapa para más detalles.";
    return [`${ev}: ${names}`, `${covers ? "Cubre" : "Emitido para el condado de"} ${names}${until ? ` hasta las ${until}` : ""}. ${what}`];
  }
  const what = p.event.startsWith("Tornado") ? "Take shelter now." : p.event.startsWith("Flash Flood") ? "Move to higher ground. Never drive into water." : "Check the map for details.";
  return [`${p.event}: ${names}`, `${covers ? "Covers" : "Issued for the county of"} ${names}${until ? ` until ${until}` : ""}. ${what}`];
}
const kindOf = (event) => Object.keys(KINDS).find((k) => KINDS[k].includes(event));

/* ---------- Schema (created on first use) ---------- */
let schemaReady = false;
async function schema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS subs (
      id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, places TEXT NOT NULL, kinds TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0, tests TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS seen (alert_id TEXT PRIMARY KEY, at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS inbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      url TEXT NOT NULL, tag TEXT, created INTEGER NOT NULL, pushed INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS inbox_sub ON inbox (sub_id, read)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS inbox_push ON inbox (pushed)`),
    // Heavy-rain alerts (Dec 5): one per place per RAIN_QUIET_MS, keyed by subscription + place.
    db.prepare(`CREATE TABLE IF NOT EXISTS rainseen (key TEXT PRIMARY KEY, at INTEGER NOT NULL)`),
  ]);
  // Added Oct 28 (Spanish): the language each device uses for its alert text.
  try { await db.prepare("ALTER TABLE subs ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'").run(); } catch (_) { /* already there */ }
  schemaReady = true;
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function idFor(endpoint) {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint))).slice(0, 32);
}

/* ---------- VAPID (RFC 8292) ---------- */
const jwtCache = new Map(); // audience -> { jwt, exp }
async function vapidHeader(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const hit = jwtCache.get(aud);
  const now = Math.floor(Date.now() / 1000);
  if (hit && hit.exp - now > 3600) return hit.header;
  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey("jwk", { ...jwk, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const exp = now + 12 * 3600;
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud, exp, sub: env.VAPID_SUBJECT || "https://weather-protocol.protocolxv-dev.workers.dev" })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const header = `vapid t=${unsigned}.${b64url(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
  jwtCache.set(aud, { header, exp });
  return header;
}

// Empty push: wakes the service worker, which fetches /api/push/inbox. Returns false if the
// subscription is gone (404/410) so we can delete it.
async function sendPush(env, endpoint) {
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: await vapidHeader(env, endpoint), TTL: "1800", Urgency: "high", "Content-Length": "0" },
  });
  if (r.status === 404 || r.status === 410) return "gone";
  return r.ok ? "ok" : `err ${r.status}`;
}

/* ---------- Geometry ---------- */
function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function contains(g, pt) {
  if (!g) return false;
  if (g.type === "Polygon") return inRing(pt, g.coordinates[0]) && !g.coordinates.slice(1).some((h) => inRing(pt, h));
  if (g.type === "MultiPolygon") return g.coordinates.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h)));
  return false;
}

/* ---------- API ---------- */
const clean = (places) =>
  (Array.isArray(places) ? places : []).slice(0, MAX_PLACES).map((p) => ({
    name: String(p.name || "Place").slice(0, 40),
    lat: Math.round(Number(p.at?.[1]) * 1000) / 1000,
    lng: Math.round(Number(p.at?.[0]) * 1000) / 1000,
    county: p.county ? String(p.county).slice(0, 40) : null,
    // Places saved before Phase 19 carry no state; every one of those is in Texas.
    state: /^[A-Z]{2}$/.test(String(p.state || "")) ? p.state : p.county ? "TX" : null,
  })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat > 18.5 && p.lat < 71.6 && p.lng >= -180 && p.lng < -66.5); // 50 states + DC

export async function handlePush(req, env, url, json) {
  if (!env.DB || !env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return json({ error: "Push alerts aren't set up on the server yet." }, 503);
  await schema(env.DB);
  const path = url.pathname.replace("/api/push", "");

  if (path === "/key" && req.method === "GET") return json({ key: env.VAPID_PUBLIC_KEY });

  if (req.method === "GET" && path === "/inbox") {
    const endpoint = url.searchParams.get("endpoint") || "";
    const id = await idFor(endpoint);
    const { results } = await env.DB.prepare("SELECT id, title, body, url, tag, created FROM inbox WHERE sub_id = ? AND read = 0 ORDER BY id DESC LIMIT 5").bind(id).all();
    if (results.length) await env.DB.prepare(`UPDATE inbox SET read = 1 WHERE sub_id = ? AND id <= ?`).bind(id, results[0].id).run();
    return json({ messages: results });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body;
  try { body = await req.json(); } catch (_) { return json({ error: "Bad request" }, 400); }
  const endpoint = body?.subscription?.endpoint || body?.endpoint;
  if (!endpoint || !/^https:\/\//.test(endpoint) || endpoint.length > 1000) return json({ error: "Bad subscription" }, 400);
  const id = await idFor(endpoint);
  const now = Date.now();

  if (path === "/subscribe") {
    const places = clean(body.places);
    const kinds = (Array.isArray(body.kinds) ? body.kinds : ["tornado", "flood", "rain"]).filter((k) => k in KINDS);
    const lang = body.lang === "es" ? "es" : "en";
    await env.DB.prepare(`INSERT INTO subs (id, endpoint, places, kinds, created, updated, lang) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET places = excluded.places, kinds = excluded.kinds, updated = excluded.updated, lang = excluded.lang, fails = 0`)
      .bind(id, endpoint, JSON.stringify(places), JSON.stringify(kinds), now, now, lang).run();
    return json({ ok: true, places: places.length, kinds });
  }
  if (path === "/unsubscribe") {
    await env.DB.batch([env.DB.prepare("DELETE FROM subs WHERE id = ?").bind(id), env.DB.prepare("DELETE FROM inbox WHERE sub_id = ?").bind(id)]);
    return json({ ok: true });
  }
  if (path === "/test") {
    const sub = await env.DB.prepare("SELECT tests, lang FROM subs WHERE id = ?").bind(id).first();
    if (!sub) return json({ error: "Turn on alerts first." }, 404);
    const recent = JSON.parse(sub.tests || "[]").filter((t) => now - t < 3600e3);
    if (recent.length >= 3) return json({ error: "That's 3 tests this hour. Try again later." }, 429);
    await env.DB.batch([
      env.DB.prepare("UPDATE subs SET tests = ? WHERE id = ?").bind(JSON.stringify([...recent, now]), id),
      env.DB.prepare("INSERT INTO inbox (sub_id, title, body, url, tag, created, pushed) VALUES (?, ?, ?, ?, ?, ?, 1)")
        .bind(id, ...(sub.lang === "es"
          ? ["Alerta de prueba de StormFront", "Las alertas funcionan. Le avisaremos cuando una alerta cubra uno de sus lugares."]
          : ["StormFront test alert", "Alerts are working. You'll hear from us when a warning covers one of your places."]), "/", "test", now),
    ]);
    const r = await sendPush(env, endpoint);
    return r === "ok" ? json({ ok: true }) : json({ error: `The push service said no (${r}).` }, 502);
  }
  return json({ error: "Not found" }, 404);
}

/* ---------- Cron: new warnings → inbox → pushes ---------- */
// Runs every minute. Records its own result on the Data status sheet, including any error.
export async function checkAlerts(env) {
  if (!env.DB) return;
  try {
    if (!env.VAPID_PRIVATE_KEY) throw new Error("VAPID_PRIVATE_KEY secret is missing");
    const n = await checkAlertsInner(env);
    await recordHealth(env, "Push alert checker", "Alerts for My places", true, n ? `${n} alert(s) sent last run` : null);
  } catch (e) {
    await recordHealth(env, "Push alert checker", "Alerts for My places", false, String(e?.message || e).slice(0, 120)).catch(() => {});
  }
}

// "2026-12-04T18:45:00-06:00" -> "6:45 PM" (en) / "6:45 p. m." (es), the clock time as NWS wrote it.
function localClock(iso, lang) {
  const m = /T(\d{2}):(\d{2})/.exec(iso || "");
  if (!m) return null;
  const h = Number(m[1]), h12 = h % 12 || 12;
  return lang === "es" ? `${h12}:${m[2]} ${h < 12 ? "a. m." : "p. m."}` : `${h12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/* ---------- Heavy rain coming (Dec 5) ---------- */
// Every 15 minutes, one Open-Meteo request (HRRR-based 15-minute rain forecast, the same model as the
// map's "Rain now" card) covers every place whose owner picked "Heavy rain": up to 100 points per call,
// nearby places share a ~1 km point. A place gets a message when 0.10 in or more of rain is forecast in
// one 15-minute slot within the next hour (about 0.4 in/hr, past the NWS "heavy rain" mark) and it isn't
// already raining that hard. At most one per place every 3 hours. A forecast, not a warning: worded so.
const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
const HEAVY_IN_15 = 0.1;
const RAIN_QUIET_MS = 3 * 3600e3;
const MAX_RAIN_POINTS = 200;
function rainText(lang, name, mins, amt) {
  const a = amt >= 0.995 ? amt.toFixed(1) : amt.toFixed(2);
  if (lang === "es") {
    return [`Lluvia fuerte pronto: ${name}`, `Se pronostica lluvia fuerte en ${name} ${mins <= 15 ? "en los próximos 15 minutos" : `en unos ${mins} minutos`} (hasta ${a} pulg. en 15 min). Es un pronóstico, no un aviso. Nunca maneje hacia el agua.`];
  }
  return [`Heavy rain soon: ${name}`, `Heavy rain is forecast at ${name} ${mins <= 15 ? "in the next 15 minutes" : `in about ${mins} minutes`} (up to ${a} in in 15 min). A forecast, not a warning. Never drive into water.`];
}
export async function checkRain(env, subs, now) {
  const want = subs.filter((s) => s.kinds.includes("rain") && s.places.length);
  if (!want.length) return [];
  const points = new Map(); // "lat,lng" (0.01°) -> [{ s, pl }]
  for (const s of want) for (const pl of s.places) {
    const k = `${pl.lat.toFixed(2)},${pl.lng.toFixed(2)}`;
    if (!points.has(k) && points.size >= MAX_RAIN_POINTS) continue;
    (points.get(k) || points.set(k, []).get(k)).push({ s, pl });
  }
  const keys = [...points.keys()];
  const stmts = [];
  const seenKeys = [];
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const q = new URLSearchParams({ latitude: chunk.map((k) => k.split(",")[0]).join(","), longitude: chunk.map((k) => k.split(",")[1]).join(","),
      minutely_15: "rain", forecast_minutely_15: "5", timezone: "GMT", precipitation_unit: "inch" });
    const r = await fetch(`${OPEN_METEO}?${q}`, { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
    let j = await r.json();
    if (!Array.isArray(j)) j = [j];
    chunk.forEach((k, n) => {
      const m = j[n]?.minutely_15;
      if (!m?.time?.length) return;
      const rain = m.rain || [];
      // Slot 0 is the 15 minutes ending at the current quarter hour (already falling); 1–4 are the next hour.
      if ((rain[0] ?? 0) >= HEAVY_IN_15) return;
      const at = rain.findIndex((v, idx) => idx >= 1 && idx <= 4 && v >= HEAVY_IN_15);
      if (at < 0) return;
      // Each slot's time is the END of its 15 minutes, so the rain can start up to 15 minutes earlier.
      const mins = Math.max(0, Math.round((Date.parse(`${m.time[at]}Z`) - 15 * 60e3 - now) / 300e3) * 5);
      const amt = Math.max(...rain.slice(1, 5));
      for (const { s, pl } of points.get(k)) {
        const key = `${s.id}|${pl.lat},${pl.lng}`;
        seenKeys.push(key);
        const [title, text] = rainText(s.lang, pl.name, mins, amt);
        stmts.push({ key, sql: env.DB.prepare("INSERT INTO inbox (sub_id, title, body, url, tag, created) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(s.id, title, text, `/#at=${pl.lat},${pl.lng}`, `rain-${pl.lat},${pl.lng}`, now) });
      }
    });
  }
  if (!seenKeys.length) return [];
  // Drop places messaged in the last 3 hours, then remember the rest.
  const recent = new Set();
  for (let i = 0; i < seenKeys.length; i += 90) {
    const part = seenKeys.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT key FROM rainseen WHERE at > ? AND key IN (${part.map(() => "?").join(",")})`).bind(now - RAIN_QUIET_MS, ...part).all();
    for (const x of results) recent.add(x.key);
  }
  const out = [];
  for (const st of stmts) {
    if (recent.has(st.key)) continue;
    recent.add(st.key);
    out.push(st.sql, env.DB.prepare("INSERT OR REPLACE INTO rainseen (key, at) VALUES (?, ?)").bind(st.key, now));
  }
  return out;
}

async function checkAlertsInner(env) {
  await schema(env.DB);
  const now = Date.now();
  // Heavy rain: on the 2nd minute of each quarter hour (Open-Meteo's 15-minute forecast updates then).
  if (new Date(now).getUTCMinutes() % 15 === 2) {
    const subs = (await env.DB.prepare("SELECT id, places, kinds, lang FROM subs").all()).results.map((s) => ({ ...s, places: JSON.parse(s.places), kinds: JSON.parse(s.kinds) }));
    const rainStmts = await checkRain(env, subs, now).catch((e) => { console.log("rain check", e?.message); return []; });
    for (let i = 0; i < rainStmts.length; i += 50) await env.DB.batch(rainStmts.slice(i, i + 50));
  }
  // Every state (Phase 19): one nationwide request for just the warning types people can subscribe to.
  const q = `${NWS}?status=actual&message_type=alert&event=${encodeURIComponent(ALL_EVENTS.join(","))}`;
  const r = await fetch(q, { headers: { Accept: "application/geo+json", "User-Agent": UA } });
  if (!r.ok) throw new Error(`NWS HTTP ${r.status}`);
  const data = await r.json();
  const fresh = (data.features || []).filter((f) => f.properties?.sent && now - Date.parse(f.properties.sent) < 30 * 60e3);
  if (fresh.length) {
    const ids = fresh.map((f) => f.properties.id);
    const seen = new Set((await env.DB.prepare(`SELECT alert_id FROM seen WHERE alert_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results.map((x) => x.alert_id));
    const todo = fresh.filter((f) => !seen.has(f.properties.id));
    if (todo.length) {
      const subs = (await env.DB.prepare("SELECT id, places, kinds, lang FROM subs").all()).results.map((s) => ({ ...s, places: JSON.parse(s.places), kinds: JSON.parse(s.kinds) }));
      const stmts = [];
      for (const f of todo) {
        const p = f.properties;
        stmts.push(env.DB.prepare("INSERT OR IGNORE INTO seen (alert_id, at) VALUES (?, ?)").bind(p.id, now));
        const kind = kindOf(p.event);
        if (!kind) continue;
        const counties = (p.areaDesc || "").split(/;\s*/).map((c) => c.replace(/,\s*[A-Z]{2}$/, "").trim().toLowerCase());
        const alertStates = new Set((p.geocode?.UGC || []).map((c) => c.slice(0, 2)));
        // NWS writes end times in the issuing office's own time zone; show that clock time as written.
        const until = localClock(p.ends || p.expires, "en");
        const untilEs = localClock(p.ends || p.expires, "es");
        for (const s of subs) {
          if (!s.kinds.includes(kind)) continue;
          // County names repeat across states (there are 30 Washington Counties), so a county match also needs the state.
          const hits = s.places.filter((pl) => (f.geometry ? contains(f.geometry, [pl.lng, pl.lat])
            : pl.county && counties.includes(pl.county.toLowerCase()) && alertStates.has(pl.state || "TX")));
          if (!hits.length) continue;
          const names = hits.map((h) => h.name).join(", ");
          const first = hits[0];
          const [title, text] = pushText(s.lang, p, names, s.lang === "es" ? untilEs : until, !!f.geometry);
          stmts.push(env.DB.prepare("INSERT INTO inbox (sub_id, title, body, url, tag, created) VALUES (?, ?, ?, ?, ?, ?)").bind(
            s.id, title, text, `/#at=${first.lat},${first.lng}`, p.id, now));
        }
      }
      for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    }
  }
  // Send pushes for anything waiting (also retries from earlier runs).
  const pending = (await env.DB.prepare(`SELECT DISTINCT inbox.sub_id AS id, subs.endpoint AS endpoint FROM inbox JOIN subs ON subs.id = inbox.sub_id
    WHERE inbox.pushed = 0 AND inbox.created > ? LIMIT ?`).bind(now - 60 * 60e3, MAX_PUSHES_PER_RUN).all()).results;
  // Pushes go out in parallel; the database updates for all of them go in one batch
  // (free plan: 50 subrequests and 50 D1 queries per run).
  const outcomes = await Promise.all(pending.map(async (s) => ({ id: s.id, res: await sendPush(env, s.endpoint).catch(() => "err") })));
  const updates = [];
  for (const { id, res } of outcomes) {
    if (res === "gone") updates.push(env.DB.prepare("DELETE FROM subs WHERE id = ?").bind(id), env.DB.prepare("DELETE FROM inbox WHERE sub_id = ?").bind(id));
    else if (res === "ok") updates.push(env.DB.prepare("UPDATE inbox SET pushed = 1 WHERE sub_id = ? AND pushed = 0").bind(id));
  }
  if (updates.length) await env.DB.batch(updates);
  const sent = outcomes.filter((o) => o.res === "ok").length;
  // Housekeeping: forget old alerts and messages after 2 days.
  if (new Date().getUTCMinutes() === 0) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM seen WHERE at < ?").bind(now - 2 * 864e5),
      env.DB.prepare("DELETE FROM inbox WHERE created < ?").bind(now - 2 * 864e5),
      env.DB.prepare("DELETE FROM rainseen WHERE at < ?").bind(now - 864e5),
    ]);
  }
  return sent;
}
