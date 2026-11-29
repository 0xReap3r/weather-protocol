// "Unusual activity" incidents: one-off hazards with no standing public feed to poll — an
// explosive-ordnance detonation, a chemical release, a hazmat spill, an industrial fire. Unlike
// every other layer in this app, there's no official API for "something unusual is happening
// here" (checked: EPA's National Response Center only publishes bulk yearly archives, not a live
// feed — see CLAUDE.md). So these are added by hand, after a real official announcement, the same
// Supabase project neighbor reports use (supabase/schema.sql's `incidents` table). Reads are public;
// writes are admin-only (done in the Supabase dashboard, never from this app), so there's no key to
// protect here beyond the already-public anon key.
import { APP } from "../config.js";

export const KINDS = {
  explosion: { label: "Explosion / detonation" },
  unexploded_ordnance: { label: "Unexploded ordnance / bomb disposal" },
  chemical_release: { label: "Chemical release" },
  hazmat: { label: "Hazmat incident" },
  pipeline_rupture: { label: "Pipeline rupture / gas leak" },
  train_derailment: { label: "Train derailment" },
  industrial_fire: { label: "Industrial fire" },
  water_system_failure: { label: "Water system failure" },
  radiological: { label: "Radiological incident" },
  military_operation: { label: "Military operation" },
  other: { label: "Unusual activity" },
};
export const kindLabel = (kind) => KINDS[kind]?.label || KINDS.other.label;

const cfg = APP.reports || {};
const SUPABASE_URL = cfg.supabaseUrl?.replace(/\/$/, "");
const SUPABASE_KEY = cfg.supabaseKey;

async function liveLoad() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return [];
  const q = `incidents?select=*&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=started_at.desc`;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${q}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
  if (!res.ok) throw new Error(`Incidents server error (${res.status})`);
  return res.json();
}

/* ---------- Demo overlay (this browser only) ----------
   A preview path for QA, or for showing a confirmed incident before it's entered in Supabase:
   stormlineIncidents.demo() in the console. Never a substitute for the real admin-entered row. */
const DEMO_KEY = "stormline.demoIncidents.v1";
function demoLoad() {
  try { return JSON.parse(localStorage.getItem(DEMO_KEY) || "[]"); } catch (_) { return []; }
}
function demoSave(rows) {
  try { localStorage.setItem(DEMO_KEY, JSON.stringify(rows)); } catch (_) {}
}
function demoActive() {
  const t = Date.now();
  return demoLoad().filter((r) => Date.parse(r.expires_at) > t);
}

export async function loadIncidents() {
  let live = [];
  try { live = await liveLoad(); } catch (_) { /* a feed outage shouldn't hide demo rows */ }
  return [...live, ...demoActive()];
}

export function addDemoIncident({ kind = "other", title, description = "", source_url = "", lng, lat, severity = "warning", hours = 12 }) {
  const rows = demoLoad();
  rows.push({
    id: `demo-${Date.now()}`, kind, title, description, source_url, lng, lat, severity,
    started_at: new Date().toISOString(), expires_at: new Date(Date.now() + hours * 3600e3).toISOString(),
  });
  demoSave(rows);
}
export const clearDemoIncidents = () => demoSave([]);
