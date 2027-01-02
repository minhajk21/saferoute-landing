#!/usr/bin/env node
// tools/audit-homes.mjs
//
// Does each area's 1 km circle hold the area's homes?
//
// tools/audit-centroids.mjs asks a different question (is this circle emptier
// than its neighbours' circles?) and so it missed Village de l'Est: the circle
// held 9% of the residents, had a few calls in it, and the page came out third
// safest of 69 while the streets people live on had ten times as many calls.
//
// For every published area this takes the area's own boundary and the published
// census points inside it, and records
//   share   how much of the area's population is inside the circle
//   move    a better centre, where the circle CLEARLY misses the homes
// in tools/data/homes.json. render-pages.mjs prints a line on every page whose
// circle holds under half of the homes; tools/centre-on-homes.mjs puts the
// moved centres into the gazetteers, after the monthly job has rebuilt them.
//
// A centre moves only when the circle holds under a quarter of the homes and
// another one holds at least twice as many. It goes to the census point,
// inside the area's own boundary, whose kilometre holds the most of that
// area's residents. Never to where the most crime is.
//
// Population: US Census 2020 blocks (residents). In England and Wales the 2021
// output areas and in Canada the 2021 dissemination areas, which are drawn to
// hold about the same number of people, so each counts as one. Washington, D.C.
// publishes points, not boundaries, so it cannot be measured.
//
// Run it when a city is added or its boundaries change; the monthly job does
// not. Everything it downloads is kept in --dir, about 60 MB for all cities.
//   node tools/audit-homes.mjs --dir <folder> [--city la]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
export const HOMES_FILE = join(TOOLS, 'data', 'homes.json');
export const KM = 1, MIN_RESIDENTS = 200, CLEAR_MISS = 0.25;

const arc = (org, svc) => `https://${org}/arcgis/rest/services/${svc}/FeatureServer/0/query?where=1%3D1&outFields=*&returnGeometry=true&outSR=4326&f=geojson`;
const WARDS = 'https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/WD_DEC_2025_UK_BSC/FeatureServer/0/query?outFields=WD25NM,LAD25NM&outSR=4326&f=geojson&where=';
const wards = (...lads) => WARDS + encodeURIComponent(`LAD25NM IN (${lads.map(l => `'${l}'`).join(',')})`);
// The same boundary each builder uses. `fips`: US counties. `points`: elsewhere.
const CITIES = {
  baltimore: { url: arc('services1.arcgis.com/mVFRs7NF4iFitgbY', 'Community_Statistical_Areas_(CSAs)__Reference_Boundaries'), fips: ['24510'] },
  boston: { url: 'https://data.boston.gov/dataset/bf1a7b50-4c72-4637-b0fa-11d632e3aff1/resource/e5849875-a6f6-4c9c-9d8a-5048b0fbd03e/download/boston_neighborhood_boundaries.geojson', fips: ['25025'] },
  chicago: { url: 'https://data.cityofchicago.org/resource/igwz-8jzy.geojson?$limit=200', fips: ['17031'] },
  cleveland: { url: arc('services3.arcgis.com/dty2kHktVXHrqO8i', 'Cleveland_SPA_Neighborhoods_Salesforce'), fips: ['39035'] },
  dallas: { url: arc('services2.arcgis.com/rwnOSbfKSwyTBcwN', 'NeighborhoodAssociations'), fips: ['48113'] },
  denver: { url: arc('services1.arcgis.com/zdB7qR0BtYrg0Xpl', 'Neighborhoods'), fips: ['08031'] },
  detroit: { url: arc('services2.arcgis.com/qvkbeam7Wirps6zC', 'Current_City_of_Detroit_Neighborhoods'), fips: ['26163'] },
  kansascity: { url: arc('services.arcgis.com/4o5uMWTHuOhUVJPd', 'nbhboundaries_updated'), fips: ['29095', '29047', '29165', '29037'] },
  la: { url: arc('services5.arcgis.com/7nsPwEMP38bSkCjy', 'Neighborhood_Council_Boundaries_2018_City_of_Los_Angeles'), fips: ['06037'] },
  longbeach: { url: arc('services6.arcgis.com/yCArG7wGXGyWLqav', 'Neighborhoods'), fips: ['06037'] },
  minneapolis: { url: arc('services.arcgis.com/afSMGVsC7QlRK1kZ', 'Minneapolis_Neighborhoods'), fips: ['27053'] },
  'new-york': { url: 'https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson?$limit=300', fips: ['36005', '36047', '36061', '36081', '36085'] },
  neworleans: { url: 'https://data.nola.gov/resource/exvn-jeh2.geojson?$limit=200', fips: ['22071'] },
  philly: { url: arc('services.arcgis.com/fLeGjb7u4uXqeF9q', 'neighborhoods'), fips: ['42101'] },
  sandiego: { url: 'https://geo.sandag.org/server/rest/directories/downloads/Community_Plan_SD.geojson', fips: ['06073'] },
  seattle: { url: arc('services.arcgis.com/ZOyb2t4B0UYuYNYH', 'nma_nhoods_sub'), fips: ['53033'] },
  sf: { url: arc('services.arcgis.com/Zs2aNLFN00jrS4gG', 'Dissolve_SF_Analysis_Neighborhoods_41'), fips: ['06075'] },
  london: { url: wards('Camden', 'Greenwich', 'Hackney', 'Hammersmith and Fulham', 'Islington', 'Kensington and Chelsea', 'Lambeth', 'Lewisham', 'Southwark', 'Tower Hamlets', 'Wandsworth', 'Westminster', 'City of London', 'Newham', 'Haringey'), points: 'uk' },
  birmingham: { url: wards('Birmingham'), points: 'uk' },
  liverpool: { url: wards('Liverpool'), points: 'uk' },
  bristol: { url: wards('Bristol, City of'), points: 'uk' },
  cardiff: { url: wards('Cardiff'), points: 'uk' },
  leeds: { url: wards('Leeds'), points: 'uk' },
  toronto: { url: 'https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/fc443770-ef0a-4025-9c2c-2cb558bfab00/resource/0719053b-28b7-48ea-b863-068823a93aaa/download/neighbourhoods-4326.geojson', points: 'ca' },
  vancouver: { url: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/local-area-boundary/exports/geojson', points: 'ca' },
};

const STAYS = {
  cleveland: ['hopkins', 'cuyahoga-valley'],
  kansascity: ['west-bottoms', 'blue-valley-industrial', 'richards-gebaur'],
  neworleans: ['city-park', 'viavant-venetian-isles'],   // the second has no page: next to nothing is recorded there
  sandiego: ['los-penasquitos-canyon', 'mission-bay-park', 'tijuana-river-valley'],
  sf: ['golden-gate-park', 'presidio'],
};

// ── geometry ─────────────────────────────────────────────────────────────────
const parts = g => g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
const inRing = (x, y, r) => {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit;
  }
  return hit;
};
const inside = (f, lat, lng) => lng >= f.box[0] && lng <= f.box[2] && lat >= f.box[1] && lat <= f.box[3]
  && f.parts.some(p => inRing(lng, lat, p[0]) && !p.slice(1).some(h => inRing(lng, lat, h)));
export const km = (a, b) => Math.hypot((a.lng - b.lng) * Math.cos((a.lat + b.lat) * Math.PI / 360), a.lat - b.lat) * 111.32;

/** What a circle at `c` holds of `pts` ([{lat, lng, n}]), 0 to 1. */
export function shareInside(c, pts) {
  let all = 0, near = 0;
  for (const p of pts) { all += p.n; if (km(c, p) <= KM) near += p.n; }
  return all ? near / all : 0;
}
/** The point of `pts` whose circle holds the most of them. Among near-equals (within 2%), the one in the middle of what it holds. */
export function bestCentre(pts) {
  const scored = pts.map(c => {
    let near = 0, far = 0;
    for (const p of pts) { const d = km(c, p); if (d <= KM) { near += p.n; far += d * p.n; } }
    return { c, near, mean: far / near };
  });
  const top = Math.max(...scored.map(s => s.near));
  return scored.filter(s => s.near >= 0.98 * top).sort((a, b) => a.mean - b.mean)[0].c;
}
/** { residents, share } for a centre, and `move` where another one is clearly right. */
export function judge(centre, pts, stays = false) {
  const residents = pts.reduce((s, p) => s + p.n, 0), share = shareInside(centre, pts);
  const out = { share: +share.toFixed(3) };
  if (!stays && share < CLEAR_MISS && pts.length) {
    const c = bestCentre(pts), better = shareInside(c, pts);
    if (better >= 2 * share && better - share >= 0.1) out.move = { lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6), share: +better.toFixed(3) };
  }
  return { residents, ...out };
}

// ── downloads ────────────────────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(180_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${new URL(url).host}`);
  const j = await r.json();
  if (j.error) throw new Error(`${new URL(url).host}: ${j.error.message}`);
  await sleep(700);
  return j;
}
const kept = async (dir, name, get) => {
  const f = join(dir, name);
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(await get()));
  return JSON.parse(readFileSync(f));
};
async function pages(url, size, row) {
  const out = [];
  for (let off = 0; ; ) {
    const j = await json(`${url}&resultOffset=${off}&resultRecordCount=${size}`), fs = j.features || [];
    out.push(...fs.map(row).filter(Boolean)); off += fs.length;
    if (!fs.length || !(j.exceededTransferLimit ?? j.properties?.exceededTransferLimit)) return out;
  }
}
const blocks = (dir, fips) => kept(dir, `blk-${fips}.json`, () => pages(
  `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/10/query?where=${encodeURIComponent(`STATE='${fips.slice(0, 2)}' AND COUNTY='${fips.slice(2)}' AND POP100>0`)}&outFields=INTPTLAT,INTPTLON,POP100&returnGeometry=false&orderByFields=OBJECTID&f=json`,
  50000, f => [Number(f.attributes.INTPTLAT), Number(f.attributes.INTPTLON), Number(f.attributes.POP100)]));
const boxQuery = b => `geometry=${b.map(x => x.toFixed(4)).join(',')}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;
const equal = (dir, city, kind, b) => kept(dir, `pts-${city}.json`, () => kind === 'uk'
  ? pages(`https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/OA_2021_EW_BGC_V2_RUC/FeatureServer/0/query?where=1%3D1&${boxQuery(b)}&outFields=LAT,LONG&returnGeometry=false&orderByFields=FID&f=json`,
    2000, f => [f.attributes.LAT, f.attributes.LONG, 1])
  : pages(`https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer/12/query?where=1%3D1&${boxQuery(b)}&outFields=DAUID&returnGeometry=true&outSR=4326&maxAllowableOffset=0.0003&geometryPrecision=5&orderByFields=OBJECTID&f=json`,
    1000, f => {
      const r = f.geometry?.rings?.[0];
      if (!r) return null;
      const xs = r.map(p => p[0]), ys = r.map(p => p[1]);
      return [(Math.min(...ys) + Math.max(...ys)) / 2, (Math.min(...xs) + Math.max(...xs)) / 2, 1];
    }));

// ── one city ─────────────────────────────────────────────────────────────────
const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/** The boundary an area's page is about: the one its centre is in, by name where there are several or none. */
function boundaryOf(a, features) {
  const named = features.filter(f => f.names.includes(plain(a.name)));
  // A ward name can be in two boroughs; the borough settles it.
  const own = named.filter(f => f.names.includes(plain(a.borough || '')));
  const at = features.filter(f => inside(f, a.lat, a.lng));
  const pick = list => [...list].sort((x, y) => x.size - y.size)[0];
  return pick(at.filter(f => named.includes(f))) || pick(own) || (named.length === 1 ? named[0] : null) || pick(at);
}
async function audit(city, dir, before) {
  const cfg = CITIES[city], geo = await kept(dir, `poly-${city}.json`, () => json(cfg.url));
  const features = geo.features.map(f => {
    const p = parts(f.geometry), all = p.flatMap(q => q[0]);
    if (!all.length) return null;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of all) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
    return { parts: p, box, size: (box[2] - box[0]) * (box[3] - box[1]),
      names: Object.values(f.properties).filter(v => typeof v === 'string').map(plain).filter(Boolean) };
  }).filter(Boolean);
  const whole = [0, 1, 2, 3].map(i => (i < 2 ? Math.min : Math.max)(...features.map(f => f.box[i])));
  const pts = cfg.fips ? (await Promise.all(cfg.fips.map(f => blocks(dir, f)))).flat() : await equal(dir, city, cfg.points, whole);
  const gaz = JSON.parse(readFileSync(join(TOOLS, 'gazetteer', `${city}.json`))), out = {};
  for (const a of gaz.areas) {
    const f = boundaryOf(a, features);
    if (!f) { console.log(`  ${city}: no boundary for ${a.name}`); continue; }
    const own = pts.filter(p => inside(f, p[0], p[1])).map(([lat, lng, n]) => ({ lat, lng, n }));
    // An area moved by an earlier run is judged where it stood before, so a
    // second run gives the same answer.
    const was = before?.[a.slug]?.move && km(a, before[a.slug].move) < 0.05 ? before[a.slug].at : { lat: a.lat, lng: a.lng };
    const j = judge(was, own, STAYS[city]?.includes(a.slug));
    // A centre that had to come inside the city's line stays (centre-on-homes.mjs).
    const line = before?.[a.slug]?.move?.why ? before[a.slug].move : null;
    if (line) j.move = { ...line, share: +shareInside(line, own).toFixed(3) };
    if (j.residents < (cfg.fips ? MIN_RESIDENTS : 2)) continue;   // hardly anyone lives there: a land-use note's job, not this one's
    // What the page said before it was moved, and the day: the page states both.
    if (j.move && !line) {
      const old = before?.[a.slug]?.move, cache = join(TOOLS, 'data-cache', city, `${a.slug}.json`);
      const said = old ? { on: old.on, was: old.was } : { on: new Date().toISOString().slice(0, 10), was: existsSync(cache) ? JSON.parse(readFileSync(cache)).safetyScore : null };
      Object.assign(j.move, said);
    }
    out[a.slug] = { at: { lat: +was.lat.toFixed(6), lng: +was.lng.toFixed(6) }, ...(cfg.fips && { residents: j.residents }), share: j.share, ...(j.move && { move: j.move }) };
  }
  const n = Object.values(out);
  console.log(`${city}: ${n.length} of ${gaz.areas.length} measured, ${n.filter(x => x.share < 0.5).length} hold under half, ${n.filter(x => x.share < CLEAR_MISS).length} under a quarter, ${n.filter(x => x.move).length} moved`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
  const dir = arg('dir');
  if (!dir) throw new Error('--dir <folder for the downloads> is required');
  mkdirSync(dir, { recursive: true });
  const all = existsSync(HOMES_FILE) ? JSON.parse(readFileSync(HOMES_FILE)) : {};
  for (const city of arg('city') ? [arg('city')] : Object.keys(CITIES)) all[city] = await audit(city, dir, all[city]);
  // One area per line, so a change can be read in a diff.
  writeFileSync(HOMES_FILE, `{\n${Object.keys(all).sort().map(c =>
    `"${c}": {\n${Object.keys(all[c]).sort().map(s => ` ${JSON.stringify(s)}: ${JSON.stringify(all[c][s])}`).join(',\n')}\n}`).join(',\n')}\n}\n`);
}
