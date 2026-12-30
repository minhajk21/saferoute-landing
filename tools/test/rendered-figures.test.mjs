// node --test tools/test/*.test.mjs
// Two sets of figures the stored data does not always have, so the published
// pages alone can't test them: the night page's real counts, and "Month by
// month". Rendered from a made-up copy of one city, away from the site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.match(real, /About 50% of San Francisco's reported incidents happen between 6pm and 6am, and 25% fall/);
  assert.match(real, /Counts, not per resident\. Reports with no recorded time are left out/);
  const one = text(render('sf', a => { if (a.slug !== 'mission') a.hourCounts = hours(a); })('night'));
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
