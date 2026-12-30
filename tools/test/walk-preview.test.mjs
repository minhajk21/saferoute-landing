// node --test tools/test/*.test.mjs
// /walk-preview/: what it sends, what it says in every state, and what it must
// never load or claim. The page's decisions are pure functions in
// walk-preview/walk.js; the answers come from the dev mock's scenarios. The
// page driven for real (one request, only on a press) is in
// tools/audit-viewports.mjs, '/walk-preview/?result'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as W from '../../walk-preview/walk.js';
import { SCENARIOS, answerFor, placeOf, startOf, walkAnswer } from '../dev/mock-walk-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
// The map token's line is taken out, so no failure can print it.
const PAGE = read('walk-preview/index.html').replace(/^const MB_TOKEN =.*$/m, 'const MB_TOKEN = 0;'), LOGIC = read('walk-preview/walk.js');
const SCRIPT = PAGE.slice(PAGE.indexOf('<script type="module">'));

// What a reader sees: tags out, entities back, blocks on their own lines.
const plain = html => html.replace(/<\/(p|h3|li|legend|label|section|summary)>/g, '\n').replace(/<[^>]*>/g, '')
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n+/g, '\n').trim();
// 22 December 2026, 5:30 p.m. in Chicago: after sunset, before 10 p.m.
const NOW = new Date('2026-12-22T23:30:00Z');
const NOON = new Date('2026-12-22T18:30:00Z');
const ask = id => { const a = answerFor(id, startOf(id), placeOf(id)); let b = null; try { b = JSON.parse(a.raw); } catch { /* not JSON */ } return W.readAnswer(a.http, b); };
const when = (a, choice, now = NOW, here = a.timeZone) => W.whenContext(choice, now, a, here);
const detail = (id, choice = 'late', sel = 0, now = NOW) => { const a = ask(id); return plain(W.detailHtml(a, sel, when(a, choice, now))); };
const reports = (r, window = 'late', region = 'chicago', time = '2:15 p.m.') => plain(W.reportsHtml(r, region, { window, time }));
const SHOWN = ask('us').walks[0].reports;
const TAIL = '\nThis counts reports, not risk. Busy streets report more, and a low count isn’t reassurance.';
const more = (r, window = 'late', region = 'chicago') => { const a = ask('us'); a.region = region; a.walks[0].reports = r; return plain(W.detailHtml(a, 0, { window, time: '' })).split('\nDetails\n')[1]; };
const OK = Object.keys(SCENARIOS).filter(id => ask(id).status === 'ok');

// ── what is sent ──
test('a walk request is exactly from, to and via, at 3 decimals', () => {
  assert.equal(W.walkUrl('https://x', { lat: 41.88149, lng: -87.62351, name: 'Home', src: 'location' }, { lat: 41.9, lng: -87.6 }),
    'https://x/public/walk?from=41.881,-87.624&to=41.900,-87.600&via=planner');
  assert.equal(W.walkUrl('', { lat: 51.5, lng: -0.0004 }, { lat: 51.5, lng: 0.00049 }), '/public/walk?from=51.500,0.000&to=51.500,0.000&via=planner', 'no -0.000');
  assert.deepEqual(W.roundPoint({ lat: 51.52014, lng: -0.11949 }), { lat: 51.52, lng: -0.119 });
});
test('a search sends its text and at most a 1 km hint', () => {
  assert.equal(W.searchUrl('', 'High St & Main', { lat: 51.52014, lng: -0.11949 }), '/public/search?q=High%20St%20%26%20Main&lat=51.52&lng=-0.12');
  assert.equal(W.searchUrl('', 'ab', null), '/public/search?q=ab');
});
test('one walk request in the page, inside the Preview press, and the chosen time is not in it', () => {
  assert.equal(PAGE.split('W.walkUrl(').length - 1, 1);
  assert.equal(PAGE.split('fetch(').length - 1, 2, 'one fetch for places, one for the walk');
  const press = SCRIPT.slice(SCRIPT.indexOf("$('form').addEventListener('submit'"), SCRIPT.indexOf("boxes.from = box('from')"));
  assert.match(press, /W\.walkUrl\(API, ends\.from, ends\.to\)/);
  assert.doesNotMatch(SCRIPT, /requestSubmit|\.submit\(|\$\('go'\)\.click/, 'nothing presses it for the reader');
  assert.doesNotMatch(SCRIPT.replace(press, ''), /public\/walk/);
});
test('location is asked for only on a press', () => {
  assert.equal(SCRIPT.split('getCurrentPosition(').length - 1, 1);
  const press = SCRIPT.slice(SCRIPT.indexOf("$('geo').addEventListener('click'"), SCRIPT.indexOf("$('swap').addEventListener"));
  assert.match(press, /getCurrentPosition\(/);
});
test('only a page on this machine can use another API, and only one on this machine', () => {
  const at = (hostname, search, origin = `http://${hostname}`) => W.apiBase({ hostname, search, origin });
  assert.equal(at('safe-route.app', '?api=http://127.0.0.1:3010'), W.PROD_API);
  assert.equal(at('localhost.evil.com', '?api=http://127.0.0.1:3010'), W.PROD_API);
  assert.equal(at('127.0.0.1', '?api=http://127.0.0.1:3010'), 'http://127.0.0.1:3010');
  assert.equal(at('localhost', '?api=http://localhost:3010'), 'http://localhost:3010');
  for (const bad of ['?api=https://evil.com', '?api=http://127.0.0.1:3010.evil.com', '?api=http://127.0.0.1:3010/x', '']) assert.equal(at('localhost', bad), 'http://localhost', bad);
});

// ── the handover ──
test('handover: a place, its source and nothing finer than 3 decimals', () => {
  assert.deepEqual(W.parseHandover('#from=41.88149,-87.62351&src=location'), { lat: 41.881, lng: -87.624, src: 'location', name: 'Your location' });
  assert.equal(W.parseHandover('#from=51.5,-0.12&src=search').src, 'search');
  assert.equal(W.parseHandover('#from=51.5%2C-0.12&src=centre').src, 'centre');
});
test('handover: anything else is ignored whole', () => {
  for (const bad of ['', '#', '#main', '#from=51.5,-0.12', '#from=51.5,-0.12&src=home', '#from=51.5,-0.12&src=search&to=1,2', '#src=search&from=51.5,-0.12',
    '#from=91,0&src=search', '#from=51.5,181&src=search', '#from=5e1,0&src=search', '#from=51.5,&src=search', '#from= 51.5,0&src=search',
    '#from=51.5,-0.12&src=search<script>', '#from=NaN,1&src=search', '#from=51.5,-0.12&from=1,1&src=search', '?from=51.5,-0.12&src=search']) {
    assert.equal(W.parseHandover(bad), null, bad);
  }
});
test('handover: read and cleared before the map is made', () => {
  const clear = SCRIPT.indexOf("history.replaceState(null, '', location.pathname + location.search)");
  assert.ok(clear > 0 && SCRIPT.indexOf('const handed = takeHandover()') < SCRIPT.indexOf("L.map('map'"));
});

// ── time ──
test('sunset, against published times', () => {
  const at = (lat, lng, tz, y, m, d) => W.wallClock(W.sunsetUtc(lat, lng, y, m, d), tz).minute;
  const near = (got, h, m, what) => assert.ok(Math.abs(got - (h * 60 + m)) <= 2, `${what}: ${W.clock(got)}`);
  near(at(51.507, -0.128, 'Europe/London', 2026, 12, 22), 15, 53, 'London, December');
  near(at(51.507, -0.128, 'Europe/London', 2026, 6, 21), 21, 21, 'London, June');
  near(at(40.713, -74.006, 'America/New_York', 2026, 12, 22), 16, 32, 'New York, December');
  near(at(41.878, -87.63, 'America/Chicago', 2026, 12, 22), 16, 23, 'Chicago, December');
  assert.equal(W.sunsetUtc(78, 15, 2026, 6, 21), null, 'midnight sun');
});
test('the chosen time picks the window, on the walk’s own clock', () => {
  const a = ask('us');
  assert.equal(when(a, 'now').window, 'evening');
  assert.equal(when(a, 'now', NOON).window, 'other');
  assert.equal(when(a, 'evening').window, 'evening');
  assert.equal(when(a, 'late').window, 'late');
  // 17:30 in Chicago is 23:30 in London: the visitor's clock must not decide.
  const c = when(a, 'now', NOW, 'Europe/London');
  assert.equal(c.window, 'evening'); assert.equal(c.differs, true); assert.equal(c.time, '5:30 p.m.');
  assert.match(plain(W.detailHtml(a, 0, c)), /Times are local to Chicago, not yours\./);
  assert.equal(when(a, 'now', NOW, 'America/Menominee').differs, false, 'same clock, another zone name');
  // Edges, and a summer evening still in daylight at 9 p.m.
  const at = iso => when(a, 'now', new Date(iso)).window;
  assert.equal(at('2026-12-23T03:59:00Z'), 'evening'); assert.equal(at('2026-12-23T04:00:00Z'), 'late');
  assert.equal(at('2026-12-23T10:59:00Z'), 'late'); assert.equal(at('2026-12-23T11:00:00Z'), 'other');
  assert.equal(when(ask('london'), 'evening', new Date('2026-06-21T12:00:00Z')).window, 'evening', 'Evening is from sunset, whenever that is');
  assert.equal(when(ask('london'), 'now', new Date('2026-06-21T19:30:00Z')).window, 'other', '8:30 p.m. and still light');
  // An unreadable zone: no sunset is claimed, and the page says whose clock it is.
  const bad = { ...a, timeZone: 'Nowhere/Else' }, b = when(bad, 'now', NOON, 'UTC');
  assert.equal(b.window, 'other'); assert.equal(b.sunset, null);
  assert.match(plain(W.sunsetHtml(bad, b)), /Couldn’t work out today’s sunset[^]*your device’s/);
});

// ── how it ends ──
test('every status has its own line, and none shows a 0', () => {
  const contract = ['ok', 'notCovered', 'outOfRange', 'noRoute', 'badRequest', 'forbidden', 'busy', 'off', 'unavailable'];
  assert.deepEqual(W.STATUSES, contract);
  const got = {};
  for (const id of Object.keys(SCENARIOS)) { const a = ask(id); if (a.status !== 'ok') got[id] = W.statusLine(a); }
  assert.deepEqual(got, {
    notcovered: 'Can’t preview this walk: both ends must be in the same area SafeRoute covers.',
    outofrange: 'Choose two places 100 m to 4 km apart.',
    noroute: 'No walking route found between these places.',
    badrequest: 'Couldn’t read those places. Choose them again.',
    forbidden: 'Walk previews only work on safe-route.app.',
    'busy-client': 'That’s a lot of walks at once. Try again in a minute.',
    'busy-minute': 'Walk previews are busy. Try again in a minute.',
    'busy-day': 'Walk previews have reached today’s limit. Try again tomorrow.',
    off: 'Walk previews are switched off right now.',
    unavailable: 'Couldn’t work out the walk. Try again in a moment.',
    'not-json': 'Couldn’t load the walk. Check your connection and try again.',
  });
  const seen = new Set(Object.keys(SCENARIOS).map(id => ask(id).status));
  for (const s of contract) assert.ok(seen.has(s), `the mock has no ${s}`);
  assert.equal(new Set(Object.values(got)).size, Object.keys(got).length, 'no two share a line');
  assert.doesNotMatch(W.statusLine({ status: 'outOfRange', minMetres: 0, maxMetres: null }), /\b0\b|null/);
});
test('an answer that cannot be used is a failure, never an empty walk', () => {
  assert.equal(W.readAnswer(200, null).status, 'failed');
  assert.equal(W.readAnswer(404, { error: 'x' }).status, 'failed');
  assert.equal(W.readAnswer(429, null).status, 'busy');
  assert.equal(W.readAnswer(200, { status: 'ok', walks: [] }).status, 'unavailable');
  assert.equal(W.readAnswer(200, { status: 'ok', walks: [{ distance: 0, duration: 1, coordinates: [] }] }).status, 'unavailable');
});

// ── lighting ──
const light = l => plain(W.lightingHtml(l));
const run = (kind, start, end) => ({ kind, start, end });
test('street lights: shares only when the answer says so, always with the share that has no record', () => {
  const uk = ask('london').walks[0].lighting;
  const said = plain(W.lightingHtml(uk, undefined, 'uk'));
  assert.equal(said, ['Lights on record71%', 'Mapped as unlit10%', 'No record19%', 'Longest mapped as unlit: 152 m, starting 608 m in.',
    'No record doesn’t mean dark. Lamps on record can be dim, out or switched off late.'].join('\n'));
  const us = ask('us').walks[0].lighting;
  assert.equal(light(us), ['Only 18% of this walk is recorded.', 'Lights on record182 m', 'Mapped as unlit91 m', 'No record1,246 m',
    'Longest mapped as unlit: 91 m, starting 1,064 m in.', 'No record doesn’t mean dark. Lamps on record can be dim or out tonight.'].join('\n'));
  for (const headline of [false, undefined, 'true', 1]) assert.doesNotMatch(light({ ...uk, headline }), /Lights on record\d+%/, String(headline));
  // The list is aria-hidden: the same shares must be in the bar's name, and never where the page gives lengths alone.
  assert.match(W.lightingHtml(uk, undefined, 'uk'), /aria-label="The walk from start to end\. Lights on record: 71%, [^:]*\. Mapped as unlit: 10%, [^:]*\. No record: 19%, /);
  assert.doesNotMatch(W.lightingHtml(us), /aria-label="[^"]*%/);
  assert.match(detail('london'), /\nDetails\n“On record” means OpenStreetMap records street lighting there\. “No record” means nobody has mapped it\.\nLongest stretch with no record: 289 m on Lamb’s Conduit Passage\./);
});
test('street lights: none, not covered and failed are three different lines', () => {
  assert.equal(light(ask('toronto').walks[0].lighting), 'No street light record for this walk.\nNo record doesn’t mean dark.');
  assert.equal(light({ state: 'notCovered' }), 'SafeRoute has no street light records here.\nNo record doesn’t mean dark.');
  for (const bad of [{ state: 'unavailable' }, undefined, null, {}, { state: 'ok' }, { ...ask('us').walks[0].lighting, recorded: null }, { ...ask('us').walks[0].lighting, runs: [] }]) {
    assert.equal(light(bad), 'Couldn’t load street lights.');
  }
});
test('street lights: shares are not rounded into "all" or "none"', () => {
  const base = { state: 'ok', headline: true, recorded: 1, longestUnlit: null, longestNoRecord: null };
  assert.match(light({ ...base, lit: 1, unlit: 0, noRecord: 0, runs: [run('lit', 0, 1995), run('noRecord', 1995, 2000)] }), /^Lights on recordOver 99%\nNo recordUnder 1%\nNo record doesn’t mean dark/);
  assert.match(light({ ...base, lit: 1, unlit: 0, noRecord: 0, runs: [run('lit', 0, 2000)] }), /^Lights on record100%\nLamps on record can be/);
  assert.match(light({ ...base, headline: false, recorded: 0, lit: 0, unlit: 0, noRecord: 1, runs: [run('lit', 0, 5), run('noRecord', 5, 2000)] }), /^Under 1% of this walk is recorded\./);
});
test('lighting: a hole or an unknown kind becomes "no record", never lit', () => {
  assert.deepEqual(W.readRuns([run('lit', 0, 10), run('unlit', 30, 40), run('bright', 40, 50)]),
    [run('lit', 0, 10), run('noRecord', 10, 30), run('unlit', 30, 40), run('noRecord', 40, 50)]);
  assert.equal(W.readRuns([run('lit', 5, 5)]), null);
});
test('lighting: a list that stops short of the walk ends in "no record", never in more of the last kind', () => {
  const cut = { ...ask('london').walks[0].lighting, unlit: 0, runs: [run('noRecord', 0, 200), run('lit', 200, 900)] };
  assert.deepEqual(W.readRuns(cut.runs, 1520), [run('noRecord', 0, 200), run('lit', 200, 900), run('noRecord', 900, 1520)]);
  assert.deepEqual(W.readRuns([run('noRecord', 0, 900)], 1520), [run('noRecord', 0, 1520)]);
  assert.deepEqual(W.readRuns(cut.runs, 902), cut.runs, 'a metre or two is rounding');
  // As the page is given it, on the bar and on the map.
  const a = ask('london'), w = a.walks[0];
  w.lighting = cut;
  assert.match(W.detailHtml(a, 0, when(a, 'late')), /aria-label="The walk from start to end\. Lights on record: [^:]*700 m\. Mapped as unlit: [^:]*none\. No record: [^:]*820 m\."/);
  const end = W.stretches(w.coordinates, cut, w.distance).at(-1);
  assert.equal(end.kind, 'noRecord'); assert.deepEqual(end.points.at(-1), w.coordinates.at(-1).toReversed());
  assert.match(SCRIPT, /W\.stretches\(w\.coordinates, w\.lighting, w\.distance\)/);
});
test('lighting: "no street light record" is never said of a walk the answer says has some', () => {
  const d = detail('lit-short-only');
  assert.match(d, /Only 5% of this walk is recorded\.\nLights on recordshort stretches only\nNo record1,520 m/);
  assert.doesNotMatch(d, /No street light record/);
  const l = ask('lit-short-only').walks[0].lighting;
  assert.match(light({ ...l, recorded: 0, lit: 0 }), /^No street light record for this walk\./);
  assert.match(light({ ...l, state: 'none', recorded: 0, lit: 0 }), /^No street light record for this walk\./);
});
test('lighting: the bar gives each stretch its share of the walk and nothing more', () => {
  for (const id of ['stretches-60', 'stretches-90', 'london', 'us']) {
    const l = W.readLighting(ask(id).walks[0].lighting), total = l.runs.at(-1).end;
    const drawn = [...W.lightingBar(l).matchAll(/<i class="k-(\w+)" style="flex-grow:([\d.]+)"><\/i>/g)];
    assert.equal(drawn.length, l.runs.length, id);
    drawn.forEach((d, i) => { assert.equal(d[1], l.runs[i].kind); assert.ok(Math.abs(d[2] / 1000 - (l.runs[i].end - l.runs[i].start) / total) < 1e-5, `${id} stretch ${i + 1}`); });
  }
  assert.equal(ask('stretches-60').walks[0].lighting.runs.length, 60); assert.equal(ask('stretches-90').walks[0].lighting.runs.length, 90);
  // Measured on the page by the audit; here so that this suite alone catches it.
  const css = PAGE.match(/\.lbar[^{}]*\{[^}]*\}/g).join(' ');
  assert.doesNotMatch(css, /gap|margin-(left|right)|padding|border(?!-radius)|min-width:(?!0)/);
});
test('lighting: no US scenario names a street with no lighting record', () => {
  for (const id of OK) {
    const a = ask(id);
    if (a.country === 'us') assert.doesNotMatch(detail(id), /Longest stretch with no record/, id);
  }
});

// ── reports ──
test('reports: the late count, the evening count, and a time neither covers', () => {
  const late = '37 of 212 reports within 150 m (500 ft) are timed between 10 p.m. and 5 a.m., 15 Dec 2025 to 14 Dec 2026.';
  assert.equal(reports(SHOWN), late + TAIL);
  assert.equal(reports(SHOWN, 'evening'), `41 of 212 reports within 150 m (500 ft) are timed between sunset and 10 p.m., 15 Dec 2025 to 14 Dec 2026.${TAIL}`);
  assert.equal(reports(SHOWN, 'other'), `${late}\nThis isn’t a count for 2:15 p.m.${TAIL}`);
  assert.match(more(SHOWN), /\n18% of the 205 reports with a recorded time\.\n7 have no recorded time\.\n/);
  assert.match(more(SHOWN, 'evening'), /\n20% of the 205 reports with a recorded time\.\n7 have no recorded time\.\nSunset means sunset on the day of each report\.\n/);
});
test('reports: a percentage only from 20 timed reports', () => {
  const r = (timed, late) => more({ ...SHOWN, total: timed, timed, untimed: 0, late, evening: 0 });
  assert.doesNotMatch(r(19, 10), /%/);
  assert.match(r(20, 10), /50% of the 20 reports with a recorded time\./);
  assert.match(r(900, 1), /Under 1% of the 900/);
});
test('reports: zero, none at all, and none with a time', () => {
  const zero = { ...SHOWN, total: 9, late: 0, evening: 0, timed: 8, untimed: 1 };
  assert.equal(reports(zero), `None of 9 reports within 150 m (500 ft) are timed between 10 p.m. and 5 a.m., 15 Dec 2025 to 14 Dec 2026. That doesn’t mean nothing happens here.\n1 has no recorded time.${TAIL}`);
  assert.match(reports(zero, 'evening'), /^None of 9 reports within 150 m \(500 ft\) are timed between sunset and 10 p\.m\./);
  assert.match(reports(zero, 'other'), /This isn’t a count for 2:15 p\.m\./, 'the zero line never stands without its note');
  assert.equal(reports({ ...zero, total: 0, timed: 0, untimed: 0 }), `No reports within 150 m (500 ft), 15 Dec 2025 to 14 Dec 2026. That doesn’t mean it’s safe.${TAIL}`);
  const untimed = reports({ ...zero, total: 3, timed: 0, untimed: 3 });
  assert.equal(untimed, `3 reports within 150 m (500 ft), 15 Dec 2025 to 14 Dec 2026. None has a recorded time, so there’s no late-night count.${TAIL}`);
  assert.match(reports({ ...zero, total: 1, timed: 0, untimed: 1 }), /^1 report within [^\n]* It has no recorded time, so there’s no late-night count\./);
});
test('reports: many without a time are said beside the count, not only in the details', () => {
  const r = { ...SHOWN, total: 212, timed: 180, untimed: 32 };
  assert.match(reports(r), /\n32 have no recorded time\./); assert.doesNotMatch(more(r), /no recorded time/);
  assert.doesNotMatch(reports(SHOWN), /no recorded time/);
});
test('reports: a broken or missing count is "couldn’t load", never a number', () => {
  for (const bad of [undefined, null, {}, { state: 'unavailable' }, { ...SHOWN, late: null }, { ...SHOWN, late: undefined }, { ...SHOWN, evening: -1 }, { ...SHOWN, total: '212' },
    { ...SHOWN, timed: 100 }, { ...SHOWN, late: 206 }, { ...SHOWN, window: null }, { ...SHOWN, window: { from: 'x', to: '2026-12-14' } }]) {
    assert.equal(reports(bad), 'Couldn’t load reports.', JSON.stringify(bad));
  }
});
test('reports: Philadelphia counts dispatches, and says so in every form', () => {
  const r = { ...SHOWN, kind: 'dispatch' };
  assert.equal(reports(r, 'late', 'philly'), `37 of 212 reports within 150 m (500 ft) had police dispatched between 10 p.m. and 5 a.m., 15 Dec 2025 to 14 Dec 2026.${TAIL}`);
  for (const w of ['late', 'evening', 'other']) {
    for (const x of [r, { ...r, late: 0, evening: 0 }]) {
      assert.match(reports(x, w, 'philly'), /had police dispatched between/);
      assert.match(more(x, w, 'philly'), /when police were sent, not when it happened\./);
      assert.doesNotMatch(reports(x, w, 'philly'), /are timed/);
    }
  }
});
test('reports: each city’s own noun, its gaps, and feeds timed from the start of a window', () => {
  assert.match(detail('toronto'), /37 of 212 major-crime reports within 150 m[^]*a low count isn’t reassurance\. Toronto publishes five categories only\./);
  assert.match(detail('mexico-city'), /37 of 212 reports to the city prosecutor \(FGJ\) within 150 m[^]*high-impact crimes only\./);
  assert.match(detail('denver'), /this city gives the start of the period it could have happened in, so some may have happened later than counted here\./);
  assert.doesNotMatch(detail('us'), /start of the period/);
});
test('reports: every hidden reason has its line', () => {
  const lines = { monthOnly: ['uk'], dateOnly: ['charlotte', 'sandiego'], filedTime: ['lasvegas', 'longbeach'], withheld: ['vancouver'], callTime: ['neworleans'], notUsed: ['houston'], shortWindow: ['nyc'] };
  assert.deepEqual(Object.keys(lines), W.HIDDEN_REASONS);
  const got = Object.entries(lines).flatMap(([reason, regions]) => regions.map(g => W.hiddenLine(reason, g, 41)));
  assert.deepEqual(got, [
    'Police here publish only the month of each report, so there’s no late-night count.',
    'The Charlotte-Mecklenburg Police Department publishes dates, not times, so there’s no late-night count.',
    'The San Diego Police Department publishes dates, not times, so there’s no late-night count.',
    'The Las Vegas Metropolitan Police Department publishes when a report was filed, not when it happened, so there’s no late-night count.',
    'The Long Beach Police Department publishes when a report was filed, not when it happened, so there’s no late-night count.',
    'Vancouver Police withhold the time of offences against a person. A late-night count would leave out assaults, so there isn’t one.',
    'New Orleans publishes 911 calls, not confirmed reports, so there’s no late-night count.',
    'SafeRoute doesn’t use this city’s incident times yet, so there’s no late-night count.',
    'SafeRoute has only 5 weeks of New York City reports so far, so there’s no late-night count yet.',
  ]);
  assert.equal(W.hiddenLine('somethingNew', 'chicago'), 'There’s no late-night count here.');
  assert.match(W.hiddenLine('shortWindow', 'nyc', 9), /has only 1 week of New York City reports/);
  assert.match(W.hiddenLine('shortWindow', 'nyc', 0), /has less than a week of New York City reports/);
  const shown = new Set(OK.flatMap(id => ask(id).walks.map(w => w.reports.reason)).filter(Boolean));
  for (const r of W.HIDDEN_REASONS) assert.ok(shown.has(r), `the mock has no ${r}`);
});

// ── the walk's own city ──
test('the late share is set beside the city’s, in the designed words, with the note straight after', () => {
  const line = id => detail(id).split('\n').find(l => l.startsWith('These hours are '));
  assert.equal(line('usual-same'), 'These hours are 23% of timed reports here and 23% across Chicago: about the same.');
  // Not "about the same" when the two numbers beside it plainly aren't.
  assert.equal(line('usual-range'), 'These hours are 13% of timed reports here and 23% across Chicago: within the usual range for the city.');
  assert.equal(line('usual-larger'), 'These hours are 47% of timed reports here and 23% across Chicago: a larger part than usual.');
  assert.equal(line('usual-smaller'), 'These hours are 7% of timed reports here and 23% across Chicago: a smaller part than usual. A smaller part doesn’t mean fewer reports, or less risk.');
  assert.equal(line('usual-too-few'), 'These hours are 23% across Chicago. Too few reports near this walk to compare.');
  for (const id of ['usual-same', 'usual-range', 'usual-larger', 'usual-smaller', 'usual-too-few']) {
    const d = detail(id);
    assert.equal(d.split('reports, not risk').length, 2, `${id}: once`);
    assert.ok(d.includes(line(id) + TAIL), `${id}: the note comes straight after`);
    assert.doesNotMatch(line(id), /\bsafe|better|worse|danger|score/i);
    const a = ask(id);   // read out with the count when the time is changed
    assert.ok(W.sayReports(a.walks[0].reports, a.region, when(a, 'late')).endsWith(line(id)));
  }
});
test('no city share, one that can’t be read, or the evening: the walk looks as it did', () => {
  const r = ask('usual-larger').walks[0].reports, before = reports({ ...r, cityShare: undefined });
  assert.ok(before.endsWith(TAIL));
  for (const c of [null, {}, 'x', { ...r.cityShare, verdict: 'safer' }, { ...r.cityShare, verdict: 'constructor' }, { ...r.cityShare, late: '0.2' }, { ...r.cityShare, late: 23 }, { ...r.cityShare, late: 0 }]) {
    assert.equal(reports({ ...r, cityShare: c }), before, JSON.stringify(c));
  }
  assert.doesNotMatch(reports(r, 'evening'), /across Chicago/, 'the city’s figure is for 10 p.m. to 5 a.m.');
  assert.doesNotMatch(reports(r, 'late', 'atlantis'), /across/);
  assert.doesNotMatch(reports({ ...r, total: 0, late: 0, evening: 0, timed: 0, untimed: 0 }), /across/);
  assert.match(reports(r, 'other'), /isn’t a count for[^]*23% across Chicago/);
  assert.match(reports({ ...r, late: 0 }), /These hours are 0% of timed reports here/);
});

// ── the whole panel ──
test('only the selected walk’s reports are ever shown', () => {
  const a = ask('us');
  const own = a.walks.map(w => [w.reports.total, w.reports.late, w.reports.evening, w.reports.timed]);
  for (const choice of ['late', 'evening']) {
    own.forEach((mine, sel) => {
      const html = plain(W.walkListHtml(a, sel)) + '\n' + plain(W.detailHtml(a, sel, when(a, choice)));
      const count = choice === 'late' ? mine[1] : mine[2];
      assert.match(html, new RegExp(`\\b${count} of ${mine[0]} reports\\b`));
      own.forEach((other, i) => { if (i !== sel) for (const n of other) assert.doesNotMatch(html, new RegExp(`\\b${n}\\b(?! m)`), `walk ${i + 1}'s ${n} beside walk ${sel + 1}`); });
    });
  }
});
test('walks keep the answer’s order, with minutes and distance only', () => {
  const a = ask('us');
  a.walks.reverse();
  assert.equal(plain(W.walkListHtml(a, 0)), ['3 walks', 'Walk 1 25 min 1.2 mi · 1.9 km', 'Walk 2 22 min 1.1 mi · 1.7 km', 'Walk 3 20 min 0.9 mi · 1.5 km',
    'Not scored or ranked.'].join('\n'));
  assert.equal(W.distance(1520, 'ca'), '1.5 km');
});
test('each block fails on its own', () => {
  assert.match(detail('lighting-unavailable'), /Couldn’t load street lights\.[^]*37 of 212 reports[^]*Sunset today: 4:23 p\.m\./);
  assert.match(detail('reports-unavailable'), /Only 18%[^]*Couldn’t load reports\.[^]*Sunset today/);
  assert.match(detail('both-unavailable'), /^Street lights\nCouldn’t load street lights\.\nReported crime\nCouldn’t load reports\.\nSunset today/);
  // One that throws outright must not take the others with it.
  const a = ask('us');
  Object.defineProperty(a.walks[0], 'lighting', { get() { throw new Error('x'); } });
  assert.match(plain(W.detailHtml(a, 0, when(a, 'late'))), /Couldn’t load street lights\.[^]*37 of 212 reports/);
});
test('a city with no count says why, once, and one that failed to load is never put down to the city', () => {
  const d = detail('hidden-calltime');
  assert.match(d, /\nReported crime\nNew Orleans publishes 911 calls, not confirmed reports, /);
  assert.equal(d.split('publishes 911 calls').length, 2);
  for (const from of ['us', 'toronto', 'london', 'lighting-unavailable', 'lighting-notcovered']) {
    const a = ask('reports-unavailable');
    a.walks[0].lighting = ask(from).walks[0].lighting;
    assert.match(plain(W.detailHtml(a, 0, when(a, 'late'))), /\nReported crime\nCouldn’t load reports\.\nSunset today/, from);
  }
});
test('changing When: the new figures are put into words, with the note a count never goes without', () => {
  const said = (id, choice, now) => { const a = ask(id); return W.sayReports(a.walks[0].reports, a.region, when(a, choice, now)); };
  assert.equal(said('us', 'evening'), '41 of 212 reports within 150 m (500 ft) are timed between sunset and 10 p.m., 15 Dec 2025 to 14 Dec 2026.');
  assert.match(said('us', 'late'), /^37 of 212 reports [^<]*between 10 p\.m\. and 5 a\.m\./);
  assert.match(said('us-zero', 'now', NOON), /^None of 9 [^<]*That doesn’t mean nothing happens here\. 1 has no recorded time\. This isn’t a count for 12:30 p\.m\./);
  assert.match(said('philadelphia', 'late'), /had police dispatched/);
  assert.match(said('london', 'late'), /^Police here publish only the month/);
  assert.equal(said('reports-unavailable', 'late'), 'Couldn’t load reports.');
  const change = /\$\('opts'\)\.addEventListener\('change'[^]*?\n\}\);/.exec(SCRIPT)[0];
  assert.match(change, /paintDetail\(\);\s*say\(W\.sayReports\(answer\.walks\[selected\]\.reports/);
});
test('late-hour reports are promised only where the city’s times are used, and the 4 km is between the ends', () => {
  const said = [plain(/<p class="lead" id="lead">.*<\/p>/.exec(PAGE)[0]), ...PAGE.match(/<meta (?:name|property)="(?:og:)?description"[^>]*>/g), /<p><b>Late-night reports.*<\/p>/.exec(PAGE)[0]];
  assert.equal(said.length, 4);
  for (const t of said) { assert.match(t, /report/); assert.match(t, /in some cities|where SafeRoute uses the city['’]s incident times/i, t); }
  assert.match(plain(PAGE), /Walks whose ends are 100 m to 4 km \(2\.5 miles\) apart, in the areas SafeRoute covers\./);
  assert.doesNotMatch(PAGE, /Walks from 100 m/);
});
test('street lights come first on every walk, recorded or not', () => {
  const first = id => detail(id).split('\n')[0];
  for (const id of OK) assert.equal(first(id), 'Street lights', id);
});
test('sources are credited, with their licences', () => {
  const html = id => { const a = ask(id); return W.detailHtml(a, 0, when(a, 'late')); };
  assert.match(html('us'), /Lighting: © <a href="https:\/\/www\.openstreetmap\.org\/copyright"[^>]*>OpenStreetMap contributors<\/a> \(<a [^>]*>ODbL<\/a>\)/);
  assert.match(plain(html('us')), /Reports: Chicago Police Department \(CLEARMAP\)$/);
  assert.match(html('denver'), /Reports: <a href="https:\/\/data\.denvergov\.org\/"[^>]*>City of Denver Open Data Catalog<\/a>, licence <a href="https:\/\/creativecommons\.org\/licenses\/by\/3\.0\/"/);
  assert.match(html('hidden-dateonly'), /Reports: Charlotte-Mecklenburg Police Department, via City of Charlotte Open Data, licence <a href="https:\/\/creativecommons\.org\/licenses\/by-nc-sa\/4\.0\/"/);
  assert.doesNotMatch(W.reportsCredit({ source: 'X', licence: { name: 'L', url: 'javascript:alert(1)' } }), /href/);
});
test('the notes under every walk', () => {
  const d = detail('us');
  assert.match(d, /No record doesn’t mean dark\. Lamps on record can be dim or out tonight\./);
  assert.match(d, /Information, not a guarantee\./);
});
test('server text is escaped wherever it is shown', () => {
  const x = '<img src=x onerror=alert(1)>"\'';
  const a = ask('london');
  a.region = x;
  Object.assign(a.walks[0].lighting.longestNoRecord, { street: x });
  a.walks[0].reports = { ...SHOWN, noun: x, source: x, licence: { name: x, url: 'https://e.org/"><b>', attribution: { name: x, url: 'https://e.org/"' } } };
  a.walks[1].reports = { state: 'hidden', reason: x, source: x };
  for (const i of [0, 1]) for (const c of ['evening', 'late']) {
    const html = W.walkListHtml(a, i) + W.detailHtml(a, i, { ...when(a, c), differs: true });
    assert.doesNotMatch(html, /<img|e\.org\/">/);
    if (i === 0) assert.match(html, /&lt;img src=x/);
  }
});

// ── words the page may not use ──
test('no claim that a walk is safe, best, dark or well lit, anywhere', () => {
  const main = plain(PAGE.slice(PAGE.indexOf('<main'), PAGE.indexOf('<script src')).replace(/<nav[^]*?<\/nav>/g, '').replace(/<!--[^]*?-->/g, ''));
  const said = [main, plain(PAGE.slice(0, PAGE.indexOf('</title>'))), ...PAGE.match(/content="[^"]*"/g)];
  for (const id of OK) for (const c of ['now', 'evening', 'late']) for (const now of [NOW, NOON]) {
    const a = ask(id);
    a.walks.forEach((_, i) => said.push(plain(W.walkListHtml(a, i)), plain(W.detailHtml(a, i, when(a, c, now))), W.sayWalk(a, i)));
  }
  for (const id of Object.keys(SCENARIOS)) { const a = ask(id); if (a.status !== 'ok') said.push(W.statusLine(a)); }
  const banned = /\b(un)?safe(r|st|ly|ty)?\b|\bdanger|\bwell[- ]lit\b|\bdark\b|\bbest\b|\brecommend|\bquiet|\bfastest\b|\bopens? in the app\b|Open in SafeRoute|Copy link|\bNaN\b|undefined|\bnull\b/i;
  for (const t of said) {
    // Our own domain, and the two places a word is used to deny the claim.
    const rest = t.replace(/safe-route\.app/g, '').replace('That doesn’t mean it’s safe.', '').replace('No record doesn’t mean dark.', '');
    const hit = banned.exec(rest);
    assert.equal(hit, null, hit && `"${hit[0]}" in: ${rest.slice(Math.max(0, hit.index - 60), hit.index + 60)}`);
  }
});

// ── the drawing ──
// ── what the server adds when it can ──
test('kinds of report sit behind Details, add up, and a kind not listed is not said to be absent', () => {
  const html = W.detailHtml(ask('us-kinds'), 0, when(ask('us-kinds'), 'late'));
  assert.doesNotMatch(plain(html.split('<summary>Details')[0]), /Robbery/);
  assert.match(plain(html), /Kinds of report, all hours:\nOther theft120\nSexual offenses52\nRobbery40\nA kind not listed may still happen here\./);
  const kinds = SCENARIOS['us-kinds'].body(startOf('us'), placeOf('us')).walks[0].reports.kinds;
  assert.doesNotMatch(more({ ...SHOWN, kinds: kinds.slice(1) }), /Kinds/, 'kinds that don’t add up are not shown');
  assert.doesNotMatch(more({ ...SHOWN, kinds: undefined }), /Kinds/);
  assert.match(more({ ...SHOWN, kinds: [{ category: '<img src=x>', count: SHOWN.total }] }).concat(''), /<img src=x>212/);
  assert.doesNotMatch(W.detailHtml({ ...ask('us'), walks: [{ ...ask('us').walks[0], reports: { ...SHOWN, kinds: [{ category: '<img src=x>', count: SHOWN.total }] } }] }, 0, when(ask('us'), 'late')), /<img/);
});
test('the UK month: its number only when the server sends it, always with “no times”', () => {
  const month = ask('uk-month').walks[0].reports;
  assert.equal(reports(month, 'late', 'uk'), '41 reports within 150 m in October 2026. Police publish no times.' + TAIL);
  assert.match(detail('uk-month'), /Violence and sexual offences30\nShoplifting11/);
  assert.match(reports({ ...month, month: { ...month.month, total: 1 } }, 'late', 'uk'), /^1 report within/);
  assert.match(reports({ ...month, month: { ...month.month, total: 0, kinds: [] } }, 'late', 'uk'), /^No reports within 150 m in October 2026\. That doesn’t mean it’s safe\. Police publish no times\./);
  for (const bad of [undefined, null, {}, { ...month.month, total: null }, { ...month.month, from: '2026-13-01' }, { ...month.month, to: '2026-11-30' }]) {
    assert.match(reports({ ...month, month: bad }, 'late', 'uk'), /^Police here publish only the month of each report/);
  }
  assert.match(reports({ ...month, noSupply: { name: 'Greater Manchester Police', all: true } }, 'late', 'uk'), /^Greater Manchester Police publishes almost no/);
});
test('reports without a position: one line under the month’s count, most of all under a 0, and only there', () => {
  const LINE = 'Some reports here have no position and aren’t counted.';
  assert.ok(read('check/index.html').includes(LINE), 'the words /check/ uses');
  const some = ask('uk-no-position').walks[0].reports, zero = ask('uk-no-position-zero').walks[0].reports;
  assert.equal(reports(some, 'late', 'uk'), `41 reports within 150 m in October 2026. Police publish no times.\n${LINE}${TAIL}`);
  assert.equal(reports(zero, 'late', 'uk'), `No reports within 150 m in October 2026. That doesn’t mean it’s safe. Police publish no times.\n${LINE}${TAIL}`);
  for (const id of ['uk-no-position', 'uk-no-position-zero']) {
    assert.equal(detail(id).split(LINE).length - 1, 1, id);
    assert.ok(W.sayReports(ask(id).walks[0].reports, 'uk', { window: 'late', time: '' }).endsWith(LINE), 'read out too');
  }
  // The field decides, not the force: another name, no name or an unreadable field says the same, and none of it is printed.
  for (const noPosition of [{ force: 'kent', name: 'Kent Police' }, { force: 'avon-and-somerset', name: null }, {}, [], true, 7, '<img src=x>', { force: 3, name: { x: '<img src=x>' } }]) {
    const r = { ...some, noPosition };
    assert.equal(reports(r, 'late', 'uk'), reports(some, 'late', 'uk'), JSON.stringify(noPosition));
    assert.doesNotMatch(W.reportsHtml(r, 'uk', { window: 'late', time: '' }), /<img/);
  }
  for (const noPosition of [undefined, null, false]) assert.ok(!reports({ ...some, noPosition }, 'late', 'uk').includes(LINE));
  for (const id of OK.filter(k => !k.startsWith('uk-no-position'))) assert.ok(!detail(id).includes(LINE), id);
  // No month that can be read: no count for it to be missing from.
  for (const month of [undefined, null, {}, { ...some.month, total: null }]) assert.ok(!reports({ ...some, month }, 'late', 'uk').includes(LINE));
  assert.ok(!reports({ ...some, noSupply: { name: 'Greater Manchester Police', all: true } }, 'late', 'uk').includes(LINE));
  assert.ok(!reports({ ...SHOWN, noPosition: some.noPosition }).includes(LINE));
});
test('the walk in words: behind a tap, the server’s streets, unlit named, and nothing when it sends none', () => {
  const html = W.detailHtml(ask('uk-words'), 0, when(ask('uk-words'), 'late')), text = plain(html);
  assert.match(text, /Longest mapped as unlit: 152 m on a path\.\nAt least 150 m on paths\./);
  assert.match(text, /Street by street\n590 m on Upper Street, on record\n152 m on a path, mapped as unlit\n470 m, starting 760 m in, on record\n289 m, starting 1,231 m in, no record\n/);
  assert.match(html, /<details class="more"><summary>Street by street/);
  assert.doesNotMatch(detail('london'), /Street by street|on paths/);
  const lighting = o => plain(W.lightingHtml({ ...ask('uk-words').walks[0].lighting, ...o }, 1520, 'uk')), words = ask('uk-words').walks[0].lighting.words;
  assert.match(lighting({ paths: { metres: 400, atLeast: false } }), /\n400 m on paths\./);
  assert.doesNotMatch(lighting({ paths: null }), /on paths/);
  // A line that can't be read is never dropped by itself: it might be the unlit one.
  assert.doesNotMatch(lighting({ words: [...words, { kind: 'unlit', metres: 'x' }] }), /Street by street/);
  assert.match(lighting({ words: [{ kind: 'unlit', metres: 152, start: 608, end: 760, street: 'Mill Lane', path: false }] }), /Longest mapped as unlit: 152 m on Mill Lane\./);
  // 20 m of it are a corner on another street, so the whole is not said to be on this one.
  assert.match(lighting({ words: [{ kind: 'unlit', metres: 132, start: 608, end: 760, street: 'Mill Lane', path: false }] }), /Longest mapped as unlit: 152 m, starting 608 m in\./);
  assert.match(lighting({ words: [{ kind: 'noRecord', metres: 152, start: 608, end: 760, street: 'Mill Lane', path: true }] }), /\n152 m, starting 608 m in, no record/, 'a stretch with no record is never named');
  assert.doesNotMatch(W.lightingHtml({ ...ask('uk-words').walks[0].lighting, words: [{ ...words[0], street: '<img src=x>' }] }, 1520, 'uk'), /<img/);
});
test('two walks: in the answer’s order, neither preferred', () => {
  const a = ask('uk-words');
  assert.match(plain(W.walkListHtml(a, 0)), /^2 walks\nWalk 1 20 min[^\n]*\nWalk 2 22 min[^\n]*\nNot scored or ranked\.$/);
});
test('a place’s name comes through the tab, never the address, and only with its own point', () => {
  const at = '#from=51.539,-0.143&src=search', held = W.NAME_KEY + JSON.stringify([at, '221B Baker Street', 'London']);
  assert.deepEqual(W.handedName(held, at), { name: '221B Baker Street', address: 'London' });
  for (const [h, hash] of [[held, '#from=51.540,-0.143&src=search'], ['', at], ['someone else’s', at], [W.NAME_KEY + '{', at], [W.NAME_KEY + JSON.stringify([at, 7]), at]]) assert.equal(W.handedName(h, hash), null);
});

test('drawing: the line is cut where the stretches change, end to end', () => {
  const coords = [[0, 0], [0.01, 0], [0.02, 0]];
  const l = { state: 'ok', lit: .25, unlit: .25, noRecord: .5, recorded: .5, headline: true, runs: [run('lit', 0, 250), run('unlit', 250, 500), run('noRecord', 500, 1000)] };
  const s = W.stretches(coords, l);
  assert.deepEqual(s.map(x => x.kind), ['lit', 'unlit', 'noRecord']);
  assert.deepEqual(s[0].points[0], [0, 0]); assert.deepEqual(s[2].points.at(-1), [0, 0.02]);
  for (let i = 1; i < s.length; i++) assert.deepEqual(s[i].points[0], s[i - 1].points.at(-1), 'no gap in the line');
  assert.ok(Math.abs(s[0].points.at(-1)[1] - 0.005) < 1e-9);
  // Without lighting it is one plain line, not a dashed "no record".
  assert.deepEqual(W.stretches(coords, { state: 'unavailable' }).map(x => x.kind), [null]);
  assert.deepEqual(W.stretches(coords, { state: 'notCovered' }).map(x => x.kind), [null]);
});
test('drawing: no green, no red, and no record never darker than mapped unlit', () => {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const hue = h => { const [r, g, b] = rgb(h), max = Math.max(r, g, b), d = max - Math.min(r, g, b); return d < 0.15 ? null : 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4); };
  const lum = h => rgb(h).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const [k, c] of Object.entries(W.LINE)) { const x = hue(c); assert.ok(x == null || (x > 25 && x < 65) || (x > 190 && x < 300), `${k} ${c} has hue ${x}`); }
  assert.equal(hue(W.LINE.noRecord), null, 'no record is a neutral');
  assert.ok(lum(W.LINE.noRecord) > lum(W.LINE.unlit));
  for (const [k, v] of [['lit', 'lit'], ['unlit', 'unlit'], ['norec', 'noRecord']]) assert.match(PAGE, new RegExp(`--${k}:${W.LINE[v]}\\b`), `--${k} in the page is LINE.${v}`);
  assert.match(SCRIPT, /kind === 'noRecord'\) line\([^)]*dashArray/, 'no record is dashed');
});

// ── what the page loads ──
test('no visit counter, nothing kept in the browser, no script from elsewhere', () => {
  for (const [name, text] of [['index.html', PAGE], ['walk.js', LOGIC]]) {
    assert.doesNotMatch(text, /analytics|cloudflareinsights|beacon|localStorage|sessionStorage|indexedDB|document\.cookie|serviceWorker/i, name);
  }
  const srcs = [...PAGE.matchAll(/<(?:script|img|iframe)[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(srcs, ['/assets/vendor/leaflet-1.9.4/leaflet.js', `/assets/places.js?v=${stamp('assets/places.js')}`]);
  const sheets = [...PAGE.matchAll(/<link[^>]*rel="stylesheet"[^>]*>|<link[^>]*leaflet\.css[^>]*>/g)].map(m => /href="([^"]+)"/.exec(m[0])[1]);
  for (const h of sheets) assert.match(h, /^\/assets\//);
  assert.deepEqual([...new Set([...SCRIPT.matchAll(/https:\/\/([a-z.-]+)/g)].map(m => m[1]))].sort(), ['api.mapbox.com', 'apps.mapbox.com', 'www.mapbox.com', 'www.openstreetmap.org'].sort());
});
const stamp = f => createHash('sha256').update(read(f)).digest('hex').slice(0, 8);
test('the page asks for walk.js by its own hash', () => {
  const want = createHash('sha256').update(LOGIC).digest('hex').slice(0, 8);
  assert.equal(/walk\.js\?v=([0-9a-f]+)/.exec(PAGE)?.[1], want, 'walk.js changed: run node tools/dev/stamp.mjs');
});
test('the map token and the app link', () => {
  const line = html => html.split('\n').find(l => l.startsWith('const MB_TOKEN ='));
  // Compared without ever printing either.
  const mine = line(read('walk-preview/index.html'));
  assert.ok(mine && mine === line(read('check/index.html')), 'the Mapbox token line differs from /check/');
  const links = PAGE.match(/href="https:\/\/apps\.apple\.com[^"]*"/g);
  assert.ok(links.length > 0);
  for (const l of links) assert.equal(l, 'href="https://apps.apple.com/app/apple-store/id6768244297?pt=128877797&ct=web-walk&mt=8"');
  assert.match(PAGE, />Get the app<\/a>/);
});
test('title, heading, indexing, and the sitemap’s generator', () => {
  assert.match(PAGE, /<title>Preview a walk at night[^<]*<\/title>/);
  assert.match(PAGE, /<h1>Preview a walk at night<\/h1>/);
  assert.doesNotMatch(PAGE, /noindex/);
  assert.match(PAGE, /<link rel="canonical" href="https:\/\/safe-route\.app\/walk-preview\/">/);
  assert.ok(/hand\('\/walk-preview\/', 'walk-preview\/index\.html'/.test(read('tools/render-pages.mjs')), 'the sitemap’s generator lists the page');
});
test('the mock refuses what the contract refuses', () => {
  const http = q => walkAnswer(new URLSearchParams(q)).http;
  assert.equal(http(new URL(W.walkUrl('http://x', startOf('us'), placeOf('us'))).search), 200);
  for (const q of ['from=1,2&to=3,4', 'from=1,2&to=3,4&via=planner&tod=0-5', 'from=1,2&from=1,2&to=3,4&via=planner', 'from=1e1,2&to=3,4&via=planner', 'from=1,2&to=3,4&via=app']) assert.equal(http(q), 400, q);
  const spots = Object.keys(SCENARIOS).map(id => `${placeOf(id).lat},${placeOf(id).lng}`);
  assert.equal(new Set(spots).size, spots.length, 'each scenario has a To of its own');
});

// ── help, both ends in full, units ──
test('the number to call is the country’s, and nothing promises help', () => {
  assert.match(W.helpHtml('uk'), /href="tel:999"/); assert.doesNotMatch(W.helpHtml('uk'), /911/);
  assert.match(W.helpHtml('us'), /href="tel:911"/); assert.doesNotMatch(W.helpHtml('us'), /999/);
  const both = W.helpHtml(W.countryOfZone('Asia/Tokyo'));
  assert.match(both, /tel:911/); assert.match(both, /tel:999/);
  assert.equal(W.countryOfZone('Europe/London'), 'uk'); assert.equal(W.countryOfZone('America/Chicago'), 'us');
  assert.match(plain(W.helpHtml('us')), /Someone following you\?.*Don’t lead them home\./);
});
test('a walk that is too long says how long, in the reader’s units, and what to do', () => {
  const ends = country => ({ country, from: { name: 'A', lat: 41.88, lng: -87.63 }, to: { name: 'B', lat: 41.95, lng: -87.63 } });
  const us = W.statusLine({ status: 'outOfRange' }, ends('us'));
  assert.match(us, /4\.8 miles apart in a straight line\. Previews cover up to 2\.5 miles/); assert.match(us, /train or bus/);
  assert.match(W.statusLine({ status: 'outOfRange' }, ends('ca')), /7\.8 km apart.*4 km/);
});
test('both ends are named in full, and a name cannot add markup', () => {
  const h = W.endsHtml({ name: '<b>x', address: 'Leeds' }, { name: 'Y', address: '' });
  assert.match(h, /&lt;b&gt;x|&lt;b>x/); assert.equal(W.endsHtml(null, null), '');
  assert.match(W.statusLine({ status: 'notCovered' }, { from: { name: 'A', address: 'Leeds' }, to: { name: 'B', address: 'York' } }), /“A, Leeds” to “B, York”/);
});
test('the times offered are the ones the figures can tell apart', () => {
  assert.deepEqual(W.WHENS.map(w => w.id), ['now', 'evening', 'late']);
});

test('Greater Manchester is told its police publish almost nothing, not that they publish the month', () => {
  const r = { state: 'hidden', reason: 'monthOnly', source: 'data.police.uk', noSupply: { force: 'greater-manchester', name: 'Greater Manchester Police', all: true } };
  const t = plain(W.reportsHtml(r, 'uk', { window: 'late', time: '' }));
  assert.match(t, /^Greater Manchester Police publishes almost no street-level reports, so there’s no late-night count\. That doesn’t mean nothing happens here\.$/);
  assert.equal(W.reportsCredit(r), '', 'no credit for figures there are none of');
  assert.match(plain(W.reportsHtml({ ...r, noSupply: { name: null, all: false } }, 'uk', { window: 'late', time: '' })), /^Part of this walk .* The police force there publishes/);
  assert.match(plain(W.reportsHtml({ ...r, noSupply: undefined }, 'uk', { window: 'late', time: '' })), /only the month/, 'an older server');
});
test('a walk with a part that failed to load can be asked for again', () => {
  const a = ask('us');
  assert.equal(W.partMissing(a), false);
  assert.equal(W.partMissing({ ...a, walks: [{ ...a.walks[0], lighting: { state: 'unavailable' } }] }), true);
});
test('Open in Maps: both ends to 3 decimals, no names, and it says the route may differ', () => {
  const from = { lat: 51.523789, lng: -0.158611, name: '221B Baker Street' }, to = { lat: 51.5, lng: -0.1, name: 'Home' };
  assert.match(W.mapsHtml(from, to, true), /href="https:\/\/maps\.apple\.com\/\?saddr=51\.524,-0\.159&amp;daddr=51\.500,-0\.100&amp;dirflg=w"/);
  assert.match(W.mapsHtml(from, to, false), /href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;origin=51\.524,-0\.159&amp;destination=51\.500,-0\.100&amp;travelmode=walking"/);
  for (const apple of [true, false]) { assert.doesNotMatch(W.mapsHtml(from, to, apple), /Baker|Home/); assert.match(W.mapsHtml(from, to, apple), /rel="noopener noreferrer"[^]*It picks its own route/); }
});
