// Layer registry. Each layer is a chip in the top bar.
// Phase 1 ships the chips and toggle state; data hooks (load/unload) arrive in later phases.
// `phase` = the build-plan phase that connects real data, shown in the layer sheet.
// Phase 19 (all states): `only: "TX"` = Texas-only data with no national version yet (hidden in
// other states); `conus: true` = a lower-48-only product (hidden in Alaska and Hawaii). Texas keeps
// its exact original wording (so its Spanish still matches); other states get the `else` variants.
import { STATE, IS_TEXAS } from "./config.js";
const tx = (texas, other) => (IS_TEXAS ? texas : other);
// States outside Texas whose DOT publishes hurricane evacuation routes (drawn by js/tropical.js's EVAC_SOURCES).
// Tsunami zones: each Pacific state's own data (js/tsunami.js says what each one draws).
const TSUNAMI_HINTS = {
  HI: "Hawaiʻi's official tsunami evacuation zones: red to leave in any tsunami warning, amber to leave only in an extreme tsunami warning. Turns itself on when a tsunami alert is in effect.",
  CA: "California's official tsunami hazard areas: leave them in a tsunami warning. Turns itself on when a tsunami alert is in effect.",
  OR: "Oregon's official tsunami evacuation zones: red to leave in a tsunami warning for a far-away earthquake, amber to leave right away after a strong earthquake you feel. Turns itself on when a tsunami alert is in effect.",
  WA: "Outlines where Washington has an official tsunami evacuation map; tap one to open it. Turns itself on when a tsunami alert is in effect.",
  AK: "How far inland a modeled tsunami reaches in Alaska's mapped coastal communities. Turns itself on when a tsunami alert is in effect.",
};
const TSUNAMI_SOURCE = {
  HI: "State of Hawaiʻi Statewide GIS Program · Hawaiʻi Emergency Management Agency",
  CA: "California Geological Survey · Cal OES", OR: "Oregon DOGAMI", WA: "Washington Geological Survey (DNR)",
  AK: "Alaska Division of Geological & Geophysical Surveys",
};
const EVAC_STATES = { GA: "Georgia DOT", LA: "Louisiana DOTD · GOHSEP" };

const ALL_LAYERS = [
  {
    id: "alerts",
    label: "Warnings",
    hint: "Flood, tornado, winter and freeze warnings from the National Weather Service",
    source: "NWS",
    phase: 2,
    defaultOn: true,
  },
  {
    id: "rivers",
    label: "Rivers",
    hint: tx("River, creek and lake levels with official flood stages. Zoom in to see low-water crossings, which turn red inside a flood warning.", "River, creek and lake levels with official flood stages."),
    source: tx("NOAA NWPS · USGS · Texas GIO low-water crossings", "NOAA NWPS · USGS"),
    phase: 2,
    defaultOn: true,
  },
  {
    id: "rain",
    label: "Radar",
    hint: "Rain drops from live radar, looping the last 50 minutes",
    conus: true,
    source: "NEXRAD via Iowa Environmental Mesonet",
    phase: 3,
    defaultOn: true,
  },
  {
    id: "storms",
    label: "Storms",
    hint: "Severe-storm and tornado risk for today, tomorrow and day 3, in SPC's 1–5 levels. Watches and warnings are on the Warnings layer.",
    conus: true,
    source: "NOAA Storm Prediction Center",
    phase: 4,
    defaultOn: false,
  },
  {
    id: "tropical",
    label: "Hurricanes",
    hint: tx("Tropical storms and hurricanes from the National Hurricane Center: forecast cone, track, coastal watches and warnings, areas to watch over 7 days, and TxDOT hurricane evacuation routes.",
      EVAC_STATES[STATE.abbr] ? "Tropical storms and hurricanes from the National Hurricane Center: forecast cone, track, coastal watches and warnings, areas to watch over 7 days, and the state's hurricane evacuation routes."
        : "Tropical storms and hurricanes from the National Hurricane Center: forecast cone, track, coastal watches and warnings, and areas to watch over 7 days."),
    source: tx("NOAA National Hurricane Center · TxDOT", EVAC_STATES[STATE.abbr] ? `NOAA National Hurricane Center · ${EVAC_STATES[STATE.abbr]}` : "NOAA National Hurricane Center"),
    phase: 14,
    defaultOn: false,
  },
  {
    id: "fires",
    label: "Fires",
    hint: tx("Active wildfires in Texas, sized by acres, with containment and mapped fire edges, plus counties under a burn ban. Planned (prescribed) burns get their own gold symbol.",
      "Active wildfires in and near the state, sized by acres, with containment and mapped fire edges. Planned (prescribed) burns get their own gold symbol."),
    source: tx("National Interagency Fire Center (WFIGS) · Texas A&M Forest Service", "National Interagency Fire Center (WFIGS)"),
    phase: 14,
    defaultOn: false,
  },
  {
    id: "lakes",
    tier: "more",
    label: "Lakes",
    hint: tx("Texas's major reservoirs, filled to how full they are. Lakes above their normal full level are holding flood water and may be releasing it downstream.",
      "Army Corps of Engineers reservoirs in and near the state. Lakes holding floodwater glow, since they may be releasing it downstream."),
    source: tx("Texas Water Development Board", "U.S. Army Corps of Engineers"),
    phase: 14,
    defaultOn: false,
  },
  {
    id: "satflood",
    tier: "more",
    label: "Flood from space",
    hint: "Flood water seen by NASA satellites over the last 2 days, with flooded acres per county when zoomed out. Misses small streets and anything under cloud.",
    source: "NASA LANCE MODIS flood map (GIBS)",
    phase: 4,
    defaultOn: false,
  },
  {
    id: "raintotal",
    label: "Rain totals",
    hint: tx("How much rain has fallen in the last hour, 24 hours or 3 days, with county averages when zoomed out and measured totals from Texas weather stations.",
      "How much rain has fallen in the last hour, 24 hours or 3 days, with county averages when zoomed out and rain measured today at airport and weather-network gauges."),
    source: tx("NOAA MRMS radar estimates · TexMesonet", "NOAA MRMS radar estimates · Iowa Environmental Mesonet"),
    conus: true,
    phase: 4,
    defaultOn: false,
  },
  {
    id: "zones",
    tier: "more",
    label: "Flood zones",
    hint: "FEMA flood hazard zones (zoom in to see them)",
    source: "FEMA",
    phase: 3,
    defaultOn: false,
  },
  {
    id: "mesodiscussion",
    tier: "more",
    label: "Mesoscale discussions",
    hint: "SPC's short-fuse mesoscale discussions: areas a forecaster is watching right now for a possible watch, usually 1–4 hours out.",
    source: "NOAA Storm Prediction Center",
    conus: true,
    phase: 15,
    defaultOn: false,
  },
  {
    id: "shelters",
    tier: "more",
    label: "Shelters",
    hint: "Registered shelter sites (schools, churches, community centers) shown quietly, with any shelter FEMA shows as open right now highlighted. Call ahead — a listing doesn't mean it's open today.",
    source: "FEMA National Shelter System · HIFLD",
    phase: 15,
    defaultOn: false,
  },
  {
    id: "tsunami",
    tier: "more",
    label: "Tsunami zones",
    hint: TSUNAMI_HINTS[STATE.abbr],
    source: TSUNAMI_SOURCE[STATE.abbr],
    only: ["HI", "CA", "OR", "WA", "AK"],
    phase: 21,
    defaultOn: false,
  },
  {
    id: "wssi",
    tier: "more",
    label: "Winter severity",
    hint: "WPC's 3-day Winter Storm Severity Index: how disruptive winter weather will be (Limited to Extreme), and whether ice, snow or blowing snow is driving it.",
    source: "NOAA Weather Prediction Center",
    conus: true,
    phase: 16,
    defaultOn: false,
  },
  {
    id: "stormcells",
    tier: "more",
    label: "Storm shape",
    hint: "The real radar reflectivity, recolored in a fainter, cooler palette so light rain barely tints the map — only a storm's real core glows, right through the roads and markers underneath.",
    source: "NEXRAD via Iowa Environmental Mesonet",
    conus: true,
    phase: 17,
    defaultOn: false,
  },
  {
    id: "grid",
    tier: "more",
    label: "Grid",
    hint: "Texas power grid status from ERCOT, from Normal up to Energy Emergency level 3, shown under the warnings banner.",
    source: "ERCOT grid conditions",
    only: "TX",
    phase: 4,
    defaultOn: true,
  },
  {
    id: "transit",
    tier: "more",
    label: "Rail",
    hint: tx("DART light rail, TRE, Silver Line and streetcar. Stations are flagged when a flood or tornado warning covers them or neighbors confirm flooding nearby.",
      "Light rail, subway, commuter rail and streetcar lines in and near the state. Stations are flagged when a flood or tornado warning covers them or neighbors confirm flooding nearby."),
    source: tx("DART schedule data (GTFS)", "National Transit Map (BTS), from agencies' schedule data"),
    phase: 4,
    defaultOn: false,
  },
  {
    id: "reports",
    label: "Neighbors",
    hint: "Neighbor reports: flooded or iced roads, power out, hail, storm damage. One report stays faint until a second neighbor confirms.",
    source: "Community reports",
    phase: 5,
    defaultOn: true,
  },
];

// What the picked state can show: Texas-only data stays in Texas; lower-48 products skip AK and HI.
export const layerAvailable = (l) => (!l.only || [].concat(l.only).includes(STATE.abbr)) && (!l.conus || STATE.conus);
export const LAYERS = ALL_LAYERS.filter(layerAvailable);
export const isAvailable = (id) => LAYERS.some((l) => l.id === id);

const KEY = "stormline.layers.v1";

export function loadLayerState() {
  const state = Object.fromEntries(LAYERS.map((l) => [l.id, l.defaultOn]));
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    for (const id of Object.keys(state)) if (typeof saved[id] === "boolean") state[id] = saved[id];
  } catch (_) { /* storage blocked: use defaults */ }
  return state;
}

export function saveLayerState(state) {
  // Merge, so a layer this state doesn't have keeps its setting for when the visitor switches back.
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    localStorage.setItem(KEY, JSON.stringify({ ...saved, ...state }));
  } catch (_) {}
}
