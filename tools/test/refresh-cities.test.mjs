// The monthly rebuild (.github/workflows/rebuild-safety-pages.yml) and one city's
// trouble: it must not cost the others their month, leave a city with figures from
// two months, or go unnoticed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..'), ROOT = join(TOOLS, '..');
const REFUSED = { totalIncidents: 0, dataUnavailable: true }, SILENT = null, SLOW = 'slow';

// tools/refresh-cities.mjs with the real generate-data.mjs, in a small copy of
// tools/ against a stand-in backend. A city has 10 areas, so 3 may fail, unless
// `sizes` says otherwise; the first of them, area 0, is new and has no figures yet.
// `answer(city, area, nth)` is what the backend says when `city` is asked about
// for the nth time in a row of its own (1, 2): a number of incidents, REFUSED, a
// status, SILENT, or SLOW (4 seconds). `first` runs generate-data.mjs alone, as for
// a city that is being added: no --force, and no figures yet.
async function rebuild(cities, answer, { sizes = {}, env = {}, first = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rebuild-')), tools = join(root, 'tools'), tmp = join(root, 'tmp'), asked = [];
  for (const d of [tmp, join(tools, 'gazetteer')]) mkdirSync(d, { recursive: true });
  for (const f of ['generate-data.mjs', 'refresh-cities.mjs']) copyFileSync(join(TOOLS, f), join(tools, f));
  cities.forEach((c, i) => {
    const areas = Array.from({ length: sizes[c] ?? 10 }, (_, k) => ({ slug: `a${k}`, name: `A${k}`, lat: i, lng: k }));
    writeFileSync(join(tools, 'gazetteer', `${c}.json`), JSON.stringify({ areas }));
    mkdirSync(join(tools, 'data-cache', c), { recursive: true });
    for (const a of areas.slice(first ? areas.length : 1)) writeFileSync(join(tools, 'data-cache', c, `${a.slug}.json`), '{"last":"month"}');
  });
  writeFileSync(join(root, 'cities.txt'), `${cities.join('\n')}\n`);

  const server = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams, city = cities[Number(q.get('lat'))], area = Number(q.get('lng'));
    if (asked.at(-1)?.city !== city) asked.push({ city, areas: new Set(), requests: 0 });
    asked.at(-1).areas.add(area);
    asked.at(-1).requests++;
    const says = answer(city, area, asked.filter(x => x.city === city).length);
    if (says === SILENT) return;
    const body = typeof says === 'object' ? says : { totalIncidents: says === SLOW ? 320 : says, crimeDate: '2027-01', incidents: [] };
    setTimeout(() => res.writeHead(says >= 500 ? says : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)), says === SLOW ? 4000 : 0);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  // The generator's waits between tries are for the real backend (fetch has timers of its own).
  const atOnce = 'const real = setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, /generate-data/.test(new Error().stack.split("\\n")[2]) ? 0 : ms, ...a);';
  const [script, ...args] = first ? ['generate-data.mjs', '--city', cities[0]] : ['refresh-cities.mjs', join(root, 'cities.txt'), join(root, 'kept.txt')];
  const child = spawn(process.execPath, [join(tools, script), ...args], {
    env: { PATH: process.env.PATH, TMPDIR: tmp, SAFEROUTE_API_KEY: 'x', SAFEROUTE_BASE_URL: `http://127.0.0.1:${server.address().port}`,
      GEN_DELAY_MS: '0', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(atOnce)}`, ...env },
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const code = await new Promise(done => child.on('close', done));
  server.closeAllConnections();
  server.close();
  assert.equal(code, first ? 1 : 0, out);
  const figures = Object.fromEntries(cities.map(c => {
    const all = readdirSync(join(tools, 'data-cache', c)).map(f => JSON.parse(readFileSync(join(tools, 'data-cache', c, f))));
    return [c, ['old', 'new'].map(w => [all.filter(r => (w === 'old') === (r.last === 'month')).length, w]).filter(x => x[0]).map(x => x.join(' ')).join(', ')];
  }));
  const kept = first ? null : readFileSync(join(root, 'kept.txt'), 'utf8');
  // Whatever is left in tools/ is published, and what is left in the temp folder fills it.
  assert.deepEqual([readdirSync(tmp), readdirSync(tools), readdirSync(join(tools, 'data-cache'))],
    [[], ['data-cache', 'gazetteer', 'generate-data.mjs', 'refresh-cities.mjs'], [...cities].sort()]);
  rmSync(root, { recursive: true, force: true });
  return { out, figures, kept, asked: asked.map(x => x.city), areas: asked.map(x => x.areas.size), requests: asked.map(x => x.requests) };
}

test('every city answers: all refreshed, asked once each, nothing kept', async () => {
  const r = await rebuild(['boston', 'denver', 'detroit'], () => 320);
  assert.deepEqual(r.figures, { boston: '10 new', denver: '10 new', detroit: '10 new' });
  assert.deepEqual(r.asked, ['boston', 'denver', 'detroit']);
  assert.equal(r.kept, '');
  assert.match(r.out, /generate-data: denver[\s\S]*3 of 3 cities refreshed\n$/, "the job's log has the generator's own lines");
});

test('a city refused for a while is asked again when the others are done', async () => {
  const r = await rebuild(['denver', 'detroit', 'leeds', 'seattle'], (city, _, nth) => (city === 'detroit' && nth === 1 ? REFUSED : 320));
  assert.deepEqual(r.asked, ['denver', 'detroit', 'leeds', 'seattle', 'detroit']);
  assert.deepEqual(r.requests, [10, 12, 10, 10, 10], 'not at once: at first four areas, three tries each');
  assert.deepEqual(r.figures, { denver: '10 new', detroit: '10 new', leeds: '10 new', seattle: '10 new' });
  assert.equal(r.kept, '');
});

test('a city that fails twice keeps all of last month\'s figures and nothing else, and the rest are refreshed', async () => {
  // Its first areas answer, the new one too, as when a city begins to write its feed
  // again half-way.
  const r = await rebuild(['denver', 'detroit', 'leeds'], (city, area) => (city === 'detroit' && area > 2 ? REFUSED : 320));
  assert.deepEqual(r.figures, { denver: '10 new', detroit: '9 old', leeds: '10 new' });
  assert.equal(r.kept, 'detroit\n');
  assert.deepEqual(r.areas, [10, 7, 10, 7], 'no use asking for the rest once more have failed than may');
});

test('a few areas that fail keep theirs and cost the city nothing: 3, or 2% of a big one', async () => {
  const sizes = { denver: 200 }, some = n => (city, area) => (city === 'denver' && area > 0 && area <= n ? REFUSED : 320);
  const r = await rebuild(['denver', 'leeds'], some(4), { sizes });
  assert.deepEqual([r.figures, r.asked, r.kept], [{ denver: '4 old, 196 new', leeds: '10 new' }, ['denver', 'leeds'], '']);
  const five = await rebuild(['denver', 'leeds'], some(5), { sizes });
  assert.deepEqual([five.figures, five.kept], [{ denver: '199 old', leeds: '10 new' }, 'denver\n']);
  const small = await rebuild(['leeds'], (_, area) => (area > 6 ? 503 : 320));
  assert.deepEqual([small.figures, small.kept], [{ leeds: '3 old, 7 new' }, '']);
});

test('a city that is being added is asked for whole, however much of it fails', async () => {
  const r = await rebuild(['leeds'], (_, area) => (area < 6 ? REFUSED : 320), { first: true });
  assert.deepEqual([r.areas, r.figures], [[10], { leeds: '4 new' }]);
});

test('several in a row: the six UK cities share a feed, and our backend can be away for a while', async () => {
  const cities = ['birmingham', 'boston', 'bristol', 'cardiff', 'leeds', 'liverpool', 'london'], uk = c => c !== 'boston';
  const down = await rebuild(cities, city => (uk(city) ? REFUSED : 320));
  assert.deepEqual(down.figures, Object.fromEntries(cities.map(c => [c, uk(c) ? '9 old' : '10 new'])));
  assert.equal(down.kept, cities.filter(uk).map(c => `${c}\n`).join(''));
  const back = await rebuild(cities, (_, __, nth) => (nth === 1 ? 503 : 320));
  assert.deepEqual([back.asked, back.kept], [[...cities, ...cities], '']);
});

test('a city that hangs is stopped and asked again; when time is up the rest keep theirs', async () => {
  const hangs = (city, area, nth) => (city === 'detroit' && area === 3 && nth === 1 ? SILENT : 320);
  const r = await rebuild(['detroit', 'leeds'], hangs, { env: { REFRESH_CITY_MINUTES: '0.05' } });
  assert.deepEqual([r.figures, r.asked, r.kept], [{ detroit: '10 new', leeds: '10 new' }, ['detroit', 'leeds', 'detroit'], '']);
  assert.match(r.out, /detroit: stopped, it took too long\n/);
  // The second time it may take longer than a city's share: nobody is waiting behind it.
  const slow = await rebuild(['detroit', 'leeds'], (city, area) => (city === 'detroit' && area === 3 ? SLOW : 320), { env: { REFRESH_CITY_MINUTES: '0.05' } });
  assert.deepEqual([slow.figures, slow.asked, slow.kept], [r.figures, r.asked, '']);
  const late = await rebuild(['boston', 'detroit', 'leeds'], hangs, { env: { REFRESH_MINUTES: '0.05' } });
  assert.deepEqual([late.figures, late.asked, late.kept],
    [{ boston: '10 new', detroit: '9 old', leeds: '9 old' }, ['boston', 'detroit'], 'detroit\nleeds\n']);
});

const YML = readFileSync(join(ROOT, '.github', 'workflows', 'rebuild-safety-pages.yml'), 'utf8');

test('the workflow runs it, publishes, and only then fails for the cities kept', () => {
  const at = (s) => { const i = YML.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('node tools/refresh-cities.mjs /tmp/cities.txt /tmp/kept.txt\n') < at('node tools/render-pages.mjs\n'));
  assert.ok(at('node tools/render-pages.mjs\n') < at('git push'));
  assert.ok(at('git push') < at('- name: Fail if a city kept'));
  // A push that is refused: the pages are made again from what came in meanwhile.
  const again = YML.slice(at('git pull --rebase origin main'), at('could not push after 3 attempts'));
  assert.match(again, /\n +node tools\/render-transparency\.mjs \|\| echo .*\n +node tools\/render-pages\.mjs\n[^]*\n +node tools\/sync-site-facts\.mjs\n +git add -A\n/);
  // The time it stops asking at leaves an hour for the other steps, and is its own.
  const script = readFileSync(join(TOOLS, 'refresh-cities.mjs'), 'utf8');
  const [usual, city] = ['REFRESH_MINUTES', 'REFRESH_CITY_MINUTES'].map(name => Number(script.match(new RegExp(`minutes\\('${name}', (\\d+)\\)`))[1]));
  assert.ok(Number(YML.match(/timeout-minutes: (\d+)/)[1]) >= usual + 60);
  // One city has twice what London took in December 2026, and one that hangs leaves
  // the others half as much again as all 26 took.
  assert.ok(city >= 2 * 18 && usual - city >= 1.5 * 104);
  assert.doesNotMatch(YML, /REFRESH_/);
  // Run again, it starts from the newest commit: its own figures may be on it by now.
  const checkouts = [...YML.matchAll(/uses: actions\/checkout@.*\n(?: {8}(?!with:).*\n)* {8}with:\n((?: {10}.*\n)+)/g)].map(m => m[1]);
  assert.equal(checkouts.length, 2);
  assert.match(checkouts[0], /ref: \$\{\{ github\.ref \}\}\n/);
  assert.equal(checkouts[1], checkouts[0]);
  // No step but the checkout is skipped, or carried on from when it fails.
  assert.deepEqual(YML.match(/^ +(- )?(if|continue-on-error):.*/gm).map(l => l.trim()),
    ['continue-on-error: true', "if: steps.checkout.outcome == 'failure'"]);
  const dir = mkdtempSync(join(tmpdir(), 'kept-')), kept = join(dir, 'kept.txt');
  const last = YML.split('- name: Fail if a city kept')[1].split('run: |\n')[1].replaceAll('/tmp/kept.txt', kept);
  const run = () => spawnSync('bash', ['-e', '-c', last], { encoding: 'utf8' });
  assert.equal(run().status, 0, 'no file');
  writeFileSync(kept, '');
  assert.equal(run().status, 0, 'nothing kept');
  writeFileSync(kept, 'detroit\nleeds\n');
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^::error::.*last month's figures: detroit leeds/);
  rmSync(dir, { recursive: true });
});

test('a run by hand can name its cities; an unknown name stops it, and nothing named is all of them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'only-')), list = join(dir, 'cities.txt');
  const step = YML.split('- name: Work out which cities are published')[1].split('run: |\n')[1].split(/\n {6}- name/)[0].replaceAll('/tmp/', `${dir}/`);
  const run = ONLY => { const r = spawnSync('bash', ['-e', '-c', step], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, ONLY } }); return [r.status, readFileSync(list, 'utf8').trim().split('\n')]; };
  const [code, all] = run('');
  assert.ok(code === 0 && all.length >= 26);
  assert.deepEqual(run('sf denver sf'), [0, ['denver', 'sf']]);
  assert.equal(run('sf atlantis')[0], 1);
  assert.match(YML, /ONLY: \$\{\{ inputs\.cities \}\}/, 'through the environment, never pasted into the script');
  rmSync(dir, { recursive: true });
});

// The two steps that ask other servers for boundaries and street maps.
test('a server that is down costs a city its new boundaries or map, not everyone the month; an unknown city stops the job', () => {
  const dir = mkdtempSync(join(tmpdir(), 'steps-')), list = join(dir, 'cities.txt');
  const step = (name) => YML.split(`- name: ${name}`)[1].split('run: |\n')[1].split(/\n {6}(?:#|- name)/)[0].replaceAll('/tmp/cities.txt', list);
  writeFileSync(join(dir, 'node'), `#!/bin/bash\necho "$*" >> ${dir}/asked\nexit 1\n`);
  chmodSync(join(dir, 'node'), 0o755);
  const run = (name, cities) => {
    writeFileSync(list, `${cities.join('\n')}\n`);
    rmSync(join(dir, 'asked'), { force: true });
    const r = spawnSync('bash', ['-e', '-c', step(name)], { cwd: ROOT, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}` } });
    return { code: r.status, out: r.stdout, asked: existsSync(join(dir, 'asked')) ? readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n') : [] };
  };
  const b = run('Refresh gazetteers', ['boston', 'denver', 'leeds', 'new-york']);
  assert.deepEqual([b.code, b.asked], [0, ['tools/build-gazetteer-boston.mjs', 'tools/build-gazetteer-ukcity.mjs --city leeds', 'tools/build-gazetteer-nyc.mjs']], b.out);
  assert.deepEqual(b.out.match(/::warning::[a-z-]+/g), ['::warning::boston', '::warning::leeds', '::warning::new-york']);
  const unknown = run('Refresh gazetteers', ['atlantis', 'boston']);
  assert.deepEqual([unknown.code, unknown.asked], [1, []]);
  const m = run('Refresh basemaps', ['boston', 'new-york']);
  assert.deepEqual([m.code, m.asked], [0, ['tools/fetch-basemap-osm.mjs --city boston', 'tools/fetch-basemap.mjs --city new-york']]);
  assert.deepEqual(m.out.match(/::warning::[a-z-]+/g), ['::warning::boston', '::warning::new-york']);
  rmSync(dir, { recursive: true });
});

test('a boundary builder that fails has not touched the committed file: it writes last', () => {
  for (const f of readdirSync(TOOLS).filter(f => /^build-gazetteer-(?!calibration).*\.mjs$/.test(f))) {
    const [, ...after] = readFileSync(join(TOOLS, f), 'utf8').split('writeFileSync(');
    assert.ok(after.length, f);
    assert.doesNotMatch(after.join(''), /\bthrow\b|process\.exit|\bfetch\(/, f);
  }
});

// safety/refreshed.json, by which the backend's monitor sees that a city was missed.
test('the date file says when the figures were fetched, also where the sitemap does not', () => {
  const root = mkdtempSync(join(tmpdir(), 'render-')), tools = join(root, 'tools');
  for (const d of ['gazetteer', 'data-cache', 'data']) mkdirSync(join(tools, d), { recursive: true });
  for (const f of readdirSync(TOOLS).filter(f => f.endsWith('.mjs'))) copyFileSync(join(TOOLS, f), join(tools, f));
  const figures = {};
  // The first `kept` areas failed and keep the figures of 3 December.
  const fetchedOn = (city, day, more = {}, kept = 0) => Object.entries(figures[city]).forEach(([f, r], i) =>
    writeFileSync(join(tools, 'data-cache', city, f), JSON.stringify({ ...r, fetchedAt: i < kept ? '2026-12-03' : day, ...more })));
  for (const c of ['boston', 'vancouver']) {
    cpSync(join(TOOLS, 'gazetteer', `${c}.json`), join(tools, 'gazetteer', `${c}.json`));
    cpSync(join(TOOLS, 'data-cache', `${c}-basemap`), join(tools, 'data-cache', `${c}-basemap`), { recursive: true });
    mkdirSync(join(tools, 'data-cache', c));
    figures[c] = Object.fromEntries(readdirSync(join(TOOLS, 'data-cache', c)).map(f => [f, JSON.parse(readFileSync(join(TOOLS, 'data-cache', c, f)))]));
  }
  const render = () => {
    const r = spawnSync(process.execPath, [join(tools, 'render-pages.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { dates: JSON.parse(readFileSync(join(root, 'safety', 'refreshed.json'))),
      sitemap: readFileSync(join(root, 'sitemap.xml'), 'utf8').match(/\/safety\/vancouver\/<\/loc><lastmod>([^<]+)/)?.[1] };
  };
  fetchedOn('boston', '2026-12-03');
  fetchedOn('vancouver', '2026-12-03');
  assert.deepEqual(render(), { dates: { boston: '2026-12-03', vancouver: '2026-12-03' }, sitemap: '2026-12-03' });
  // The same figures again: no page changes, so the sitemap keeps the old day.
  fetchedOn('vancouver', '2027-01-02', {}, 3);
  assert.deepEqual(render(), { dates: { boston: '2026-12-03', vancouver: '2027-01-02' }, sitemap: '2026-12-03' });
  // A few new areas are not a new month.
  fetchedOn('vancouver', '2027-02-02', {}, Object.keys(figures.vancouver).length - 2);
  assert.equal(render().dates.vancouver, '2026-12-03');
  // Too thin to publish: its old pages stay online.
  fetchedOn('vancouver', '2027-01-02');
  fetchedOn('boston', '2027-01-02', { windowDays: 3 });
  assert.deepEqual(render().dates, { boston: null, vancouver: '2027-01-02' });
  assert.ok(existsSync(join(root, 'safety', 'boston', 'index.html')));
  rmSync(root, { recursive: true });
});

// The built file against the committed figures. Run after render-pages.mjs.
test('built: the date file has every published city, by the day most of its figures are from', () => {
  const published = YML.match(/ls -d safety\/\*\/ .*/)[0].split(' > ')[0];
  const cities = spawnSync('bash', ['-c', published], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.ok(cities.length >= 26);
  assert.deepEqual(JSON.parse(readFileSync(join(ROOT, 'safety', 'refreshed.json'))), Object.fromEntries(cities.map(c => {
    const dir = join(TOOLS, 'data-cache', c);
    const days = readdirSync(dir).map(f => JSON.parse(readFileSync(join(dir, f))).fetchedAt).sort();
    return [c, days[days.length >> 1]];
  })));
});
