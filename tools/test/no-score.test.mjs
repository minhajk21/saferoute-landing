// node --test tools/test/*.test.mjs
// An area without a score: what the backend's answer becomes, and that no old score is
// left anywhere. Made-up copies, away from the site, and the built pages as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..'), ROOT = join(TOOLS, '..');
const read = (...p) => readFileSync(join(...p), 'utf8');
const text = h => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

// generate-data.mjs on a city of ten areas, all with a score of 99, against `answer(area)`.
async function generate(answer, args = [], key = 'x') {
  const root = mkdtempSync(join(tmpdir(), 'none-')), tools = join(root, 'tools'), cache = join(tools, 'data-cache', 'sf');
  for (const d of [cache, join(tools, 'gazetteer')]) mkdirSync(d, { recursive: true });
  cpSync(join(TOOLS, 'generate-data.mjs'), join(tools, 'generate-data.mjs'));
  const areas = Array.from({ length: 10 }, (_, k) => ({ slug: `a${k}`, name: `A${k}`, borough: 'B', lat: 1, lng: k }));
  writeFileSync(join(tools, 'gazetteer', 'sf.json'), JSON.stringify({ areas }));
  for (const a of areas) writeFileSync(join(cache, `${a.slug}.json`), JSON.stringify({ ...a, safetyScore: 99, totalIncidents: 6 }));
  const asked = Array(10).fill(0);
  const server = http.createServer((req, res) => {
    const k = Number(new URL(req.url, 'http://x').searchParams.get('lng'));
    asked[k]++;
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer(k, asked[k])));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const atOnce = 'const real = setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, /generate-data/.test(new Error().stack.split("\\n")[2]) ? 0 : ms, ...a);';
  const child = spawn(process.execPath, [join(tools, 'generate-data.mjs'), '--force', '--city', 'sf', ...args], { env: { PATH: process.env.PATH, ...(key && { SAFEROUTE_API_KEY: key }),
    SAFEROUTE_BASE_URL: `http://127.0.0.1:${server.address().port}`, GEN_DELAY_MS: '0', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(atOnce)}` } });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', d => { out += d; });
  const code = await new Promise(done => child.on('close', done));
  server.closeAllConnections(); server.close();
  const got = areas.map(a => JSON.parse(read(cache, `${a.slug}.json`)));
  rmSync(root, { recursive: true, force: true });
  return { code, out, got, asked };
}
const FINE = { totalIncidents: 320, safetyScore: 50, band: 'moderate', incidents: [], region: 'sf', otherTowns: { share: 0.25 } };
const none = region => ({ totalIncidents: 0, safetyScore: 100, band: 'low', dataUnavailable: true, unavailableReason: 'no-data', region });

test('no data for the place takes the old score away, and says which kind it is', async () => {
  const r = await generate(k => (k === 2 ? none(null) : k === 5 ? none('sf') : FINE));
  assert.equal(r.code, 0, r.out);
  const { fetchedAt, ...out } = r.got[2];
  assert.match(fetchedAt, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(out, { slug: 'a2', name: 'A2', borough: 'B', lat: 1, lng: 2, noScore: 'outside', was: 99 });
  assert.deepEqual([r.got[5].noScore, r.got[5].was, r.got[5].safetyScore], ['few', 99, undefined]);
  assert.deepEqual([r.asked[2], r.asked[5]], [1, 3], 'inside the city it may be the feed, so it is asked again');
  assert.deepEqual([r.got[0].safetyScore, r.got[0].otherTowns], [50, 0.25]);
  const once = await generate((k, nth) => (k === 5 && nth === 1 ? none('sf') : FINE));
  assert.equal(once.got[5].safetyScore, 50, 'nothing for a moment is not nothing');
  const open = await generate(k => (k === 2 ? { covered: false, safetyScore: null, region: null, totalIncidents: 0 } : { ...FINE, covered: true }), [], null);
  assert.equal(open.got[2].noScore, 'outside', 'the public endpoint');
});
test('a pull that failed keeps the old figures, and many lost at once is a fault', async () => {
  const failed = await generate(k => (k === 2 ? { ...none('sf'), unavailableReason: 'upstream' } : FINE));
  assert.deepEqual([failed.code, failed.got[2].safetyScore], [0, 99]);
  const three = await generate(k => (k < 3 ? none('sf') : FINE));
  assert.deepEqual([three.code, three.got.filter(a => a.noScore).length], [0, 3]);
  const four = await generate(k => (k < 4 ? none('sf') : FINE));
  assert.deepEqual([four.code, four.got.filter(a => a.noScore).length], [1, 0], four.out);
});
test('where the feed is down, an area can be marked by hand, and only a named one', async () => {
  const r = await generate(() => assert.fail('asked'), ['--only', 'a3', '--no-score', 'few']);
  assert.deepEqual([r.code, r.got[3].noScore, r.got[3].was, r.got[4].safetyScore], [0, 'few', 99, 99]);
  assert.notEqual((await generate(() => FINE, ['--no-score', 'few'])).code, 0);
});

test('a page without a score keeps its address, says why, and is in no ranking', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-')), tools = join(root, 'tools'), cache = join(tools, 'data-cache', 'sf'), safety = join(root, 'safety', 'sf');
  for (const d of ['gazetteer', 'data-cache', 'data']) mkdirSync(join(tools, d), { recursive: true });
  for (const f of readdirSync(TOOLS).filter(f => f.endsWith('.mjs'))) cpSync(join(TOOLS, f), join(tools, f));
  cpSync(join(TOOLS, 'data', 'homes.json'), join(tools, 'data', 'homes.json'));
  cpSync(join(TOOLS, 'gazetteer', 'sf.json'), join(tools, 'gazetteer', 'sf.json'));
  for (const d of ['sf', 'sf-basemap']) cpSync(join(TOOLS, 'data-cache', d), join(tools, 'data-cache', d), { recursive: true });
  const all = readdirSync(cache).length, set = (slug, change) => { const f = join(cache, `${slug}.json`); writeFileSync(f, JSON.stringify(change(JSON.parse(read(f))))); };
  // An old page with its old score, and one that nothing will write again.
  for (const p of ['presidio', 'bayview-hunters-point', 'gone']) { mkdirSync(join(safety, p), { recursive: true }); writeFileSync(join(safety, p, 'index.html'), 'OLD 99/100'); }
  set('presidio', a => ({ slug: a.slug, name: a.name, borough: a.borough, lat: a.lat, lng: a.lng, noScore: 'outside', was: 99, fetchedAt: '2027-01-05' }));
  set('bayview-hunters-point', a => ({ ...a, windowDays: 1, safetyScore: 99 }));   // below the floor, and its page is online
  set('seacliff', a => ({ ...a, otherTowns: 0.14 }));
  const run = spawnSync(process.execPath, [join(tools, 'render-pages.mjs')], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /::warning::sf: old page\(s\) still online with old figures, not rendered: gone/);

  const page = read(safety, 'presidio', 'index.html');
  assert.match(page, /<h1>Presidio: no score<\/h1>/);
  assert.match(text(page), /Park Police cover the Presidio.*isn’t good news.*used to say 99\/100.*taken it back/);
  assert.doesNotMatch(page, /class="(scorecard|band|scorenum)|FAQPage|NaN|undefined|null/);
  assert.doesNotMatch(read(safety, 'bayview-hunters-point', 'index.html'), /OLD|99\/100|NaN|undefined/);
  const hub = read(safety, 'index.html');
  assert.match(hub, /id="no-score"><strong>No score:<\/strong> <a href="\/safety\/sf\/bayview-hunters-point\/">[^<]*<\/a> and <a href="\/safety\/sf\/presidio\/">Presidio<\/a>/);
  assert.equal((hub.match(/<tr><td><a href="\/safety\/sf\//g) || []).length, all - 2);
  assert.match(hub, /"s":"presidio","n":"Presidio","b":"San Francisco","la"/, 'the search box finds it');
  assert.match(text(hub), /Presidio is left out too, because the data doesn’t cover it\. ?/);
  assert.match(text(hub), /Bayview[^.]* is left out too, because too little is recorded there to score\./);
  assert.match(hub, /counting only the part inside the area the data covers/);
  for (const d of readdirSync(safety)) {
    if (['presidio', 'gone'].includes(d) || !existsSync(join(safety, d, 'index.html'))) continue;
    assert.doesNotMatch(read(safety, d, 'index.html'), /href="\/safety\/sf\/presidio\/"/, d);
  }
  assert.match(text(read(safety, 'seacliff', 'index.html')), /About 14% of this circle is outside the area San Francisco’s data covers/);
  assert.match(text(read(safety, 'mission', 'index.html')), new RegExp(`of ${all - 2} SF neighborhoods`));
  assert.ok(!JSON.parse(read(root, 'safety', 'search-index.json')).some(a => a.s === 'presidio'));
  assert.ok(!JSON.parse(read(root, 'compare', 'data', 'sf.json')).areas.some(a => a[0] === 'presidio'));
  assert.match(read(root, 'sitemap.xml'), /\/safety\/sf\/presidio\/<\/loc>/);
  rmSync(root, { recursive: true, force: true });
});

// ── the built site ──
const cities = readdirSync(join(ROOT, 'safety'), { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(TOOLS, 'data-cache', d.name))).map(d => d.name);
test('built: a score is on no page whose area has none, and every page is in the sitemap', () => {
  const sitemap = read(ROOT, 'sitemap.xml'), bad = [];
  for (const c of cities) for (const d of readdirSync(join(ROOT, 'safety', c), { withFileTypes: true })) {
    if (!d.isDirectory() || ['night', 'district'].includes(d.name)) continue;
    const f = join(TOOLS, 'data-cache', c, `${d.name}.json`), a = existsSync(f) ? JSON.parse(read(f)) : null, html = read(ROOT, 'safety', c, d.name, 'index.html');
    if (!a || !sitemap.includes(`/safety/${c}/${d.name}/<`)) bad.push(`${c}/${d.name}: not rendered any more`);
    else if (Boolean(a.noScore) === /class="scorecard"/.test(html) && !(a.windowDays < 7)) bad.push(`${c}/${d.name}: score and record disagree`);
  }
  assert.deepEqual(bad, []);
});
test('built: the note on the city lines has its date before the new figures are published', () => {
  const none = cities.some(c => c === 'sf' && JSON.parse(read(TOOLS, 'data-cache', 'sf', 'presidio.json')).noScore);
  if (none) assert.doesNotMatch(read(ROOT, 'whats-new', 'index.html'), /DATE-TO-SET/);
});
