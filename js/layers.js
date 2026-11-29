// Layer registry. Each layer is a chip in the top bar.
// Phase 1 ships the chips and toggle state; data hooks (load/unload) arrive in later phases.
// `phase` = the build-plan phase that connects real data, shown in the layer sheet.

export const LAYERS = [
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
    hint: "River, creek and lake levels with official flood stages. Zoom in to see low-water crossings, which turn red inside a flood warning.",
    source: "NOAA NWPS · USGS · Texas GIO low-water crossings",
    phase: 2,
    defaultOn: true,
  },
  {
    id: "rain",
    label: "Radar",
    hint: "Rain drops from live radar, looping the last 50 minutes",
    source: "NEXRAD via Iowa Environmental Mesonet",
    phase: 3,
    defaultOn: true,
  },
  {
    id: "storms",
    label: "Storms",
    hint: "Severe-storm and tornado risk for today, tomorrow and day 3, in SPC's 1–5 levels. Watches and warnings are on the Warnings layer.",
    source: "NOAA Storm Prediction Center",
    phase: 4,
    defaultOn: false,
  },
  {
    id: "tropical",
    label: "Hurricanes",
    hint: "Tropical storms and hurricanes from the National Hurricane Center: forecast cone, track, coastal watches and warnings, areas to watch over 7 days, and TxDOT hurricane evacuation routes.",
    source: "NOAA National Hurricane Center · TxDOT",
    phase: 14,
    defaultOn: false,
  },
  {
    id: "fires",
    label: "Fires",
    hint: "Active wildfires in Texas, sized by acres, with containment and mapped fire edges, plus counties under a burn ban. Planned (prescribed) burns get their own gold symbol.",
    source: "National Interagency Fire Center (WFIGS) · Texas A&M Forest Service",
    phase: 14,
    defaultOn: false,
  },
  {
    id: "lakes",
    tier: "more",
    label: "Lakes",
    hint: "Texas's major reservoirs, filled to how full they are. Lakes above their normal full level are holding flood water and may be releasing it downstream.",
    source: "Texas Water Development Board",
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
    hint: "How much rain has fallen in the last hour, 24 hours or 3 days, with county averages when zoomed out and measured totals from Texas weather stations.",
    source: "NOAA MRMS radar estimates · TexMesonet",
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
    id: "wssi",
    tier: "more",
    label: "Winter severity",
    hint: "WPC's 3-day Winter Storm Severity Index: how disruptive winter weather will be (Limited to Extreme), and whether ice, snow or blowing snow is driving it.",
    source: "NOAA Weather Prediction Center",
    phase: 16,
    defaultOn: false,
  },
  {
    id: "stormcells",
    tier: "more",
    label: "Storm shape",
    hint: "The real radar reflectivity, recolored in a fainter, cooler palette so light rain barely tints the map — only a storm's real core glows, right through the roads and markers underneath.",
    source: "NEXRAD via Iowa Environmental Mesonet",
    phase: 17,
    defaultOn: false,
  },
  {
    id: "grid",
    tier: "more",
    label: "Grid",
    hint: "Texas power grid status from ERCOT, from Normal up to Energy Emergency level 3, shown under the warnings banner.",
    source: "ERCOT grid conditions",
    phase: 4,
    defaultOn: true,
  },
  {
    id: "transit",
    tier: "more",
    label: "Rail",
    hint: "DART light rail, TRE, Silver Line and streetcar. Stations are flagged when a flood or tornado warning covers them or neighbors confirm flooding nearby.",
    source: "DART schedule data (GTFS)",
    phase: 4,
    defaultOn: false,
  },
  {
    id: "incidents",
    tier: "more",
    label: "Unusual activity",
    hint: "One-off hazards that don't come from a weather feed — an explosion, chemical release, hazmat incident or industrial fire — added by hand once there's an official announcement, with a rough downwind wedge from current wind. Not an automated feed, and the wedge isn't a safety boundary.",
    source: "Admin-verified reports",
    phase: 18,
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
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {}
}
