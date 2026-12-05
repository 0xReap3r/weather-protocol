# StormFront (weather-protocol) — project notes

Live severe-weather situational map for all 50 states + DC (started as a Dallas–Fort Worth pilot, then all of Texas), inspired by the Bangkok flood map
(situational-bangkok-flood.web.app). Final name "StormFront" (decided Oct 31, 2026) — it lives in
`js/config.js` (`APP.name`), `manifest.webmanifest` and `<title>` in `index.html`; also hardcoded into
the legal pages, push-notification text and each Worker's User-Agent string, all updated together when
the name changed. Internal namespacing (the `stormline.*` localStorage keys, `window.stormline*` debug
globals in app.js's own modules) deliberately keeps its old lowercase prefix — renaming it would wipe
every existing visitor's saved places/settings for no user-facing benefit, so leave it alone.

Decision Oct 31: StormFront is meant to be a free community page (for Texans then; everyone since Dec 4) — everyone gets full
access, no accounts or paywall, funded by voluntary donations (`APP.donateUrl`, still a placeholder
Ko-fi link). Keep that framing in mind for anything gated, paid, or account-only: it doesn't fit here
unless the user says otherwise.

Decision Dec 4 (Phase 19, replaces the Oct 28 "Texas only" decision): every state. A visitor picks a
state on first visit (`js/statepicker.js`; "Use my location" pre-fills it, asked only on tap), saved in
localStorage `stormline.state.v1`, changeable by tapping the place name in the top bar (`#state-btn`: "Dallas–Fort Worth · TX ⌄";
just "TX ⌄" on phones, where the status pill shrinks to its dot under 420 px) or from the menu
(Tools → Change state); the picker lists up to 4 recent states (`stormline.recentStates.v1`) as
one-tap chips. Picking reloads the page. Anyone with an older saved setting (`stormline.layers|places|region|search|push|viewMode.*`) is
put on Texas silently. "Only your state" = the state plus ~25 mi across its border (`STATE.bufferMiles`),
with a dimmed veil outside the border; the map can still pan out (hurricanes). Storms crossing state
lines (Dec 4, `js/data/alerts.js` `loadAlerts`, each alert tagged `scope`): another state's
storm-based warning shows if its storm could cross into this state within 60 min at the speed and
heading in its TIME...MOT...LOC line ("incoming", ETA on the map label and in the list; the swept
path's box counts for the banner/region via `alertsFC.reachBoxes`), and a tornado or severe
thunderstorm watch covering this state shows its parts in every state (matched on the national watch
number in VTEC, `TO.A.0123`; other states' county outlines loaded on demand via `loadStateCounties`).
NWS is asked for every state within ~80 mi (`reachStates`). The "Nearby states" switch beside the
warnings banner (`#beyond-btn`, localStorage `stormline.beyond.v1`) also shows everything else
active in those states and lightens the veil to 0.12; those extras are listed under "In states near
<state>" and never drive the banner. Keep array/object values off GeoJSON feature properties. Other states' equivalents (Dec 4, Phase 20): Lakes = Army Corps reservoirs (`js/corpslakes.js`,
Worker `/api/geo/corps-lakes` from Access2Water, flagged only from % of flood pool ≥ 2 — wins when present —
or ≥ 1 ft above the guide curve; the feed's "Flood Storage" can't be read that way); Rain totals gauges =
IEM `api/1/currents.json` (browser-direct, ASOS/AWOS/USCRN/SCAN/state mesonets only, "rain since midnight",
24-hr period only, dropped when > 3 h old); Rail = BTS National Transit Map (`loadNationalRail` in
`js/data/transit.js`, lazy on chip-on, each route's 4 longest distinct shapes by objectIds); evacuation
routes = `EVAC_SOURCES` in `js/tropical.js` (TX, GA, LA drawn); other coastal states get a link to the state's own public map (`EVAC_LINKS`: FL AL MS SC VA MD DE NJ CT RI MA; North Carolina deliberately held back — its 2024 layer needs a login, come back to it; none for ME/NH/NY/HI). No national free feed for grid emergency
status, burn bans or low-water crossings — those stay Texas-only.
Still true from Oct 28: prefer national feeds, so a state is config, not a rewrite.

Decision Oct 31: deploying via Netlify (its built-in Forms feature powers the suggestion box below —
no backend of our own to run). The Cloudflare Worker (`weather-protocol.protocolxv-dev.workers.dev`)
keeps serving `/api/*` either way — `APP.apiBase` in `js/config.js` is always an absolute URL, so the
static front-end can move to Netlify while the Worker keeps being the API backend, or the two can run
side by side during the switch. Not yet done: actually pointing a deploy at Netlify, and the custom
domain / GitHub repo rename flagged earlier — revisit together when the user is ready to deploy.

## Ground rules
- Free, public data only for v1. No secret keys in the repo. The Supabase publishable (anon) key is the one exception: it is public by design; row-level security in `supabase/schema.sql` controls access.
- Official data first; neighbor reports fill gaps. Never label a place or road "safe".
  Gray / no data means "no data", not "no flooding".
- Every reading shows its time; stale data is visibly faded.
- SOS is a 911 link only — no in-app rescue requests.
- Respect `prefers-reduced-motion` for all animation.

## Design (v2, Oct 28)
- Storm-slate night palette (tokens in `css/app.css` `:root`), Archivo variable font (condensed for headlines/numbers, expanded for the wordmark), tabular figures for readings.
- Chrome is monochrome: selected = frost (`--text`). Hazard hues are for data only.
- The "storm line" rail carries state: before the wordmark (`--threat`, set from the top alert in `renderBanner`), down the area panel (`--verdict`), on banners and list rows.
- Lists are rows on hairlines; cards only for callouts. Section labels sentence case. The "Site design v2" block at the end of app.css overrides older rules.

## Stack
Plain HTML/CSS/JS ES modules, no build step. MapLibre GL 4.7.1 from unpkg, CARTO Dark Matter basemap.
Run locally: `npx serve .` then open http://localhost:3000.

## Data sources (all verified Oct 24, 2026)
- NWS alerts: `api.weather.gov/alerts/active?area=TX`; zone-based alerts are drawn with county outlines matched by `geocode.SAME` FIPS (048xxx), falling back to `affectedZones` only when no county matches
- NWS point + hourly forecast: `api.weather.gov/points/{lat},{lon}`
- NOAA NWPS gauges: statewide list `api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=…&srid=EPSG_4326` (via Worker), per-gauge `/gauges/{lid}` for flood stages (loaded for gauges near flood stage and on open), `/stageflow`
- Towns: TIGERweb `Places_CouSub_ConCity_SubMCD/MapServer/25` (Census 2020, POP100)
- Rain now: Open-Meteo `minutely_15` (HRRR model nowcast, non-commercial use)
- Radar: IEM NEXRAD tiles `mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913[-mNNm]/{z}/{x}/{y}.png`
- Flood inundation maps: NWS FIM MapServer per gauge (url from NWPS gauge `inundation.url`); category layers Minor/Moderate/Major
- FEMA flood zones: NFHL MapServer layer 28 (query for the zone at a point; export for the map layer, zoom 11+). Since Dec 4 both go through the Worker (`/api/geo/floodzone?lat=&lng=`, `/api/geo/floodzones.png?bbox=` in `worker/national.js`, edge-cached a week, no D1): FEMA allows browser calls normally, but its throttling replies (a burst of lookups while panning) carry no CORS header, so the page saw "blocked" and the area panel said FEMA wasn't responding
- Dead: the TxDOT ArcGIS DriveTexas service (0 features, last edited 2017). DriveTexas.org has no public feed.
- SPC severe outlook: `spc.noaa.gov/products/outlook/day{1,2,3}otlk_cat.lyr.geojson` (LABEL TSTM…HIGH)
- WPC excessive rainfall: `mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer/{0,1,2}` (dn 1–4)
- Open-Meteo multi-location hourly rain for all cities in one request
- DART rail lines + stations (from DART GTFS): City of Dallas ArcGIS `services2.arcgis.com/rwnOSbfKSwyTBcwN/ArcGIS/rest/services/dart_rail/FeatureServer/{0 stops,1 routes}` (CORS OK). No TEXRail feed found yet.
- Road names: nearest named line in the CARTO basemap's own z14 vector tile (`roads` layer), decoded in `js/data/roadnames.js`
- NASA flood from space: GIBS WMTS `MODIS_Combined_Flood_2-Day` (GoogleMapsCompatible_Level9, max z9, date = yesterday UTC). Colors: flood 250,30,36 · recurring 255,255,0 · water 50,210,245 · insufficient 175,175,175. Recolored via a MapLibre `floodsat://` protocol in `js/satellite.js`
- NOAA rain totals: `mapservices.weather.noaa.gov/raster/rest/services/obs/mrms_qpe/ImageServer` — renderingRule `rft_1hr|rft_24hr|rft_72hr` for tiles/legend; items `conus_QPE_01H…72H` for identify (spot) and computeStatisticsHistograms (county mean/max)
- County outlines: Census TIGERweb `State_County/MapServer/1` (BASENAME + STATE FIPS), `js/data/counties.js`
- Routing: OSRM public demo `router.project-osrm.org` (fair-use only; self-host or pay before launch)
- ERCOT grid: `ercot.com/api/1/services/read/dashboards/daily-prc.json` → `current_condition` {state normal|weather|vcn|conservation|eea1|eea2|eea3, title, condition_note, eea_level, prc_value}. CORS-blocked, so the Worker serves it trimmed at `/api/grid` (60 s edge cache). ERCOT sometimes 403s cloud requests for a few minutes: `worker/grid.js` keeps the last good reading in D1 `kv` and serves it (stale: true) for up to 30 min

## Texas depth candidates (checked Oct 28; Phase 14 in the plan doc)
- Browser-OK (CORS): NIFC WFIGS `services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0` (`POOState='US-TX'`; names starting "Rx" are prescribed burns); NHC `mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer`; TxDOT evacuation routes `services.arcgis.com/KTcxiTD9dsQw4r7Z/arcgis/rest/services/TxDOT_Evacuation_Routes/FeatureServer/0`; statewide low-water crossings from TxGIO (used in Phase 14c; Austin and San Antonio city layers are smaller subsets).
- Worker needed (no CORS, built in Phase 14b): TWDB reservoirs `waterdatafortexas.org/reservoirs/statewide/recent-conditions.geojson`; TexMesonet `www.texmesonet.org/api/CurrentData` (XML; rain 24/48/72 hr, soil moisture).
- TFS burn bans `gis.tfs.tamu.edu/arcgis/rest/services/EOC/BurnBan/FeatureServer/0` work from the Worker (fields County, FIPS, BurnBan Yes/No, StartDate). Ignore the stale third-party "Texas_Count_Burn_Bans" copy.
- No public feed (outreach, don't scrape): LCRA Hydromet, Harris County FWS, ATXfloods live status.
- SPC mesoscale discussions (Phase 15, "Storm chasing" preset): `mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0` (CORS OK, same host as WPC/NHC above). Field `name` is the literal string `"NoArea"` when nothing is active — filter those out rather than draw a "no discussion" placeholder.
- Shelters (Phase 15), two sources, intentionally layered: HIFLD National Shelter System Facilities `services.arcgis.com/XG15cJAlne2vxtgt/ArcGIS/rest/services/Critical_Infrastructure_Map_Service/FeatureServer/0` (browser-OK, CORS; year-round registered sites, data vintage ~2020, not a live status feed) for the quiet background layer; FEMA ESF#6 Shelter System ("Open Shelters") `gis.fema.gov/arcgis/rest/services/NSS/FEMA_NSS/FeatureServer/0` (self-hosted ArcGIS, routed through the Worker at `/api/tx/shelters`, 10 min cache; usually empty — only fills while a shelter is actually activated) for the highlighted "open now" layer.
- Storm motion (Phase 15): not a separate feed — storm-based NWS warnings (tornado, severe thunderstorm) carry a free-text `TIME...MOT...LOC <HHMM>Z <DDD>DEG <SS>KT <lat*100> <lon*100>` line in `properties.description`, parsed with a regex in `js/data/alerts.js`. `<DDD>` is the heading the storm is coming FROM (wind-direction convention); the arrow drawn on the map points `+180` from that, i.e. where the storm is headed. Zone-based alerts never have this line.
- Winter Storm Severity Index (Phase 16, "Winter and ice" preset): `mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi/MapServer` (CORS OK, same host as Storms/mesoscale discussion). Layer 4 = Overall Impact Days 1-3 (drawn on the map); layers 9/19/27 = Snow Amount, Ice Accumulation, Blowing Snow Days 1-3 (fetched for the "what's driving it" breakdown and the area-panel quiet line, never drawn as their own map layers). `f=geojson` returns `impact` (WINTER WEATHER AREA/MINOR/MODERATE/MAJOR/EXTREME — the service's own color ramp) and `valid_time` as a free-text range; WINTER WEATHER AREA is the baseline forecast domain, not a real impact, so it's filtered out of what's drawn/listed. Loads regardless of the chip being on (like `js/fires.js`'s burn bans), so the quiet line works for every visitor. **Nationwide service with no state attribute to filter on** — unlike the WFIGS fires query's `POOState='US-TX'`, the only way to scope this to Texas is a geometry filter on the query itself (`geometry=<STATE.bounds bbox>&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`), applied in `js/wssi.js`'s shared `fetchLayer()` to all four layer fetches. Found live Oct 31: an unfiltered query was returning EXTREME/MAJOR impacts from elsewhere in the country, which the card would have wrongly reported as the worst impact for Texas.
- Open-Meteo's rain-now call (`js/data/rain.js`) also requests `weather_code`, free on the same HRRR-backed call: WMO codes 56/57/66/67 are freezing rain/drizzle, 71/73/75/77/85/86 are snow — `js/near.js`'s rain card swaps in "Snow"/"Freezing rain" wording and ice-specific advice instead of generic rain wording when those codes show up.
- Storm shape (Phase 17, "Tornadoes and storms" / "Storm chasing" presets): same NEXRAD composite reflectivity tiles the Radar chip reads pixel-by-pixel for drops (`mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png`). Recolored through a custom `stormshape://` MapLibre protocol (`js/stormcells.js`, same pattern as `js/satellite.js`'s `floodsat://`) in our own palette instead of the stock NWS green-yellow-red-purple ramp — faint cool blue-gray at light rain fading up to amber, ember and a magenta glow at hail-range reflectivity (the same magenta already used for a Tornado/Flash Flood Emergency elsewhere in the app). Alpha is baked into the recolor per band (`BANDS` in `js/stormcells.js`), not a flat `raster-opacity`, so light echoes barely tint the map and only a real storm core reads as bold. `dbzFromRGB()` is exported from `js/radar.js` so both modules share one copy of the reflectivity palette table. Layered with `beforeId` resolved to the basemap's first `road_`/`tunnel_`/`bridge_` line layer (`belowRoads` in `js/app.js`), not just the first label — found live Nov 2 that the original `firstLabel` anchor put it *above* the basemap's road lines (labels are symbol layers and come later, but road geometry is drawn well before the first label), tinting over roads and every point marker (gauges, fires, lakes, etc.) added earlier in the same `beforeId` group. Pairs with the existing storm-based warning polygon + motion arrow (`js/data/alerts.js`): shape here, threat area and direction there.
- Watch/Warning/Advisory/Emergency/Statement/Outlook explainer: generalized across every hazard rather than hardcoded per hazard, since NWS reuses the same handful of alert "kinds" for all of them. `explainKind(event)` in `js/data/alerts.js` matches the last word of the event name and returns one of six fixed sentences, shown inline in each alert's detail in `js/app.js`'s `renderAlertList`.
- Dropped from the chaser toolkit: live lightning. No compliant free source exists — community networks (Blitzortung, lightningmaps.org) restrict public redistribution without running a receiver station, and NOAA's free GOES GLM is raw satellite swath data needing a heavy processing pipeline, not a simple feed.

## Layout
- `js/i18n.js` + `js/i18n/es.js` — Spanish (Phase 11). Language from localStorage `stormline.lang.v1`, else the browser language; switch in the menu (Language) or the footer button, which reloads. In Spanish a MutationObserver translates text nodes and aria-label/title/placeholder/alt through `ES` (keys = English text as shown; numbers become {0},{1}…), then `ES_PATTERNS` (sentences with names), then piece by piece across " · ". `t()` for map labels built in code, `eventName()` + `ES_EVENTS` for NWS event names (NWS's own Spanish). Mark names/user text `translate="no"`. NWS alert text stays English (labeled). Dates/numbers with no locale follow the language. Push subscriptions carry `lang`; worker/push.js writes Spanish alert text. `privacy-es.html` / `terms-es.html` are courtesy translations (English prevails). New UI text: add its Spanish to es.js; `stormlineI18n.misses()` in Spanish mode lists what's untranslated
- `js/search.js` — Search (top bar, or press /): cities 2,500+, counties and regions matched on the device; smaller towns from TIGERweb Places (layers 25 incorporated, 26 CDP); 5-digit ZIP → TIGERweb `PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1` (INTPTLAT/LON); street addresses → Worker `/api/tx/geocode` → Census geocoder (Texas only, edge cache 1 day, no D1 copy). Recent picks in localStorage `stormline.search.v1`
- Calm-layout rules (Oct 28 review): secondary layers (`tier: "more"` in layers.js) only show as chips while on, plus a "More layers" chip; legend cards are an accordion (one open; folded = name only; phone = one scrolling row); legend notes are one short line; area-panel top is for real hazards only, routine facts (burn ban, nearby low-water crossings) are quiet one-liners lower down (`getQuietHTML`)
- `js/markers.js` — the map's one marker language: a small round badge (dark core, colored status ring, white line pictogram from `GLYPHS`) drawn on canvas and added as `mk-<id>` images (`badge()`), plus `badgeSVG()` for legends/key/panels. Used by gauges (ring = flood stage; zoomed out < 9 only action+ get badges, the rest are dots), lakes, TexMesonet rain gauges, low-water crossings, fires, DART stations and neighbor reports (dashed ring = 1 unconfirmed report). New point layers should use it rather than plain circles. `ICON_SIZE` keeps growing past zoom 13 (to 17) instead of capping, so a badge doesn't look smaller as the rest of the map scales up around it; per-layer ramps (gauges, crossings, fires, rain totals, reports, transit) were bumped the same way — keep new ramps consistent with it
- Storm pulse: a white `circle` layer (`*-stormpulse`, e.g. `gauges-stormpulse`, `crossings-stormpulse`, `transit-stormpulse`) sits under a badge and is filtered to that layer's own "this spot is inside a serious active alert" property (gauges: `warn`, tagged in `app.js` `tagGaugeWarn()` from `alertsFC` rank ≥ 45 via `contains()`; crossings: `warn` from its own flood-alert check; transit: `flagged`). All three are driven by the single shared animation clock in `app.js` (`startPulse`/`STORM_PULSE_LAYERS`), which already pulses `gauges-pulse` (flood-stage ring) and `alerts-pulse` (warning outline) and respects `prefers-reduced-motion`. A new storm-pulse layer only needs a `warn`-like boolean property and its id added to `STORM_PULSE_LAYERS`
- `js/config.js` — app name, disclaimer, basemap, `STATE` built from the saved pick (`STATE_CHOSEN`, `saveState`, `IS_TEXAS`; bounds, `bufferBounds`, `near` neighbor states, `conus`, a `view` whose zoom fits the window — MapLibre's world is 512 px at zoom 0 and the desktop panel covers 432 px; Texas keeps its hand-tuned view/maxBounds), `REGIONS` (Texas's 20 named areas, empty elsewhere), `GAUGE_NAMES` (friendly names for DFW gauges), legacy `METROS.dfw`
- `js/states.js` + `data/states/<abbr>.json` — Phase 19: the 51 states (abbr, name, FIPS, bounds, `near` = states within ~25 mi, `conus: false` for AK/HI) and simplified outlines, generated from us-atlas 3.0.1 (Census 1:10m cartographic boundaries; the Census TIGERweb host isn't reachable from Claude's workspace). Alaska's longitudes past the date line are shifted to < -180. Also imported by the Worker (`worker/geo.js`, `worker/national.js`) — one list for both sides
- `js/statearea.js` — Phase 19: the picked state's outline: `inArea(pt)` (inside or within 25 mi), `geomInArea(geom)`, `inState(pt)`, and `addStateMask(map)` (a 0.5-opacity dark veil over everything outside the state + a crisp state line, added right after the basemap so data layers with a `beforeId` sit under it). The veil polygon must be exactly one world wide (MapLibre's tiler wraps anything past ±180° back as a copy without the holes) and its holes must wind opposite to the outer ring — both found live Dec 4
- `js/statepicker.js` — first-visit picker (app.js awaits it before anything loads) and Change state; big condensed postal codes are its one bold element (styles at the end of app.css)
- `js/region.js` — `metro` facade used everywhere: current region by map center (name, center, radius, gridErcot — always false outside Texas), statewide bounds/`bufferBounds`/`near`/`conus`, `cities` (all towns 2,500+), `regionCities` (top 30 nearby), `counties` (names near the region). Outside Texas, regions are built from the state's biggest cities once the town list loads (40,000+, ≥70 km apart, up to 14)
- `worker/geo.js` — `/api/gauges?state=XX` (all NOAA gauges in the state's box + 0.4°, 5 min; the page trims to the buffer), `/api/geo/counties?state=FIPS`, `/api/geo/cities?state=FIPS` (7 days), edge-cached with D1 fallback; any state in js/states.js
- `worker/national.js` — Phase 19: `/api/geo/geocode?state=XX&q=` (Census geocoder, matches in that state only, edge cache only) and `/api/geo/shelters?state=XX` (FEMA open shelters, 10 min). `/api/tx/geocode` and `/api/tx/shelters` remain as Texas aliases
- `js/layers.js` — layer chips and which phase connects each. Phase 19: `only: "TX"` (grid) and `conus: true` (radar, storms, rain totals, mesoscale, winter severity, storm shape) decide what a state shows; `LAYERS` is already filtered, `isAvailable(id)` gates module init in app.js. Sub-features gated with `IS_TEXAS` inside their modules: low-water crossings (Rivers), TexMesonet stations (Rain totals), burn bans (Fires), TxDOT evacuation routes (Hurricanes). Texas keeps its exact original wording (so its Spanish still matches); other states get `tx(texas, other)` variants. Saved layer state merges, so a Texas-only setting survives a visit to another state
- `js/app.js` — map, layers, status badge, sheets, pulse animation, PWA
- `js/near.js` — "Near you" area panel (verdict, rain now, 12-hr rain chance, nearest gauges)
- `js/radar.js` — radar as rain drops: reads IEM tile pixels, palette index → dBZ (index×0.5−32.5), drops on a map-anchored grid, 6-frame loop
- `js/key.js` — map key, built from the same color tables the layers use
- `js/outlook.js` — "What's coming" view (opened from the warnings banner): risk levels Low/Elevated/High/Extreme from NWS alerts, gauges, SPC, WPC ERO and city rain
- `js/reports.js` — neighbor reports: report flow, map layers, "How deep is it?" scene, area-panel summary
- `js/data/reports.js` — report store: demo (this browser) or Supabase (anonymous auth + REST); reports keep only an H3 cell (res 10 roads, res 8 power)
- `js/reports.js` also builds "Roads to avoid" (area-panel card + full list sheet), grouped by street name
- `js/transit.js` / `js/data/transit.js` — Rail chip: DART lines and stations (other states: National Transit Map); stations flagged by NWS flood/tornado/winter warnings or confirmed flooding within 0.3 mi
- `js/menu.js` — side menu: "Show me" layer presets, all views, Simple / Normal / Advanced (`body[data-view-mode]`; simple hides `.chips`, `.nd-more`; advanced shows `.adv-only`)
- `js/satellite.js` — "Flood from space" chip: recolored NASA flood tiles + flooded acres per county labels (zoom < 11)
- `js/raintotals.js` — "Rain totals" chip: MRMS tiles, period buttons, county avg/max labels; `rainTotalsAt()` feeds "Rain so far" in the area panel
- `js/feed.js` — "What's happened": last 3 days of NWS alerts (`loadRecentAlerts`), rivers at action+, neighbor reports
- `js/places.js` — My places (localStorage `stormline.places.v1`, max 10) with live status
- `js/route.js` — Check a route: OSRM public demo router → warnings crossed + reported roads within 120 m
- `worker/index.js` — Cloudflare Worker for `/api/*` only (`run_worker_first`); everything else is static assets
- `js/grid.js` — Grid chip: ERCOT pill under the warnings banner + detail sheet; uses `APP.apiBase` off the live site
- `worker/push.js` — push alerts: D1 tables `subs`/`seen`/`inbox` (auto-created), cron every minute checks NWS nationwide (event-filtered, no `area`) for new storm warnings, empty VAPID pushes; SW fetches `/api/push/inbox`. Places carry a `state` (pre-Phase-19 ones = TX); a county match also needs the alert's UGC state, since county names repeat across states. "Until" times are the clock time NWS wrote (issuing office's zone). Secret `VAPID_PRIVATE_KEY` (dashboard only), public key in `wrangler.jsonc` vars
- `worker/health.js` — every 10 min (second cron): probes each data source into D1 `health`, runs Supabase `reports_cleanup` (keeps the free project awake); `/api/status` feeds the Data status sheet
- `privacy.html`, `terms.html` (+ `css/legal.css`) — DRAFT legal pages, need lawyer review before public promotion
- `js/push.js` — "Alerts on this device" card in My places (subscribe/test/off, kinds)
- `js/legends.js` — tap a legend card's title row to fold it; cards live in `#legend-dock`
- `js/storms.js` — Storms chip: SPC day 1–3 outlooks as glowing risk contours (faint wash, blurred glow edge, crisp line, hatch on ENH+, labels along contours, breathing glow on MDT/HIGH); card with 1–5 scale for the current region, tornado/hail/wind chances, per-hazard views; `levelToday()` feeds fast polling
- `js/tropical.js` — Hurricanes chip (Phase 14a): NHC `NHC_tropical_weather_summary` MapServer layers 3 outlook areas, 5 forecast points, 6 track, 7 cone, 8 coastal watch/warning (`tcww` HWR/HWA/TWR/TWA), 11 past track; strength colors by max wind; TxDOT evacuation routes loaded on first toggle; `nearHTML` says when a spot is in a cone
- `js/fires.js` — Fires chip (Phase 14a): NIFC WFIGS current locations + perimeters (`POOState='US-TX'`), dots sized by acres, flame symbols (wildfire red-orange; planned burns RX = gold flame in a dashed ring, drawn on a canvas in `addFireIcons`), no update in 3 days = faded; `nearHTML` lists wildfires within 25 mi. Both modules load with the chip off so the area panel can warn (`getTopHTML` in near.js)
- `worker/texas.js` — Phase 14b, Texas sources without CORS, cached with D1 fallback (`cached` in geo.js): `/api/tx/lakes` (TWDB recent-conditions, 1 hr), `/api/tx/mesonet` (TexMesonet CurrentData as JSON via Accept header, 5 min; mm→in, m/s→mph), `/api/tx/burnbans` (TFS `gis.tfs.tamu.edu/.../EOC/BurnBan/FeatureServer/0`, reachable from the Worker, 1 hr), `/api/tx/shelters` (FEMA ESF#6 "Open Shelters", Phase 15, 10 min). Front-end loaders in `js/data/texas.js` (lakes/mesonet/burnbans) and `js/data/shelters.js` (shelters, plus the browser-direct HIFLD site list)
- `js/lakes.js` — Lakes chip (Texas; other states use `js/corpslakes.js`, same layer ids/sheet): reservoirs colored by % full; "above full" (elevation over conservation pool) glows cyan; flood-control-only reservoirs (no %) are never flagged
- Rain totals chip also draws TexMesonet stations (24 h / 3 day measured rain; hidden for 1 h) with a station sheet; Fires chip also draws county burn bans, and the area panel names a burn ban for the spot's county
- `js/mesodiscussion.js` — Mesoscale discussions chip (Phase 15): SPC short-fuse discussions as a purple glowing polygon + label; filters out the `"NoArea"` placeholder; card + sheet link to the full SPC text
- `js/shelters.js` / `js/data/shelters.js` — Shelters chip (Phase 15): year-round HIFLD sites (quiet frost dots, loaded lazily on first toggle-on) + FEMA's live "open now" list (bright highlighted ring, polled every 10 min) from the new `/api/tx/shelters` Worker route. Auto-enabled once by `maybeAutoShelters()` in `app.js` the first time a take-cover alert (the same `DANGER` list the danger bar uses — tornado, severe t-storm, extreme wind, flash flood) covers the viewed region; keyed per alert id in `autoSheltersSeen` so turning the chip back off by hand sticks for that alert
- `js/stormcells.js` — Storm shape chip (Phase 17): raw NEXRAD reflectivity as a plain MapLibre raster layer (not read pixel-by-pixel like `js/radar.js`'s drops), so a storm's real size, shape and core are visible as a filled color area
- `js/data/alerts.js`'s `explainKind(event)` — the Watch/Warning/Advisory/Emergency/Statement/Outlook explainer shown in each alert's detail in `js/app.js`, one small lookup covering every hazard
- `js/wssi.js` — Winter severity chip (Phase 16): WPC's 3-day Winter Storm Severity Index, Overall Impact drawn on the map (glow on Major/Extreme), with Ice/Snow/Blowing Snow component breakdown in the sheet and a quiet area-panel line (`nearHTML`) via `contains()` from near.js
- `js/suggest.js` — Suggestion box (menu, Neighbors): category + message + optional email, posts to Netlify Forms over `fetch`. No server of our own — needs a static, hidden duplicate `<form data-netlify="true" name="suggestions">` in `index.html` so Netlify's build-time bot can detect the form (it can't see one JS builds at runtime); only actually delivers once the site is served by Netlify, so local dev and the current Workers deployment show a "couldn't send" message instead
- `js/crossings.js` — Phase 14c: statewide low-water crossing inventory (8,339 points) from TxGIO `feature.geographic.texas.gov/arcgis/rest/services/Basemap/Low_Water_Crossing/MapServer/0` (CORS OK, max 2,000 per query), loaded in 0.25° cells; drawn with the Rivers chip from zoom 10 as yellow diamond signs, red + glow inside a Flood/Flash Flood warning or emergency; area panel lists crossings within 2 mi (moves under the verdict when one is inside a flood warning). Locations only: never show "open"/"safe"
- Map `maxBounds` (config `STATE`) is wide on purpose so hurricanes can be followed: Texas keeps [-124, 10, -76, 39]; other states get their bounds padded 18° east/west, 14° south, 6° north
- `js/app.js` also: fast alert polling (60 s during active weather), "you're inside the warning" bar (`#danger-bar`) from the Near me location
- `supabase/migrations/` — run in order on an existing project (002 adds hail + damage kinds, 003 Texas bounds, 005 widens report bounds to all 50 states + DC — **needs running by hand in the SQL Editor**; until then reports outside Texas are refused. 004 is reserved for the tabled "Unusual activity" incidents branch, whose incidents table is still Texas-bounded and Texas-worded)
- `supabase/schema.sql` — tables, RLS, rate limit, expiry, flags, public `report_cells` view
- `js/data/` — one module per data source; `fetch.js` adds timeouts
- `sw.js` — offline app shell (network first); bump `VERSION` whenever shell files change. A new version shows open pages a "new version ready · Refresh" bar (`#update-bar`, app.js)

## Debugging
In the browser console: `localStorage.removeItem("stormline.state.v1")` then clearing other `stormline.*` keys shows the first-visit picker again; `stormlineMap`, `stormlineNear`, `stormlineDemo()` / `stormlineDemo('tornado')` (fake warning around the map center + gauge; with Near me inside it, shows the danger bar), `stormlinePolling()`, `stormlineTropical.storms()`, `stormlineFires.list()`, `stormlineLakes`, `stormlineCrossings.warned()`, `stormlineI18n.misses()`, `stormlineStorms.demo()` (made-up Marginal→High outlook around the region, with the Storms chip on), and in demo mode `stormlineReports.store.simulate([lng,lat], 'flood', 2, 3)` to add fake neighbors.

## Revisit later (full list in the build plan doc, "Revisit later" section)
- No free feed yet: TEXRail / Trinity Metro lines, low-water crossings (Fort Worth HWWS is on OneRain), TxDOT closures (DriveTexas), DART live service alerts, Oncor outages. Don't scrape; outreach is deferred.
- Report photos/moderation history not built. Push: free plan caps ~35 pushes per minute-run (50 subrequests); fine for the pilot, revisit if subscribers grow.
- Mobile pass 1 done Oct 25 (`js/legends.js` folds legend cards, folded by default < 720 px; status row; icon-only FABs). Real-phone use confirmed by the owner (Oct 28, a week of daily use).
- Next phase (asked for Dec 4): other states' equivalents of the Texas-only layers — grid operators (CAISO, PJM, MISO, NYISO, ISO-NE, SPP…), reservoirs, state burn bans, low-water crossings, transit, evacuation routes. Free public feeds only; many states won't have one.
- Cloudflare Workers Builds fails on every non-`main` branch commit (seen Dec 4 back to at least Nov 2, including branches that later merged fine) — so there are no branch previews; the Worker bundles fine locally (`npx wrangler deploy --dry-run`). Test branches in headless Chromium or after merging.
- Housekeeping: final name decided (StormFront, Oct 31); lawyer review of privacy.html/terms.html still open. (Report cleanup + Supabase keep-alive now run from the Worker every 10 min.)
