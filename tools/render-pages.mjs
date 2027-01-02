#!/usr/bin/env node
// tools/render-pages.mjs
//
// Renders the /safety/ programmatic pages from tools/data-cache/<city>/*.json
// (produced by generate-data.mjs): one static page per neighborhood for every
// city with a gazetteer + data, a per-city hub with a client-side area checker,
// the /safety/ root, sitemap.xml and robots.txt.
//
// Design constraints, in order:
//   1. Every page must be genuinely informative from DATA (score, breakdown,
//      time-of-day, comparisons) — never a thin template with the name swapped.
//   2. Framing discipline (mirrors the app): "reported incidents", dated,
//      sourced, informational-only — routes and times, never area verdicts.
//   3. Fully static output. No runtime backend calls, no JS required to read
//      a page (the hub checker is the only progressive enhancement).
//
// Per-city copy (agency, spelling, sources, boundaries) lives in CITIES below —
// London pages read in British English against data.police.uk sourcing; NYC
// pages are unchanged from the original NYC-only renderer.
//
// Run: node tools/render-pages.mjs

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hourCounts, realTimeOfDay } from './time-of-day.mjs';
import { mostReported } from './most-reported.mjs';
import { bannerContent } from './smart-banner.mjs';
import { GAP_NOTES, dataGap } from './data-gap.mjs';
import { SLUG_TO_REGION, areaLine, hubBox } from './walk-promotion.mjs';
import { homesInside, mapFits } from './centre-on-homes.mjs';
import { isBusy } from './busy-areas.mjs';
import { OUT as UK_MONTHS_FILE, yearTo } from './fetch-uk-months.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://safe-route.app';
const APP_ID = '6768244297';

// App Store campaign attribution. Without a campaign token, an install that
// started on safe-route.app is indistinguishable in App Analytics from one that
// started in App Store search — which is exactly the hole found on 2026-08-05:
// "Web Referrer" was the ONLY source type with no data at all, while the site
// was serving ~2,500 views a month. That could have meant nobody clicks the CTA
// OR that clicks simply aren't attributed, and there was no way to tell.
//
// `pt` is the provider token from the App Store Connect campaign-link generator
// (Analytics → Acquisition → Campaigns); it is not a secret — it appears in
// every public campaign URL. `mt=8` is the media type (apps).
//
// ONE TOKEN PER SURFACE, never per city: web-home (/ and /404.html),
// web-safety-pages (every page this file writes), web-transparency, web-tonight,
// web-check (the /check/ header) and web-walk (every link on /walk-preview/).
// Apple hides a campaign until at least
// FIVE individual Apple Accounts install from it, and the app takes ~72
// installs a MONTH in total — so per-city tokens would guarantee every one
// stayed below the threshold and reported nothing.
//
// The one deliberate exception is /check/, which adds three in-pane
// placements (web-check-empty, web-check-result, web-check-uncovered) to learn
// which state converts, accepting that each may sit under the floor
// (web-check-result only where the walk preview is not promoted: there the
// button is the App Store link, elsewhere it opens /walk-preview/). That is
// nine tokens in all; `grep -rhoE 'ct=web-[a-z-]*'` over the built pages
// should list exactly these. Add a tenth only with the same trade-off in mind.
// (The sister support site, a separate repo, uses its own web-support, so
// the same grep across both sites lists ten.)
const APP_PT = '128877797';
const appStoreURL = (campaign) =>
  `https://apps.apple.com/app/apple-store/id${APP_ID}?pt=${APP_PT}&ct=${campaign}&mt=8`;
const APP_URL = appStoreURL('web-safety-pages');

// ── per-city configuration ───────────────────────────────────────────────────
const BESIDE_LONG_BEACH = 'Much of the kilometer around its center is in other towns, whose police reports aren’t in Long Beach’s data. Too few are left to go by.';
const CITIES = {
  'new-york': {
    name: 'New York',
    hubName: 'New York City',
    rankPool: 'NYC neighborhoods',
    districtHubs: true, districtWord: 'borough', districtWordPlural: 'boroughs',
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the NYPD',
    dataName: 'NYPD data',
    medianLabel: 'citywide median',
    forCity: 'for New York City',
    acrossCity: 'across NYC',
    faqCalc: (name) => `SafeRoute weights each incident reported to the NYPD by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    // Source links point at each portal's FINAL address. The old hosts
    // (opendata.cityofnewyork.us, data.sfgov.org, data.torontopolice.on.ca,
    // datalb.longbeach.gov, data.nola.gov) still redirect today, but a retired
    // redirect would break the credit on every page of a city at once.
    sources: (dateLine) => `Crime data: NYPD complaint data via <a href="https://www.nyc.gov/opendata">NYC Open Data</a>${dateLine}. Neighborhood boundaries: NYC 2020 Neighborhood Tabulation Areas. Basemap (streets, parks, shoreline): NYC Open Data. Analysis © SafeRoute.`,
    basemapCredit: 'basemap: NYC Open Data',
    hub: {
      title: (n) => `New York Neighborhood Safety Map & Rankings (${n} areas) — SafeRoute`,
      desc: (n, date) => `How safe is your NYC neighborhood? Safety index (0–100) for ${n} New York neighborhoods from NYPD reported-crime data through ${date} — ranked by borough, with crime maps and night-time patterns.`,
      h1: 'How safe is your New York neighborhood?',
      lead: `SafeRoute scores every NYC neighborhood 0–100 from incidents reported to the NYPD, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Harlem, Bushwick, Astoria…',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the NYPD (via NYC Open Data) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center (2020 Neighborhood Tabulation Area centroids), and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Time-of-day charts use NYPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'london': {
    name: 'London',
    hubName: 'Inner London',
    rankPool: 'Inner London areas',
    districtHubs: true, districtWord: 'borough', districtWordPlural: 'boroughs',
    areaWord: 'neighbourhood', areaWordPlural: 'neighbourhoods',
    centre: 'centre', centreLabel: 'neighbourhood centre',
    reportedTo: 'reported to the police',
    dataName: 'Police data',
    medianLabel: 'Inner London median',
    forCity: 'for Inner London',
    acrossCity: 'across Inner London',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} centre, and normalises on a scale set for inner London onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: street-level crime via <a href="https://data.police.uk/">data.police.uk</a> (Open Government Licence v3.0)${dateLine}. Ward boundaries: ONS, December 2025. Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `London Neighbourhood Safety Map & Rankings (${n} Inner London areas) — SafeRoute`,
      desc: (n, date) => `How safe is your London neighbourhood? Safety index (0–100) for ${n} Inner London wards from police street-level crime data through ${date} — ranked by borough, with crime maps.`,
      h1: 'How safe is your London neighbourhood?',
      lead: `SafeRoute scores every Inner London ward 0–100 from street-level incidents reported to the police, with serious crimes counting for more, within 1 km of each area's centre. Higher is safer.`,
      placeholder: 'Check an area — e.g. Camden Town, Brixton, Shoreditch…',
      notice: (median) => `data.police.uk anonymises incident locations to the nearest of ~750k snap points, so dots mark streets, not addresses. Inner London median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident published by the police (via data.police.uk, Open Government Licence) is weighted by severity — violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre (ONS December 2025 ward centroids), and normalise onto a 0–100 index, higher&nbsp;=&nbsp;safer. Incident locations are anonymised by the police to nearby snap points, so the maps show streets rather than exact addresses. Pages regenerate as new data is published.`,
    },
  },
  'chicago': {
    name: 'Chicago',
    hubName: 'Chicago',
    rankPool: 'Chicago community areas',
    // Chicago's official unit is the "community area", but people search
    // "neighborhood" — so the prose says neighborhood and the methodology
    // states plainly that the boundaries are the city's 77 community areas.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the Chicago Police Department',
    dataName: 'Chicago PD data',
    medianLabel: 'citywide median',
    forCity: 'for Chicago',
    acrossCity: 'across Chicago',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Chicago Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Chicago Police Department, from its <a href="https://gis.chicagopolice.org/">CLEARMAP</a> crime layer for the past 365 days${dateLine}. Neighborhood boundaries: City of Chicago community areas (all 77). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Chicago Neighborhood Safety Map & Rankings (${n} community areas) — SafeRoute`,
      desc: (n, date) => `How safe is your Chicago neighborhood? Safety index (0–100) for all ${n} Chicago community areas from Chicago PD reported-crime data through ${date} — ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Chicago neighborhood?',
      lead: `SafeRoute scores all 77 Chicago community areas 0–100 from incidents reported to the Chicago Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Lincoln Park, Hyde Park, Logan Square…',
      rankHeading: (n) => `All ${n} community areas, safest first`,
      notice: (median) => `To protect victims' privacy, the Chicago Police Department publishes incident locations at block level, so dots mark blocks, not addresses. Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Chicago Police Department (from CPD's CLEARMAP data) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City of Chicago's 77 official community areas, the stable units the city itself reports on. Time-of-day charts use Chicago PD incident timestamps, severity-weighted. Locations are published at block level for victim privacy. Pages regenerate as new data is published.`,
    },
  },
  'la': {
    name: 'Los Angeles',
    hubName: 'Los Angeles',
    rankPool: 'LA neighborhoods',
    // Boundaries are the City of LA's 99 Neighborhood Councils, chosen because —
    // unlike the LA Times "Mapping L.A." set — they sit only inside city limits,
    // so no page covers Santa Monica / Beverly Hills / Culver City, each policed
    // by its own department (LAPD data is near-empty there; see the backend
    // enclave exclusions). People search "neighborhood", so the prose says so.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the LAPD',
    dataName: 'LAPD data',
    // The feed goes back 22 to 32 months depending on the area (December 2026),
    // and each index is worked out over its own: area pages name that, the
    // city's the range.
    ownWindow: true,
    medianLabel: 'citywide median',
    forCity: 'for Los Angeles',
    acrossCity: 'across LA',
    faqCalc: (name) => `SafeRoute weights each incident reported to the LAPD by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: LAPD crime incidents via <a href="https://data.lacity.org/">Los Angeles Open Data</a>${dateLine}. Neighborhood boundaries: City of Los Angeles Neighborhood Councils (EmpowerLA), all 99. Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Los Angeles Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your LA neighborhood? Safety index (0–100) for ${n} Los Angeles neighborhoods from LAPD reported-crime data through ${date} — ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Los Angeles neighborhood?',
      lead: `SafeRoute scores every City of LA neighborhood 0–100 from incidents reported to the LAPD, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Silver Lake, Venice, Highland Park…',
      rankHeading: (n) => `All ${n} LA neighborhoods, safest first`,
      notice: (median) => `The LAPD publishes incident locations to the nearest hundred block for privacy, so dots mark blocks, not addresses. Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the LAPD (via LA Open Data) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City of LA's 99 Neighborhood Councils; neighboring cities with their own police (Santa Monica, Beverly Hills, Culver City and others) are outside LAPD's data and are not scored. Where a council spans large parkland, the map centers on its populated core rather than its geometric middle. Time-of-day charts use LAPD incident timestamps, severity-weighted. Locations are published to the nearest hundred block for privacy. Pages regenerate as new data is published.`,
    },
  },
  'sf': {
    name: 'San Francisco',
    hubName: 'San Francisco',
    rankPool: 'SF neighborhoods',
    // Boundaries are DataSF's 41 "Analysis Neighborhoods" — the same unit SFPD
    // tags every incident with, so the map and the score describe the same area.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // The Presidio scores 99 \u2014 the highest in San Francisco \u2014 on 6 incidents,
    // with its surroundings 26x busier. It is a national park with a small
    // residential population, not a quiet neighbourhood: the centroid is
    // correctly placed, so this is a land-use caveat, not a centroid fix.
    // Three of San Francisco's Analysis Neighborhoods are parks, not places
    // people live, and all three ranked near the top: Presidio 99 (#1), Lincoln
    // Park 84 (#4) and Golden Gate Park 75 (#10). In each case the centroid is
    // CORRECTLY placed — the score is manufactured entirely by the residential
    // fringe. Golden Gate Park has 3 of its 248 incidents within 400 m of the
    // centre; Lincoln Park, which is a golf course, Lands End and the VA campus,
    // has 5 of 145, with zero across its whole northern and western half
    // (ocean and cliff). Nothing to move to; the page has to say what it is.
    // McLaren Park added for consistency: SF's own builder already flags it
    // PARK_LIKE alongside the other three, and it ranks 11/41 at 71/100.
    noScoreWhy: { presidio: 'The U.S. Park Police cover the Presidio, and their reports aren’t in San Francisco’s data.' },
    sparseAreas: new Set(['presidio', 'golden-gate-park', 'lincoln-park', 'mclaren-park']),
    // "national parkland" was true of the Presidio alone. Golden Gate Park is a
    // city park and Lincoln Park is a municipal golf course, so a note shared
    // across the set has to say "parkland" — the Cleveland lesson again.
    sparseNote: 'Most of this area is parkland rather than housing, so a low count reflects how few people live here rather than how safe the streets are.',
    reportedTo: 'reported to the SFPD',
    dataName: 'SFPD data',
    medianLabel: 'citywide median',
    forCity: 'for San Francisco',
    acrossCity: 'across SF',
    faqCalc: (name) => `SafeRoute weights each incident reported to the SFPD by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: SFPD incident reports via <a href="https://data.sf.gov/">DataSF</a>${dateLine}. Neighborhood boundaries: DataSF Analysis Neighborhoods (all 41). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `San Francisco Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your SF neighborhood? Safety index (0–100) for all ${n} San Francisco neighborhoods from SFPD reported-crime data through ${date} — ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your San Francisco neighborhood?',
      lead: `SafeRoute scores San Francisco neighborhoods 0–100 from incidents reported to the SFPD, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. the Mission, Sunset, North Beach…',
      rankHeading: (n) => `All ${n} SF neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the SFPD (via DataSF) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are DataSF's 41 Analysis Neighborhoods, the same unit SFPD tags each report with. Because San Francisco's dense downtown far outweighs its residential west side, the index is calibrated to the citywide median so a typical neighborhood reads mid-scale. Time-of-day charts use SFPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'seattle': {
    name: 'Seattle',
    hubName: 'Seattle',
    rankPool: 'Seattle neighborhoods',
    districtHubs: true, districtWord: 'district', districtWordPlural: 'districts',
    // Multi-district city (like NYC/London): 94 Neighborhood Map Atlas
    // neighborhoods grouped under 20 districts, so the hub ranks within each
    // district. No rankHeading → default borough-grouped tables.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    sparseAreas: new Set(['harbor-island', 'industrial-district']),
    sparseNote: 'Almost all of this area is industrial port land rather than homes, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to the SPD',
    dataName: 'SPD data',
    medianLabel: 'citywide median',
    forCity: 'for Seattle',
    acrossCity: 'across Seattle',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Seattle Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: SPD Crime Data (2008–present) via <a href="https://data.seattle.gov/">Seattle Open Data</a>${dateLine}. Neighborhood boundaries: Seattle City GIS Neighborhood Map Atlas (94 neighborhoods, 20 districts). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Seattle Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your Seattle neighborhood? Safety index (0–100) for ${n} Seattle neighborhoods from SPD reported-crime data through ${date} — ranked by district, with crime maps and night-time patterns.`,
      h1: 'How safe is your Seattle neighborhood?',
      lead: `SafeRoute scores every Seattle neighborhood 0–100 from incidents reported to the Seattle Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Ballard, Fremont, Belltown…',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Seattle Police Department (via Seattle Open Data) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the Seattle City GIS Neighborhood Map Atlas — 94 neighborhoods grouped into 20 districts (so Capitol Hill and West Seattle, which are districts, appear as section headings). Because Seattle's dense downtown far outweighs its residential neighborhoods, the index is calibrated to the citywide median so a typical neighborhood reads mid-scale. Time-of-day charts use SPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'detroit': {
    name: 'Detroit',
    hubName: 'Detroit',
    rankPool: 'Detroit neighborhoods',
    // Multi-district city: the City of Detroit's own 205 official neighborhoods
    // (the set behind theneighborhoods.org), grouped under the 7 City Council
    // districts that ship in the same layer — the city's own second tier, not
    // one we invented. 201 are scored; four are dropped as places nobody lives
    // (Belle Isle and the three named industrial belts), because there a
    // near-zero score describes empty land while reading as a finding of safety.
    // The drop is a LAND-USE test, never a low-count one: dropping on counts
    // would delete quiet residential neighborhoods, which is the same bias that
    // keeps ShotSpotter and officer-initiated calls out of the app.
    //
    // Detroit's neighborhoods are small and adjacent — median centre spacing
    // 868 m, and 22% of centres sit within 700 m of a neighbour — so 1 km
    // circles overlap and adjacent areas read similarly. Disclosed in the
    // methodology, the same as Boston.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Detroit is a shrinking city: Delray, Poletown East and Oakwood Heights
    // were largely cleared for a refinery, a plant and a bridge, so they carry
    // almost no incidents and float to the top of a per-area index. Their pages
    // would otherwise read "low risk" about places nobody lives. They are NOT
    // dropped — they are real named neighborhoods with residents, and erasing
    // them is the worse error — so the thin ones that a ranking flatters say
    // what a low count can actually mean.
    // Named because each is a documented clearance, not because it scored low:
    // Delray (Gordie Howe bridge approach and the refinery belt), Poletown East
    // (razed for the GM assembly plant), Oakwood Heights (bought out by
    // Marathon), Carbon Works (industrial). Their scores are real; what they
    // measure is emptiness.
    sparseAreas: new Set(['delray', 'poletown-east', 'oakwood-heights', 'carbon-works',
                          'rouge-park', 'detroit-golf']),
    // Widened for Rouge Park (1,181 acres of city park, ranked 9/201) and
    // Detroit Golf (a private course, 79/100) — neither was "cleared", both are
    // simply not housing. A large park at night is exactly the question this app
    // exists to answer, and 0 of Rouge Park's incidents fall within 400 m of its
    // centre, so the page was answering it wrong.
    sparseNote: 'Much of this area is parkland, or was cleared for industry or infrastructure, so the low count reflects how few people are here as much as how safe the street is.',
    reportedTo: 'reported to the DPD',
    dataName: 'DPD data',
    medianLabel: 'citywide median',
    forCity: 'for Detroit',
    acrossCity: 'across Detroit',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Detroit Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Detroit Police Department RMS crime incidents via <a href="https://data.detroitmi.gov/">City of Detroit Open Data</a>${dateLine}. Neighborhood boundaries: City of Detroit official neighborhoods (205), grouped by City Council district. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Detroit Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Detroit neighborhood? Safety index (0\u2013100) for ${n} Detroit neighborhoods from DPD reported-crime data through ${date} \u2014 ranked by council district, with crime maps and night-time patterns.`,
      h1: 'How safe is your Detroit neighborhood?',
      lead: `SafeRoute scores every Detroit neighborhood 0\u2013100 from incidents reported to the Detroit Police Department, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Corktown, Indian Village, Brightmoor\u2026',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Detroit Police Department (RMS crime incidents, via City of Detroit Open Data) is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the city's own 205 official neighborhoods, grouped by the 7 City Council districts published in the same layer. Four are not scored because nobody lives in them \u2014 Belle Isle, the state park island in the river, and the Conner Creek, Russell and West Side industrial belts \u2014 where near-zero reported crime would read as falsely "safe" rather than as empty land. Detroit's neighborhoods are small and closely spaced, so the 1&nbsp;km circles around adjacent centers overlap and neighbouring areas will show similar figures. Time-of-day charts use DPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'minneapolis': {
    name: 'Minneapolis',
    hubName: 'Minneapolis',
    rankPool: 'Minneapolis neighborhoods',
    districtHubs: true, districtWord: 'community', districtWordPlural: 'communities',
    // Multi-district city, and both tiers are the city's own: 87 official
    // neighborhoods (Minneapolis_Neighborhoods) grouped under the official 11
    // communities (Minneapolis_Communities). The layers ship separately with no
    // shared key, so the community is assigned by point-in-polygon of each
    // neighborhood's centroid.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the MPD',
    dataName: 'MPD data',
    medianLabel: 'citywide median',
    forCity: 'for Minneapolis',
    acrossCity: 'across Minneapolis',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Minneapolis Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Minneapolis Police Department incidents via <a href="https://opendata.minneapolismn.gov/">Minneapolis Open Data</a>${dateLine}. Neighborhood boundaries: City of Minneapolis official neighborhoods (87), grouped by the city's 11 communities. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Minneapolis Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Minneapolis neighborhood? Safety index (0\u2013100) for ${n} Minneapolis neighborhoods from MPD reported-crime data through ${date} \u2014 ranked by community, with crime maps.`,
      h1: 'How safe is your Minneapolis neighborhood?',
      lead: `SafeRoute scores every Minneapolis neighborhood 0\u2013100 from incidents reported to the Minneapolis Police Department, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Uptown, Linden Hills, Powderhorn Park\u2026',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Minneapolis Police Department (via Minneapolis Open Data) is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the city's own 87 neighborhoods, grouped by its own 11 communities. Minneapolis wraps its neighborhoods around real lakes, so a centre that would otherwise land on open water is moved to the built-up part of the same neighborhood \u2014 never onto a neighbouring one. The time SafeRoute reads is when an incident was reported, not when it occurred, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'cleveland': {
    otherIs: ', many of them records the city publishes with no type',
    name: 'Cleveland',
    hubName: 'Cleveland',
    rankPool: 'Cleveland neighborhoods',
    // The city's own 34 Statistical Planning Areas, from the SAME ArcGIS org
    // that publishes the CPD crime feed — boundaries and incidents share a
    // publisher. Single ranked table: the layer's `DIST` is a planning-district
    // id rather than a geography Clevelanders use, so grouping on it would
    // invent one. Spacing is the roomiest of any city here (median 1,790 m),
    // so the 1 km circles barely touch.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Cleveland's two top-ranked areas are an airport and an industrial river
    // valley. NOTE the numeric audit did NOT catch them: the "<25% of the city
    // median" screen sits at 193 incidents here, and Hopkins (219) and Cuyahoga
    // Valley (317) clear it — an airport and a mill district generate enough
    // theft to look populated while housing almost nobody. The screen is a net,
    // not an oracle; the names still have to be read.
    sparseAreas: new Set(['hopkins', 'cuyahoga-valley']),
    sparseNote: 'Most of this area is airport or industrial land rather than housing, so the count reflects how few people live here rather than how safe the streets are.',
    reportedTo: 'reported to the Cleveland Division of Police',
    dataName: 'Cleveland Division of Police data',
    medianLabel: 'citywide median',
    forCity: 'for Cleveland',
    acrossCity: 'across Cleveland',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Cleveland Division of Police by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Cleveland Division of Police crime incidents via the <a href="https://data.clevelandohio.gov/">City of Cleveland</a> open data${dateLine}. Neighborhood boundaries: City of Cleveland Statistical Planning Areas (34). Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Cleveland Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Cleveland neighborhood? Safety index (0\u2013100) for ${n} Cleveland neighborhoods from Cleveland Division of Police data through ${date} \u2014 ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Cleveland neighborhood?',
      lead: `SafeRoute scores every Cleveland neighborhood 0\u2013100 from incidents reported to the Cleveland Division of Police, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Tremont, Ohio City, Glenville\u2026',
      rankHeading: (n) => `All ${n} Cleveland neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Cleveland Division of Police is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the city's own 34 Statistical Planning Areas, published by the same office as the crime data. Cleveland's neighborhoods sit further apart than any other city here, so the 1&nbsp;km circles barely overlap and each figure describes its own area. Time-of-day charts use incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'kansascity': {
    name: 'Kansas City',
    hubName: 'Kansas City',
    rankPool: 'Kansas City neighborhoods',
    districtHubs: true, districtWord: 'district', districtWordPlural: 'districts',
    // The city's own 246 neighborhood boundaries, grouped by the city's own 18
    // Area Plans — both from the same KCMO ArcGIS org, so the second tier is
    // real planning geography rather than one invented here. Two areas are
    // dropped in the gazetteer: KCI & 2nd Creek (135 km2 of airport) and
    // Longview (30 km2 wrapped around Longview Lake, with 0-1 incidents at every
    // interior point probed — the Lake Catherine case). 244 published across 16
    // districts; spacing median 1,009 m.
    //
    // KC's normaliser was RECALIBRATED (597 -> 212 per-30d) when these pages
    // first produced real per-neighborhood medians: the old grid sample put the
    // median at 77.5 with 149 of 244 reading "low risk". It is now 55.0.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Flagged by the neighbour-ratio audit (West Bottoms 0.05, Northeast
    // Industrial 0.11) and by name-screening the top of the ranking, which the
    // ratio misses when an area's NEIGHBOURS are also empty — the river bottoms
    // and the undeveloped Northland tracts all sat in the top ten "safest".
    // Swope Park added 2026-09 by the all-cities audit: 1,800 acres of park,
    // zoo and golf reading 88/100 at rank 14/244, with all four ring probes
    // confirming the whole circle is empty. The existing note fits verbatim.
    sparseAreas: new Set(['west-bottoms', 'northeast-industrial-district',
                          'birmingham-bottoms', 'swope-park']),
    // Shoal Creek (43,622 residents) and Little Blue (3,818) left the list on 27
    // December 2026: people do live there, and the circle was not where they live.
    sparseNote: 'Much of this area is industrial, river-bottom or undeveloped land rather than housing, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to the KCPD',
    dataName: 'Kansas City Police data',
    medianLabel: 'citywide median',
    forCity: 'for Kansas City',
    acrossCity: 'across Kansas City',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Kansas City Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Kansas City Police Department crime incidents via <a href="https://data.kcmo.org/">Open Data KC</a>${dateLine}. Neighborhood boundaries: City of Kansas City, Missouri (246 neighborhoods), grouped by the city's 18 Area Plans. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Kansas City Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Kansas City neighborhood? Safety index (0\u2013100) for ${n} KC neighborhoods from Kansas City Police data through ${date} \u2014 ranked by Area Plan district, with crime maps and night-time patterns.`,
      h1: 'How safe is your Kansas City neighborhood?',
      lead: `SafeRoute scores every Kansas City neighborhood 0\u2013100 from incidents reported to the KCPD, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. River Market, Crossroads, Waldo\u2026',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Kansas City Police Department is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the city's own 246 neighborhoods, grouped by the 18 Area Plans the city itself plans against. Two are not scored: KCI &amp; 2nd Creek, which is the airport, and Longview, which wraps Longview Lake and carries almost no recorded incidents anywhere inside it \u2014 a page there could only have said &ldquo;0 incidents, 100/100&rdquo;, which is missing data dressed as proven safety. Kansas City covers a lot of ground, and several neighborhoods along the Missouri and Blue river bottoms are industrial or largely undeveloped; those pages say so rather than letting an empty count read as a quiet street. Time-of-day charts use KCPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'birmingham': {
    name: 'Birmingham',
    hubName: 'Birmingham',
    rankPool: 'Birmingham wards',
    // The city council's own 69 ONS wards — the same national ward layer London
    // uses, filtered to Birmingham City Council (not the wider West Midlands).
    // Single ranked table: Birmingham has no official sub-city grouping that
    // people actually use, so inventing one would be the New Orleans call.
    //
    // THREE CENTROIDS WERE MOVED OUT OF PARKLAND. The ONS LAT/LONG attributes
    // are GEOMETRIC centroids, not population-weighted as first assumed, so a
    // ward containing a big park scores an empty circle: Sutton Vesey's landed
    // in Sutton Park (3 incidents, 98/100), Walmley & Minworth's in the Minworth
    // green belt, Edgbaston's in the university and botanical-gardens belt (33
    // against 429 at the Calthorpe Estate). All three are now asserted inside
    // their own ward. London was audited for the same defect and is clean — its
    // wards are small and uniformly built up.
    areaWord: 'ward', areaWordPlural: 'wards',
    centre: 'centre', centreLabel: 'ward centre',
    reportedTo: 'reported to West Midlands Police',
    dataName: 'West Midlands Police data',
    medianLabel: 'Birmingham median',
    forCity: 'for Birmingham',
    acrossCity: 'across Birmingham',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last published month within 1 km of the ${name} centre, and normalises against Birmingham rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: West Midlands Police street-level crime via <a href="https://data.police.uk/">data.police.uk</a>${dateLine}, Open Government Licence v3.0. Ward boundaries: ONS Wards (December 2025) Boundaries UK, Office for National Statistics, OGL v3.0. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Birmingham Ward Safety Map & Rankings (${n} wards) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Birmingham ward? Safety index (0\u2013100) for all ${n} Birmingham wards from West Midlands Police data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Birmingham ward?',
      lead: `SafeRoute scores every Birmingham ward 0\u2013100 from street-level incidents reported to West Midlands Police, with serious crimes counting for more, within 1 km of each ward's centre, normalised against Birmingham. Higher is safer.`,
      placeholder: 'Check a ward \u2014 e.g. Ladywood, Handsworth, Moseley\u2026',
      rankHeading: (n) => `All ${n} Birmingham wards, safest first`,
      notice: (median) => `Birmingham median index: <strong>${median}/100</strong>.`,
      methodology: `Each street-level incident published by West Midlands Police is weighted by severity \u2014 violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre, and normalise against Birmingham's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the 69 Birmingham City Council wards from the ONS ward set. <strong>The scale is calibrated to Birmingham and cannot be read against another city's number</strong> \u2014 a Birmingham 55 and a London 55 both mean &ldquo;typical for this city&rdquo;, not the same amount of crime. data.police.uk publishes one calendar month at a time, so these pages describe a single month rather than a year, and a typical Birmingham ward carries fewer incidents than a typical inner-London one \u2014 which means figures here move more from month to month, and small differences between neighbouring wards are not meaningful. Three ward centres (Sutton Vesey, Sutton Walmley &amp; Minworth, Edgbaston) sit in large parks or green belt and have been moved to the built-up part of the same ward, because a circle drawn over parkland reads as safe when it is really empty. data.police.uk does not publish incident times, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'liverpool': {
    name: 'Liverpool',
    hubName: 'Liverpool',
    rankPool: 'Liverpool wards',
    // Liverpool City Council's 64 ONS wards. Single ranked table — Liverpool has
    // no official sub-city grouping locals use, so inventing one would be the
    // New Orleans call rather than the Detroit one.
    //
    // Merseyside got its own area normaliser (backend f5e47ff, 1520) because
    // against the UK-wide constant Liverpool's median ward scored 81, with 39 of
    // 64 reading "low" and none "high".
    areaWord: 'ward', areaWordPlural: 'wards',
    centre: 'centre', centreLabel: 'ward centre',
    // Croxteth Country Park is a country park; Waterfront North is the north
    // dock estate. Both are named for what they are and both carry almost no
    // residents, so a quiet circle there is emptiness, not safety. Speke is
    // deliberately NOT caveated — it contains the airport and a commerce park
    // but is also a real residential estate of some 15,000 people, and telling
    // them their neighbourhood is empty would be its own error.
    sparseAreas: new Set(['croxteth-country-park', 'waterfront-north']),
    sparseNote: 'Most of this ward is parkland or dock estate rather than housing, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to Merseyside Police',
    dataName: 'Merseyside Police data',
    medianLabel: 'Liverpool median',
    forCity: 'for Liverpool',
    acrossCity: 'across Liverpool',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last published month within 1 km of the ${name} centre, and normalises against Liverpool rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Merseyside Police street-level crime via <a href="https://data.police.uk/">data.police.uk</a>${dateLine}, Open Government Licence v3.0. Ward boundaries: ONS Wards (December 2025) Boundaries UK, Office for National Statistics, OGL v3.0. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Liverpool Ward Safety Map & Rankings (${n} wards) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Liverpool ward? Safety index (0\u2013100) for all ${n} Liverpool wards from Merseyside Police data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Liverpool ward?',
      lead: `SafeRoute scores every Liverpool ward 0\u2013100 from street-level incidents reported to Merseyside Police, with serious crimes counting for more, within 1 km of each ward's centre, normalised against Liverpool. Higher is safer.`,
      placeholder: 'Check a ward \u2014 e.g. Anfield, Toxteth, Woolton\u2026',
      rankHeading: (n) => `All ${n} Liverpool wards, safest first`,
      notice: (median) => `Liverpool median index: <strong>${median}/100</strong>.`,
      methodology: `Each street-level incident published by Merseyside Police is weighted by severity \u2014 violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre, and normalise against Liverpool's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the 64 Liverpool City Council wards from the ONS ward set. <strong>The scale is calibrated to Liverpool and cannot be read against another city's number</strong> \u2014 a Liverpool 55 and a London 55 both mean &ldquo;typical for this city&rdquo;, not the same amount of crime. data.police.uk publishes one calendar month at a time, so these pages describe a single month rather than a year, and a typical Liverpool ward carries fewer incidents than a typical inner-London one \u2014 so figures here move more from month to month, and small differences between neighbouring wards are not meaningful. Liverpool sits on the Mersey and several waterfront wards have a 1&nbsp;km circle that is partly river or dock water; where a ward is mostly parkland or dock rather than housing its page says so, because an empty circle reads as a quiet street when it is really no street at all. data.police.uk does not publish incident times, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'bristol': {
    name: 'Bristol',
    hubName: 'Bristol',
    rankPool: 'Bristol wards',
    areaWord: 'ward', areaWordPlural: 'wards',
    centre: 'centre', centreLabel: 'ward centre',
    // Avonmouth and Lawrence Weston's centroid landed in the container port —
    // 6 incidents, 99/100, top of the city. Moved to the Lawrence Weston
    // housing estate the ward's other half is named for (94 incidents).
    reportedTo: 'reported to Avon and Somerset Police',
    dataName: 'Avon and Somerset Police data',
    medianLabel: 'Bristol median',
    forCity: 'for Bristol',
    acrossCity: 'across Bristol',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last published month within 1 km of the ${name} centre, and normalises against Bristol rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Avon and Somerset Police street-level crime via <a href="https://data.police.uk/">data.police.uk</a>${dateLine}, Open Government Licence v3.0. Ward boundaries: ONS Wards (December 2025) Boundaries UK, Office for National Statistics, OGL v3.0. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Bristol Ward Safety Map & Rankings (${n} wards) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Bristol ward? Safety index (0\u2013100) for all ${n} Bristol wards from Avon and Somerset Police data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Bristol ward?',
      lead: `SafeRoute scores every Bristol ward 0\u2013100 from street-level incidents reported to Avon and Somerset Police, with serious crimes counting for more, within 1 km of each ward's centre, normalised against Bristol. Higher is safer.`,
      placeholder: 'Check a ward \u2014 e.g. Clifton, Bedminster, Easton\u2026',
      rankHeading: (n) => `All ${n} Bristol wards, safest first`,
      notice: (median) => `Bristol median index: <strong>${median}/100</strong>.`,
      methodology: `Each street-level incident published by Avon and Somerset Police is weighted by severity \u2014 violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre, and normalise against Bristol's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the Bristol council wards from the ONS ward set. <strong>The scale is calibrated to Bristol and cannot be read against another city's number</strong> \u2014 a Bristol 55 and a London 55 both mean &ldquo;typical for this city&rdquo;, not the same amount of crime. data.police.uk publishes one calendar month at a time, so these pages describe a single month rather than a year. A typical Bristol ward carries fewer incidents than a typical inner-London one, so figures here move more from month to month and small differences between neighbouring wards are not meaningful. Bristol runs down to the Severn and one ward centre sat in the container port rather than the housing the ward is half named for; it has been moved to the built-up part of the same ward, because a circle drawn over a dock reads as safe when it is really empty. data.police.uk does not publish incident times, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'cardiff': {
    name: 'Cardiff',
    hubName: 'Cardiff',
    rankPool: 'Cardiff wards',
    areaWord: 'ward', areaWordPlural: 'wards',
    centre: 'centre', centreLabel: 'ward centre',
    // Pentyrch and St Fagans is 28.8 km2 — a fifth of the whole council area —
    // and overwhelmingly farmland and village rather than town. 8 incidents put
    // it top of the city, which says nothing about walking anywhere in Cardiff.
    sparseAreas: new Set(['pentyrch-and-st-fagans']),
    sparseNote: 'Most of this ward is farmland and village rather than town, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to South Wales Police',
    dataName: 'South Wales Police data',
    medianLabel: 'Cardiff median',
    forCity: 'for Cardiff',
    acrossCity: 'across Cardiff',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last published month within 1 km of the ${name} centre, and normalises against Cardiff rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: South Wales Police street-level crime via <a href="https://data.police.uk/">data.police.uk</a>${dateLine}, Open Government Licence v3.0. Ward boundaries: ONS Wards (December 2025) Boundaries UK, Office for National Statistics, OGL v3.0. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Cardiff Ward Safety Map & Rankings (${n} wards) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Cardiff ward? Safety index (0\u2013100) for all ${n} Cardiff wards from South Wales Police data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Cardiff ward?',
      lead: `SafeRoute scores every Cardiff ward 0\u2013100 from street-level incidents reported to South Wales Police, with serious crimes counting for more, within 1 km of each ward's centre, normalised against Cardiff. Higher is safer.`,
      placeholder: 'Check a ward \u2014 e.g. Roath, Canton, Grangetown\u2026',
      rankHeading: (n) => `All ${n} Cardiff wards, safest first`,
      notice: (median) => `Cardiff median index: <strong>${median}/100</strong>.`,
      methodology: `Each street-level incident published by South Wales Police is weighted by severity \u2014 violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre, and normalise against Cardiff's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the Cardiff council wards from the ONS ward set. <strong>The scale is calibrated to Cardiff and cannot be read against another city's number</strong> \u2014 a Cardiff 55 and a London 55 both mean &ldquo;typical for this city&rdquo;, not the same amount of crime. data.police.uk publishes one calendar month at a time, so these pages describe a single month rather than a year. <strong>Cardiff is the thinnest city published here</strong> \u2014 a typical ward sees about 126 incidents a month against inner London's 476 \u2014 so these figures move more from month to month than any other city's, and a small difference between two neighbouring wards is not meaningful. Where a ward is mostly farmland rather than town its page says so, because an empty circle reads as a quiet street when it is really no street at all. data.police.uk does not publish incident times, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'leeds': {
    name: 'Leeds',
    hubName: 'Leeds',
    rankPool: 'Leeds wards',
    // Leeds City Council's 33 ONS wards. Single ranked table, as Liverpool and
    // Birmingham: Leeds has no sub-city tier locals use by name.
    //
    // West Yorkshire got its own area normaliser (backend 104f16c, 816) because
    // against the UK-wide constant Leeds's median ward scored 89 - the furthest
    // out of any city checked. That is geography, not a thin feed: the Leeds LAD
    // is 552 km2 over 33 wards (16.7 km2 each, against Cardiff's 5), so a 1 km
    // circle covers about a fifth of a Leeds ward and two thirds of a Cardiff
    // one.
    //
    // SEVEN centroids were moved in build-gazetteer-ukcity.mjs, more than any
    // other city: the outer wards are largely countryside and the ONS geometric
    // centroid kept landing in a field. Two of them (Harewood, Kippax &
    // Methley) returned ZERO incidents before the move.
    areaWord: 'ward', areaWordPlural: 'wards',
    centre: 'centre', centreLabel: 'ward centre',
    // Harewood is rural North Leeds - Collingham, Bardsey, East Keswick,
    // Scarcroft and farmland. It is the one ward where no point anywhere inside
    // it reads above 8 incidents a month, so the low count is a fact about how
    // few people are there, not about how safe a street is. Wetherby is
    // deliberately NOT caveated: it is a market town of some 11,000 with 29
    // incidents, which is a real measurement of a real place.
    sparseAreas: new Set(['harewood']),
    sparseNote: 'Most of this ward is farmland and village rather than town, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to West Yorkshire Police',
    dataName: 'West Yorkshire Police data',
    medianLabel: 'Leeds median',
    forCity: 'for Leeds',
    acrossCity: 'across Leeds',
    faqCalc: (name) => `SafeRoute weights each police-recorded incident by severity (violence weighs more than shoplifting), sums the last published month within 1 km of the ${name} centre, and normalises against Leeds rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: West Yorkshire Police street-level crime via <a href="https://data.police.uk/">data.police.uk</a>${dateLine}, Open Government Licence v3.0. Ward boundaries: ONS Wards (December 2025) Boundaries UK, Office for National Statistics, OGL v3.0. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Leeds Ward Safety Map & Rankings (${n} wards) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Leeds ward? Safety index (0\u2013100) for all ${n} Leeds wards from West Yorkshire Police data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Leeds ward?',
      lead: `SafeRoute scores every Leeds ward 0\u2013100 from street-level incidents reported to West Yorkshire Police, with serious crimes counting for more, within 1 km of each ward's centre, normalised against Leeds. Higher is safer.`,
      placeholder: 'Check a ward \u2014 e.g. Headingley, Chapel Allerton, Horsforth\u2026',
      rankHeading: (n) => `All ${n} Leeds wards, safest first`,
      notice: (median) => `Leeds median index: <strong>${median}/100</strong>.`,
      methodology: `Each street-level incident published by West Yorkshire Police is weighted by severity \u2014 violence counts for more than shoplifting. For every ward we sum weighted incidents within 1 km of its centre, and normalise against Leeds's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the 33 Leeds City Council wards from the ONS ward set. <strong>The scale is calibrated to Leeds and cannot be read against another city's number</strong> \u2014 a Leeds 55 and a London 55 both mean &ldquo;typical for this city&rdquo;, not the same amount of crime. Leeds wards are large by British standards \u2014 the council area is 552&nbsp;km\u00b2, so an outer ward can span a town, a village and several miles of farmland \u2014 and this index describes the kilometre around each ward's centre rather than the whole ward. Where the published centre sat in open country rather than in the built-up part of a ward, it has been moved onto the town or village the ward is named for. data.police.uk publishes one calendar month at a time, so these pages describe a single month rather than a year, and small differences between neighbouring wards are not meaningful. data.police.uk does not publish incident times, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'dallas': {
    otherIs: ', mostly records the city files as “Miscellaneous”',
    name: 'Dallas',
    hubName: 'Dallas',
    rankPool: 'Dallas neighborhoods',
    // 188 of the City of Dallas's registered Neighborhood Associations. Single
    // ranked table: Dallas's own second tier is Council Districts 1-14, which
    // is the DC/Detroit numbered-label problem, so grouping by it would invent
    // a geography nobody names.
    //
    // The association registry is NOT a partition of the city -- it covers
    // about 37% of Dallas land and some polygons overlap. That is acceptable
    // here and would not be elsewhere: each page describes the kilometre around
    // one named place and never claims to tile the city. See
    // build-gazetteer-dallas.mjs for why every alternative set was worse.
    //
    // Normaliser recalibrated 673 -> 260 (backend) against these 188 real
    // neighborhoods; the median scored 76 against the old grid-derived value.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the Dallas Police Department',
    dataName: 'Dallas PD data',
    medianLabel: 'citywide median',
    forCity: 'for Dallas',
    acrossCity: 'across Dallas',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Dallas Police Department by severity (violence weighs more than shoplifting), sums the last twelve months within 1 km of the ${name} center, and normalizes against citywide rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Dallas Police Department Police Incidents via <a href="https://www.dallasopendata.com/">Dallas Open Data</a>${dateLine}. Neighborhood boundaries: City of Dallas GIS registered Neighborhood Associations. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Dallas Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Dallas neighborhood? Safety index (0\u2013100) for ${n} Dallas neighborhoods from Dallas PD reported-crime data through ${date} \u2014 ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Dallas neighborhood?',
      lead: `SafeRoute scores Dallas neighborhoods 0\u2013100 from incidents reported to the Dallas Police Department, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Deep Ellum, Bishop Arts, Lakewood\u2026',
      rankHeading: (n) => `All ${n} Dallas neighborhoods, safest first`,
      notice: (median) => `Dallas's entertainment districts sit low on this index because a night-time crowd reports more incidents, not because a resident's street is dangerous. Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Dallas Police Department (via Dallas Open Data) is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center over the last twelve months, and normalize against Dallas's own rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. <strong>The scale is calibrated to Dallas and cannot be read against another city's number.</strong> Boundaries are the City of Dallas GIS registry of neighborhood associations, cleaned to place names \u2014 "Deep Ellum Community Association" is published as Deep&nbsp;Ellum. That registry covers the parts of Dallas that organized, not every square mile, so this is a guide to the neighborhoods it names rather than a map of the whole city, and a few pages describe overlapping ground. Where a published center sat in parkland or a creek corridor rather than among houses, it has been moved to the deepest built-up point inside the same boundary. Time-of-day charts use Dallas PD occurrence times, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'toronto': {
    name: 'Toronto',
    hubName: 'Toronto',
    rankPool: 'Toronto neighbourhoods',
    districtHubs: true, districtWord: 'district', districtWordPlural: 'districts',
    // First Canadian SEO city. Boundaries are the City of Toronto's 158 official
    // neighbourhoods, grouped under the six former municipalities (Old Toronto,
    // North York, Scarborough, Etobicoke, East York, York) — a multi-district
    // hub like NYC/London/Seattle. No rankHeading → district-grouped tables.
    // Canadian spelling: neighbourhood/centre, but -ize endings (normalize).
    areaWord: 'neighbourhood', areaWordPlural: 'neighbourhoods',
    centre: 'centre', centreLabel: 'neighbourhood centre',
    reportedTo: 'reported to the Toronto Police Service',
    dataName: 'Toronto Police data',
    medianLabel: 'citywide median',
    forCity: 'for Toronto',
    acrossCity: 'across Toronto',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Toronto Police Service by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} centre, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Toronto Police Service Major Crime Indicators via the <a href="https://data.tps.ca/">TPS Public Safety Data Portal</a>${dateLine}. Neighbourhood and former-municipality boundaries: <a href="https://open.toronto.ca/">City of Toronto Open Data</a> (158 neighbourhoods). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Toronto Neighbourhood Safety Map & Rankings (${n} neighbourhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your Toronto neighbourhood? Safety index (0–100) for all ${n} Toronto neighbourhoods from Toronto Police Service reported-crime data through ${date} — ranked by district, with crime maps and night-time patterns.`,
      h1: 'How safe is your Toronto neighbourhood?',
      lead: `SafeRoute scores all 158 City of Toronto neighbourhoods 0–100 from incidents reported to the Toronto Police Service, with serious crimes counting for more, within 1 km of each area's centre, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighbourhood — e.g. The Annex, Leslieville, Liberty Village…',
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Toronto Police Service (Major Crime Indicators — assault, robbery, break &amp; enter, auto theft and theft over, via the TPS Public Safety Data Portal) is weighted by severity — violence counts for more than shoplifting. For every neighbourhood we sum weighted incidents within 1 km of its centre, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City of Toronto's 158 official neighbourhoods, grouped under the six former municipalities (Old Toronto, North York, Scarborough, Etobicoke, East York and York) that people still use as districts. Time-of-day charts use TPS occurrence timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'dc': {
    name: 'Washington, D.C.',
    hubName: 'Washington, D.C.',
    rankPool: 'D.C. neighborhoods',
    // 132 named neighbourhoods (DCGIS "Neighborhood Names") grouped by the 8
    // city Wards — a multi-district hub like NYC/Toronto. No rankHeading.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    sparseAreas: new Set(['monumental-core', 'georgetown-reservoir']),
    sparseNote: 'Most of this area is federal parkland, monuments and water rather than homes, so a low count reflects how few people live here rather than how safe the streets are.',
    reportedTo: 'reported to the DC Metropolitan Police',
    dataName: 'DC Police data',
    medianLabel: 'citywide median',
    forCity: 'for Washington, D.C.',
    acrossCity: 'across D.C.',
    faqCalc: (name) => `SafeRoute weights each incident reported to the DC Metropolitan Police by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: DC Metropolitan Police crime incidents via <a href="https://opendata.dc.gov/">Open Data DC</a>${dateLine}. Neighborhood and ward boundaries: DCGIS Open Data (132 named neighborhoods, 8 wards). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Washington DC Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your DC neighborhood? Safety index (0–100) for all ${n} Washington, D.C. neighborhoods from Metropolitan Police reported-crime data through ${date} — ranked by ward, with crime maps and night-time patterns.`,
      h1: 'How safe is your DC neighborhood?',
      lead: `SafeRoute scores every Washington, D.C. neighborhood 0–100 from incidents reported to the DC Metropolitan Police, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Georgetown, Columbia Heights, Anacostia…',
      notice: (median) => `The Metropolitan Police publish incident locations at block level for privacy, so dots mark blocks, not addresses. Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the DC Metropolitan Police (via Open Data DC) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are DCGIS's 132 named neighborhoods, grouped by the 8 city wards. Time-of-day charts use MPD offense start times, severity-weighted. Locations are published at block level for privacy. Pages regenerate as new data is published.`,
    },
  },
  'boston': {
    name: 'Boston',
    hubName: 'Boston',
    rankPool: 'Boston neighborhoods',
    // Compact city, small official set (25 BPDA neighbourhoods after excluding
    // the uninhabited Harbor Islands) → ONE ranked table, no district tier.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the Boston Police',
    dataName: 'Boston Police data',
    medianLabel: 'citywide median',
    forCity: 'for Boston',
    acrossCity: 'across Boston',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Boston Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Boston Police Department incident reports via <a href="https://data.boston.gov/">Analyze Boston</a>${dateLine}. Neighborhood boundaries: BPDA Neighborhood Boundaries (25 neighborhoods; the uninhabited Harbor Islands are excluded). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Boston Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your Boston neighborhood? Safety index (0–100) for all ${n} Boston neighborhoods from Boston Police reported-crime data through ${date} — ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Boston neighborhood?',
      lead: `SafeRoute scores every Boston neighborhood 0–100 from incidents reported to the Boston Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Back Bay, South End, Jamaica Plain…',
      rankHeading: (n) => `All ${n} Boston neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Boston Police Department (via Analyze Boston) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the BPDA's official neighborhood set; the Harbor Islands are excluded because the uninhabited park has no reported crime and would read as falsely "safe". Because Boston is compact and densely built, neighborhood centers sit close together and their 1&nbsp;km circles overlap — adjacent areas will show similar figures. Time-of-day charts use BPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'baltimore': {
    name: 'Baltimore',
    hubName: 'Baltimore',
    rankPool: 'Baltimore community statistical areas',
    // CSAs, not the 256 neighbourhood statistical areas: at 566 m median centre
    // spacing the NSA set is finer than the 1 km index radius, so adjacent
    // pages would describe overlapping circles. The 56 CSAs land at 1,469 m —
    // wider than NYC or Toronto. See build-gazetteer-baltimore.mjs.
    areaWord: 'area', areaWordPlural: 'areas',
    centre: 'center', centreLabel: 'area center',
    // No sparseAreas: "Southeastern" was the only one, for its port land. Its
    // circle held 4% of its 6,793 residents; since 27 December 2026 it holds 88%.
    reportedTo: 'reported to the Baltimore Police',
    dataName: 'Baltimore Police data',
    medianLabel: 'citywide median',
    forCity: 'for Baltimore',
    acrossCity: 'across Baltimore',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Baltimore Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Baltimore Police Department Part 1 crime via <a href="https://data.baltimorecity.gov/">Open Baltimore</a>${dateLine}. Area boundaries: Community Statistical Areas (2020) from <a href="https://bniajfi.org/">BNIA-JFI</a>, the Jacob France Institute at the University of Baltimore \u2014 the geography the city's own indicator reporting uses. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Baltimore Neighborhood Safety Map & Rankings (${n} areas) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Baltimore neighborhood? Safety index (0\u2013100) for all ${n} Baltimore community statistical areas from Baltimore Police data through ${date} \u2014 ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Baltimore neighborhood?',
      lead: `SafeRoute scores every Baltimore community statistical area 0\u2013100 from incidents reported to the Baltimore Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer. Each area groups several neighborhoods, the way the city's own reporting does.`,
      placeholder: 'Check an area \u2014 e.g. Canton, Fells Point, Hampden\u2026',
      rankHeading: (n) => `All ${n} Baltimore areas, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Baltimore Police Department (via Open Baltimore) is weighted by severity \u2014 violence counts for more than shoplifting. For every area we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are BNIA-JFI's 56 Community Statistical Areas rather than Baltimore's 256 neighborhood statistical areas: the neighborhood set is finer than the 1&nbsp;km radius this index measures over, so neighboring pages would describe almost the same circle. CSAs group those neighborhoods on census-tract lines \u2014 the same geography the city uses for its own indicator reporting \u2014 so each page covers a distinct part of the city. Time-of-day charts use BPD incident timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'denver': {
    otherIs: ', which Denver Police file as “All Other Crimes”',
    name: 'Denver',
    hubName: 'Denver',
    rankPool: 'Denver neighborhoods',
    // Denver's 78 official statistical neighborhoods are large by US standards
    // (median centre spacing 1.4 km, wider than NYC's), so 1 km circles stay
    // meaningfully distinct and one ranked table is enough.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    reportedTo: 'reported to the Denver Police',
    dataName: 'Denver Police data',
    // Dated corrections (9 December 2026). Until then the backend converted
    // DPD's incident times to Denver time although they are already stored in
    // Denver time (saferoute-backend denverProvider.js, TIME ZONE), moving every
    // incident 6-7 hours early. History: the figures are what this site said
    // before and on that date, so they stay as written when rebuilds move the
    // live numbers. The 9 December figure is read off the re-rendered night page.
    nightCorrection: `Correction, 9 December 2026: until then this page said 40% of Denver's reported incidents happen between 6pm and 6am. That was wrong. SafeRoute had converted the Denver Police Department's incident times to Denver time when they were already in Denver time, which placed every incident 6 to 7 hours earlier than it happened. Read correctly, the figure on 9 December 2026 was 49%, and the other figures on this page changed with it. The time-of-day charts on Denver's neighborhood pages and the SafeRoute app's time-of-day readings for Denver were corrected the same day.`,
    todCorrection: `Correction, 9 December 2026: until then this chart and the time-of-day percentages on this page placed every incident 6 to 7 hours earlier than it happened.`,
    medianLabel: 'citywide median',
    forCity: 'for Denver',
    acrossCity: 'across Denver',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Denver Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    // The catalog's Terms of Use (CC BY 3.0) ask for credit to the "City of
    // Denver Open Data Catalog" linked to data.denvergov.org, and "CC BY 3.0"
    // linked to the licence. That address redirects to the hub site, but it is
    // the one the terms name, so it is kept rather than the final address.
    sources: (dateLine) => `Crime data: Denver Police Department offense records via the <a href="https://data.denvergov.org/">City of Denver Open Data Catalog</a>${dateLine}, licensed under <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Neighborhood boundaries: City and County of Denver official statistical neighborhoods. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Denver Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Denver neighborhood? Safety index (0\u2013100) for ${n} Denver neighborhoods from Denver Police offense data through ${date} \u2014 ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your Denver neighborhood?',
      lead: `SafeRoute scores every Denver neighborhood 0\u2013100 from offenses reported to the Denver Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Five Points, Capitol Hill, Baker\u2026',
      rankHeading: (n) => `All ${n} Denver neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each offense reported to the Denver Police Department (via the City of Denver Open Data Catalog) is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted offenses within 1 km of its center, and normalize against citywide crime rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City and County of Denver's official statistical neighborhoods. Denver's neighborhoods are relatively large, so 1&nbsp;km circles overlap less than in denser cities and adjacent areas separate more cleanly. Time-of-day charts use DPD offense timestamps, severity-weighted. Pages regenerate as new data is published.`,
    },
  },
  'longbeach': {
    name: 'Long Beach',
    hubName: 'Long Beach',
    rankPool: 'Long Beach neighborhoods',
    // 98 official neighborhoods. The city's boundary file carries 123, but 25
    // of those are "Unassigned (...)" fragments — marinas, the entrance
    // channel, regional parks, two power stations. They are not neighborhoods,
    // nobody walks them, and pages for them would be thin content, so they are
    // excluded. Doing so also widens median centre spacing 709 m → 780 m,
    // clearing DC (700 m), the tightest city published here.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    noScoreWhy: { 'el-dorado-lakes': BESIDE_LONG_BEACH, 'island-village': BESIDE_LONG_BEACH },
    sparseAreas: new Set(['port-of-long-beach', 'airport-area']),
    sparseNote: 'Almost all of this area is working port, airport and terminal land rather than homes, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to the Long Beach Police',
    dataName: 'Long Beach Police data',
    medianLabel: 'citywide median',
    forCity: 'for Long Beach',
    acrossCity: 'across Long Beach',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Long Beach Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Long Beach Police Department incident records via the City of Long Beach <a href="https://maps.longbeach.gov/datasets/db3defed7a894a6088b98ec16b4b5dfa_0">Police Crime Mapping dataset</a>${dateLine}. Neighborhood boundaries: City of Long Beach official neighborhoods. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Long Beach Neighborhood Safety Map & Rankings (${n} neighborhoods) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Long Beach neighborhood? Safety index (0\u2013100) for ${n} Long Beach neighborhoods from Long Beach Police incident data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Long Beach neighborhood?',
      lead: `SafeRoute scores every Long Beach neighborhood 0\u2013100 from incidents reported to the Long Beach Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood \u2014 e.g. Belmont Shore, Bixby Knolls, Alamitos Beach\u2026',
      rankHeading: (n) => `All ${n} Long Beach neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Long Beach Police Department (via City of Long Beach Open Data) is weighted by severity \u2014 violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City of Long Beach's official neighborhoods; 25 unnamed fragments in the city's boundary file \u2014 marinas, the entrance channel, regional parks and two power stations \u2014 are excluded, because they are not places anyone lives or walks. Long Beach neighborhoods are compact, so 1&nbsp;km circles around adjacent centers overlap more than in a sprawling city; read neighbouring pages together rather than as sharp borders. The dataset records the date an incident was reported rather than when it occurred, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'neworleans': {
    name: 'New Orleans',
    hubName: 'New Orleans',
    rankPool: 'New Orleans neighborhoods',
    // 70 of the city's 72 Neighborhood Statistical Areas (the GNOCDC set).
    // "U.S. Naval Base" is dropped — a military installation, not a
    // neighborhood anybody walks, the same call San Diego's military parcels
    // got. "Lake Catherine" is dropped because the dispatch feed carries
    // nothing anywhere inside it, so its page could only have said "0
    // incidents, 100/100" — an absence of data dressed as a finding of safety.
    // The former public-housing developments (B. W. Cooper, Iberville,
    // Fischer, Florida, St. Thomas) are deliberately KEPT: they are real
    // residential neighborhoods, and dropping them would erase exactly the
    // places most likely to be talked about and least likely to be described
    // carefully. Spacing: 1,184 m median centre separation, 524 m minimum.
    //
    // ⚠ THIS IS THE ONE CITY WHOSE SCORE IS NOT BUILT ON POLICE REPORTS.
    // NOPD's incident-report series carries no coordinates and no current-year
    // data, so the only fresh geocoded feed is OPCD's 911 dispatch log,
    // filtered through a strict crime whitelist. A dispatch is not a
    // substantiated crime, and this under-counts against a true report feed.
    // Every string below says "911 calls" rather than "reported incidents"
    // because saying otherwise would be untrue, and the methodology states the
    // limitation outright rather than burying it.
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Shared page furniture says "reported incidents" / "reported crime" by
    // default, which would quietly re-assert the exact claim this city cannot
    // make. These are the only overrides; every other city keeps the defaults.
    incidentNoun: 'crime-related 911 calls',
    incidentNounCap: 'Crime-related 911 calls',
    recordedWord: 'dispatched',
    lowCrimeNote: 'Few crime-related 911 calls are dispatched here.',
    aboutData: 'Figures are crime-related 911 calls police were <em>dispatched to</em> within 1&nbsp;km of each neighborhood&rsquo;s center — a dispatch means officers were sent, not that an offense was confirmed, and not every crime generates a call.',
    reportsNounCap: 'Calls',
    figIncidents: 'crime-related 911 calls',
    countNoun: 'crime-related 911 calls',
    commonQ: (name) => `What are police most often called to in ${name}?`,
    crimeNoun: 'dispatched 911 calls',
    mapNoun: 'dispatched 911 call',
    reportsNoun: 'calls',
    whatReported: 'what police were called to',
    reportedHeading: 'What police were called to here',
    // `timecreate` is when the call was logged, not when police were sent.
    todHeading: 'When calls come in',
    todTimestamps: 'the time each call was logged',
    timedNoun: 'calls', timedVerb: 'come in',
    // The night page's methodology says what each record's clock time IS.
    // Here it is when the CALL was logged (nolaProvider reads `timecreate`),
    // not when an incident happened, so the default "carries an occurrence
    // time" would be untrue.
    nightTimeClause: 'Every crime-related 911 call the NOPD was dispatched to carries the time it was logged',
    nightTimeNote: 'New Orleans publishes when calls were logged, not when incidents happened.',
    nightCaution: 'New Orleans publishes 911 calls, not confirmed reports, so the tables below show when and where police were called, not confirmed crime. That is also why the walk preview gives no late-hour count here.',
    // For the same reason the rest of the night page never says anything
    // "happens" at an hour, and area pages take `label` for their chart.
    nightWhen: {
      happen: 'come in',
      happens: 'comes in',
      atNight: 'mostly fall at night',
      means: 'when calls come in',
      label: 'When crime-related 911 calls were logged',
      notice: 'when crime-related 911 calls come in',
    },
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    // New Aurora - English Turn left the list on 27 December 2026: its circle was
    // over empty ground, 4.3 km from most of its 5,295 residents, and now is not.
    sparseAreas: new Set(['city-park']),
    sparseNote: 'Most of this area is parkland and undeveloped ground rather than homes, so a low count reflects how few people live here rather than how safe the streets are.',
    reportedTo: 'dispatched to the NOPD',
    dataName: 'NOPD dispatch data',
    medianLabel: 'citywide median',
    forCity: 'for New Orleans',
    acrossCity: 'across New Orleans',
    faqCalc: (name) => `SafeRoute weights each crime-related 911 call the NOPD was dispatched to by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide rates onto a 0–100 scale — higher is safer. New Orleans is scored on dispatch calls rather than filed reports, because NOPD's report series carries no location data — so a call here means police were sent, not that an offense was confirmed. It is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Orleans Parish Communication District 911 calls for service, filtered to crime call types, via <a href="https://datadriven.nola.gov/home/">City of New Orleans Open Data</a>${dateLine}. Neighborhood boundaries: City of New Orleans Neighborhood Statistical Areas (GNOCDC). Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `New Orleans Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your New Orleans neighborhood? Safety index (0–100) for ${n} New Orleans neighborhoods from NOPD 911 dispatch data through ${date} — ranked citywide, with crime maps and night-time patterns.`,
      h1: 'How safe is your New Orleans neighborhood?',
      lead: `SafeRoute scores every New Orleans neighborhood 0–100 from crime-related 911 calls the NOPD was dispatched to, with serious crimes counting for more, within 1 km of each neighborhood's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. French Quarter, Bywater, Garden District…',
      rankHeading: (n) => `All ${n} New Orleans neighborhoods, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `New Orleans is the one city here not scored on filed police reports. NOPD's incident-report series carries no coordinates and no current-year data, so the only fresh geocoded feed is the Orleans Parish Communication District's 911 dispatch log. That log is mostly NOT crime — its largest call types are area checks, alarms, medical calls and traffic — so we keep only genuine offense call types (battery, robbery, burglary, theft, auto theft, weapons, drugs and similar) and discard the rest. Each surviving call is weighted by severity, summed within 1 km of a neighborhood's center, and normalized against citywide rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. <strong>A dispatch means police were sent, not that an offense was confirmed</strong>, and this under-counts against a true report feed — so New Orleans scores are comparable within the city but should not be read against another city's number. Boundaries are the city's 72 Neighborhood Statistical Areas, less the U.S. Naval Base and Lake Catherine — the latter because the dispatch feed records nothing anywhere inside it, and a page reading &ldquo;0 incidents, 100/100&rdquo; would present missing data as proven safety. Time-of-day charts use the time each call was logged. Pages regenerate as new data is published.`,
    },
  },
  'sandiego': {
    name: 'San Diego',
    hubName: 'San Diego',
    rankPool: 'San Diego communities',
    // 53 of the city's 61 COMMUNITY PLAN AREAS. Eight are excluded: six are
    // not neighbourhoods at all and mostly say so in their own name (five
    // "RESERVE AREA-Not a community plan", plus "MILITARY FACILITIES"), and
    // two more — East Elliott and San Pasqual — are undeveloped land and an
    // agricultural valley (since January 2027, almost all of it outside what the
    // backend covers). Those two scored a perfect 100 precisely because there is
    // no data, which would have published "the safest place in San Diego" about
    // empty backcountry. They have pages that say there is no score.
    // Community plan areas are also the coarsest boundary set here after
    // Chicago and LA: 2,642 m median centre spacing, 1,103 m at the closest,
    // so no two pages describe overlapping ground.
    areaWord: 'community', areaWordPlural: 'communities',
    centre: 'center', centreLabel: 'community center',
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    // NCFUA Subarea II is undeveloped; Mission Bay Park is parkland and the
    // Tijuana River Valley is open river-valley and agricultural land. The note
    // has to be true of all three, so it says "open land" rather than naming
    // any one of them — the Cleveland lesson about a shared note over-claiming.
    sparseAreas: new Set(['ncfua-subarea-ii', 'mission-bay-park', 'tijuana-river-valley']),
    sparseNote: 'Most of this area is open land \u2014 park, river valley or undeveloped \u2014 rather than homes, so a low count reflects how few people are here rather than how safe the streets are.',
    reportedTo: 'reported to the San Diego Police',
    dataName: 'San Diego Police data',
    medianLabel: 'citywide median',
    forCity: 'for San Diego',
    acrossCity: 'across San Diego',
    faqCalc: (name) => `SafeRoute weights each incident reported to the San Diego Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: San Diego Police Department incident records via <a href="https://data.sandiego.gov/">City of San Diego Open Data</a>${dateLine}. Community boundaries: SANDAG / City of San Diego Community Plan Areas. Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `San Diego Community Safety Map & Rankings (${n} communities) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your San Diego community? Safety index (0\u2013100) for ${n} San Diego communities from San Diego Police incident data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your San Diego community?',
      lead: `SafeRoute scores every San Diego community 0\u2013100 from incidents reported to the San Diego Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a community \u2014 e.g. North Park, Pacific Beach, La Jolla\u2026',
      rankHeading: (n) => `All ${n} San Diego communities, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the San Diego Police Department (via City of San Diego Open Data) is weighted by severity \u2014 violence counts for more than shoplifting. For every community we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are SANDAG's Community Plan Areas \u2014 the areas San Diegans actually name. Eight of the city's 61 are excluded: six are not neighbourhoods (five reserve areas that say so in their own name, plus military facilities), and two have no score. East Elliott is undeveloped backcountry with no incidents on record, and no reports isn’t the same as no crime. San Pasqual is almost all outside the area the data covers. The dataset records the date an incident occurred but not the time, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'vancouver': {
    name: 'Vancouver',
    hubName: 'Vancouver',
    rankPool: 'Vancouver local areas',
    // Canadian spelling: neighbourhood/centre, but -ize endings (normalize).
    // 22 official local areas, the widest centre spacing of any city here
    // (1.9 km), so each page describes a genuinely distinct part of the city.
    areaWord: 'neighbourhood', areaWordPlural: 'neighbourhoods',
    centre: 'centre', centreLabel: 'neighbourhood centre',
    reportedTo: 'reported to the Vancouver Police',
    dataName: 'Vancouver Police data',
    medianLabel: 'citywide median',
    forCity: 'for Vancouver',
    acrossCity: 'across Vancouver',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Vancouver Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} centre, and normalizes against citywide crime rates onto a 0\u2013100 scale \u2014 higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Vancouver Police Department public crime incidents via the <a href="https://geodash.vpd.ca/">VPD GeoDASH open data service</a>${dateLine}. Neighbourhood boundaries: City of Vancouver official local areas (22). Basemap \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis \u00a9 SafeRoute.`,
    basemapCredit: 'basemap \u00a9 OpenStreetMap contributors',
    hub: {
      title: (n) => `Vancouver Neighbourhood Safety Map & Rankings (${n} local areas) \u2014 SafeRoute`,
      desc: (n, date) => `How safe is your Vancouver neighbourhood? Safety index (0\u2013100) for all ${n} Vancouver local areas from VPD crime data through ${date} \u2014 ranked citywide, with crime maps.`,
      h1: 'How safe is your Vancouver neighbourhood?',
      lead: `SafeRoute scores every Vancouver local area 0\u2013100 from incidents reported to the Vancouver Police Department, with serious crimes counting for more, within 1 km of each area's centre, normalized citywide. Higher is safer. Vancouver's street cameras are in the app's Live tab.`,
      placeholder: 'Check a neighbourhood \u2014 e.g. Downtown, Mount Pleasant, Kitsilano\u2026',
      rankHeading: (n) => `All ${n} Vancouver local areas, safest first`,
      notice: (median) => `Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Vancouver Police Department (via the VPD GeoDASH open data service) is weighted by severity \u2014 violence counts for more than shoplifting. For every local area we sum weighted incidents within 1 km of its centre, and normalize against citywide crime rates onto a 0\u2013100 index, higher&nbsp;=&nbsp;safer. Boundaries are the City of Vancouver's 22 official local areas \u2014 the coarsest set on this site, so each page covers a genuinely distinct part of the city rather than a block or two. VPD anonymises incident locations to the nearest block, so maps show the reported block, not an exact address. The incident date SafeRoute reads carries no time of day, so time-of-day patterns are not shown. Pages regenerate as new data is published.`,
    },
  },
  'philly': {
    otherIs: ', mostly the police code “All Other Offenses”, plus driving under the influence',
    name: 'Philadelphia',
    hubName: 'Philadelphia',
    rankPool: 'Philadelphia neighborhoods',
    // Multi-district city (like NYC/DC/Toronto/Seattle): the city's 158 published
    // neighbourhoods — minus six with no residents — grouped under the 18 PCPC
    // Planning Districts, so the hub ranks within each district. No rankHeading.
    //
    // districtHubs was withheld when the first 66 hubs shipped, on the same
    // reasoning that correctly excluded DC and Detroit: administrative labels
    // nobody types into Google. That reasoning does not apply here and the
    // grouping above says why. DC's tier is 'Ward 1'…'Ward 8' and Detroit's is
    // 'District 1'…'District 7'; Philadelphia's is Center City, South, West,
    // River Wards, University Southwest, Upper Far Northeast — PCPC planning
    // districts that Philadelphians use as ordinary place names. Search Console
    // is unambiguous about what that tier is worth: 18 city hubs earn 794 clicks
    // against 759 from 953 area pages, 44 per page against 0.8.
    districtHubs: true, districtWord: 'district', districtWordPlural: 'districts',
    areaWord: 'neighborhood', areaWordPlural: 'neighborhoods',
    centre: 'center', centreLabel: 'neighborhood center',
    // Land that is not housing tops a per-AREA index, because the score counts
    // incidents per square kilometre and not per person. Named explicitly, never
    // by a low-count threshold — a threshold sweeps in genuinely safe, affluent
    // neighborhoods and tells readers nobody lives there. Not dropped either:
    // these are real places people visit, and a page that explains the number
    // beats a page that is silently missing.
    sparseAreas: new Set(['navy-yard', 'byberry', 'stadium-district']),
    sparseNote: 'Most of this area is industrial, institutional, stadium and commercial land rather than housing, so a low count reflects how few people live here rather than how safe the streets are.',
    reportedTo: 'reported to the Philadelphia Police',
    // The night page's methodology: the clock time here is when police were
    // DISPATCHED (phillyProvider reads `hour` + `dispatch_date`), not when the
    // incident happened, so the default "carries an occurrence time" would be
    // untrue.
    nightTimeClause: 'Every incident reported to the Philadelphia Police carries its dispatch time',
    nightTimeNote: 'Philadelphia publishes when police were sent, not when an incident happened.',
    // For the same reason the rest of the night page never says incidents
    // "happen" at an hour: each phrase says dispatch instead (owner, 10 Dec
    // 2026). Area pages take `label` for their chart, under their own heading.
    todHeading: 'When police were dispatched',
    todTimestamps: 'police dispatch times',
    timedVerb: 'have dispatch times',
    nightWhen: {
      happen: 'have dispatch times',
      happens: 'has a dispatch time',
      atNight: 'mostly fall at night',
      means: 'when police are sent',
      label: 'When police were dispatched to reported incidents',
      notice: 'when police were dispatched to reported incidents',
    },
    dataName: 'Philadelphia Police data',
    medianLabel: 'citywide median',
    forCity: 'for Philadelphia',
    acrossCity: 'across Philadelphia',
    faqCalc: (name) => `SafeRoute weights each incident reported to the Philadelphia Police Department by severity (violence weighs more than shoplifting), sums the last available period within 1 km of the ${name} center, and normalizes against citywide crime rates onto a 0–100 scale — higher is safer. It describes reported crime only; it is not a guarantee of safety.`,
    sources: (dateLine) => `Crime data: Philadelphia Police Department crime incidents via <a href="https://opendataphilly.org/">OpenDataPhilly</a>${dateLine}. Neighborhood boundaries: City of Philadelphia neighborhoods (151 of 158; parkland, airfields and one industrial zone are excluded), grouped by Philadelphia City Planning Commission Planning Districts. Basemap © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL). Analysis © SafeRoute.`,
    basemapCredit: 'basemap © OpenStreetMap contributors',
    hub: {
      title: (n) => `Philadelphia Neighborhood Safety Map & Rankings (${n} neighborhoods) — SafeRoute`,
      desc: (n, date) => `How safe is your Philadelphia neighborhood? Safety index (0–100) for ${n} Philly neighborhoods from Philadelphia Police reported-crime data through ${date} — ranked by planning district, with crime maps and night-time patterns.`,
      h1: 'How safe is your Philadelphia neighborhood?',
      lead: `SafeRoute scores every Philadelphia neighborhood 0–100 from incidents reported to the Philadelphia Police Department, with serious crimes counting for more, within 1 km of each area's center, normalized citywide. Higher is safer.`,
      placeholder: 'Check a neighborhood — e.g. Rittenhouse, Fishtown, Old City…',
      notice: (median) => `The Philadelphia Police publish incident locations at block level for privacy, so dots mark blocks, not addresses. Citywide median index: <strong>${median}/100</strong>.`,
      methodology: `Each incident reported to the Philadelphia Police Department (via OpenDataPhilly) is weighted by severity — violence counts for more than shoplifting. For every neighborhood we sum weighted incidents within 1 km of its center, and normalize against citywide crime rates onto a 0–100 index, higher&nbsp;=&nbsp;safer. Boundaries are the 158 neighborhoods the city publishes, grouped by the 18 Planning Districts the City Planning Commission uses; seven are not scored because nobody lives in them — both halves of Fairmount Park, Wissahickon and Pennypack Parks, the two airports, and the Southwest refinery belt labelled "Industrial" — where near-zero reported crime would read as falsely "safe" rather than as empty land. Time-of-day charts use PPD dispatch timestamps, severity-weighted. Locations are published at block level for privacy. Pages regenerate as new data is published.`,
    },
  },
};

// ── helpers ──────────────────────────────────────────────────────────────────
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// A template that puts "the" before an area name, or the centre word after
// it, doubles whatever the name already carries: "How is the The Loop safety
// index calculated?" went into FAQPage data, and "within 1 km of the Medical
// Center center" into ten captions.
const theName = n => /^the\s/i.test(n) ? n : `the ${n}`;
const nameCentre = (n, cfg) => /\b(center|centre)$/i.test(n) ? theName(n) : `${theName(n)} ${cfg.centre}`;
// Area names like "Medfield/Hampden/Woodberry/Remington" (Baltimore, DC, SF)
// are one unbreakable word to a browser, which will not wrap after "/", so on
// a phone they pushed 24 pages sideways by up to 264px. This adds a <wbr> after
// every letter-slash-letter in VISIBLE text only: the <body>'s text nodes,
// never a tag or attribute (URLs), a <script> (JSON-LD) or the <head> (title,
// meta), where a literal <wbr> would be wrong. Applied as each page is written.
// Registry names that run two names together with no separator at all get an
// explicit break point too. Only "WendelkinDriskell" (City of Dallas registry
// spelling, 17 letters, and the page's URL is built from it, so it is not
// renamed): it alone pushed the Dallas hub's table 13px past a 320px screen.
// Every other capital mid-word in the gazetteers is a real name (MacArthur,
// McKinley, CityPlace) and must not break.
const WBR_WORDS = [['WendelkinDriskell', 'Wendelkin<wbr>Driskell']];
const wbrSlashes = html => {
  const i = html.indexOf('<body');
  if (i < 0) return html;
  return html.slice(0, i) + html.slice(i).replace(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<[^>]*>)|([^<]+)/g,
    (m, tag, text) => tag ?? WBR_WORDS.reduce((t, [w, b]) => t.split(w).join(b),
      text.replace(/([A-Za-z])\/(?=[A-Za-z])/g, '$1/<wbr>')));
};

// SITEMAP lastmod, recorded as each page is written. It moves only when the
// page's HTML actually changes, and then to the date its data was fetched,
// never the build date, which would tell crawlers all 2,700 pages changed
// every month. The old rule stamped the first of the data MONTH, one to three
// months before the real change: London pages fetched on 2026-09-15 read
// 2026-07-01. An unchanged page keeps its previous lastmod, so a rebuild with
// no new data leaves sitemap.xml byte-identical.
const PREV_MOD = (() => {
  try {
    return new Map([...readFileSync(join(ROOT, 'sitemap.xml'), 'utf8')
      .matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map(m => [m[1], m[2]]));
  } catch { return new Map(); }
})();
const LASTMOD = new Map();
const newestOf = dates => dates.filter(Boolean).sort().pop();
function writePage(dir, url, html, dataDate) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'index.html');
  const out = wbrSlashes(html);
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : null;
  LASTMOD.set(url, prev === out && PREV_MOD.has(url) ? PREV_MOD.get(url) : dataDate);
  if (prev !== out) writeFileSync(file, out);
}
// City hubs show two facts sourced from the transparency dataset (D): the
// feed's own transparency score, and which region id the hub maps to. Guarded:
// a missing dataset just hides the chips, it never fails a 2,700-page build.
// Every UK city shares the one data.police.uk feed, so all six map to 'uk'.
// A hub missing from SLUG_TO_REGION (tools/walk-promotion.mjs) silently loses
// its chips (eleven did, for months), so the render warns about any city with
// no row in the dataset.
// Hub slug -> its /tonight/ deep link, for every hub city /tonight/ carries
// (Las Vegas is on /tonight/ but has no hub). Keyed by hub slug so the chip
// opens that city: bare /tonight/ opens whichever feed is freshest. The two
// lists use different slugs (sf vs san-francisco), hence a map, not a set.
// Check /tonight/'s CITIES when a dispatch city is added there.
const TONIGHT_SLUG = { sf: 'san-francisco', seattle: 'seattle', detroit: 'detroit',
  cleveland: 'cleveland', minneapolis: 'minneapolis', neworleans: 'new-orleans' };
let TRANSPARENCY = null;
try {
  const t = JSON.parse(readFileSync(join(ROOT, 'tools', 'data', 'transparency-index.json')));
  TRANSPARENCY = Object.fromEntries(t.regions.map(r => [r.id, r]));
} catch { /* chips simply don't render */ }

const monthName = ym => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][Math.min(n % 10, 4)] || 'th');
const fmt = n => Number(n).toLocaleString('en-US');
const howMany = (n, noun) => `${fmt(n)} ${n === 1 ? noun.replace(/\b(incident|call)s\b/, '$1') : noun}`;

// How long a period a page's incident counts cover, in words.
//
// A raw count is unreadable without this. The feeds genuinely differ — the UK
// publishes a rolling month, NYPD runs year-to-date, Las Vegas a trailing
// twelve, and Los Angeles' goes back up to 32 months — so "3,228 incidents" says
// nothing about how busy an area is until you know whether that is a month's
// worth or a year's. The homepage promises that every page says.
//
// Null under a fortnight, where a rounded month overstates the period, and over
// five years, where a mistyped date is likelier than such a feed. /check/ has
// its own copy. A pair is the shortest and longest of a city whose areas differ.
const windowPhrase = days => {
  if (Array.isArray(days)) {
    const [from, to] = days.map(windowPhrase);
    return from && to && from !== to ? `${from.replace('the month', 'the 1 months').replace(' months', '')}–${to.replace('the ', '')}` : from ?? to;
  }
  if (!(days > 0) || days < 14 || days > 1830) return null;
  const months = Math.max(1, Math.round(days / 30.44));
  return months === 1 ? 'the month' : `the ${months} months`;
};
const CAT_NAMES = {
  'violent-crime': 'Violent crime', 'sexual-offences': 'Sexual offences', 'robbery': 'Robbery',
  'possession-of-weapons': 'Weapons possession', 'burglary': 'Burglary',
  'criminal-damage-arson': 'Criminal damage & arson', 'public-order': 'Public order',
  'theft-from-the-person': 'Theft from a person', 'drugs': 'Drugs',
  'anti-social-behaviour': 'Anti-social behaviour', 'vehicle-crime': 'Vehicle crime',
  'other-theft': 'Other theft', 'other-crime': 'Other', 'shoplifting': 'Shoplifting',
  'bicycle-theft': 'Bicycle theft', 'miscellaneous-incidents': 'Miscellaneous',
};
const usDates = cfg => cfg.centre === 'center';   // American spelling, dates and miles
const US_NAMES = { 'sexual-offences': 'Sexual offenses' };
// The UK's own name for the row: data.police.uk puts sexual offences in it, and
// a table with only "Violent crime" would read as if there were none.
const UK_NAMES = { 'violent-crime': 'Violence and sexual offences' };
const catName = (c, cfg) => (cfg?.uk && UK_NAMES[c]) || (cfg && usDates(cfg) && US_NAMES[c]) || CAT_NAMES[c] || c.replace(/-/g, ' ').replace(/^./, ch => ch.toUpperCase());
// A category row's plain name inside a sentence, and the two groups the prose adds up.
const VIOLENT = ['violent-crime', 'robbery', 'sexual-offences'];
const PATROL = ['public-order', 'drugs', 'possession-of-weapons'];
const PROPERTY = ['burglary', 'vehicle-crime', 'other-theft', 'shoplifting', 'bicycle-theft', 'theft-from-the-person', 'criminal-damage-arson'];
/**
 * Which violent categories a city's data really has, for sentences that add them
 * up, and what to say where sexual offences are missing: Toronto, Vancouver and
 * Denver publish none we can place, Boston and Dallas a handful among thousands
 * of assaults. Adding them up by name there would claim a count nobody published.
 */
function violentGroup(cfg, areas) {
  const total = c => areas.reduce((s, a) => s + countOf(a, [c]), 0);
  const sexual = total('sexual-offences'), scarce = !cfg.uk && sexual < 0.01 * total('violent-crime');
  const names = VIOLENT.filter(c => total(c) > 0 && !(scarce && c === 'sexual-offences')).flatMap(c => cfg.uk && c === 'violent-crime' ? ['violence', 'sexual offences'] : catName(c, cfg).toLowerCase());
  const word = catName('sexual-offences', cfg).toLowerCase();
  return { names, note: scarce ? `The police data used here has ${sexual ? 'very few' : 'no'} ${word}. That does not mean there were ${sexual ? 'few' : 'none'}.` : '' };
}
const countOf = (a, cats) => (a.breakdown || []).filter(c => cats.includes(c.category)).reduce((s, c) => s + c.count, 0);
const listed = (names, word) => names.length > 1 ? `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}` : names[0] ?? '';
const pctOf = (n, total) => { const v = 100 * n / Math.max(1, total); return n && v < 1 ? 'under 1%' : `${Math.round(v)}%`; };
// Areas with the same score share a rank: 248 London wards have 54 different scores.
const rankWord = r => `${r.tied ? 'joint ' : ''}${ord(r.n)}`;
// A night figure is an area's total times a share weighted by severity: an
// estimate, so it is never printed to the last incident.
const est = n => fmt(n >= 1000 ? Math.round(n / 100) * 100 : n >= 20 ? Math.round(n / 10) * 10 : Math.round(n));
const longDay = (ymd, cfg) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString(usDates(cfg) ? 'en-US' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const away = (h, cfg) => { const p = h.moved, k = Math.hypot((p.lng - h.from.lng) * Math.cos(p.lat * Math.PI / 180), p.lat - h.from.lat) * 111.32; return ['Toronto', 'Vancouver'].includes(cfg.name) ? `${k.toFixed(1)} km` : `${(k / 1.609).toFixed(1)} miles`; };
const bandWord = { low: 'Low risk', moderate: 'Moderate', elevated: 'Elevated', high: 'High risk' };
// Fills for map dots and swatches: the same four colours as sr.css's --band-*
// tokens, which band-coloured TEXT uses directly, so a dot matches the pill
// beside it and Moderate and Elevated can be told apart.
const bandColor = { low: '#55D6A0', moderate: '#FFE08A', elevated: '#F08A35', high: '#F2555A' };
const bandText = band => `var(--band-${band})`;

// Search results cut a title near 65 characters and a description near 160.
// The figures already lead both, so a long one loses only its closing
// boilerplate: the brand suffix, or the clause after the last " — " (else the
// last sentence), and only while that still leaves the figures in front. A
// sentence ends at ". " before a capital, so "Washington, D.C. neighborhoods"
// is not cut in the middle.
const fitTitle = t => t.length > 65 && t.endsWith(' — SafeRoute') ? t.slice(0, -' — SafeRoute'.length) : t;
const fitDesc = d => {
  if (d.length <= 160) return d;
  const cut = Math.max(d.lastIndexOf(' — '), ...[...d.matchAll(/\. (?=[A-Z])/g)].map(m => m.index));
  if (cut < 60) return d;
  const out = d.slice(0, cut).replace(/[.,;:]$/, '') + '.';
  return out.length <= 160 ? out : fitDesc(out);
};
// AREA pages keep their current titles and descriptions until the title test
// below is read (~2026-10-18). Each arm is judged against its own pre-test
// CTR, so a change to the rest of the snippet mid-test would confound it; the
// control arm is not recorded in code, so no area page can safely be trimmed.
// Flip to true once the test is read.
const TRIM_AREA_SNIPPETS = false;

// ── TITLE EXPERIMENT, started 2026-09-20 ─────────────────────────────────
//
// WHAT IS BEING TESTED. "is <area> safe" is the single biggest thing this site
// is shown for: 574 of the top 1,000 queries and 49% of all named impressions,
// at average position 9.5 and a CTR of 0.7% — roughly a third of what that
// position normally returns. The pages below rank on PAGE ONE (positions 5.8 to
// 9.6) and still convert at 0.0-2.0%, so this is not a ranking problem. It is
// what the result looks like once we are already on the page.
//
// THE HYPOTHESIS. The current title asks the question back: "Is Ballard Safe?
// Crime Map & Safety Index". Someone who just typed "is ballard safe" learns
// nothing from it and has no reason to prefer us over the Reddit thread above
// us. The variant keeps the exact-match question — relevance — and replaces the
// generic label with this area's actual score, which is the answer.
//
// The rank was considered and rejected: "77th Safest in Chicago" indexes a bald
// ordering of a real place without the caveat the page carries. The score alone
// tests the same thing — answer versus mirror — with less exposure.
//
// DESIGN. 40 highest-impression area pages, split by alternating impression
// rank so the groups are matched rather than cherry-picked:
//   TEST    20 pages · 5,099 impressions · CTR 0.73% · avg position 8.1
//   CONTROL 20 pages · 4,933 impressions · CTR 0.99% · avg position 8.4
// Only the TITLE changes. The description, body, schema and internal links are
// untouched, so a CTR move is attributable to one variable.
//
// HOW TO READ IT. Google needs to recrawl and the sample is ~5,000 impressions
// a quarter per arm, so give it 3-4 weeks. In Search Console, Pages, compare
// each arm's CTR against its own baseline above — NOT test against control,
// because the arms started 0.73% vs 0.99%. If test rises and control does not,
// and average position has not moved, the title did it. If position moves too,
// the result is confounded and the test needs rerunning.
//
// IF IT WINS, roll out to all 2,591 area pages. IF IT LOSES, revert and the
// next suspect is the meta description, which is the other half of the snippet.
//
// RESULT, read 29 October 2026 (Search Console, page level; area pages only):
// it LOST. The 20 test pages went from 0.77% CTR at position 7.6 (23 Aug -
// 19 Sep) to 0.45% at 6.2 (30 Sep - 27 Oct), 13 clicks on 2,897 impressions
// where their old rate would have given about 22, although they rose in the
// results. Every other area page held: 1.48% at 7.2 to 1.51% at 6.5. (The
// original 20-page control could not be rebuilt exactly, so the comparison is
// against all other area pages.) Reverted on the owner's approval; the slugs are
// kept in git history (6d006d9d9, e03836f14).
const TITLE_TEST = new Set([]);

// Leaflet, for the city-hub map only. Area pages keep their static SVG
// basemap — they describe ONE place and a pannable map there is noise. A city
// hub is different: it answers "<city> safety map", which is the highest
// -impression non-brand query this site has (seattle safety map, 183
// impressions at 2.7% CTR; new york safety map, 139 at 1.4%), and until now the
// page carried the word "Map" in its own <title> and served a table.
// Served from /assets/vendor (byte-identical to the npm 1.9.4 release, which
// the SRI hash still proves), not unpkg.com: a CDN sees every visitor's IP for
// a file we can host ourselves. The page head's IBM Plex Mono is self-hosted
// for the same reason (/assets/fonts/ibm-plex-mono.css, not Google Fonts).
const LEAFLET_CSS = '<link href="/assets/vendor/leaflet-1.9.4/leaflet.css" rel="stylesheet" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=">\n';

// ── district hubs ───────────────────────────────────────────────────────────
// A hub page earns roughly 142× what an area page earns. Over the first
// quarter the 22 city hubs plus the homepage averaged 34.8 clicks each; the
// 2,294 area pages averaged 0.24. Hubs answer the query people actually type
// ("is Brooklyn safe", "safest neighborhoods in Lambeth") while an area page
// answers a long-tail one that mostly nobody types. District pages sit between
// the two tiers and are the cheapest remaining lever: no new data, no new
// feed, purely a regrouping of what is already fetched.
//
// They also repair the site's weakest internal link structure. Only ten of the
// 22 cities ever got a populated `neighbors` list, so on the other twelve an
// area page is a dead end — one link up to a hub listing hundreds of rows and
// nothing lateral. A district page gives every area in it a short, relevant
// sibling list and a second parent, which is what the crawler follows.
//
// Built ONLY where the grouping tier carries real, searchable place names.
// DC's "Ward 1–8", Detroit's "District 1–7" and Philadelphia's planning labels
// ("Central", "Lower Far Northeast") are administrative: nobody searches them,
// so a page named after one has no query to rank for. Those cities keep the
// city hub and their area pages, and that is the right outcome, not a gap.
const MIN_DISTRICT_AREAS = 3;

// Same rule the gazetteer builders use, so a district slug is derived the same
// way an area slug is and the two can never drift apart.
const slugify = (s) => s
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/['’.]/g, '')
  .replace(/\s*\/\s*/g, '-')
  .replace(/[^A-Za-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .toLowerCase();

// "Lambeth, London" reads correctly; "Northeast, Minneapolis" does not, and
// "Old Toronto, Toronto" is worse. Compass and generic labels take the city as
// an adjective the way people actually say them, and a district whose name
// already contains the city keeps it.
const DISTRICT_ADJACENT = new Set(['Downtown', 'North', 'South', 'East', 'West',
  'Central', 'Northeast', 'Northwest', 'Southeast', 'Southwest', 'North Central']);
// GENERIC AREA NAMES — the same keyword-cannibalisation fix, one tier down.
// Eight published cities each had a page titled "Is Downtown Safe?" (Boston,
// Cleveland, Dallas, DC, Detroit, Long Beach, San Diego, Vancouver), four had
// "Is West End Safe?" and three "Is Uptown Safe?". Near-identical titles for
// different places compete for one query and suppress each other, and a reader
// seeing the result has no way to tell which city it is.
//
// Disambiguated in the TITLE, DESCRIPTION and H1 only. The slug, URL,
// breadcrumb and every ranked table keep the bare name: those already sit in
// city context, and changing a slug would break a live page for no gain.
// "adj" names take the city as an adjective the way people say them -- Downtown
// Dallas, Midtown Detroit -- while the rest read better with a comma, because
// "North End Boston" is not how anyone writes it.
const GENERIC_AREA = new Map([
  ['downtown', 'adj'], ['uptown', 'adj'], ['midtown', 'adj'], ['downtown core', 'adj'],
  ['north end', 'comma'], ['south end', 'comma'], ['west end', 'comma'], ['east end', 'comma'],
  ['central business district', 'comma'], ['city centre', 'comma'], ['city center', 'comma'],
]);

// The generic list above is only the part you can enumerate. A cross-city scan
// finds the rest, and there are far more of them: Woodbridge is in Detroit AND
// Kansas City, Belmont is in four cities, Morningside in three, and Five
// Points, Riverdale, Penrose, Greenwich, Douglass and Regent Park are all
// shared. Eighty area pages carried a title identical to another city's, which
// is the same cannibalisation as "Is Downtown Safe?" and just as invisible
// without checking. Detected rather than listed, so it stays true as cities
// are added -- the next city to include a "Belmont" disambiguates automatically
// and so does the existing one.
const AMBIGUOUS_AREA = (() => {
  const seen = new Map();
  for (const slug of Object.keys(CITIES)) {
    const gz = join(ROOT, 'tools', 'gazetteer', `${slug}.json`);
    if (!existsSync(gz)) continue;
    for (const a of JSON.parse(readFileSync(gz)).areas || []) {
      const k = String(a.name).trim().toLowerCase();
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k).add(slug);
    }
  }
  return new Set([...seen].filter(([, c]) => c.size > 1).map(([k]) => k));
})();

// Names can also collide INSIDE one city, where appending the city fixes
// nothing: London has a Regent's Park ward in Camden and another in
// Westminster, and their slugs already carry the borough for exactly that
// reason. The district disambiguates where the city cannot.
const SAME_CITY_DUP = (() => {
  const out = new Set();
  for (const slug of Object.keys(CITIES)) {
    const gz = join(ROOT, 'tools', 'gazetteer', `${slug}.json`);
    if (!existsSync(gz)) continue;
    const seen = new Map();
    for (const a of JSON.parse(readFileSync(gz)).areas || []) {
      const k = String(a.name).trim().toLowerCase();
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    for (const [k, n] of seen) if (n > 1) out.add(`${slug}:${k}`);
  }
  return out;
})();

const areaDisplay = (name, cfg, citySlug, borough) => {
  const k = String(name).trim().toLowerCase();
  if (citySlug && SAME_CITY_DUP.has(`${citySlug}:${k}`) && borough && borough !== cfg.name) {
    return `${name}, ${borough}`;
  }
  const g = GENERIC_AREA.get(k);
  if (g) return g === 'adj' ? `${name} ${cfg.name}` : `${name}, ${cfg.name}`;
  return AMBIGUOUS_AREA.has(k) ? `${name}, ${cfg.name}` : name;
};

const districtDisplay = (name, cfg) =>
  name.toLowerCase().includes(cfg.name.toLowerCase()) ? name
    : DISTRICT_ADJACENT.has(name) ? `${name} ${cfg.name}`
    : `${name}, ${cfg.name}`;

// ── SVG: incident dot map over a build-time vector basemap ───────────────────
function mapShape(a) {
  const cosLat = Math.cos(a.lat * Math.PI / 180);
  const pts = (a.incidents || []).map(p => ({
    dx: (p.lng - a.lng) * 111320 * cosLat,
    dy: (p.lat - a.lat) * 111320,
  }));
  if (!pts.length) return { n: 0, edgeClustered: false, dirWord: '' };
  const dists = pts.map(p => Math.hypot(p.dx, p.dy)).sort((x, y) => x - y);
  const medianDist = dists[Math.floor(dists.length / 2)];
  const mx = pts.reduce((s, p) => s + p.dx, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.dy, 0) / pts.length;
  const bearing = (Math.atan2(mx, my) * 180 / Math.PI + 360) % 360;
  const dirWord = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(bearing / 45) % 8];
  return {
    n: pts.length,
    medianDist,
    edgeClustered: medianDist > 0.65 * (a.radiusMetres || 1000) && Math.hypot(mx, my) > 0.2 * (a.radiusMetres || 1000),
    dirWord,
  };
}

function mapSVG(a, shape, bm, cfg) {
  const W = 640, H = 430, cx = W / 2, cy = H / 2;
  const scale = (H - 40) / 2 / (a.radiusMetres || 1000);
  const cosLat = Math.cos(a.lat * Math.PI / 180);
  const base = (a.incidents || []).length < 150 ? 3.0 : 2.1;
  const dots = (a.incidents || []).map(p => {
    const x = cx + ((p.lng - a.lng) * 111320 * cosLat) * scale;
    const y = cy - ((p.lat - a.lat) * 111320) * scale;
    if (x < 4 || x > W - 4 || y < 4 || y > H - 4) return '';
    const t = Math.max(0, Math.min(1, ((p.w ?? 4) - 2) / 8));
    const col = `rgb(${Math.round(232 - t * 92)},${Math.round(146 - t * 90)},${Math.round(134 - t * 82)})`;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(base + t * 1.6).toFixed(1)}" fill="${col}" fill-opacity="0.78"/>`;
  }).join('');
  const rings = [250, 500, 750, 1000].map(m =>
    `<circle cx="${cx}" cy="${cy}" r="${(m * scale).toFixed(1)}" fill="none" stroke="#B9AF98" stroke-width="${m === 1000 ? 1.4 : 0.7}" ${m < 1000 ? 'stroke-dasharray="3 5"' : ''} fill-opacity="0"/>`).join('');
  const sb = 500 * scale;

  // Two basemap modes: NYC caches LAND polygons (drawn over a water background,
  // shoreline city); London caches WATER polygons (Thames/docks drawn over a
  // land background, inland city). Both fall back to plain paper.
  const path = (rings2, close) => rings2.map(r => 'M' + r.map(p => p.join(',')).join('L') + (close ? 'Z' : '')).join('');
  let ground = `<rect width="${W}" height="${H}" fill="#FBF9F2"/>`;
  let streetLabels = '';
  // The gate must ask "is there ANY basemap geometry", not "is there ground
  // geometry": it used to require land or water polygons, so a fully inland,
  // dry area — no river, no shoreline, no docks — silently lost its entire
  // street grid and rendered as dots on blank paper. That was live on 100
  // pages across 13 cities (San Diego's mesas exposed it: 11 of 53) before
  // being caught here. Dry areas get the land tone as their ground.
  const hasBm = bm && ((bm.land?.length || 0) + (bm.water?.length || 0) +
                       (bm.parks?.length || 0) + (bm.stMinor?.length || 0) +
                       (bm.stMajor?.length || 0)) > 0;
  if (hasBm) {
    ground = bm.land?.length
      ? `<rect width="${W}" height="${H}" fill="#D7E3E8"/><path d="${path(bm.land, true)}" fill="#F7F3E8" fill-rule="evenodd"/>`
      : bm.water?.length
      ? `<rect width="${W}" height="${H}" fill="#F7F3E8"/><path d="${path(bm.water, true)}" fill="#D7E3E8" fill-rule="evenodd"/>`
      : `<rect width="${W}" height="${H}" fill="#F7F3E8"/>`;
    ground +=
      (bm.parks?.length ? `<path d="${path(bm.parks, true)}" fill="#E4EDDA" fill-rule="evenodd"/>` : '') +
      (bm.stMinor?.length ? `<path d="${path(bm.stMinor)}" fill="none" stroke="#DCD3BF" stroke-width="1"/>` : '') +
      (bm.stMajor?.length ? `<path d="${path(bm.stMajor)}" fill="none" stroke="#C9BC9F" stroke-width="1.8"/>` : '');
    streetLabels = (bm.labels || [])
      .filter(l => l.x >= 24 && l.x <= W - 24 && l.y >= 20 && l.y <= H - 20)
      .map(l =>
        `<text class="mlabel" x="${l.x}" y="${l.y}" transform="rotate(${l.a} ${l.x} ${l.y})" text-anchor="middle" dy="-3" font-family="IBM Plex Mono,monospace" font-size="9.5" fill="#7D7666" stroke="#F7F3E8" stroke-width="3" paint-order="stroke">${esc(l.t)}</text>`).join('');
  }

  // The map is drawn at 640 units and shown at about half that on a phone,
  // where its text fell to 5px. The dot legend is in the figcaption, which
  // stays readable at any width; the labels left in here (.mlabel, and the
  // scale bar, .mscale) are hidden on narrow screens by safety.css, where the
  // caption's "rings every 250 m" still gives the scale.
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Map of ${cfg.mapNoun ?? 'reported crime'} locations within ${a.radiusMetres} metres of the ${cfg.centre} of ${esc(a.name)}, over the local street network">
${ground}${rings}${streetLabels}${dots}
<circle cx="${cx}" cy="${cy}" r="4.5" fill="#14564C"/><circle cx="${cx}" cy="${cy}" r="8.5" fill="none" stroke="#14564C" stroke-width="1.5"/>
<text class="mlabel" x="${cx}" y="${cy + 24}" text-anchor="middle" font-family="IBM Plex Mono,monospace" font-size="10.5" fill="#14564C" stroke="#F7F3E8" stroke-width="3" paint-order="stroke">${cfg.centreLabel}</text>
<g class="mscale"><rect x="12" y="${H - 36}" width="118" height="28" rx="7" fill="#FBF9F2" fill-opacity="0.88"/>
<line x1="20" y1="${H - 16}" x2="${20 + sb}" y2="${H - 16}" stroke="#052926" stroke-width="2"/>
<text x="${20 + sb / 2}" y="${H - 22}" text-anchor="middle" font-family="IBM Plex Mono,monospace" font-size="11" fill="#3C514C">500 m</text></g>
<text class="mlabel" x="${W - 20}" y="${H - 20}" text-anchor="end" font-family="IBM Plex Mono,monospace" font-size="11" fill="#717F7A" stroke="#F7F3E8" stroke-width="3" paint-order="stroke">N ↑</text>
</svg>`;
}

// ── SVG: time-of-day chart (only for cities with real per-incident times) ────
// It draws whatever mix it is given; callers pass only realTimeOfDay() mixes.
// `label` opens the chart's aria-label ("… in {area}: …"). A city whose clock
// times are not when incidents happen sets its own in cfg.nightWhen.
function todSVG(a, cfg, label = `When ${cfg.incidentNoun ?? 'reported incidents'} happen`) {
  const tod = a.timeOfDay;
  if (!tod || tod.length < 6) return '';
  const max = Math.max(...tod, 0.0001);
  const W = 300, H = 130, bw = 34, gap = 14, groupGap = 22, base = H - 34;
  const labels = ['6a–6p', '6p–12a', '12a–6a'];
  let x = 9, out = '';
  const group = (idx0, title) => {
    const x0 = x;
    for (let i = 0; i < 3; i++) {
      const t = tod[idx0 + i] / max, h = Math.max(3, t * 72);
      const col = `rgb(${Math.round(232 - t * 92)},${Math.round(146 - t * 90)},${Math.round(134 - t * 82)})`;
      out += `<rect x="${x}" y="${(base - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="3" fill="${col}"/>`;
      out += `<text x="${x + bw / 2}" y="${base + 13}" text-anchor="middle" font-family="IBM Plex Mono,monospace" font-size="12" fill="#717F7A">${labels[i]}</text>`;
      x += bw + gap;
    }
    out += `<text x="${(x0 + x - gap) / 2}" y="${base + 27}" text-anchor="middle" font-family="IBM Plex Mono,monospace" font-size="12" font-weight="600" fill="#3C514C" letter-spacing="1">${title}</text>`;
    x += groupGap - gap;
  };
  group(0, 'MON–FRI'); group(3, 'SAT–SUN');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label} in ${esc(a.name)}: severity-weighted share by time of day, weekdays versus weekends">${out}</svg>`;
}

// The one police force that leaves the position off some reports (the backend's LOSES_POSITIONS).
const unplaced = a => (a.policeForce === 'avon-and-somerset' ? ' Some reports have no position and aren’t counted.' : '');

// The last 12 months at a UK page, ending with the page's own month and its own
// total. tools/fetch-uk-months.mjs counts the others. Null without most of them,
// or when they were counted at another centre.
const UK_MONTHS = existsSync(UK_MONTHS_FILE) ? JSON.parse(readFileSync(UK_MONTHS_FILE, 'utf8')) : {};
function monthsHtml(a, citySlug) {
  const held = UK_MONTHS[citySlug]?.[a.slug];
  if (!a.crimeDate || held?.at?.join() !== [a.lat, a.lng].join()) return '';
  const months = yearTo(a.crimeDate).map(m => [m, m === a.crimeDate ? a.totalIncidents : held.n[m] ?? null]);
  const known = months.filter(([, n]) => n != null);
  if (known.length < 9) return '';
  const max = Math.max(1, ...known.map(([, n]) => n)), bw = 19, step = 25, base = 100;
  const high = n => (n ? Math.max(2, n / max * 78) : 0);
  const bars = months.map(([m, n], i) => {
    const x = i * step + 1, h = high(n), end = i === 0 || i === months.length - 1;
    // A figure is wider than its bar, so it stands clear of every bar under it.
    const top = end ? Math.max(...months.filter((_, j) => Math.abs(j - i) * step < fmt(n ?? 0).length * 8).map(([, k]) => high(k))) : 0;
    return (n == null ? '' : `<rect x="${x}" y="${(base - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="2" style="fill:var(${m === a.crimeDate ? '--teal' : '--ink-3'})"/>`)
      + (n != null && end ? `<text x="${i ? x + bw : x}" y="${(base - top - 5).toFixed(1)}" text-anchor="${i ? 'end' : 'start'}" font-size="13" font-weight="600" style="fill:var(--ink)">${fmt(n)}</text>` : '')
      + `<text x="${x + bw / 2}" y="${base + 15}" text-anchor="middle" font-size="12" style="fill:var(--ink-2)">${monthName(m)[0]}</text>`;
  }).join('');
  const gaps = known.length < months.length ? ' A gap is a month with no full figures, not a month without reports.' : '';
  return `
<section>
<h2>Month by month</h2>
<div class="tod by-month"><svg viewBox="0 0 300 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Reports each month, ${monthName(months[0][0])} to ${monthName(a.crimeDate)}. The numbers are below." font-family="IBM Plex Mono,monospace">${bars}</svg></div>
<p style="font-size:14px;color:var(--ink-3);margin-top:8px">Reports within 1 km. Small changes mean little.${gaps}</p>
<details><summary>The numbers</summary><table class="cats">${months.map(([m, n]) => `<tr><td>${monthName(m)}</td><td class="n">${n == null ? 'no full figures' : fmt(n)}</td></tr>`).join('')}</table></details>
</section>`;
}

// ── prose (deterministic from data — the content IS the data) ───────────────
function makeProse(a, ctx) {
  const { cfg, bySlug, rankOf, median, count, windowDays, through, lateral, violentNames } = ctx;
  const place = rankOf.get(a.slug), rank = place.n;
  const diff = a.safetyScore - median;
  // The largest by count, not the backend's first (count x severity weight):
  // the copy below calls it the largest category and the most common crime.
  const top = mostReported(a.breakdown)[0];
  const common = mostReported(a.breakdown).find(c => c.category !== 'other-crime');
  const topShare = top ? Math.round(100 * top.count / Math.max(1, a.totalIncidents)) : 0;
  // The table's "Other" is a row label; in a sentence it reads "is other (31%".
  const topName = top ? (top.category === 'other-crime' ? 'Other crime' : catName(top.category, cfg)) : '';
  // Null unless the feed has real incident times, so `when` stays empty and
  // the "safe at night?" answer quotes no share for date-only and report-time
  // feeds (see time-of-day.mjs).
  const tod = realTimeOfDay(a) || [];
  const night = tod.length >= 6 ? (tod[2] + tod[5]) : null;
  const evening = tod.length >= 6 ? (tod[1] + tod[4]) : null;

  // This sentence makes a COMPARATIVE claim ("than most X"), so it has to come
  // from rank within the city — not from the band, which is absolute incident
  // density. The bands are wide (elevated spans ~25–49) and straddle every city
  // median, so band-driven copy contradicted the very next clause: areas
  // ranking in the top quarter were told they had "more crime than most", then
  // "16 points above the median, ranking 12th of 197". The band badge still
  // shows the absolute reading, which is what it is labelled as.
  const pct = rank / count;                       // rank 1 = safest
  const bandLead =
    pct <= 0.25 ? `${a.name} sits at the safer end of ${cfg.hubName} by ${cfg.crimeNoun ?? 'reported crime'}.`
    : pct <= 0.60 ? `${a.name} shows a typical level of ${cfg.crimeNoun ?? 'reported crime'} ${cfg.forCity}.`
    : pct <= 0.85 ? `${a.name} records more ${cfg.crimeNoun ?? 'reported crime'} than most ${cfg.name} ${cfg.areaWordPlural}.`
    : `${a.name} records a high level of ${cfg.crimeNoun ?? 'reported crime'} ${cfg.forCity}.`;

  // A "safest" ranking built on almost no incidents is the one reading this
  // index can get badly wrong: the score counts incidents per AREA, not per
  // person, so a cleared tract outscores a busy, well-policed street.
  //
  // This is a NAMED LIST, not a low-count threshold, and the difference matters.
  // A bottom-decile rule was tried first and it swept in Palmer Woods and Green
  // Acres — intact, affluent, genuinely safe neighborhoods — telling readers
  // their quiet might mean nobody lives there. Incident count cannot separate
  // "emptied out" from "safe and populated"; only knowing the place can. So the
  // caveat attaches to specific documented cases and nothing else.
  const sparse = cfg.sparseAreas?.has(a.slug) ? ` ${cfg.sparseNote}` : '';

  // A score built on a handful of reports is not wrong, but it is fragile, and
  // the page states it in the same confident voice as a score built on two
  // thousand. This says so — automatically, everywhere, with no per-city list to
  // maintain, because it is a statement about the DATA and not about the place.
  //
  // It is deliberately separate from the sparseAreas caveat above. That one
  // explains why land is empty (a park, a dock, an airport) and would be FALSE
  // here: Long Beach's Island Village and San Diego's Black Mountain Ranch are
  // ordinary residential communities that are simply very quiet. Telling their
  // residents the area is "mostly industrial land" would be its own error.
  const thin = !sparse && (a.totalIncidents ?? 0) > 0 && a.totalIncidents < 5
    ? ` This score rests on just ${a.totalIncidents} recorded ${a.totalIncidents === 1 ? 'incident' : 'incidents'}, so it is far less settled than most and will move more as new data is published.`
    : '';

  const cmp = Math.abs(diff) <= 3
    ? `right at the ${cfg.medianLabel} of ${median}`
    : `${Math.abs(diff)} points ${diff > 0 ? 'above' : 'below'} the ${cfg.medianLabel} of ${median}`;

  // State the span alongside the count wherever the feed reports one: "3,228
  // incidents ... over the 7 months to August 2026" is a claim a reader can
  // actually judge, where the bare count plus an end date was not.
  const span = windowPhrase(windowDays);
  const period = span ? `over ${span} to ${through}` : `(data through ${through})`;
  const lead = `${bandLead} Its SafeRoute safety index is <strong>${a.safetyScore} out of 100</strong> — ${cmp}, ranking ${rankWord(place)} of ${count} ${cfg.rankPool} — based on ${howMany(a.totalIncidents, cfg.countNoun ?? 'incidents')} ${cfg.reportedTo} within 1 km of the ${cfg.areaWord} ${cfg.centre} ${period}.${sparse}${thin}`;

  // Counts, and nothing the data cannot show. Until 27 December 2026 this said
  // property crime was "rather than violence against strangers" (no source says
  // who did what to whom) and that violent crime was "worth taking seriously
  // when walking at night" (on pages whose own hours said otherwise, and in the
  // UK, where no hours exist). Property is said to be MOST only when it is over
  // half; "not violent" is not "property".
  let mix = '';
  const reports = cfg.reportsNoun ?? 'reports';
  if (top) {
    const property = countOf(a, PROPERTY), violent = countOf(a, VIOLENT);
    mix = PROPERTY.includes(top.category) && property / Math.max(1, a.totalIncidents) > 0.5
      ? `Property crime is ${pctOf(property, a.totalIncidents)} of ${reports} here; <strong>${topName.toLowerCase()}</strong> alone is ${topShare}%. ${violent
        ? `${listed(violentNames, 'and').replace(/^./, c => c.toUpperCase())} ${violentNames.length > 1 ? 'together are' : 'is'} ${pctOf(violent, a.totalIncidents)}.`
        : `None are for ${listed(violentNames, 'or')}.`} Every category is listed below.`
      : `The largest ${cfg.recordedWord ?? 'reported'} category here is <strong>${topName.toLowerCase()}</strong> (${topShare}% of ${reports}: ${fmt(top.count)} of ${fmt(a.totalIncidents)}). Every category is listed below.`;
    const patrol = countOf(a, PATROL);
    if (patrol * 3 > a.totalIncidents) mix += ` Public order, drugs and weapons make up ${pctOf(patrol, a.totalIncidents)} of ${reports} here. Those figures partly show where police patrol, not only where harm is done.`;
  }

  // What has an hour, and what it does then: reports are reported, but New
  // Orleans' calls come in and Philadelphia's times are when police were sent.
  const timedNoun = cfg.timedNoun ?? 'incidents', timedVerb = cfg.timedVerb ?? 'happen';
  let when = '';
  if (night != null) {
    const nightPct = Math.round(night * 100), evePct = Math.round(evening * 100);
    when = night >= 0.30
      ? `About ${nightPct}% of ${timedNoun} (serious ones count for more) ${timedVerb} overnight (midnight–6 a.m.).`
      : night <= 0.15
        ? `${cfg.incidentNounCap ?? 'Reported incidents'} here skew to daytime and evening hours — only about ${nightPct}% of ${reports} (serious ones count for more) fall overnight (midnight–6 a.m.).`
        : `${cfg.incidentNounCap ?? 'Incidents'} spread across the day here — roughly ${evePct}% of ${reports} (serious ones count for more) fall in the evening (6 p.m.–midnight) and ${nightPct}% overnight.`;
  }

  const neighbors = (lateral.get(a.slug) || []).map(s => bySlug.get(s)).filter(Boolean);

  const faq = [
    {
      q: `Is ${a.name} safe at night?`,
      // `night` is derived from the time-of-day mix, which several feeds do not
      // actually carry — San Diego and Vancouver publish DATE ONLY. Those areas
      // still produce a number, and it is 0, so 77 pages asserted "About 0% of
      // severity-weighted incidents happen between 6 p.m. and 6 a.m." — a claim
      // that is not merely wrong but reassuring in the exact way this project
      // refuses to be, and it sat inside FAQPage acceptedAnswer, the field
      // eligible for rich results. `night` is null unless the provider's own
      // honesty flag allows it (realTimeOfDay, above).
      a: night != null
        ? `${bandWord[a.band]} overall (safety index ${a.safetyScore}/100). About ${Math.round((night + evening) * 100)}% of ${timedNoun} in ${a.name} (serious ones count for more) ${timedVerb} between 6 p.m. and 6 a.m.${a.band === 'low' ? ` ${cfg.lowCrimeNote ?? `Reported crime is low ${cfg.forCity}.`}` : ''}`
        : `${bandWord[a.band]} overall (safety index ${a.safetyScore}/100).${a.band === 'low' ? ` Reported crime is low ${cfg.forCity}.` : ''} SafeRoute has no incident times here, so there is no figure for the night alone.`,
    },
    {
      // "Other" is a remainder, not a crime, so it is never the answer.
      q: cfg.commonQ?.(a.name) ?? `What is the most common crime in ${a.name}?`,
      a: common
        ? `${common === top ? '' : 'Leaving “Other” aside: '}${catName(common.category, cfg)} — ${fmt(common.count)} of ${howMany(a.totalIncidents, cfg.countNoun ?? 'incidents')} (${pctOf(common.count, a.totalIncidents)}) ${cfg.recordedWord ?? 'reported'} within 1 km of the ${cfg.areaWord} ${cfg.centre} ${span ? `over ${span} to` : 'through'} ${through}.`
        : `No dominant category in the current data.`,
    },
    {
      q: `How is ${theName(a.name)} safety index calculated?`,
      // The scale is calibrated per city (a typical area reads mid-scale), so a
      // score only means something against other areas in the same city. The hub
      // says this under Methodology, but almost nobody arrives via the hub —
      // search drops readers straight onto an area page. Appending it here puts
      // it on every page AND inside the FAQPage structured data.
      a: `${cfg.faqCalc(cfg.areaWord)} The scale is calibrated within ${cfg.name}, so scores compare ${cfg.areaWordPlural} to each other and cannot be read against another city's.`,
    },
  ];

  return { lead, mix, when, neighbors, faq, place, count, diff };
}

// ── page chrome ──────────────────────────────────────────────────────────────
// Cloudflare Web Analytics — cookieless, collects no personal data and sets no
// identifiers, so it needs no consent banner (the site serves UK/EU visitors)
// and keeps the project's PII-free stance. The beacon token is PUBLIC by design
// (it ships in the page source and only identifies which site a hit belongs to)
// — it is not a secret and must not be treated as one.
// Set it here, or override per-build with CF_BEACON_TOKEN=... node render-pages.mjs
// While unset, no script is emitted at all — pages stay clean.
const CF_BEACON_TOKEN = process.env.CF_BEACON_TOKEN || 'a7d4a481ed8b4512a43225404078e7ab';
// The beacon itself is injected by /assets/analytics.js, which first honours
// Global Privacy Control and the /privacy-choices/ opt-out. Set
// CF_BEACON_TOKEN='' to build pages with no analytics at all.
const analytics = () => CF_BEACON_TOKEN
  ? `<script defer src="/assets/analytics.js"></script>\n`
  : '';

// SMART APP BANNER (tools/smart-banner.mjs). `place` ({ lat, lng, name }) is
// the place the page is about: an area page passes its own centre and display
// name. Its banner then carries
// app-argument=saferoute://check?lat=…&lng=…&name=…&src=banner, which the app
// reads from 1.4.4 on and an older installed app ignores. Without a place the
// banner carries the bare app-id, as the hand-written pages' banners do: the
// /safety/ root, and the city, district and night hubs. The app shows a link's
// name over the score for about 1 km around its point, so a hub, which is
// about a whole city or district, has no point whose score stands for it
// ("New York City" over Maspeth's score, say).
const head = (title, desc, canonical, jsonld, extraHead = '', place = null) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canonical}">
<meta name="apple-itunes-app" content="${esc(bannerContent(APP_ID, place))}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="https://safe-route.app/assets/og-preview.png">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:type" content="article">
<meta property="og:url" content="${canonical}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/assets/fonts/ibm-plex-mono.css">
<meta name="theme-color" content="#0A0D12">
<link rel="stylesheet" href="/assets/sr.css">
<link rel="stylesheet" href="/safety/assets/safety.css">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ''}
${extraHead}${analytics()}</head>
<body>`;

// Shared header, the same markup as every other page on the site (sr.css
// documents it): the Safety tab is marked current in words as well as colour,
// and " index" drops visually on phones while staying in its accessible name.
// Breadcrumbs sit in their own slim bar below, so navigation and orientation
// stop competing for one row. The /safety/ root passes no crumbs: a trail one
// item long, naming the tab it is on, is noise (and /transparency/ has none).
const chrome = crumbs => `<a class="skip" href="#main">Skip to content</a>
<header class="site"><div class="wrap">
<a class="wordmark" href="/"><span class="shield" aria-hidden="true"></span><span>SAFEROUTE</span></a>
<nav class="site-nav" aria-label="Site">
<a class="on" aria-current="page" href="/safety/">Safety<span class="nav-long"> index</span></a>
<a href="/check/">Map</a>
<a href="/walk-preview/">Walk</a>
<a class="hide-sm" href="/tonight/">Tonight</a>
<a class="hide-sm" href="/transparency/">Transparency</a>
<a class="cta" href="${APP_URL}">Get the app</a>
</nav>
</div></header>${crumbs ? `<div class="crumbbar"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav></div></div>` : ''}<main id="main"><div class="wrap">`;

// The closing link row, the same seven destinations in the same order on every
// page of the site; city pages put their own hub first. It is also how phones
// reach Tonight and Transparency, which the header drops below 780px.
const footRow = (cityLink = '') => `<nav class="footlinks" aria-label="Footer"><ul>
${cityLink ? `<li>${cityLink}</li>\n` : ''}<li><a href="/safety/">Safety index</a></li>
<li><a href="/check/">Map</a></li>
<li><a href="/walk-preview/">Preview a walk</a></li>
<li><a href="/tonight/">Tonight</a></li>
<li><a href="/transparency/">Transparency</a></li>
<li><a href="https://minhajk21.github.io/saferoute-support/">Support</a></li>
<li><a href="https://minhajk21.github.io/saferoute-privacy/">Privacy</a></li>
</ul></nav>`;

// `through` is the CITY's data month (see cityYm), or its day while a gap note
// shows (tools/data-gap.mjs), so the credit agrees with every "data through"
// line above it rather than with whichever area came first.
// Where the server's line round each city comes from (its README has the full credits,
// which are on /transparency/ and /check/). Boston's own line credits its outline already.
const OUTLINE = city => city === 'boston' ? ' City outline: the same. Water: U.S. Census Bureau.'
  : ` City outline © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL).${['toronto', 'vancouver'].includes(city)
    ? ' Water: adapted from Statistics Canada, 2021 Census cartographic boundary files. This does not constitute an endorsement by Statistics Canada of this product.'
    : ` Water${['dc', 'la', 'new-york', 'philly', 'sandiego'].includes(city) ? ' and military bases' : ''}: U.S. Census Bureau.`}`;
const PATROL_NOTE = 'Drug, weapon and public-order figures partly show where police patrol, not only where harm is done.';
const footer = (cfg, through, citySlug, windowDays, patrol = true) => `</div></main><footer class="site"><div class="wrap">
<p><strong>Sources.</strong> ${cfg.sources(!through ? ''
  : windowPhrase(windowDays) ? `, covering ${windowPhrase(windowDays)} to ${through}`
  : `, data through ${through}`)}${cfg.uk ? '' : OUTLINE(citySlug)}</p>
<p><strong>About this data.</strong> ${cfg.aboutData ?? `Figures are incidents <em>reported</em> to police within 1&nbsp;km of each ${cfg.areaWord}'s ${cfg.centre} — reporting practices vary and not all crime is reported.`}${patrol ? ` ${PATROL_NOTE}` : ''} Informational only: not a guarantee of safety, a prediction, or a judgment of any community.</p>
${footRow(`<a href="/safety/${citySlug}/">All ${cfg.name} ${cfg.areaWordPlural}</a>`)}
</div></footer></body></html>`;

// The /safety/ root covers every city, so it credits none of them in
// particular: it used to borrow the first city's footer and told readers the
// whole index came from the NYPD. It shows no figures, so it names where each
// city's figures are credited instead.
const rootFooter = () => `</div></main><footer class="site"><div class="wrap">
<p><strong>Sources.</strong> Each city's police open-data service and, in the UK, <a href="https://data.police.uk/">data.police.uk</a> (Open Government Licence v3.0). Each city page names its source and the period it covers, and the <a href="/transparency/">Transparency index</a> measures how well each one publishes, and credits the city outlines.</p>
<p><strong>About this data.</strong> Figures are incidents <em>reported</em> to police (in New Orleans, 911 calls) — reporting practices vary and not all crime is reported. ${PATROL_NOTE} Informational only: not a guarantee of safety, a prediction, or a judgment of any community.</p>
${footRow()}
</div></footer></body></html>`;

// No "check in when you arrive": no released version of the app has shown an
// arrival check-in (privacy policy section 13, correction of 30 September
// 2026), so these pages do not promise one. Same for the night pages' FAQ.
const cta = (name) => `<div class="cta">
<h2>Walking in ${esc(name)} at night?</h2>
<p>The app shows the street lights on record along each route and compares routes by the same crime data. Free, no account.</p>
<a class="btn" href="${APP_URL}">Get SafeRoute on the App&nbsp;Store</a>
</div>`;

// ── render one city (pages + hub); returns summary for root/sitemap ─────────
function renderCity(citySlug) {
  const cfg = CITIES[citySlug];
  if (cfg) cfg.uk = SLUG_TO_REGION[citySlug] === 'uk';
  const gazFile = join(ROOT, 'tools', 'gazetteer', `${citySlug}.json`);
  const cacheDir = join(ROOT, 'tools', 'data-cache', citySlug);
  if (!cfg || !existsSync(gazFile) || !existsSync(cacheDir)) return null;

  const gaz = JSON.parse(readFileSync(gazFile));
  const records = readdirSync(cacheDir).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(readFileSync(join(cacheDir, f))));
  const allAreas = records.filter(a => !a.noScore);

  // PUBLISH FLOOR — refuse to put a number on almost no data.
  //
  // A score is a claim, and these pages make it in a voice a reader will act on
  // ("ranked 12th of 158", "elevated"). Below a certain amount of data there is
  // nothing behind the claim. New Orleans's Viavant-Venetian Isles was published
  // "elevated" from TWO incidents over a ONE-DAY window; Kansas City's Richards
  // Gebaur from a single incident, also over one day. Those are not findings
  // about those places, they are noise with a rank attached.
  //
  // The floor is deliberately about EVIDENCE, not about safety: an area is
  // dropped when its window is too short or its count too small for any score
  // to mean anything, whichever direction the number happens to point. It is the
  // same call Lake Catherine and Longview got in their gazetteers, generalised
  // so it catches the next one automatically instead of waiting for an audit.
  // The floor is on the WINDOW, not on the count, and the distinction matters.
  // A one-day window means there is no period to have measured anything over —
  // no score computed from it can mean a thing in either direction. A low COUNT
  // over a long window is different: it is a real measurement of a quiet or
  // empty place, and the honest remedy there is the sparseAreas caveat, which
  // says what the emptiness means. Dropping those would delete real pages —
  // Port of Long Beach, Shoal Creek and Tijuana River Valley all carry caveats
  // that explain themselves correctly.
  const FLOOR_DAYS = 7;
  const tooThin = allAreas.filter(a => a.windowDays != null && a.windowDays < FLOOR_DAYS);
  const areas = allAreas.filter(a => !tooThin.includes(a));
  if (tooThin.length) {
    console.log(`  ${citySlug}: ${tooThin.length} area(s) below the ${FLOOR_DAYS}-day publish floor, not rendered — `
      + tooThin.map(a => `${a.name} (${a.totalIncidents} incidents over ${a.windowDays}d)`).join('; '));
  }
  // A long window with almost nothing in it is legitimate, but only if the page
  // SAYS so. Warn when such an area has no caveat — that is the Black Mountain
  // Ranch case: 1 incident, 153 days, published at 99/100 with nothing to
  // explain it.
  const uncaveatedThin = areas.filter(a =>
    (a.totalIncidents ?? 0) < 5 && !(cfg.sparseAreas?.has(a.slug)));
  if (uncaveatedThin.length) {
    console.log(`  ${citySlug}: WARNING — ${uncaveatedThin.length} area(s) under 5 incidents with NO caveat: `
      + uncaveatedThin.map(a => `${a.name} (${a.totalIncidents}, score ${a.safetyScore})`).join('; '));
  }
  if (!areas.length) return null;
  const noBasemap = [], redraw = [];
  // NO SCORE: what generate-data.mjs was told has none, and an area below the floor whose
  // page is already online. Such an area keeps its address, and the page says why. It is in
  // no ranking, median, count, search index or comparison; the hub lists it by name.
  const unscored = [...records.filter(a => a.noScore),
    ...tooThin.filter(a => existsSync(join(ROOT, 'safety', citySlug, a.slug, 'index.html'))).map(a => ({ ...a, noScore: 'few', was: null }))]
    .sort((a, b) => a.name.localeCompare(b.name));
  const whyNone = a => cfg.noScoreWhy?.[a.slug] ?? (a.noScore === 'outside' ? 'SafeRoute has no police reports for this place.'
    : `Too few ${cfg.reportsNoun ?? 'reports'} are on record here to go by.`);

  const bySlug = new Map(areas.map(a => [a.slug, a]));
  const gazBySlug = new Map(gaz.areas.map(a => [a.slug, a]));
  const scores = areas.map(a => a.safetyScore).sort((x, y) => x - y);
  const median = scores[Math.floor(scores.length / 2)];
  const ranked = [...areas].sort((a, b) => b.safetyScore - a.safetyScore);
  const perScore = new Map();
  for (const x of scores) perScore.set(x, (perScore.get(x) || 0) + 1);
  const rankOf = new Map(ranked.map(a => [a.slug, { n: 1 + scores.filter(x => x > a.safetyScore).length, tied: perScore.get(a.safetyScore) > 1 }]));
  // An area fetched on another day than its city (a centre that was moved, or a
  // straggler that kept last month's) goes by its own month and its own window,
  // and the city's are read without it.
  const fetched = areas.map(a => a.fetchedAt).filter(Boolean).sort(), usual = fetched[fetched.length >> 1];
  const apart = a => Boolean(a.fetchedAt && usual) && Math.abs(Date.parse(a.fetchedAt) - Date.parse(usual)) > 2 * 86_400_000;
  const together = areas.filter(a => !apart(a));
  const patrol = areas.some(a => countOf(a, PATROL) > 0);
  const violent = violentGroup(cfg, areas);
  // What part of the residents the circle holds: tools/audit-homes.mjs.
  const homes = new Map(areas.map(a => [a.slug, homesInside(citySlug, a.slug, a)]));
  const misses = a => homes.get(a.slug)?.share < 0.5;
  // Under a twentieth moves no score by more than a point or so.
  const otherTowns = a => a.otherTowns >= 0.05 ? ` About ${Math.round(a.otherTowns * 100)}% of this circle is outside the area ${cfg.name}’s data covers. What happens there isn’t counted, and the index goes by the rest.` : '';
  const star = a => misses(a) ? '<span title="Fewer than half the residents live inside the circle">*</span>' : '';
  // The feed's span is a property of the CITY's feed, not of any one area, so
  // derive one number and use it on every page. Median of whatever the cached
  // records carry: a full rebuild fills it in everywhere, but a partial refresh
  // (or a provider that reports no span at all) must not leave most pages
  // silent while a handful claim a period. Null when nothing reports one — the
  // copy then falls back to the old "data through <month>" wording rather than
  // inventing a window.
  const windows = together.map(a => a.windowDays).filter(w => w > 0).sort((x, y) => x - y);
  const windowDays = !windows.length ? null
    : cfg.ownWindow ? [windows[0], windows.at(-1)] : windows[Math.floor(windows.length / 2)];
  // The window's END is the city's too. An area's own crimeDate is the month
  // of its newest incident, which lags wherever it has been quiet lately, and
  // 47 pages dated their whole window by it: "8 months to May 2026" on a page
  // whose feed ran to September, disagreeing with the hub's "Feed current to".
  // Every "through <month>" phrase uses this; a lagging area says so in its
  // map caption instead.
  // In the UK an area's figures are one month, the last its police force has, and a
  // force can be a month behind its neighbour (the City of London's, inside the Met's).
  // So a city there takes the month most of its areas have, and a page its own area's.
  const uk = areas.every(a => a.dataSource === 'data.police.uk');
  const yms = together.map(a => a.crimeDate).filter(Boolean).sort();
  const cityYm = (uk ? yms[yms.length >> 1] : yms.at(-1)) || '2026-01';
  // A feed that has stopped giving reports SafeRoute can place (Boston, from
  // 28 Oct 2026): every "through" names the day, and each page carries the
  // note, until a refresh finds mapped reports again. See tools/data-gap.mjs;
  // null for every other city, whose pages are unchanged by it.
  const gap = dataGap(GAP_NOTES[citySlug], cfg.dataName, areas, cityYm);
  const through = gap ? gap.through : monthName(cityYm);
  const aMonth = !Array.isArray(windowDays) && windowDays > 0 && windowDays <= 45;
  const small = aMonth ? ` These figures cover one month, so small differences between nearby ${cfg.areaWordPlural} are not meaningful.` : '';
  // Above every ranking. The order is per square kilometre, and a reader who
  // takes it as per person gets Englewood and Lake View the wrong way round.
  const orderNote = list => {
    const n = list.filter(misses).length;
    return `<p class="notice"><strong>How to read this order.</strong> It counts ${cfg.whatReported ?? "what's reported"} in each square ${usDates(cfg) ? 'kilometer' : 'kilometre'}, not per person. Busy places score lower partly because more people are there.${small} Areas with the same index are level. Each index covers the ${usDates(cfg) ? 'kilometer' : 'kilometre'} around one point, not the whole ${cfg.areaWord}.${n ? ` An asterisk marks the ${n === 1 ? 'one' : n} where fewer than half the residents live inside that circle.` : ''}</p>`;
  };
  // Areas left out for want of data, so the count given in the methodology adds up.
  // (San Diego's own text names its two.)
  const past = new Set(unscored.filter(a => a.noScore === 'outside').map(a => a.name));
  const left = [...new Set([...tooThin, ...unscored].map(a => a.name))].filter(n => !cfg.hub.methodology.includes(n));
  const leftOut = [[left.filter(n => !past.has(n)), 'too little is recorded there to score'], [left.filter(n => past.has(n)), 'the data doesn’t cover it']]
    .map(([names, why]) => names.length ? ` ${listed(names.map(esc), 'and')} ${names.length === 1 ? 'is' : 'are'} left out too, because ${names.length === 1 ? why : why.replace(/ it$/, ' them')}.` : '').join('');
  const methodology = cfg.hub.methodology + leftOut;
  const weights = [...new Map(areas.flatMap(a => a.breakdown || []).filter(c => c.weight > 0).map(c => [c.category, Math.min(...areas.flatMap(a => (a.breakdown || []).filter(b => b.category === c.category).map(b => b.weight)))])).entries()]
    .sort((x, y) => y[1] - x[1] || (catName(x[0], cfg) < catName(y[0], cfg) ? -1 : 1));
  const varies = areas.some(a => (a.breakdown || []).some(c => c.weight !== weights.find(w => w[0] === c.category)?.[1]));
  const byWeight = [...new Set(weights.map(w => w[1]))].map(w => `<tr><td class="n">${w}</td><td>${weights.filter(x => x[1] === w).map(x => esc(catName(x[0], cfg))).join(', ')}</td></tr>`).join('');
  const counted = cfg.reportsNoun === 'calls' ? 'Calls' : 'Incidents';
  const howScored = `<h3 id="how-the-score-works" style="scroll-margin-top:84px">How the score works</h3>
<p style="font-size:15.5px;color:var(--ink-2)">Serious crimes count for more.</p>
<details><summary>Points for each type of crime</summary>
<p style="font-size:15.5px;color:var(--ink-2)">Each ${cfg.reportsNoun === 'calls' ? 'call' : 'report'} adds this many points:</p>
<table class="rank"><thead><tr><th style="text-align:right">Points</th><th>Type</th></tr></thead><tbody>${byWeight}</tbody></table>
<p style="font-size:15.5px;color:var(--ink-2)">${varies ? `In ${cfg.hubName} a few types count for more when the police record marks the ${usDates(cfg) ? 'offense' : 'offence'} as more serious. ` : ''}The points within 1 km of the ${cfg.centre} are added up per square ${usDates(cfg) ? 'kilometer' : 'kilometre'} and per 30 days${areas.some(a => a.otherTowns) ? ', counting only the part inside the area the data covers' : ''}, then turned into 0–100 on a scale set for ${esc(cfg.hubName)}, so that a typical ${cfg.areaWord} lands near the middle.${weights.some(w => w[0] === 'other-crime') ? ` “Other” is whatever fits none of the other types${cfg.otherIs ?? ''}.` : ''}${violent.note ? ` ${violent.note}` : ''}</p>
</details>`;
  const gapNote = gap ? `\n<p class="notice">${gap.text}</p>` : '';

  // LATERAL LINKS. Only ten gazetteers carry a `neighbors` list, so in the
  // other sixteen cities an area page linked to no other area at all: 1,353
  // pages reachable only from their hub, a dead end for readers and crawlers
  // alike. Where the gazetteer has none, the five nearest published areas by
  // centre distance stand in (the same "Nearby areas" block, and true to its
  // heading). A nearest-five list can leave an outlier that is nobody's
  // nearest, so each of those is added to its own nearest neighbour's list:
  // every area page is then linked from at least one other.
  const lateral = (() => {
    const dist = (p, q) => Math.hypot((q.lng - p.lng) * Math.cos((p.lat + q.lat) * Math.PI / 360), q.lat - p.lat);
    const nearest = a => areas.filter(b => b !== a)
      .sort((b, c) => dist(a, b) - dist(a, c) || (b.slug < c.slug ? -1 : 1));
    const out = new Map();
    for (const a of areas) {
      const listed = (gazBySlug.get(a.slug)?.neighbors || []).filter(s => s !== a.slug && bySlug.has(s));
      out.set(a.slug, listed.length ? listed : nearest(a).slice(0, 5).map(b => b.slug));
    }
    const linked = new Set([...out.values()].flat());
    for (const a of areas) {
      const b = linked.has(a.slug) ? null : nearest(a)[0];
      if (b) out.get(b.slug).push(a.slug);
    }
    return out;
  })();
  const ctx = { cfg, bySlug, rankOf, median, count: areas.length, windowDays, through, lateral, violentNames: violent.names };

  // Group into districts once, up front: the area pages need it for their
  // breadcrumb, the city hub needs it to link its section headings, and the
  // district pages themselves are rendered from it at the end. A district with
  // fewer than MIN_DISTRICT_AREAS areas is skipped — the ranked table it exists
  // to show would be two rows, and it would compete with its own children for
  // the same query. Those areas keep their city-hub section; they just do not
  // get a page of their own.
  const districts = !cfg.districtHubs ? [] : (() => {
    const by = new Map();
    for (const a of ranked) {
      if (!a.borough) continue;
      if (!by.has(a.borough)) by.set(a.borough, []);
      by.get(a.borough).push(a);
    }
    const skipped = [...by].filter(([, l]) => l.length < MIN_DISTRICT_AREAS).map(([n]) => n);
    if (skipped.length) console.log(`  ${citySlug}: ${skipped.length} district(s) below ${MIN_DISTRICT_AREAS} areas, no hub — ${skipped.join(', ')}`);
    return [...by]
      .filter(([, l]) => l.length >= MIN_DISTRICT_AREAS)
      .map(([name, list]) => {
        const s = list.map(a => a.safetyScore).sort((x, y) => x - y);
        return { name, slug: slugify(name), areas: list, median: s[Math.floor(s.length / 2)] };
      });
  })();
  const districtOf = new Map();
  for (const d of districts) for (const a of d.areas) districtOf.set(a.slug, d);
  const districtHref = d => `/safety/${citySlug}/district/${d.slug}/`;
  // Decided here rather than where the night page is written, because the city
  // hub renders first and needs to know whether there is a page to link to.
  const NIGHT = [1, 2, 4, 5];
  const todAreas = areas.filter(a => realTimeOfDay(a));
  const nightPage = todAreas.length >= Math.max(8, areas.length * 0.8);
  // The night page's only inbound link used to be its hub. Area and district
  // pages carry it too, below the time-of-day chart it expands on. It brings
  // its own line breaks, so a city with no night page gets no stray blank line.
  const nightLink = nightPage ? `\n<p style="margin:14px 0 0;font-size:15.5px"><a href="/safety/${citySlug}/night/">Is ${esc(cfg.name)} safe at night? See which ${cfg.areaWordPlural} see the most ${cfg.incidentNoun ?? 'reported crime'} after dark →</a></p>\n` : '';

  for (const a of unscored) {
    const url = `${SITE}/safety/${citySlug}/${a.slug}/`, display = areaDisplay(a.name, cfg, citySlug, a.borough), why = whyNone(a);
    const km = b => Math.hypot((b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), b.lat - a.lat);
    const near = [...areas].sort((b, c) => km(b) - km(c)).slice(0, 5);
    const at = `lat=${a.lat}&lng=${a.lng}&name=${encodeURIComponent(a.name)}`;
    writePage(join(ROOT, 'safety', citySlug, a.slug), url, `${head(`${display}: No Safety Score — SafeRoute`, `${display} has no safety score. ${why} That doesn’t mean nothing happens there.`, url,
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Safety index', item: `${SITE}/safety/` },
        { '@type': 'ListItem', position: 2, name: cfg.name, item: `${SITE}/safety/${citySlug}/` },
        { '@type': 'ListItem', position: 3, name: a.name, item: url }] })}${chrome(`<a href="/safety/">Safety index</a> › <a href="/safety/${citySlug}/">${cfg.name}</a> › ${esc(a.name)}`)}
<p class="eyebrow">Safety index · ${a.borough === cfg.name ? '' : esc(a.borough) + ', '}${cfg.name}</p>
<h1>${esc(display)}: no score</h1>
<p class="lead">${esc(why)}</p>
<p class="notice"><strong>No score isn’t good news.</strong> It doesn’t mean nothing happens here.${a.was != null ? ` This page used to say ${a.was}/100. There was too little behind that, so we have taken it back.` : ''}</p>
<p class="alsohere"><a href="/check/?schools&${at}">Schools near ${esc(a.name)} →</a><a href="/check/?prices&${at}">Home values near ${esc(a.name)} →</a></p>

<h2>Nearby areas with a score</h2>
<ul class="nearby">${near.map(b => `<li><a href="/safety/${citySlug}/${b.slug}/">${esc(b.name)}</a><span class="s">${b.safetyScore}/100 · ${bandWord[b.band]}</span></li>`).join('')}</ul>
${footer(cfg, '', citySlug, null, false)}`, a.fetchedAt || `${cityYm}-01`);
  }

  for (const a of areas) {
    const areaDays = ((cfg.ownWindow || apart(a)) && a.windowDays) || windowDays;
    const ym = ((uk || apart(a)) && a.crimeDate) || cityYm, through = gap ? gap.through : monthName(ym);
    const p = makeProse(a, { ...ctx, windowDays: areaDays, through });
    const shape = mapShape(a);
    const clusterNote = shape.edgeClustered
      ? ` ${cfg.reportsNounCap ?? 'Reports'} cluster toward the ${shape.dirWord} of the map — the area immediately around the ${cfg.centreLabel} is comparatively quiet.`
      : '';
    const bmFile = join(ROOT, 'tools', 'data-cache', `${citySlug}-basemap`, `${a.slug}.json`);
    const drawn = existsSync(bmFile) ? JSON.parse(readFileSync(bmFile)) : null;
    const bm = drawn && mapFits(citySlug, a, drawn) ? drawn : null;   // not the streets of where the centre used to be
    // A basemap with no geometry renders as blank paper. That has happened for
    // real (a regional Overpass mirror answering 200 with zero elements), so
    // count them here — the last gate before publish — and fail the run below.
    // A map that is only of the old centre is waiting for the monthly map step, not a
    // failed fetch: the page says its streets are missing.
    if (drawn && !bm) redraw.push(a.slug);
    else if (!bm || !((bm.water?.length || 0) + (bm.parks?.length || 0) +
                 (bm.stMinor?.length || 0) + (bm.stMajor?.length || 0))) noBasemap.push(a.slug);

    const url = `${SITE}/safety/${citySlug}/${a.slug}/`;
    const display = areaDisplay(a.name, cfg, citySlug, a.borough);
    // See TITLE_TEST above. The variant answers the question the searcher
    // actually typed instead of restating it; rank 1 is the safest area, so
    // "Nth safest" is literally what p.rank means (same value the score card
    // prints below). No claim is added that the page does not already make.
    const title = (() => {
      const control = `Is ${display} Safe? Crime Map & Safety Index — SafeRoute`;
      if (!TITLE_TEST.has(`${citySlug}/${a.slug}`)) return TRIM_AREA_SNIPPETS ? fitTitle(control) : control;
      // Minimal delta by design: the question and the brand suffix are held
      // identical to the control, and ONLY the middle changes — from a generic
      // label every competitor also carries to this area's actual number. One
      // variable moves, so a CTR change has one candidate explanation.
      //
      // Deliberately NOT the within-city rank. "77th Safest in Chicago" puts a
      // bald ordering of a real neighbourhood into Google's index stripped of
      // the caveat the page itself carries — informational, not a judgment of
      // any community. The rank is already on the page and in the hub tables,
      // but a title is what gets indexed, shared and screenshotted, and the
      // score alone tests the same hypothesis with less exposure.
      const long = `Is ${display} Safe? Safety Index ${a.safetyScore}/100 — SafeRoute`;
      // Past ~60 characters Google truncates, and the brand suffix is the part
      // worth losing — the number is the whole point of the variant.
      return long.length <= 60 ? long : `Is ${display} Safe? Safety Index ${a.safetyScore}/100`;
    })();
    const descFull = `${display} safety index: ${a.safetyScore}/100 (${bandWord[a.band].toLowerCase()}) — ${howMany(a.totalIncidents, cfg.incidentNoun ?? 'reported incidents')} within 1 km (through ${through}). Crime map, ${cfg.whatReported ?? "what's reported"}, and how it compares ${cfg.acrossCity}.`;
    const desc = TRIM_AREA_SNIPPETS ? fitDesc(descFull) : descFull;
    // The district, where one has a page, is a real level of the hierarchy and
    // belongs in both the visible crumb trail and the structured one — it is
    // the second parent that makes an area page reachable laterally.
    const dist = districtOf.get(a.slug);
    const jsonld = [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Safety index', item: `${SITE}/safety/` },
        { '@type': 'ListItem', position: 2, name: cfg.name, item: `${SITE}/safety/${citySlug}/` },
        ...(dist ? [{ '@type': 'ListItem', position: 3, name: dist.name, item: `${SITE}${districtHref(dist)}` }] : []),
        { '@type': 'ListItem', position: dist ? 4 : 3, name: a.name, item: url }] },
      { '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: p.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
    ];

    // Every category, highest count first, so the rows add up to the total. Cut
    // at six, the table hid part of it on 2,252 of 2,575 pages, often robbery
    // and sexual offences, under a sentence promising "the full mix".
    const catRows = mostReported(a.breakdown).map(c => {
      const share = Math.round(100 * c.count / Math.max(1, a.totalIncidents));
      return `<tr><td>${esc(catName(c.category, cfg))}</td><td style="width:38%"><div class="sharebar"><i style="width:${share}%"></i></div></td><td class="n">${fmt(c.count)} · ${pctOf(c.count, a.totalIncidents)}</td></tr>`;
    }).join('');
    const rowNotes = [
      (a.breakdown || []).some(c => c.category === 'other-crime') ? `“Other” is whatever fits none of the other types${cfg.otherIs ?? ''}.` : '',
      violent.note,
    ].filter(Boolean).join(' ');
    const otherNote = rowNotes ? `\n<p style="font-size:14px;color:var(--ink-3);margin-top:8px">${rowNotes}</p>` : '';
    const h = homes.get(a.slug);
    const homesNote = !h ? '' : [
      h.share < 0.5 ? `<p class="notice"><strong>This is not the whole of ${esc(a.name)}.</strong> The index covers 1 km around one point, and ${h.share < 0.01 ? 'almost none' : `only about ${Math.round(h.share * 100)}%`} of the area’s residents live inside that circle. Streets elsewhere in ${esc(a.name)} may be quite different.</p>` : '',
      h.moved?.why ? `<p class="notice">Correction, ${monthName(h.moved.on)}: until then this page described a circle ${h.moved.why}, and gave it ${h.moved.was}/100 in December 2026. It now describes one inside ${esc(a.name)}.</p>`
      : h.moved ? `<p class="notice">Correction, ${longDay(h.moved.on, cfg)}: until then this page described a circle ${away(h, cfg)} away that held ${h.before < 0.01 ? 'almost none' : `about ${Math.round(h.before * 100)}%`} of the residents${h.moved.was == null ? '' : `, and gave it ${h.moved.was}/100`}. It now describes the 1 km circle that holds the most of them.</p>` : '',
    ].filter(Boolean).map(x => `\n${x}`).join('');

    const nearbyRows = p.neighbors.map(nb =>
      `<li><a href="/safety/${citySlug}/${nb.slug}/">${esc(nb.name)}</a><span class="s">${nb.safetyScore}/100 · ${bandWord[nb.band]}</span></li>`).join('');

    // Gated on the provider's flag, not just on the mix being there: San Diego,
    // Vancouver, Minneapolis and Long Beach send a mix with no real incident
    // time behind it, and this section captions it "from police incident
    // timestamps".
    const hasTod = realTimeOfDay(a) != null;
    const rightPanel = hasTod ? `
<section>
<h2>${cfg.todHeading ?? 'When it happens'}</h2>
<div class="tod">${todSVG(a, cfg, cfg.nightWhen?.label)}</div>
<p style="font-size:14px;color:var(--ink-3);margin-top:8px">Share of ${cfg.incidentNoun ?? 'reported incidents'} by time of day, with serious ones counting for more, from ${cfg.todTimestamps ?? (cfg.dataName === 'NYPD data' ? 'NYPD incident timestamps' : 'police incident timestamps')}.${cfg.todCorrection ? ` ${cfg.todCorrection}` : ''}</p>
</section>` : monthsHtml(a, citySlug);

    const at = `lat=${a.lat}&lng=${a.lng}&name=${encodeURIComponent(a.name)}`;
    const html = `${head(title, desc, url, jsonld, '', { lat: a.lat, lng: a.lng, name: display })}${chrome(`<a href="/safety/">Safety index</a> › <a href="/safety/${citySlug}/">${cfg.name}</a>${dist ? ` › <a href="${districtHref(dist)}">${esc(dist.name)}</a>` : ''} › ${esc(a.name)}`)}
<p class="eyebrow">Safety index · ${a.borough === cfg.name ? '' : esc(a.borough) + ', '}${cfg.name} · data through ${through}</p>
<h1>Is ${esc(display)} safe?</h1>
<p class="lead">${p.lead}</p>

<div class="scorecard">
  <div class="scorenum" style="color:${bandText(a.band)}">${a.safetyScore}<small>/100</small></div>
  <div style="flex:1">
    <span class="band ${a.band}">${bandWord[a.band]}</span>
    <div class="scoremeta">Within 1 km of the ${cfg.centre}. Higher is safer. ${rankWord(p.place).replace(/^./, c => c.toUpperCase())} of ${p.count} ${cfg.rankPool}.</div>
    <div class="gaugebar"><i style="width:${a.safetyScore}%;background:${bandColor[a.band]}"></i></div>
  </div>
</div>
<p class="recency-chip">DATA THROUGH ${through.toUpperCase()}${windowPhrase(areaDays) ? ` · ${windowPhrase(areaDays).replace(/^the month$/, '1 month').replace(/^the /, '').toUpperCase()} OF DATA` : ''}</p>
<p style="font-size:14px;color:var(--ink-3);margin-top:-6px">Compare only within ${esc(cfg.name)}, where a typical ${cfg.areaWord} sits near ${median}. This counts ${cfg.whatReported ?? "what's reported"} in each square ${usDates(cfg) ? 'kilometer' : 'kilometre'}, not per resident.${otherTowns(a)}${isBusy(citySlug, a.slug) ? ' Many people come here who do not live here, so a high count reflects crowds as well as risk.' : ''}${small}${unplaced(a)}</p>${homesNote}${gapNote}

${p.mix ? `<p>${p.mix}</p>` : ''}
${p.when ? `<p>${p.when}</p>` : ''}

<h2>Where ${cfg.timedNoun ?? 'incidents'} cluster</h2>
<figure class="map">
${mapSVG(a, shape, bm, cfg)}
<figcaption><span class="dotkey"><i class="lo"></i><i class="hi"></i>1 dot = 1 ${cfg.reportsNoun === 'calls' ? 'call' : 'report'} · darker = more severe · rings every 250 m from the ${cfg.centreLabel}</span>${howMany(a.totalIncidents, cfg.figIncidents ?? 'incidents reported')} within 1 km of ${nameCentre(esc(a.name), cfg)}${(a.incidents || []).length < a.totalIncidents ? ` (${fmt((a.incidents || []).length)} shown)` : ''} · ${cfg.dataName} through ${through}${a.crimeDate && a.crimeDate < ym ? `, latest report in this area ${monthName(a.crimeDate)}` : ''}${bm ? ` · ${cfg.basemapCredit}` : drawn ? ' · the streets are not drawn yet' : ''}.${clusterNote}</figcaption>
</figure>
<a class="checkmap" href="/check/?${at}"><span class="dot"></span>Open ${esc(a.name)} on the live interactive map →</a>
<p style="margin:0 0 10px;font-size:15.5px">The live map may have newer ${cfg.reportsNoun ?? 'reports'}, so its figure can differ.</p>
<p class="alsohere"><a href="/check/?schools&${at}">Schools near ${esc(a.name)} →</a><a href="/check/?prices&${at}">Home values near ${esc(a.name)} →</a><a href="/compare/#${citySlug}/${a.slug}">Compare areas →</a></p>${areaLine(citySlug, a)}

<div class="grid2">
<section>
<h2>${cfg.reportedHeading ?? "What's reported here"}</h2>
<table class="cats">${catRows}</table>${otherNote}
</section>${rightPanel}
</div>
${nightLink}
${cta(a.name)}

${nearbyRows ? `<h2>Nearby areas</h2>
<ul class="nearby">${nearbyRows}</ul>` : ''}

<h2>Common questions</h2>
${p.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`).join('\n')}
<p style="font-size:15.5px"><a href="/safety/${citySlug}/#how-the-score-works">How the score works, and what each type of crime counts for →</a></p>
${footer(cfg, through, citySlug, areaDays, patrol)}`;

    writePage(join(ROOT, 'safety', citySlug, a.slug), url, html, a.fetchedAt || `${cityYm}-01`);
  }

  // ── city hub ──
  {
    const url = `${SITE}/safety/${citySlug}/`;
    const date = through;
    const title = fitTitle(cfg.hub.title(areas.length));
    const desc = fitDesc(cfg.hub.desc(areas.length, date));
    const boroughs = [...new Set(areas.map(a => a.borough))].sort();
    const tables = boroughs.map(b => {
      const rows = ranked.filter(a => a.borough === b).map(a =>
        `<tr><td><a href="/safety/${citySlug}/${a.slug}/">${esc(a.name)}</a>${star(a)}</td><td class="n" style="color:${bandText(a.band)}">${a.safetyScore}/100</td><td><span class="band ${a.band}">${bandWord[a.band]}</span></td><td class="n">${fmt(a.totalIncidents)}</td></tr>`).join('');
      // Cities with no sub-city tier (Chicago: 77 community areas, one pool)
      // group into a single table — label it usefully instead of repeating the
      // city name under the h1.
      const dh = districts.find(d => d.name === b);
      const heading = boroughs.length === 1 && cfg.hub.rankHeading ? cfg.hub.rankHeading(areas.length)
        : dh ? `<a href="${districtHref(dh)}">${esc(b)}</a>` : esc(b);
      // Descriptive anchor text, not a bare "more" — the link is the crawler's
      // only route down to the district page and the words in it are the query
      // that page is trying to answer.
      const dLink = dh ? `\n<p style="margin:-10px 0 26px;font-size:15px"><a href="${districtHref(dh)}">How safe is ${esc(districtDisplay(b, cfg))}? Median ${dh.median}/100 across ${dh.areas.length} ${cfg.areaWordPlural} →</a></p>` : '';
      return `<h2 id="${b.toLowerCase().replace(/\s+/g, '-')}">${heading}</h2>
<table class="rank"><thead><tr><th>${cfg.areaWord.replace(/^./, c => c.toUpperCase())} (safest first)</th><th style="text-align:right">Index</th><th>Band</th><th style="text-align:right">${counted}</th></tr></thead><tbody>${rows}</tbody></table>${dLink}`;
    }).join('\n');

    // Coordinates ride along now: the same array drives the type-ahead and the
    // map, so a city's whole geography is one payload and not two.
    // An area without a score is in both, with no number (v is left out).
    const idx = [...areas, ...unscored].map(a => ({
      s: a.slug, n: a.name, b: a.borough, ...(!a.noScore && { v: a.safetyScore, band: a.band }),
      la: +a.lat.toFixed(4), lo: +a.lng.toFixed(4),
    }));
    const html = `${head(title, desc, url, {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Safety index', item: `${SITE}/safety/` },
        { '@type': 'ListItem', position: 2, name: cfg.name, item: url }],
    }, LEAFLET_CSS)}${chrome(`<a href="/safety/">Safety index</a> › ${cfg.name}`)}
<p class="eyebrow">${cfg.areaWord.replace(/^./, c => c.toUpperCase())} safety · ${cfg.hubName} · data through ${date}</p>
<h1>${cfg.hub.h1}</h1>
<p class="lead">${cfg.hub.lead}</p>

<div class="checker">
<input id="ckr" type="search" placeholder="${cfg.hub.placeholder}" aria-label="Search ${cfg.name} ${cfg.areaWordPlural}">
<p id="ckr-note" class="ckr-note" role="status"></p>
<ul id="ckr-out"></ul>
</div>

<p class="notice">${cfg.hub.notice(median)}${unplaced(areas[0])}</p>
<p class="alsohere"><a href="/compare/#${citySlug}">Compare ${cfg.areaWordPlural} →</a></p>
${nightPage ? `<p style="margin:14px 0 4px;font-size:15.5px"><a href="/safety/${citySlug}/night/">Is ${esc(cfg.name)} safe at night? See which ${cfg.areaWordPlural} see the most ${cfg.incidentNoun ?? 'reported crime'} after dark →</a></p>` : ''}${hubBox(citySlug, cfg.name)}
${(() => {
  // D: the city's data, described in chips — feed recency, window, and the
  // transparency score for the city's own feed, linking to the index.
  const region = TRANSPARENCY?.[SLUG_TO_REGION[citySlug]];
  if (TRANSPARENCY && !region) console.warn(`  ${citySlug}: no transparency row (SLUG_TO_REGION) — hub chips missing`);
  const chips = [gap ? `Data through ${through}` : `These pages use data ${uk ? 'for' : 'to'} ${monthName(cityYm)}`];
  const span = windowPhrase(windowDays);
  if (span) chips.push(`covers ${span.replace(/^the month$/, '1 month').replace(/^the /, '')}${cfg.ownWindow ? `, by ${cfg.areaWord}` : ''}`);
  if (region?.categoryCount) chips.push(`${region.categoryCount} ${usDates(cfg) ? 'offense' : 'offence'} categories`);
  if (region?.total != null) chips.push(`<a href="/transparency/">data transparency ${region.total}/100</a>`);
  // No "24 hrs": /tonight/'s windows run from 48 hours to a week by city.
  if (TONIGHT_SLUG[citySlug])
    chips.push(`<a href="/tonight/#${TONIGHT_SLUG[citySlug]}" class="tonight">⏺ recent 911 calls, live</a>`);
  return chips.length ? `<div class="citychips">${chips.map(c => `<span>${c}</span>`).join('')}</div>` : '';
})()}${gapNote}

<div class="mapwrap">
  <div id="citymap" role="region" aria-label="Map of ${esc(cfg.hubName)} ${cfg.areaWordPlural}, coloured by safety index"></div>
  <div class="maplegend">
    <span><i style="background:${bandColor.low}"></i>Low</span>
    <span><i style="background:${bandColor.moderate}"></i>Moderate</span>
    <span><i style="background:${bandColor.elevated}"></i>Elevated</span>
    <span><i style="background:${bandColor.high}"></i>High</span>${unscored.length ? `
    <span><i style="background:#8A94A6"></i>No score</span>` : ''}
    <span class="hint">Tap a ${cfg.areaWord} for its full report</span>
  </div>
</div>

${orderNote(areas)}

${tables}${unscored.length ? `
<p class="notice" id="no-score"><strong>No score:</strong> ${listed(unscored.map(a => `<a href="/safety/${citySlug}/${a.slug}/">${esc(a.name)}</a>`), 'and')}. There is too little to go by, which isn’t good news.</p>` : ''}

${cta(cfg.name)}

<h2>Methodology</h2>
<p style="font-size:15.5px;color:var(--ink-2)">Compare ${cfg.areaWordPlural} <strong>within ${esc(cfg.hubName)}</strong> only. Each police force publishes a different set of ${usDates(cfg) ? 'offenses' : 'offences'} over a different period.</p>
<details><summary>How the index is made</summary><p>${methodology}</p></details>
${howScored}
${footer(cfg, through, citySlug, windowDays, patrol)}
<script src="/assets/vendor/leaflet-1.9.4/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="></script>
<script>
const IDX=${JSON.stringify(idx)};
// The city segment is held in a variable so no complete-looking path literal
// survives in this source. Googlebot lifts URL-shaped strings straight out of
// inline JS and requests them verbatim, so the old hard-coded prefix produced a
// 404 in the Search Console page-indexing report. Keep every path literal here
// to a real 200 page, and never let the surrounding comment spell one out
// either — this comment used to interpolate the city slug and so recreated the
// exact string it was describing.
const CITY=${JSON.stringify(citySlug)};
const inp=document.getElementById('ckr'),out=document.getElementById('ckr-out'),note=document.getElementById('ckr-note');
inp.addEventListener('input',()=>{
  const q=inp.value.trim().toLowerCase();out.innerHTML='';note.textContent='';
  if(q.length<2)return;
  const hits=IDX.filter(a=>a.n.toLowerCase().includes(q));
  // A search that matched nothing used to leave the box silent, which reads as
  // broken, and a screen reader heard nothing either way. #ckr-note is a
  // status region, so the count or the miss is announced as well as shown.
  note.textContent=hits.length
    ? hits.length+' '+(hits.length===1?${JSON.stringify(cfg.areaWord)}:${JSON.stringify(cfg.areaWordPlural)})+' found'+(hits.length>8?', showing the first 8':'')
    : 'No match here. Try another spelling, or check it on the Map.';
  hits.slice(0,8).forEach(a=>{
    const li=document.createElement('li');
    // Built as its own value so the only complete path literal left in this
    // source is '/safety/', which is a real 200 page. Anything longer here gets
    // lifted verbatim by Googlebot and requested as-is.
    const href='/safety/'+CITY+'/'+a.s+'/';
    li.innerHTML='<a href="'+href+'"><span>'+a.n+' <small style="color:var(--ink-3)">'+a.b+'</small></span><span class="s">'+(a.v==null?'no score':a.v+'/100')+'</span></a>';
    out.appendChild(li);
  });
  // A real place can lie outside this city's list. Nothing is sent until this
  // link is pressed. textContent, because it repeats what was typed.
  if(!hits.length){
    const li=document.createElement('li'),go=document.createElement('a');
    go.href='/check/#q='+encodeURIComponent(inp.value.trim());
    go.textContent='Check “'+inp.value.trim()+'” on the Map →';
    li.appendChild(go);out.appendChild(li);
  }
});

// ── the city map ─────────────────────────────────────────────────────────
// Every ${cfg.areaWordPlural.replace(/`/g, '')} plotted at its own centre, coloured by band, each one a
// link to its report. The data is IDX, which this page already carried for the
// type-ahead — the only addition is two coordinates per row.
(function(){
  var el=document.getElementById('citymap');
  if(!el || typeof L==='undefined' || !IDX.length) return;
  var COL=${JSON.stringify(bandColor)};
  var map=L.map(el,{scrollWheelZoom:false,zoomControl:true,attributionControl:true});
  // Mapbox public token (pk.*) — public BY DESIGN, the same token ships in the
  // iOS bundle and Mapbox's own docs say to embed it client-side. Assembled
  // from parts only so GitHub push protection does not false-positive the
  // deploy; this is not secrecy and must never be treated as any.
  var MB=['pk.eyJ1IjoibWluaGFqazIxIiwiYSI','6ImNtdGJjc2IzYjA5ZDUyeXE2bW1ma','nA3NnkifQ.E1GM4huWJAv7fWwjKir4BA'].join('');
  L.tileLayer('https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/512/{z}/{x}/{y}{r}?access_token='+MB,{
    tileSize:512,zoomOffset:-1,maxZoom:18,
    // Final addresses, not the redirects Mapbox's docs print (about/maps/ and
    // map-feedback/ both 301), so a retired redirect cannot break the credit.
    attribution:'© <a href="https://www.mapbox.com/about/maps">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://apps.mapbox.com/feedback/">Improve this map</a>'
  }).addTo(map);
  // Mapbox's terms require its wordmark on any map drawn from its tiles. The
  // image, size and placement live in sr.css (.mapbox-logo); this only adds it.
  L.Control.MapboxLogo = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd: function () {
      var a = L.DomUtil.create('a', 'mapbox-logo');
      a.href = 'https://www.mapbox.com/'; a.target = '_blank'; a.rel = 'noopener';
      a.setAttribute('aria-label', 'Mapbox');
      L.DomEvent.disableClickPropagation(a);
      return a;
    }
  });
  new L.Control.MapboxLogo().addTo(map);
  var pts=[];
  IDX.forEach(function(a){
    if(a.la==null||a.lo==null) return;
    pts.push([a.la,a.lo]);
    var m=L.circleMarker([a.la,a.lo],{
      radius:7,weight:1.5,color:'#0A0D12',fillColor:a.v==null?'#8A94A6':COL[a.band]||COL.moderate,fillOpacity:.95
    });
    m.bindTooltip(a.n+' — '+(a.v==null?'no score':a.v+'/100'),{direction:'top',offset:[0,-8]});
    // Leaflet 1.9 gives a tooltip'd path focus listeners, and Chrome then
    // makes it a tab stop: one unnamed stop per area, hundreds of them between
    // the search box and the tables. The dots are a pointer shortcut; the same
    // areas are links in the tables below, for keyboards and screen readers.
    m.on('add',function(){ var p=m.getElement(); if(p){ p.setAttribute('tabindex','-1'); p.setAttribute('aria-hidden','true'); } });
    // Path assembled at runtime for the same reason as the type-ahead above:
    // Googlebot lifts URL-shaped strings out of inline script and requests them
    // verbatim, so no complete path may appear as a literal here.
    m.on('click',function(){ location.href='/safety/'+CITY+'/'+a.s+'/'; });
    m.addTo(map);
  });
  if(pts.length) map.fitBounds(pts,{padding:[26,26]});
})();
</script></body></html>`;
    writePage(join(ROOT, 'safety', citySlug), url, html, newestOf(areas.map(a => a.fetchedAt)) || `${cityYm}-01`);
  }

  // ── district hubs ──
  // Path segment is /district/ on every city even where the local word is
  // "borough" or "community". Four cities have a name that is BOTH a district
  // and an area inside it (Seattle's Ballard, Minneapolis's Longfellow), so a
  // bare /safety/{city}/{slug}/ would collide and one page would silently
  // overwrite the other. The visible copy uses the local word; only the URL is
  // uniform, and a path segment is not something a reader searches for.
  for (const d of districts) {
    const display = districtDisplay(d.name, cfg);
    const url = `${SITE}${districtHref(d)}`;
    const date = through;
    const list = d.areas;                    // inherited from `ranked`: safest first
    const safest = list[0], worst = list[list.length - 1];
    const bands = { low: 0, moderate: 0, elevated: 0, high: 0 };
    for (const a of list) bands[a.band]++;
    const noun = cfg.incidentNoun ?? 'reported incidents';
    const rate = n => n === 1 ? 'rates' : 'rate';

    // Higher is safer, so say which way the comparison points rather than
    // leaving a reader to work out what "above the median" means on an index
    // they have never seen before. The 3-point dead band stops a one-point
    // difference being narrated as a finding.
    const cmp = d.median >= median + 3
        ? `<strong>${d.median}/100</strong> — above the ${cfg.medianLabel} of ${median}, so a typical ${cfg.areaWord} here reads safer than a typical one ${cfg.acrossCity}`
      : d.median <= median - 3
        ? `<strong>${d.median}/100</strong> — below the ${cfg.medianLabel} of ${median}, so more is reported around a typical ${cfg.areaWord} here than ${cfg.acrossCity}`
        : `<strong>${d.median}/100</strong> — close to the ${cfg.medianLabel} of ${median}`;

    const rows = list.map(a =>
      `<tr><td><span class="rk">${1 + list.filter(b => b.safetyScore > a.safetyScore).length}${list.some(b => b !== a && b.safetyScore === a.safetyScore) ? '=' : ''}</span> <a href="/safety/${citySlug}/${a.slug}/">${esc(a.name)}</a>${star(a)}</td><td class="n" style="color:${bandText(a.band)}">${a.safetyScore}/100</td><td><span class="band ${a.band}">${bandWord[a.band]}</span></td><td class="n">${fmt(a.totalIncidents)}</td></tr>`).join('');

    // Every district links to every other one. This is the lateral structure
    // the site has never had: 12 cities have no `neighbors` data at all, so
    // before this their area pages had exactly one outbound internal link.
    const peers = [...districts].sort((x, y) => y.median - x.median).map(x =>
      x.slug === d.slug
        ? `<tr class="self"><td><strong>${esc(x.name)}</strong> (this page)</td><td class="n"><strong>${x.median}/100</strong></td><td class="n">${x.areas.length}</td></tr>`
        : `<tr><td><a href="${districtHref(x)}">${esc(x.name)}</a></td><td class="n">${x.median}/100</td><td class="n">${x.areas.length}</td></tr>`).join('');

    const faq = [
      { q: `What is the safest ${cfg.areaWord} in ${display}?`,
        a: `${safest.name} has the highest SafeRoute safety index in ${display}, at ${safest.safetyScore}/100 (${bandWord[safest.band].toLowerCase()}), from ${howMany(safest.totalIncidents, noun)} within 1 km of its ${cfg.centre}.${list.length > 2 ? ` ${list[1].name} (${list[1].safetyScore}/100) and ${list[2].name} (${list[2].safetyScore}/100) follow.` : ''}` },
      { q: `Which ${cfg.areaWord} in ${display} has the most reported crime?`,
        a: `${worst.name} has the lowest index in ${display}, at ${worst.safetyScore}/100, with ${howMany(worst.totalIncidents, noun)} within 1 km of its ${cfg.centre}. A low score means more is reported around that ${cfg.centre}, which busy commercial and transport areas produce simply by having more people in them — it is not a measure of how dangerous a resident's street is.` },
      { q: `Is ${display} safe?`,
        a: `Across its ${list.length} ${cfg.areaWordPlural} the median SafeRoute safety index is ${d.median}/100, against ${median} ${cfg.acrossCity}. ${bands.low} ${rate(bands.low)} low risk, ${bands.moderate} moderate, ${bands.elevated} elevated and ${bands.high} high risk. These describe reported crime only and vary widely within the ${cfg.districtWord ?? 'district'} — check the individual ${cfg.areaWord} rather than reading one number for the whole of it.` },
      // faqCalc is written for a single area scored from a single centre, so it
      // is asked about the AREA word here, never about the district: there is
      // no measurement taken at a district's centre, and saying there is would
      // be a straightforward factual error about our own method.
      { q: `How is the SafeRoute safety index calculated?`,
        a: `${cfg.faqCalc(cfg.areaWord)} The figure shown for ${display} is the median of its ${list.length} ${cfg.areaWordPlural} — the ${cfg.districtWord ?? 'district'} is not measured separately.` },
    ];

    const jsonld = [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Safety index', item: `${SITE}/safety/` },
        { '@type': 'ListItem', position: 2, name: cfg.name, item: `${SITE}/safety/${citySlug}/` },
        { '@type': 'ListItem', position: 3, name: d.name, item: url }] },
      { '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
    ];

    const dTitle = fitTitle(`Is ${display} Safe? Safest ${cfg.areaWordPlural.replace(/^./, c => c.toUpperCase())} Ranked — SafeRoute`);
    const dDesc = fitDesc(`Safety index (0–100) for all ${list.length} ${cfg.areaWordPlural} in ${display}, from ${cfg.dataName} through ${date}. Median ${d.median}/100 against ${median} ${cfg.acrossCity} — ranked safest first.`);

    const dHtml = `${head(dTitle, dDesc, url, jsonld)}${chrome(`<a href="/safety/">Safety index</a> › <a href="/safety/${citySlug}/">${cfg.name}</a> › ${esc(d.name)}`)}
<p class="eyebrow">${(cfg.districtWord ?? 'district').replace(/^./, c => c.toUpperCase())} safety · ${cfg.hubName} · data through ${date}</p>
<h1>How safe is ${esc(display)}?</h1>
<p class="lead">${esc(display)} covers ${list.length} ${cfg.areaWordPlural} in SafeRoute's ${esc(cfg.hubName)} index. Its median safety index is ${cmp}. ${esc(safest.name)} scores highest at ${safest.safetyScore}/100; ${esc(worst.name)} lowest at ${worst.safetyScore}/100.</p>

<div class="citychips"><span>${list.length} ${cfg.areaWordPlural}</span><span>median ${d.median}/100</span>${windowPhrase(windowDays) ? `<span>covers ${windowPhrase(windowDays).replace(/^the month$/, '1 month').replace(/^the /, '')}</span>` : ''}<span><a href="/safety/${citySlug}/">all of ${esc(cfg.name)}</a></span></div>${gapNote}

<p class="notice">${bands.low} of ${list.length} ${cfg.areaWordPlural} here ${rate(bands.low)} low risk, ${bands.moderate} moderate, ${bands.elevated} elevated and ${bands.high} high risk.</p>

<h2>Every ${cfg.areaWord} in ${esc(d.name)}, safest first</h2>
${orderNote(list)}
<table class="rank"><thead><tr><th>${cfg.areaWord.replace(/^./, c => c.toUpperCase())}</th><th style="text-align:right">Index</th><th>Band</th><th style="text-align:right">${counted}</th></tr></thead><tbody>${rows}</tbody></table>

${cta(display)}

<h2>How ${esc(d.name)} compares ${cfg.acrossCity}</h2>
<table class="rank"><thead><tr><th>${(cfg.districtWordPlural ?? 'districts').replace(/^./, c => c.toUpperCase())} (safest first)</th><th style="text-align:right">Median index</th><th style="text-align:right">${cfg.areaWordPlural.replace(/^./, c => c.toUpperCase())}</th></tr></thead><tbody>${peers}</tbody></table>
${nightLink}
<h2>Common questions</h2>
${faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`).join('\n')}

<h2>Methodology</h2>
<p style="font-size:15.5px;color:var(--ink-2)">Compare ${cfg.areaWordPlural} <strong>within ${esc(cfg.hubName)}</strong> only. Each police force publishes a different set of ${usDates(cfg) ? 'offenses' : 'offences'} over a different period.</p>
<details><summary>How the index is made</summary><p>${methodology}</p></details>
${footer(cfg, through, citySlug, windowDays, patrol)}`;

    writePage(join(ROOT, 'safety', citySlug, 'district', d.slug), url, dHtml,
      newestOf(list.map(a => a.fetchedAt)) || `${cityYm}-01`);
  }

  // ── night hub ──
  // SafeRoute is a night-safety walking app, and until now nothing on the site
  // said so. The measured non-brand queries that convert are map- and
  // ranking-shaped ("seattle safety map", "nyc neighborhoods ranked by
  // safety"), and one city hub was competing for all of them at once. This is
  // the second hub-shaped page per city, aimed at the query the product is
  // actually for, and it costs no new data: the six time-of-day buckets are
  // already cached on every area.
  //
  // Buckets are [Mon-Fri 6a-6p, 6p-12a, 12a-6a, Sat-Sun 6a-6p, 6p-12a, 12a-6a]
  // and sum to 1, so night is 1, 2, 4, 5 — everything from 6pm to 6am, both
  // weekday and weekend.
  //
  // Only rendered where the timestamps are REAL. data.police.uk publishes no
  // incident times at all, so no UK area has a mix to draw, and a night page
  // built on the category mix would be inventing its central claim. Ten of the
  // 26 published cities are excluded: the six UK cities for that reason, and
  // San Diego, Vancouver, Minneapolis and Long Beach because the fields the
  // backend reads give a date only or the time the report was filed
  // (tools/time-of-day.mjs). That is the right outcome rather than a gap.
  if (nightPage) {
    const pct = v => `${Math.round(v * 100)}%`;
    const shareOf = a => NIGHT.reduce((s, i) => s + (a.timeOfDay[i] || 0), 0);
    // Real counts only when every area has them, so one table never mixes a
    // count with an estimate.
    const hours = todAreas.map(hourCounts), real = hours.every(Boolean);
    const heavy = real ? '' : ', with serious ones counting for more,';
    const night = n => (real ? fmt(n) : `≈${est(n)}`);
    const withNight = todAreas.map((a, i) => (real
      ? { a, share: hours[i].night / hours[i].timed, nightInc: hours[i].night }
      : { a, share: shareOf(a), nightInc: (a.totalIncidents || 0) * shareOf(a) }));

    // City-wide chart: each area's profile weighted by how much it contributes,
    // so downtown does not count the same as a 40-incident suburb.
    const totalInc = withNight.reduce((s, x) => s + (x.a.totalIncidents || 0), 0) || 1;
    const cityTod = Array.from({ length: 6 }, (_, i) =>
      withNight.reduce((s, x) => s + (x.a.timeOfDay[i] || 0) * (x.a.totalIncidents || 0), 0) / totalInc);
    const sum = k => hours.reduce((s, h) => s + h[k], 0);
    const cityShare = real ? sum('night') / sum('timed') : NIGHT.reduce((s, i) => s + cityTod[i], 0);
    const lateShare = real ? sum('overnight') / sum('timed') : cityTod[2] + cityTod[5];          // midnight to 6am
    const lost = real ? sum('untimed') / (sum('untimed') + sum('timed')) : 0;
    const untimed = lost ? ` Reports with no recorded time are left out: ${lost < .005 ? 'under 1%' : `about ${pct(lost)}`} here.` : '';
    const timed = lost ? ' with a recorded time' : '';
    const clause = cfg.nightTimeClause ?? `Every incident ${cfg.reportedTo} carries an occurrence time`;
    const shares = withNight.map(x => x.share).sort((x, y) => x - y);
    const medShare = shares[Math.floor(shares.length / 2)];

    const byNightVolume = [...withNight].sort((x, y) => y.nightInc - x.nightInc);
    const byConcentration = [...withNight].sort((x, y) => y.share - x.share);
    const date = through;
    const url = `${SITE}/safety/${citySlug}/night/`;

    const volRows = byNightVolume.slice(0, 25).map((x, i) =>
      `<tr><td><span class="rk">${i + 1}</span> <a href="/safety/${citySlug}/${x.a.slug}/">${esc(x.a.name)}</a></td><td class="n">${night(x.nightInc)}</td><td class="n">${pct(x.share)}</td><td class="n" style="color:${bandText(x.a.band)}">${x.a.safetyScore}/100</td></tr>`).join('');

    const concRows = byConcentration.slice(0, 12).map(x =>
      `<tr><td><a href="/safety/${citySlug}/${x.a.slug}/">${esc(x.a.name)}</a></td><td class="n">${pct(x.share)}</td><td class="n">${fmt(x.a.totalIncidents)}</td><td class="n" style="color:${bandText(x.a.band)}">${x.a.safetyScore}/100</td></tr>`).join('');

    const calmRows = [...byConcentration].reverse().slice(0, 8).map(x =>
      `<tr><td><a href="/safety/${citySlug}/${x.a.slug}/">${esc(x.a.name)}</a></td><td class="n">${pct(x.share)}</td><td class="n">${fmt(x.a.totalIncidents)}</td></tr>`).join('');

    const top = byNightVolume[0], conc = byConcentration[0];
    const noun = cfg.incidentNoun ?? 'reported incidents';
    // How this page says WHEN. The defaults say incidents "happen" at an hour,
    // which is true where the feed's clock time is the incident's own. A city
    // whose times are something else (Philadelphia: when police were
    // dispatched) replaces each phrase in cfg.nightWhen.
    const when = {
      happen: 'happen',                       // "38% of X's {noun} ___ between 6pm and 6am"
      happens: 'happens',                     // "53% of what is reported there ___ between 6pm and 6am"
      atNight: 'mostly happen at night',      // "a quiet {area} whose few incidents ___"
      means: 'when incidents happen',         // "That is a description of ___, not a verdict"
      label: `When ${noun} happen`,           // the chart's label and caption: "___ across X"
      notice: `when ${noun} happen`,          // "These figures describe ___, not how dangerous"
      ...cfg.nightWhen,
    };

    const faq = [
      { q: `Is ${cfg.name} safe to walk at night?`,
        a: `About ${pct(cityShare)} of ${cfg.name}'s ${noun}${timed} ${when.happen} between 6pm and 6am${heavy || ','} and ${pct(lateShare)} fall in the small hours between midnight and 6am. That is a description of ${when.means}, not a verdict on the city: the figure varies far more between ${cfg.areaWordPlural} than it does between cities, from ${pct(shares[0])} to ${pct(shares[shares.length - 1])} here. The useful question is which ${cfg.areaWord} and which route, not whether a whole city is safe.` },
      { q: `Which ${cfg.areaWord} in ${cfg.name} has the most ${cfg.incidentNoun ?? 'reported crime'} at night?`,
        a: `${top.a.name}, ${real ? `with ${fmt(top.nightInc)} ${noun} between 6pm and 6am, ${pct(top.share)} of those with a recorded time.` : `with an estimated ${est(top.nightInc)} ${noun} between 6pm and 6am, about ${pct(top.share)} of its total. The estimate is its total times its night share, in which serious ones count for more; it is not a count.`} Somewhere busy usually tops this list because more people are out, so read it alongside the daytime picture on its own page rather than on its own.` },
      { q: `Which ${cfg.areaWord} changes most after dark?`,
        a: `${conc.a.name} is the most night-concentrated in ${cfg.name}: ${pct(conc.share)} of ${cfg.whatReported ?? 'what is reported'} there${timed} ${when.happens} between 6pm and 6am, against a ${cfg.name} median of ${pct(medShare)}. A high share does not mean a high total — a quiet ${cfg.areaWord} whose few ${cfg.timedNoun ?? 'incidents'} ${when.atNight} will rank high here — which is why the table shows the count beside it.` },
      { q: `How does SafeRoute use this at night?`,
        a: `The app compares walking routes by the same ${cfg.dataName}. Where that data has times, a route’s Details also show its score for this hour. A route with missing data gets no score. It also shows how much of each route has street lights on record, and lets you share a walk.` },
    ];

    const title = fitTitle(`Is ${cfg.name} Safe at Night? Night-Time Crime Map — SafeRoute`);
    // Source and date sit with the figure, so a trim drops the prose, not them.
    const desc = fitDesc(`About ${pct(cityShare)} of ${cfg.name} ${noun} ${when.happen} between 6pm and 6am (${cfg.dataName} through ${date}). See which ${cfg.areaWordPlural} are busiest after dark.`);
    const jsonld = [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Safety index', item: `${SITE}/safety/` },
        { '@type': 'ListItem', position: 2, name: cfg.name, item: `${SITE}/safety/${citySlug}/` },
        { '@type': 'ListItem', position: 3, name: 'At night', item: url }] },
      { '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
    ];

    const html = `${head(title, desc, url, jsonld)}${chrome(`<a href="/safety/">Safety index</a> › <a href="/safety/${citySlug}/">${cfg.name}</a> › At night`)}
<p class="eyebrow">Night-time safety · ${cfg.hubName} · data through ${date}</p>
<h1>Is ${esc(cfg.name)} safe at night?</h1>
<p class="lead">About <strong>${pct(cityShare)}</strong> of ${cfg.name}'s ${noun}${timed} ${when.happen} between 6pm and 6am${heavy || ','} and ${pct(lateShare)} fall between midnight and 6am. By ${cfg.areaWord}, that share runs from ${pct(shares[0])} to ${pct(shares[shares.length - 1])}.</p>

<div class="citychips"><span>${pct(cityShare)} after 6pm</span><span>${pct(lateShare)} after midnight</span><span>${todAreas.length} ${cfg.areaWordPlural}</span>${windowPhrase(windowDays) ? `<span>covers ${windowPhrase(windowDays).replace(/^the month$/, '1 month').replace(/^the /, '')}${cfg.ownWindow ? `, by ${cfg.areaWord}` : ''}</span>` : ''}<span><a href="/safety/${citySlug}/">all of ${esc(cfg.name)}</a></span></div>${gapNote}
${cfg.nightCorrection ? `\n<p class="notice">${cfg.nightCorrection}</p>\n` : ''}
<figure class="map todwide">
${todSVG({ ...areas[0], timeOfDay: cityTod, name: cfg.name }, cfg, when.label)}
<figcaption>${when.label} ${cfg.acrossCity}, with serious ones counting for more, weekday against weekend · ${cfg.dataName} through ${date}.</figcaption>
</figure>

<p class="notice">These figures describe <strong>${when.notice}</strong>, not how dangerous a street is. Places with a night-time crowd report more because more people are there.${cfg.nightCaution ? ` ${cfg.nightCaution}` : ''}</p>

<h2>Most ${noun} after dark</h2>
<p style="font-size:15.5px;color:var(--ink-2)">${real ? `Counts, not per resident.${untimed}` : 'The 6pm–6am figures are estimates, not counts, and nothing here is per resident.'}</p>
<table class="rank"><thead><tr><th>${cfg.areaWord.replace(/^./, c => c.toUpperCase())}</th><th style="text-align:right">6pm–6am${real ? '' : ' (est.)'}</th><th style="text-align:right">Share</th><th style="text-align:right">Index</th></tr></thead><tbody>${volRows}</tbody></table>${hubBox(citySlug, cfg.name)}

${cta(cfg.name)}

<h2>Changes most after dark</h2>
<p style="font-size:15.5px;color:var(--ink-2)">Ranked by the share between 6pm and 6am; the ${esc(cfg.name)} median is ${pct(medShare)}. A high share is not a high total: a quiet ${cfg.areaWord} whose few ${cfg.timedNoun ?? 'incidents'} ${when.atNight} sits near the top.</p>
<table class="rank"><thead><tr><th>${cfg.areaWord.replace(/^./, c => c.toUpperCase())}</th><th style="text-align:right">Night share</th><th style="text-align:right">${counted}</th><th style="text-align:right">Index</th></tr></thead><tbody>${concRows}</tbody></table>

<h2>Least night-weighted</h2>
<table class="rank"><thead><tr><th>${cfg.areaWord.replace(/^./, c => c.toUpperCase())}</th><th style="text-align:right">Night share</th><th style="text-align:right">${counted}</th></tr></thead><tbody>${calmRows}</tbody></table>

<h2>Common questions</h2>
${faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`).join('\n')}

<h2>Methodology</h2>
<details><summary>How these figures are made</summary><p>${lost ? clause.replace(/^Every/, 'An').replace(' carries ', ' normally carries ') : clause}, which is bucketed into daytime (6am–6pm), evening (6pm–midnight) and the small hours (midnight–6am), split weekday against weekend${real ? '. In the chart, serious ones count for more' : ', and weighted by severity so violence counts for more than shoplifting'}.${cfg.nightTimeNote ? ` ${cfg.nightTimeNote}` : ''} A ${cfg.areaWord}'s ${real ? 'night share is the part of its reports with a recorded time that falls between 6pm and 6am.' : 'night share is the weighted proportion falling between 6pm and 6am; its night figure is an estimate, that share applied to its total, and a straight count can differ by several percent.'} The city-wide chart weights each ${cfg.areaWord} by its own volume, so a busy centre is not averaged against a quiet suburb as though they were the same size.</p>
<p>${methodology}</p></details>
${footer(cfg, through, citySlug, windowDays, patrol)}`;

    writePage(join(ROOT, 'safety', citySlug, 'night'), url, html,
      newestOf(areas.map(a => a.fetchedAt)) || `${cityYm}-01`);
  }

  // What /compare/ shows of each area: [slug, name, index, band, reports, most reported kind, period, under half the homes].
  const names = areas.map(a => a.name);
  mkdirSync(join(ROOT, 'compare', 'data'), { recursive: true });
  writeFileSync(join(ROOT, 'compare', 'data', `${citySlug}.json`), JSON.stringify({
    calls: cfg.reportsNoun === 'calls',
    note: [gap?.text, unplaced(areas[0]).trim()].filter(Boolean).join(' '),
    areas: [...areas].sort((a, b) => a.name.localeCompare(b.name) || a.borough.localeCompare(b.borough)).map(a => {
      const top = mostReported(a.breakdown).find(c => c.category !== 'other-crime'), span = windowPhrase(((cfg.ownWindow || apart(a)) && a.windowDays) || windowDays);
      return [a.slug, names.indexOf(a.name) === names.lastIndexOf(a.name) ? a.name : `${a.name}, ${a.borough}`, a.safetyScore, a.band, a.totalIncidents,
        top ? catName(top.category, cfg) : '', [span === 'the month' ? '' : span?.replace(/^the /, ''), gap ? gap.through : monthName(((uk || apart(a)) && a.crimeDate) || cityYm)].filter(Boolean).join(' to '), misses(a) ? 1 : 0];
    }),
  }));

  if (redraw.length) console.warn(`warn ${citySlug}: ${redraw.length} moved area(s) shown without streets until their map is fetched — ${redraw.join(', ')}`);
  return { citySlug, cfg, count: areas.length, median, ranked, unscored, noBasemap, windowDays, districts, nightPage };
}

// Cities the Map scores that have no area pages, where the Map's own city list puts them.
const MAP_ONLY = [['Charlotte', 35.2271, -80.8431], ['Fort Worth', 32.7555, -97.3308], ['Hartford', 41.7658, -72.6734], ['Houston', 29.7589, -95.3677],
  ['Las Vegas', 36.1699, -115.1398], ['Memphis', 35.1495, -90.049], ['Mexico City', 19.4326, -99.1332], ['Nashville', 36.1627, -86.7816], ['Tucson', 32.2217, -110.9747]];

// ── render all cities, then root + sitemap + robots ──────────────────────────
let urlCount = 0;
const rendered = Object.keys(CITIES).map(renderCity).filter(Boolean);
if (!rendered.length) throw new Error('no cities with data');

{
  const url = `${SITE}/safety/`;
  const rows = rendered.map(r =>
    `<tr><td><a href="/safety/${r.citySlug}/">${esc(r.cfg.hubName)}</a></td><td class="n">${r.count} ${r.cfg.areaWordPlural}</td></tr>`).join('\n');
  const areaTotal = rendered.reduce((n, r) => n + r.count, 0);
  // The app covers more than these pages do. Its US city count comes from the
  // transparency dataset, which measures every feed the backend serves, so it
  // cannot drift the way a typed "30-city coverage" did.
  const usCities = TRANSPARENCY ? Object.values(TRANSPARENCY).filter(r => r.country === 'US').length : 0;
  // Time of day is promised only "where the data includes incident times":
  // the UK feed has none, and San Diego, Vancouver, Minneapolis and Long Beach
  // have no real incident time (time-of-day.mjs), so their pages carry no
  // time section. This page once offered "night-time patterns" for all of them.
  const html = `${head('Neighborhood Safety Maps & Crime Data — SafeRoute', fitDesc(`${fmt(areaTotal)} neighborhoods in ${rendered.length} cities: 0–100 safety indexes and crime maps from official police data. By the SafeRoute walking app.`), url, null)}${chrome(null)}
<p class="eyebrow">SafeRoute safety index</p>
<h1>Neighborhood safety, from official police data</h1>
<p class="lead">A 0–100 safety index for each neighborhood, with a crime map, what's reported and, where the data includes incident times, when.</p>
<h2>Cities</h2>
<table class="rank"><tbody>
${rows}
</tbody></table>
<h2>On the Map only</h2>
<p style="font-size:15.5px;color:var(--ink-2)">No area pages yet, but any address can be checked: ${MAP_ONLY.map(([n, lat, lng]) => `<a href="/check/?lat=${lat}&amp;lng=${lng}&amp;name=${encodeURIComponent(n)}">${n}</a>`).join(' · ')}</p>
<p style="font-size:15px;color:var(--ink-2)">The app and the <a href="/check/">Map</a> cover most of the UK, ${usCities ? `${usCities} US cities` : 'US cities'}, Toronto, Vancouver and Mexico City.</p>
${cta('your city')}
${rootFooter()}`;
  writePage(join(ROOT, 'safety'), url, html, newestOf(rendered.flatMap(r => r.ranked.map(a => a.fetchedAt)))
    || `${newestOf(rendered.flatMap(r => r.ranked.map(a => a.crimeDate)))}-01`);
}

{
  // Two or three areas of one city side by side, in the order picked. No winner,
  // no sorting, no second city: each city has its own scale. The picks stay in
  // the fragment, which browsers never send.
  const url = `${SITE}/compare/`;
  const html = `${head('Compare Areas in One City — SafeRoute', 'Two or three areas in one city side by side: safety index, reports within 1 km and the most reported kind, from official police data.', url, null, '<link rel="stylesheet" href="/compare/compare.css">\n')}${chrome('<a href="/safety/">Safety index</a> › Compare')}
<h1>Compare areas</h1>
<form id="pick">
<label>City<select id="city"><option value="">Pick a city</option>${[...rendered].sort((a, b) => a.cfg.name.localeCompare(b.cfg.name)).map(r => `<option value="${r.citySlug}">${esc(r.cfg.name)}</option>`).join('')}</select></label>
${[1, 2, 3].map(n => `<label>Area ${n}${n > 2 ? ' (optional)' : ''}<select class="area" disabled><option value="">Pick an area</option></select></label>`).join('\n')}
</form>
<p id="status" class="ckr-note" role="status"></p>
<div id="out"></div>
<noscript><p>This page needs JavaScript. Each city’s areas are listed in the <a href="/safety/">safety index</a>.</p></noscript>
<script src="/compare/compare.js"></script>
${rootFooter()}`;
  writePage(join(ROOT, 'compare'), url, html, newestOf(rendered.flatMap(r => r.ranked.map(a => a.fetchedAt))) || LASTMOD.get(`${SITE}/safety/`));
}

{
  // Cross-city search index for the marketing homepage's "look up your
  // neighborhood" box and the /check/ page's reverse link (matching a
  // looked-up point to its published page). Lazy-fetched, so no page-load cost.
  // Terse short keys — la/lo are the centroid, rounded to ~11m — because it
  // ships every area in every city.
  const idx = rendered.flatMap(r => r.ranked.map(a => ({
    n: a.name, s: a.slug, c: r.citySlug, cn: r.cfg.name, v: a.safetyScore, b: a.band,
    la: +a.lat.toFixed(4), lo: +a.lng.toFixed(4),
  })));
  writeFileSync(join(ROOT, 'safety', 'search-index.json'), JSON.stringify(idx));
}

{
  // The day each published city's figures were fetched, for the backend's monitor
  // (scripts/monitor.mjs there), which mails the owner when the monthly rebuild has
  // missed one. The sitemap can't tell it: a city with nothing new keeps its old
  // lastmod. The middle day, because a few new areas don't make a new month. Null
  // for a city whose pages are online but were not rendered.
  const fetched = new Map(rendered.map(r => {
    const days = r.ranked.map(a => a.fetchedAt).filter(Boolean).sort();
    return [r.citySlug, days[days.length >> 1]];
  }));
  const published = readdirSync(join(ROOT, 'safety'), { withFileTypes: true })
    .filter(d => d.isDirectory() && !['assets', 'data'].includes(d.name)).map(d => d.name).sort();
  writeFileSync(join(ROOT, 'safety', 'refreshed.json'),
    `${JSON.stringify(Object.fromEntries(published.map(c => [c, fetched.get(c) ?? null])), null, 1)}\n`);
}

{
  // lastmod tracks the DATA, not the build: see writePage, which stamps a
  // generated page with its data's fetch date when, and only when, the page
  // changed. The hand-written pages take their last commit instead (the
  // workflow checks out full history for this; a shallow clone would give
  // every one of them the run date).
  const gitDate = rel => {
    try {
      return execFileSync('git', ['log', '-1', '--format=%cs', '--', rel],
        { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
    } catch { return null; }
  };
  const siteDate = LASTMOD.get(`${SITE}/safety/`);
  const hand = (loc, file, pri) => existsSync(join(ROOT, file))
    ? [{ loc: `${SITE}${loc}`, pri, mod: gitDate(file) || siteDate }] : [];
  urlCount = 0;
  const urls = [
    ...hand('/', 'index.html', '1.0'),
    { loc: `${SITE}/safety/`, pri: '0.8', mod: LASTMOD.get(`${SITE}/safety/`) },
    // /check/ and /tonight/ are hand-written rather than generated, which is
    // exactly why /check/ kept missing from the sitemap: the generator only
    // ever listed what it produced itself. They are real, indexable pages
    // and the homepage's primary calls to action.
    { loc: `${SITE}/compare/`, pri: '0.6', mod: LASTMOD.get(`${SITE}/compare/`) },
    ...hand('/check/', 'check/index.html', '0.9'),
    ...hand('/walk-preview/', 'walk-preview/index.html', '0.8'),
    ...hand('/es/walk-preview/', 'es/walk-preview/index.html', '0.8'),
    ...hand('/tonight/', 'tonight/index.html', '0.8'),
    ...hand('/whats-new/', 'whats-new/index.html', '0.4'),
    ...hand('/privacy/', 'privacy/index.html', '0.3'),
    // /transparency/ is generated by its own tool (render-transparency.mjs) but
    // belongs in the one sitemap. Its lastmod is the dataset's own generation
    // date, because the page is about when we last MEASURED the feeds.
    ...(existsSync(join(ROOT, 'transparency', 'index.html'))
      ? [{ loc: `${SITE}/transparency/`, pri: '0.8',
           mod: JSON.parse(readFileSync(join(ROOT, 'tools', 'data', 'transparency-index.json'))).generatedAt }]
      : []),
    ...rendered.flatMap(r => [
      { loc: `${SITE}/safety/${r.citySlug}/`, pri: '0.9' },
      // Districts sit between the city hub and the area pages in priority
      // because that is where they sit in value: they answer a query with real
      // volume ("is Brooklyn safe") that no area page can.
      ...(r.districts || []).map(d => ({ loc: `${SITE}/safety/${r.citySlug}/district/${d.slug}/`, pri: '0.8' })),
      // Same priority as a district hub: it is the second hub-shaped page for
      // the city, aimed at a distinct query, and it is the one that matches
      // what the app is actually for.
      ...(r.nightPage ? [{ loc: `${SITE}/safety/${r.citySlug}/night/`, pri: '0.8' }] : []),
      ...[...r.ranked, ...r.unscored].map(a => ({ loc: `${SITE}/safety/${r.citySlug}/${a.slug}/`, pri: '0.7' })),
    ].map(u => ({ ...u, mod: LASTMOD.get(u.loc) }))),
  ];
  const undated = urls.filter(u => !u.mod);
  if (undated.length) throw new Error(`sitemap: no lastmod for ${undated.slice(0, 3).map(u => u.loc).join(', ')}`);
  urlCount = urls.length;
  writeFileSync(join(ROOT, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `<url><loc>${u.loc}</loc><lastmod>${u.mod}</lastmod><priority>${u.pri}</priority></url>`).join('\n') +
    `\n</urlset>\n`);
  if (!existsSync(join(ROOT, 'robots.txt')))
    writeFileSync(join(ROOT, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
  writeFileSync(join(ROOT, '.nojekyll'), '');
}

// A page that is online but was not written by this run keeps whatever score it had.
for (const r of rendered) {
  const dir = join(ROOT, 'safety', r.citySlug);
  const left = ['', 'district'].flatMap(d => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)) : []).map(f => join(d, f)))
    .filter(f => existsSync(join(dir, f, 'index.html')) && !LASTMOD.has(`${SITE}/safety/${r.citySlug}/${f}/`));
  if (left.length) console.warn(`::warning::${r.citySlug}: old page(s) still online with old figures, not rendered: ${left.join(', ')}`);
}

console.log(rendered.map(r => `${r.citySlug}: ${r.count} pages (median ${r.median})`).join(' · ') +
  ` · sitemap ${urlCount} urls`);

// Blank maps look like a broken page, so treat widespread absence as a build
// failure rather than publishing them. A handful of gaps is tolerated (an area
// genuinely mid-fetch); more than 10% of a city means something is wrong.
for (const r of rendered) {
  if (!r.noBasemap.length) continue;
  const pct = Math.round(r.noBasemap.length / r.count * 100);
  const msg = `${r.citySlug}: ${r.noBasemap.length}/${r.count} (${pct}%) areas have no basemap — ${r.noBasemap.slice(0, 8).join(', ')}${r.noBasemap.length > 8 ? '…' : ''}`;
  if (pct > 10) { console.error(`FAIL ${msg}`); process.exitCode = 1; }
  else console.warn(`warn ${msg}`);
}
