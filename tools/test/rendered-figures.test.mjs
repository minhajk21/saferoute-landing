// node --test tools/test/*.test.mjs
// Two sets of figures the stored data does not always have, so the published
// pages alone can't test them: the night page's real counts, and "Month by
// month". Rendered from a made-up copy of one city, away from the site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hourCounts } from '../time-of-day.mjs';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..');
const text = h => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

function render(city, change, months) {
  const root = mkdtempSync(join(tmpdir(), 'pages-')), tools = join(root, 'tools'), cache = join(tools, 'data-cache', city);
  try {
    for (const d of ['gazetteer', 'data-cache', 'data']) mkdirSync(join(tools, d), { recursive: true });
    mkdirSync(join(root, 'safety'));
    for (const f of readdirSync(TOOLS).filter(f => f.endsWith('.mjs'))) cpSync(join(TOOLS, f), join(tools, f));
    cpSync(join(TOOLS, 'data', 'homes.json'), join(tools, 'data', 'homes.json'));
    cpSync(join(TOOLS, 'gazetteer', `${city}.json`), join(tools, 'gazetteer', `${city}.json`));
    for (const d of [city, `${city}-basemap`]) cpSync(join(TOOLS, 'data-cache', d), join(tools, 'data-cache', d), { recursive: true });
    for (const f of readdirSync(cache)) { const a = JSON.parse(readFileSync(join(cache, f), 'utf8')); change?.(a); writeFileSync(join(cache, f), JSON.stringify(a)); }
    if (months) writeFileSync(join(tools, 'data', 'uk-months.json'), JSON.stringify({ [city]: months }));
    execFileSync(process.execPath, [join(tools, 'render-pages.mjs')], { cwd: root, stdio: 'pipe' });
    return p => readFileSync(join(root, 'safety', city, p, 'index.html'), 'utf8');
  } finally { process.on('exit', () => rmSync(root, { recursive: true, force: true })); }
}
const hours = a => ({ kind: 'occurrence', day: a.totalIncidents - 2 * Math.floor(a.totalIncidents / 4) - 1, evening: Math.floor(a.totalIncidents / 4), overnight: Math.floor(a.totalIncidents / 4), untimed: 1 });

test('the night page counts reports when every area has a count, and estimates when one has none', () => {
  const real = text(render('sf', a => { a.hourCounts = hours(a); })('night'));
  assert.doesNotMatch(real, /≈|\(est\.\)|estimate/);
  assert.match(real, /About 50% of San Francisco's reported incidents with a recorded time happen between 6pm and 6am, and 25% fall/);
  assert.match(real, /Counts, not per resident\. Reports with no recorded time are left out: under 1% here/);
  assert.doesNotMatch(real, /Every incident reported to the SFPD carries/, 'some have no time');
  const one = text(render('sf', a => { if (a.slug !== 'mission') a.hourCounts = hours(a); else delete a.hourCounts; })('night'));
  assert.match(one, /6pm–6am \(est\.\)/); assert.match(one, /≈/);
});
test('hour counts that don’t add up, or come without real times, are not used', () => {
  const a = { totalIncidents: 10, timeOfDay: [1, 0, 0, 0, 0, 0], timeOfDayIsRealData: true, hourCounts: { day: 5, evening: 2, overnight: 2, untimed: 1 } };
  assert.deepEqual(hourCounts(a), { night: 4, overnight: 2, untimed: 1, timed: 9 });
  for (const bad of [{ timeOfDayIsRealData: false }, { totalIncidents: 11 }, { hourCounts: undefined }, { hourCounts: { ...a.hourCounts, untimed: null } }]) assert.equal(hourCounts({ ...a, ...bad }), null);
});
test('compare shows what each area’s own page shows', () => {
  const site = join(TOOLS, '..');
  for (const f of readdirSync(join(site, 'compare', 'data'))) {
    const city = f.replace('.json', ''), { areas } = JSON.parse(readFileSync(join(site, 'compare', 'data', f), 'utf8'));
    assert.equal(new Set(areas.map(a => a[1])).size, areas.length, `${city}: two areas read the same`);
    for (const [slug, , index, , count] of areas) {
      const html = readFileSync(join(site, 'safety', city, slug, 'index.html'), 'utf8');
      assert.match(html, new RegExp(`>${index}<small>/100`), `${city}/${slug}`);
      assert.ok(html.includes(`${count.toLocaleString('en-US')} `), `${city}/${slug}`);
    }
  }
});
test('month by month: the page’s own month is its own total, a missing month is a gap, never a zero', () => {
  const months = {}, gaz = JSON.parse(readFileSync(join(TOOLS, 'gazetteer', 'cardiff.json'), 'utf8')).areas;
  const n = Object.fromEntries(['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-06', '2026-07', '2026-08', '2026-09'].map((m, i) => [m, 100 + i]));
  let own;
  for (const a of gaz) months[a.slug] = { at: [a.lat, a.lng], n };
  months.cathays = { at: [1, 2], n };                                                                   // counted at an older centre
  months.adamsdown = { ...months.adamsdown, n: Object.fromEntries(Object.entries(n).slice(5)) };        // too few months
  const page = render('cardiff', a => { a.crimeDate = '2026-09'; if (a.slug === 'canton') own = a.totalIncidents; }, months), html = page('canton');
  const rows = [...html.matchAll(/<tr><td>([A-Z][a-z]+ \d{4})<\/td><td class="n">([^<]*)<\/td><\/tr>/g)].map(m => [m[1], m[2]]);
  assert.equal(rows.length, 12);
  assert.deepEqual([rows[0], rows[7], rows[11]], [['October 2025', '100'], ['May 2026', 'no full figures'], ['September 2026', own.toLocaleString('en-US')]]);
  assert.equal((html.match(/<rect [^>]*rx="2"/g) || []).length, 11);
  assert.match(text(html), /A gap is a month with no full figures, not a month without reports/);
  for (const p of ['cathays', 'adamsdown']) assert.doesNotMatch(page(p), /Month by month/, p);
});
test('month by month: no figure is printed over a bar', () => {
  const site = join(TOOLS, '..', 'safety'), over = [];
  let seen = 0;
  for (const c of ['london', 'liverpool', 'bristol', 'cardiff', 'leeds', 'birmingham']) for (const s of readdirSync(join(site, c), { withFileTypes: true }).filter(d => existsSync(join(site, c, d.name, 'index.html')))) {
    const svg = /<div class="tod by-month">([^]*?)<\/div>/.exec(readFileSync(join(site, c, s.name, 'index.html'), 'utf8'))?.[1];
    if (!svg) continue;
    seen++;
    const bars = [...svg.matchAll(/<rect x="(\d+)" y="([\d.]+)"/g)].map(m => [+m[1], +m[2]]);
    for (const [, x, y, anchor, n] of svg.matchAll(/<text x="(\d+)" y="([\d.]+)" text-anchor="(start|end)"[^>]*>([\d,]+)</g)) {
      const from = anchor === 'end' ? x - n.length * 7.8 : +x, to = from + n.length * 7.8;
      if (bars.some(([bx, top]) => bx < to && bx + 19 > from && top < +y)) over.push(`${c}/${s.name}`);
    }
  }
  assert.ok(seen > 400); assert.deepEqual(over, []);
});
