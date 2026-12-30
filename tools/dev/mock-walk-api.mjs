#!/usr/bin/env node
// tools/dev/mock-walk-api.mjs
//
// A stand-in for the backend, to work on /walk-preview/ without it: serves the
// site folder and answers /public/search and /public/walk from the made-up
// scenarios below. It calls nothing. The page's own map still fetches its
// tiles from Mapbox when a browser opens it.
//
//   node tools/dev/mock-walk-api.mjs            http://127.0.0.1:4175/walk-preview/
//   PORT=4180 node tools/dev/mock-walk-api.mjs
//
// Pick a scenario by its name in To (type "us", "london", "busy"…; any two
// letters list them all), or put ?scenario=<id> on the page's address. From
// can be anything. A page served elsewhere on this machine can use this one
// with ?api=http://127.0.0.1:4175.
//
// The figures are invented. Never copy them anywhere as data.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const window = { from: '2025-12-15', to: '2026-12-14', days: 365 };
const shown = (o = {}) => ({ state: 'shown', kind: 'occurrence', noun: 'reports', total: 212, late: 37, evening: 41, timed: 205, untimed: 7,
  window, startOfWindow: false, source: 'Chicago Police Department (CLEARMAP)', licence: null, ...o });
const hidden = (reason, source, o = {}) => ({ state: 'hidden', reason, source, licence: null, ...o });
const city = verdict => ({ late: 0.2292, reports: 217068, from: '2025-12-28', to: '2026-12-19', verdict });
const run = (kind, start, end) => ({ kind, start, end });

// Lighting for a walk of `m` metres, from shares that add to 1.
const lightUS = m => ({ state: 'ok', lit: 0.12, unlit: 0.06, noRecord: 0.82, recorded: 0.18, headline: false,
  runs: [run('noRecord', 0, m * .3), run('lit', m * .3, m * .42), run('noRecord', m * .42, m * .7), run('unlit', m * .7, m * .76), run('noRecord', m * .76, m)],
  longestUnlit: { metres: Math.round(m * .06), start: Math.round(m * .7) }, longestNoRecord: null });
const lightUK = m => ({ state: 'ok', lit: 0.71, unlit: 0.1, noRecord: 0.19, recorded: 0.81, headline: true,
  runs: [run('lit', 0, m * .4), run('unlit', m * .4, m * .5), run('lit', m * .5, m * .81), run('noRecord', m * .81, m)],
  longestUnlit: { metres: Math.round(m * .1), start: Math.round(m * .4) }, longestNoRecord: { metres: Math.round(m * .19), start: Math.round(m * .81), street: 'Lamb’s Conduit Passage' } });
const lightNone = m => ({ state: 'none', lit: 0, unlit: 0, noRecord: 1, recorded: 0, headline: false, runs: [run('noRecord', 0, m)], longestUnlit: null, longestNoRecord: null });
// The backend keeps every lit stretch of 15 m or more and every gap between
// them, so a long walk can have this many. Lit and no record by turns: 22 m lit
// each time, the end of the walk included.
const lightMany = n => m => {
  const lit = 22, bare = (m - n / 2 * lit) / (n / 2), at = i => Math.floor(i / 2) * (lit + bare) + (i % 2 ? bare : 0);
  const part = n / 2 * lit / m;
  return { state: 'ok', lit: +part.toFixed(2), unlit: 0, noRecord: +(1 - part).toFixed(2), recorded: +part.toFixed(2), headline: false,
    runs: Array.from({ length: n }, (_, i) => run(i % 2 ? 'lit' : 'noRecord', Math.round(at(i)), Math.round(at(i + 1)))), longestUnlit: null, longestNoRecord: null };
};
// Every lit stretch was too short to keep, so there is a share and no stretch.
const lightShort = m => ({ ...lightNone(m), state: 'ok', lit: 0.05, noRecord: 0.95, recorded: 0.05 });

// `n` walks between the two ends, each bowed a little further out than the last.
function walks(from, to, n, lighting, reports, metres = 1520) {
  return Array.from({ length: n }, (_, i) => {
    const bow = [0.0004, -0.0022, 0.0034][i], coordinates = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24, b = Math.sin(Math.PI * t) * bow, corner = Math.round(t * 6) / 6;
      coordinates.push([+(from.lng + (to.lng - from.lng) * t + b).toFixed(6), +(from.lat + (to.lat - from.lat) * corner + b).toFixed(6)]);
    }
    const distance = metres + i * 180;
    return { distance, duration: 1180 + i * 150, coordinates, lighting: lighting(distance), reports: reports(i) };
  });
}
const CHI = { lat: 41.881, lng: -87.633, region: 'chicago', country: 'us', timeZone: 'America/Chicago' };
const at = (lat, lng, region, country, timeZone) => ({ lat, lng, region, country, timeZone });
const LON = at(51.520, -0.119, 'uk', 'uk', 'Europe/London');
const BRI = at(51.454, -2.588, 'uk', 'uk', 'Europe/London');
const uk = () => hidden('monthOnly', 'data.police.uk');
const noPosition = month => hidden('monthOnly', 'data.police.uk', { month: { from: '2026-10-01', to: '2026-10-31', ...month }, noPosition: { force: 'avon-and-somerset', name: 'Avon and Somerset Constabulary' } });
const ok = (place, n, lighting, reports, metres) => ({ place, http: 200, body: (from, to) => ({ status: 'ok', region: place.region, country: place.country, timeZone: place.timeZone, from, to, walks: walks(from, to, n, lighting, reports, metres) }) });
const fails = (http, body, headers) => ({ place: CHI, http, headers, body: () => body });

export const SCENARIOS = {
  // Each walk has its own counts, so a page showing another walk's is caught.
  us: ok(CHI, 3, lightUS, i => shown([{}, { total: 318, late: 64, evening: 58, timed: 310, untimed: 8 }, { total: 147, late: 17, evening: 29, timed: 140, untimed: 7 }][i])),
  'us-one-walk': ok(CHI, 1, lightUS, () => shown()),
  'us-few-timed': ok(CHI, 1, lightUS, () => shown({ total: 14, late: 1, evening: 2, timed: 12, untimed: 2 })),
  'us-zero': ok(CHI, 1, lightUS, () => shown({ total: 9, late: 0, evening: 0, timed: 8, untimed: 1 })),
  'us-no-reports': ok(CHI, 1, lightUS, () => shown({ total: 0, late: 0, evening: 0, timed: 0, untimed: 0 })),
  'us-none-timed': ok(CHI, 1, lightUS, () => shown({ total: 3, late: 0, evening: 0, timed: 0, untimed: 3 })),
  denver: ok(at(39.742, -104.991, 'denver', 'us', 'America/Denver'), 2, lightUS, () => shown({ startOfWindow: true,
    source: 'City of Denver Open Data Catalog (data.denvergov.org), CC BY 3.0: creativecommons.org/licenses/by/3.0',
    licence: { name: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/', attribution: { name: 'City of Denver Open Data Catalog', url: 'https://data.denvergov.org/' } } })),
  philadelphia: ok(at(39.952, -75.164, 'philly', 'us', 'America/New_York'), 2, lightUS, () => shown({ kind: 'dispatch', source: 'OpenDataPhilly' })),
  toronto: ok(at(43.653, -79.383, 'toronto', 'ca', 'America/Toronto'), 2, lightNone, () => shown({ noun: 'majorCrimeReports', source: 'Toronto Police Service' })),
  'mexico-city': ok(at(19.433, -99.133, 'mexicocity', 'mx', 'America/Mexico_City'), 1, lightNone, () => shown({ noun: 'prosecutorReports', source: 'Hoyo de Crimen (api.hoyodecrimen.com) · CDMX FGJ' })),
  london: ok(LON, 3, lightUK, uk),
  'uk-unlit-only': ok(LON, 1, m => ({ ...lightUS(m), longestUnlit: { metres: 91, start: 0 } }), uk),
  // One for every hidden reason the contract has.
  'hidden-monthonly': ok(LON, 1, lightNone, uk),
  'hidden-dateonly': ok(at(35.227, -80.843, 'charlotte', 'us', 'America/New_York'), 1, lightUS, () => hidden('dateOnly', 'Charlotte-Mecklenburg Police Department, via City of Charlotte Open Data',
    { licence: { name: 'CC BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' } })),
  'hidden-filedtime': ok(at(36.171, -115.139, 'lasvegas', 'us', 'America/Los_Angeles'), 1, lightNone, () => hidden('filedTime', 'LVMPD Open Data')),
  'hidden-withheld': ok(at(49.283, -123.119, 'vancouver', 'ca', 'America/Vancouver'), 1, lightNone, () => hidden('withheld', 'Vancouver Police Department')),
  'hidden-calltime': ok(at(29.953, -90.069, 'neworleans', 'us', 'America/Chicago'), 1, lightUS, () => hidden('callTime', 'City of New Orleans / OPCD')),
  'hidden-notused': ok(at(29.760, -95.369, 'houston', 'us', 'America/Chicago'), 1, lightNone, () => hidden('notUsed', 'City of Houston / HPD')),
  'hidden-shortwindow': ok(at(40.755, -73.986, 'nyc', 'us', 'America/New_York'), 1, lightUS, () => hidden('shortWindow', 'NYC Open Data', { days: 41 })),
  'lighting-unavailable': ok(CHI, 2, () => ({ state: 'unavailable' }), () => shown()),
  'lighting-notcovered': ok(CHI, 1, () => ({ state: 'notCovered' }), () => shown()),
  'reports-unavailable': ok(CHI, 2, lightUS, () => ({ state: 'unavailable' })),
  'both-unavailable': ok(CHI, 1, () => ({ state: 'unavailable' }), () => ({ state: 'unavailable' })),
  notcovered: fails(200, { status: 'notCovered' }),
  outofrange: fails(200, { status: 'outOfRange', minMetres: 100, maxMetres: 4000 }),
  noroute: fails(200, { status: 'noRoute' }),
  badrequest: fails(400, { status: 'badRequest' }),
  forbidden: fails(403, { status: 'forbidden' }),
  'busy-client': fails(429, { status: 'busy', scope: 'client' }, { 'Retry-After': '40' }),
  'busy-minute': fails(429, { status: 'busy', scope: 'minute' }, { 'Retry-After': '40' }),
  'busy-day': fails(429, { status: 'busy', scope: 'day' }, { 'Retry-After': '3600' }),
  off: fails(503, { status: 'off' }),
  unavailable: fails(503, { status: 'unavailable', retryable: true }),
  'not-json': { place: CHI, http: 502, raw: '<h1>Bad gateway</h1>' },
  slow: { ...ok(CHI, 2, lightUS, () => shown()), delay: 5000 },
  'stretches-60': ok(CHI, 1, lightMany(60), () => shown(), 4000),
  'stretches-90': ok(CHI, 1, lightMany(90), () => shown(), 4000),
  'lit-short-only': ok(CHI, 1, lightShort, () => shown()),
  // The walk's late share beside the city's, one for every verdict.
  'usual-same': ok(CHI, 1, lightUS, () => shown({ late: 47, cityShare: city('same') })),
  'usual-range': ok(CHI, 1, lightUS, () => shown({ late: 27, cityShare: city('same') })),
  'usual-larger': ok(CHI, 1, lightUS, () => shown({ late: 97, cityShare: city('larger') })),
  'usual-smaller': ok(CHI, 1, lightUS, () => shown({ late: 14, cityShare: city('smaller') })),
  'usual-too-few': ok(CHI, 1, lightUS, () => shown({ total: 14, late: 1, evening: 2, timed: 12, untimed: 2, cityShare: city('tooFew') })),
  // What the server adds as it can: kinds of report, the UK's month, the walk in words.
  'us-kinds': ok(CHI, 1, lightUS, () => shown({ kinds: [{ category: 'other-theft', count: 120 }, { category: 'sexual-offences', count: 52 }, { category: 'robbery', count: 40 }] })),
  'uk-month': ok(LON, 1, lightUK, () => hidden('monthOnly', 'data.police.uk', { month: { from: '2026-10-01', to: '2026-10-31', total: 41, kinds: [{ category: 'violent-crime', count: 30 }, { category: 'shoplifting', count: 11 }] } })),
  'uk-words': ok(LON, 2, m => ({ ...lightUK(m), words: [
    { kind: 'lit', metres: 590, start: 0, end: Math.round(m * .4), street: 'Upper Street', path: false },
    { kind: 'unlit', metres: Math.round(m * .1), start: Math.round(m * .4), end: Math.round(m * .5), street: null, path: true },
    { kind: 'lit', metres: 470, start: Math.round(m * .5), end: Math.round(m * .81), street: null, path: false },
    { kind: 'noRecord', metres: Math.round(m * .19), start: Math.round(m * .81), end: Math.round(m), street: null, path: false }],
    paths: { metres: 150, atLeast: true } }), uk),
  // A force that publishes some reports without a position: said beside the month, most of all beside a 0.
  'uk-no-position': ok(BRI, 1, lightUK, () => noPosition({ total: 41, kinds: [{ category: 'violent-crime', count: 30 }, { category: 'shoplifting', count: 11 }] })),
  'uk-no-position-zero': ok(BRI, 1, lightUK, () => noPosition({ total: 0, kinds: [] })),
};
const ids = Object.keys(SCENARIOS);
// The walk request carries no name, so each scenario's To has a latitude of its
// own: 0.002 degrees (two rounding steps) apart.
export const placeOf = id => {
  const p = SCENARIOS[id].place;
  return { name: id, address: `Scenario, ${p.region}`, lat: +(p.lat + 0.005 + 0.002 * (ids.indexOf(id) % 8)).toFixed(3), lng: +(p.lng + 0.011 + 0.002 * Math.floor(ids.indexOf(id) / 8)).toFixed(3) };
};
export const startOf = id => { const p = SCENARIOS[id].place; return { name: `Start for ${p.region}`, address: 'Scenario start', lat: p.lat, lng: p.lng }; };

export function answerFor(id, from, to) {
  const s = SCENARIOS[id];
  return { http: s.http, headers: s.headers || {}, delay: s.delay || 0, raw: s.raw ?? JSON.stringify(s.body(from, to)) };
}

const POINT = /^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/;
const readPoint = s => { const [lat, lng] = s.split(',').map(Number); return { lat: +lat.toFixed(3), lng: +lng.toFixed(3) }; };
// As the contract has it: exactly from, to and via, once each.
export function walkAnswer(params, asked) {
  const keys = [...params.keys()].sort().join();
  if (keys !== 'from,to,via' || !POINT.test(params.get('from')) || !POINT.test(params.get('to')) || !/^(planner|link)$/.test(params.get('via'))) {
    return { http: 400, headers: {}, delay: 0, raw: JSON.stringify({ status: 'badRequest' }) };
  }
  const from = readPoint(params.get('from')), to = readPoint(params.get('to'));
  const id = Object.hasOwn(SCENARIOS, asked || '') ? asked : ids.find(i => { const p = placeOf(i); return p.lat === to.lat && p.lng === to.lng; }) || 'us';
  return answerFor(id, from, to);
}
export function searchAnswer(q) {
  const t = q.trim().toLowerCase();
  if (t.length < 2) return [];
  if ('start'.startsWith(t)) return [...new Map(ids.map(i => [SCENARIOS[i].place.region, startOf(i)])).values()];
  const hit = ids.filter(i => i.includes(t)), use = hit.length ? hit : ids;
  return [...use.map(placeOf), ...new Map(use.map(i => [SCENARIOS[i].place.region, startOf(i)])).values()].slice(0, hit.length ? 8 : 60);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
export function server(site) {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const send = (http, type, body, headers = {}) => { res.writeHead(http, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...headers }); res.end(body); };
    if (url.pathname === '/public/search') return send(200, TYPES['.json'], JSON.stringify({ results: searchAnswer(url.searchParams.get('q') || '') }));
    if (url.pathname === '/public/walk') {
      let asked = null;
      try { asked = new URL(req.headers.referer).searchParams.get('scenario'); } catch { /* no referrer */ }
      const a = walkAnswer(url.searchParams, asked);
      console.log(`${a.http} ${req.url}`);
      return void setTimeout(() => send(a.http, TYPES['.json'], a.raw, a.headers), a.delay);
    }
    try {
      let f = resolve(site, '.' + decodeURIComponent(url.pathname));
      if (f !== site && !f.startsWith(site + sep)) throw 0;
      if (/(^|\/)\./.test(decodeURIComponent(url.pathname))) throw 0;     // .git and other dot files
      if ((await stat(f)).isDirectory()) f = join(f, 'index.html');
      send(200, TYPES[extname(f)] || 'application/octet-stream', await readFile(f));
    } catch { send(404, 'text/plain', 'Not found'); }
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4175;
  server(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')).listen(port, '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${port}/walk-preview/\nScenarios (type one in To, or add ?scenario=): ${ids.join(', ')}`);
  });
}
