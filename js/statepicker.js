// "Which state?" (Phase 19). On a true first visit it opens before anything else loads; from the
// menu it opens over the map to switch states. Picking saves the state and reloads the page.
// "Use my location" asks for location only when tapped, then finds the state locally: the padded
// bounding boxes narrow it down and the simplified outlines (data/states/*.json) settle borders.
import { STATE, saveState } from "./config.js";
import { STATES } from "./states.js";
import { t } from "./i18n.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

async function stateAt([lng, lat]) {
  const cands = STATES.filter(({ bounds: [w, s, e, n] }) => lng >= w - 0.05 && lng <= e + 0.05 && lat >= s - 0.05 && lat <= n + 0.05);
  for (const st of cands) {
    try {
      const f = await (await fetch(`./data/states/${st.abbr.toLowerCase()}.json`)).json();
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      const x = st.abbr === "AK" && lng > 0 ? lng - 360 : lng;
      if (polys.some((p) => inRing([x, lat], p[0]) && !p.slice(1).some((h) => inRing([x, lat], h)))) return st;
    } catch (_) { /* outline unavailable: try the next candidate */ }
  }
  return cands.length === 1 ? cands[0] : null;
}

function build({ firstVisit }) {
  const el = document.createElement("div");
  el.className = "state-pick";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-labelledby", "sp-title");
  el.innerHTML = `
    <div class="sp-panel">
      ${firstVisit ? "" : `<button type="button" class="sp-close" aria-label="Close">×</button>`}
      <p class="sp-brand">StormFront</p>
      <h1 id="sp-title" class="sp-title">${firstVisit ? "Which state are you in?" : "Change state"}</h1>
      <p class="sp-lead">The map shows one state at a time — its warnings, rivers, storms and fires, plus about 25 miles across the border. ${firstVisit ? "You can change it anytime from the menu." : `Right now: <strong translate="no">${esc(STATE.name)}</strong>.`}</p>
      <div class="sp-tools">
        <button type="button" class="sp-locate">Use my location</button>
        <input class="sp-filter" type="search" placeholder="Type a state" aria-label="Type a state" autocomplete="off" spellcheck="false">
      </div>
      <p class="sp-found" role="status" aria-live="polite"></p>
      <ul class="sp-grid">${STATES.map((s) => `<li><button type="button" class="sp-state" data-abbr="${s.abbr}" data-name="${esc(`${s.name} ${t(s.name)}`.toLowerCase())}"${!firstVisit && s.abbr === STATE.abbr ? ' aria-current="true"' : ""}>
        <span class="sp-abbr" translate="no">${s.abbr}</span><span class="sp-name">${esc(s.name)}</span></button></li>`).join("")}</ul>
      <p class="sp-note">Alaska and Hawaii: radar, rain totals and the national storm outlooks only cover the lower 48, so those layers are hidden there.</p>
    </div>`;
  return el;
}

function open({ firstVisit }) {
  return new Promise(() => {
    const el = build({ firstVisit });
    document.body.append(el);
    document.body.classList.add("state-picking");
    const found = el.querySelector(".sp-found");
    const filter = el.querySelector(".sp-filter");
    const choose = (abbr) => {
      if (!firstVisit && abbr === STATE.abbr) return close();
      saveState(abbr);
      el.querySelector(".sp-panel").classList.add("sp-leaving");
      location.reload();
    };
    function close() {
      el.remove();
      document.body.classList.remove("state-picking");
    }
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-abbr]");
      if (b) return choose(b.dataset.abbr);
      if (e.target.closest(".sp-close") || e.target === el) { if (!firstVisit) close(); }
    });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !firstVisit) close(); });
    filter.addEventListener("input", () => {
      const q = filter.value.trim().toLowerCase();
      for (const b of el.querySelectorAll(".sp-state")) {
        const hit = !q || b.dataset.name.includes(q) || b.dataset.abbr.toLowerCase() === q;
        b.parentElement.hidden = !hit;
      }
    });
    filter.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const first = [...el.querySelectorAll(".sp-state")].find((b) => !b.parentElement.hidden);
      if (first) choose(first.dataset.abbr);
    });
    el.querySelector(".sp-locate").addEventListener("click", () => {
      if (!navigator.geolocation) { found.textContent = "Location isn't available in this browser. Pick your state below."; return; }
      found.textContent = "Finding your state…";
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const st = await stateAt([pos.coords.longitude, pos.coords.latitude]);
          if (!st) { found.textContent = "That location isn't in a state StormFront covers. Pick one below."; return; }
          found.innerHTML = `Looks like <strong translate="no">${esc(st.name)}</strong>. <button type="button" class="sp-go" data-abbr="${st.abbr}">Show ${esc(st.name)}</button>`;
          const tile = el.querySelector(`.sp-state[data-abbr="${st.abbr}"]`);
          tile?.classList.add("sp-here");
          tile?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        },
        () => { found.textContent = "Couldn't get your location. Pick your state below."; },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60 * 1000 }
      );
    });
    (firstVisit ? el.querySelector(".sp-locate") : el.querySelector('.sp-state[aria-current="true"]') || filter).focus();
  });
}

// First visit: never resolves — picking reloads the page with the state saved.
export const firstVisitPicker = () => open({ firstVisit: true });
export const openStatePicker = () => open({ firstVisit: false });
