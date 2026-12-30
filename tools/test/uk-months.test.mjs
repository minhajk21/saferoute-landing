// node --test tools/test/*.test.mjs
// tools/fetch-uk-months.mjs: reports near each UK area, month by month, counted
// against a made-up data.police.uk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..');
const asks = [];
let answer = () => [];
const server = createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), ring = u.searchParams.get('poly').split(':').map(p => p.split(',').map(Number));
  const t = { s: ring[0][0], w: ring[0][1], n: ring[2][0], e: ring[2][1], month: u.searchParams.get('date') };
  asks.push(t);
  const got = answer(t);
  if (typeof got === 'number') { r.statusCode = got; return r.end(); }
  r.end(JSON.stringify(got.filter(c => c.lat >= t.s && c.lat <= t.n && c.lng >= t.w && c.lng <= t.e).map(c => ({ id: c.id, location: { latitude: String(c.lat), longitude: String(c.lng) } }))));
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
test.after(() => server.close());
process.env.UK_MONTHS_API = `http://127.0.0.1:${server.address().port}`;
process.env.UK_MONTHS_DELAY_MS = '0';
const { complete, countMonth, metres, yearTo } = await import('../fetch-uk-months.mjs');

// 400 reports in a grid over two areas 7 km apart, so the city takes two tiles.
const areas = [{ slug: 'a', lat: 51.5, lng: -2.6 }, { slug: 'b', lat: 51.5, lng: -2.5 }];
const all = Array.from({ length: 1600 }, (_, i) => ({ id: i, lat: 51.485 + (i % 40) * 0.00077, lng: -2.62 + Math.floor(i / 40) * 0.0036 }));
const truth = Object.fromEntries(areas.map(a => [a.slug, all.filter(p => metres(a, p) <= 1000).length]));

test('every report inside the circle is counted once, whatever the tiles', async () => {
  answer = () => all;
  assert.ok(truth.a > 50);
  assert.deepEqual(Object.fromEntries(await countMonth(areas, '2026-09')), truth);
  const plain = asks.length; assert.ok(plain >= 2);
  // Too many in a tile: it is asked in quarters.
  answer = t => (t.n - t.s > 0.012 ? 503 : all);
  assert.deepEqual(Object.fromEntries(await countMonth(areas, '2026-09')), truth);
  assert.ok(asks.length > plain * 3);
});
test('one tile that never comes leaves the whole month out', async () => {
  answer = t => (t.w > -2.56 ? 500 : all);
  await assert.rejects(countMonth(areas, '2026-09'), /gave no answer \(500\)/);
});
test('a month the police sent only part of, or none of, is left out', () => {
  const year = [[60, 50], [55, 45], [70, 60]];
  assert.equal(complete([40, 30], year), true);
  assert.equal(complete([30, 10], year), false);
  assert.equal(complete([0, 0], []), false);
});
test('the twelve months end with the page’s own, across a new year', () => {
  assert.deepEqual([yearTo('2026-02')[0], yearTo('2026-02')[10], yearTo('2026-02')[11], yearTo('2026-02').length], ['2025-03', '2026-01', '2026-02', 12]);
});
test('the stored months agree with the pages’ own totals', () => {
  const held = JSON.parse(readFileSync(join(TOOLS, 'data', 'uk-months.json'), 'utf8'));
  let same = 0, far = [];
  for (const [city, list] of Object.entries(held)) for (const [slug, v] of Object.entries(list)) {
    const a = JSON.parse(readFileSync(join(TOOLS, 'data-cache', city, `${slug}.json`), 'utf8')), n = v.n[a.crimeDate];
    if (n == null || v.at.join() !== [a.lat, a.lng].join()) continue;
    // The police revise a month now and then, so nearly all agree, not all.
    if (n === a.totalIncidents) same++; else far.push(`${city}/${slug} ${a.totalIncidents} ${n}`);
  }
  assert.ok(far.length <= (same + far.length) * 0.1, `${far.length} differ of ${same}: ${far.slice(0, 5)}`);
});
