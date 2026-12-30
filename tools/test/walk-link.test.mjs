// node --test tools/test/*.test.mjs
// /w/: a walk opened from a link. What it reads, that it asks nobody anything
// before "Show this walk", and that it draws a walk exactly as the planner does.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWalkLink } from '../../w/link.js';
import { browser, sleep } from '../dev/chrome.mjs';
import { answerFor, placeOf, startOf } from '../dev/mock-walk-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
// The map token's line is compared as a hash, so no failure can print it.
const TOKEN = /^const MB_TOKEN =.*$/m, sha = s => createHash('sha256').update(s).digest('hex');
const RAW = { w: read('w/index.html'), planner: read('walk-preview/index.html') };
const PAGE = RAW.w.replace(TOKEN, ''), PLANNER = RAW.planner.replace(TOKEN, '');
const cut = (s, from, to) => { const i = s.indexOf(from), j = s.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return s.slice(i, j).trim(); };
const LINK = '#v=1&from=41.881,-87.633&to=41.890,-87.624';

// ── the link ──
test('a version 1 link: both ends at 3 decimals, in any order after v=1, unknown keys ignored', () => {
  const ends = { from: { lat: 41.881, lng: -87.633, name: '' }, to: { lat: 41.89, lng: -87.624, name: '' } };
  assert.deepEqual(parseWalkLink(LINK), ends);
  assert.deepEqual(parseWalkLink('#v=1&src=link&x=1&to=41.89,-87.624&from=41.8811,-87.6329'), ends);
  assert.deepEqual(parseWalkLink('#v=1&from=41.881%2C-87.633&to=41.890%2c-87.624&src=web'), ends);
});
test('anything else is not a link: another version, one end, a point that is not one', () => {
  for (const h of ['', '#', '#v=2&from=41.881,-87.633&to=41.890,-87.624', '#from=41.881,-87.633&to=41.890,-87.624&v=1', '#v=1', '#v=1&from=41.881,-87.633',
    '#v=1&from=91,0&to=41.89,-87.624', '#v=1&from=41.881,-181&to=41.89,-87.624', '#v=1&from=abc&to=41.89,-87.624', '#v=1&from=1e1,2&to=41.89,-87.624', '#v=1&from=41.881 -87.633&to=41.89,-87.624'])
    assert.equal(parseWalkLink(h), null, h);
});
test('names: at most 80 characters, and none that could hide or reorder the words round them', () => {
  const fn = s => parseWalkLink(`${LINK}&fn=${s}`).from.name;
  assert.equal(fn('Union%20Station'), 'Union Station');
  assert.equal(fn('%F0%9F%9A%89'.repeat(80)), '\u{1F689}'.repeat(80));
  assert.equal(fn('a'.repeat(81)), '');
  assert.equal(fn('%E0%A4%A'), '');
  assert.equal(fn('a%E2%80%AEb'), '', 'right-to-left override');
  assert.equal(fn('a%0Ab'), '');
  assert.equal(fn('%3Cimg%20src%3Dx%3E'), '<img src=x>', 'markup is text, and the page writes it as text');
});

// ── the page ──
test('out of search, one title for every link, no counter, nothing kept, no script from elsewhere', () => {
  assert.match(PAGE, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(PAGE.replace(/<!--.*?-->/gs, ''), /analytics|cloudflareinsights|document\.cookie|localStorage|sessionStorage|document\.title/);
  for (const [, src] of PAGE.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.match(src, /^\/assets\//);
  assert.doesNotMatch(read('sitemap.xml') + read('robots.txt'), /\/w\//);
  assert.match(PAGE, /ct=web-walk&mt=8">Get the app/);
});
test('until 1.5 is out it never offers to open the app, not even in the banner', () => {
  assert.doesNotMatch(PAGE, /open in saferoute|open\.safe-route\.app|app-argument|saferoute:\/\//i);
  assert.match(PAGE, /<meta name="apple-itunes-app" content="app-id=6768244297">/);
});
test('it says what the link and the press give away, and that the route may differ', () => {
  assert.match(PAGE, /The route may differ/);
  // Anyone can write a link, so the page can't promise that a private place in it is hidden.
  assert.match(PAGE, /An end may have been moved, to hide a private place like a home\./);
  assert.doesNotMatch(cut(PAGE, '<div id="ask"', '</div>'), /\bgrid\b|shown only to/);
  assert.match(PAGE, /sends both ends, to about 100 m, to SafeRoute\. We ask Mapbox for the walk and, in some places, the police or city data source for reports around it\. Map images come from Mapbox\./);
});
test('the walk is drawn as on the planner: the same code, rules, map and token', () => {
  for (const [from, to] of [['function paintDetail() {', 'function showWalks(a) {'], ['const streets = L.tileLayer(', 'new Logo().addTo(map);'], ["let choice = 'now';", '// ── results ──']])
    assert.equal(cut(PAGE, from, to), cut(PLANNER, from, to), from);
  assert.equal(sha(RAW.w.match(TOKEN)[0]), sha(RAW.planner.match(TOKEN)[0]));
  const rules = cut(PAGE, ':root{--maxw', '/* Only on this page.').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('.go:focus-visible'));
  const have = new Set(PLANNER.split('\n').map(l => l.trim()));
  assert.deepEqual(rules.filter(l => !have.has(l)), []);
});
test('each script is asked for by its own hash', () => {
  for (const f of ['assets/places.js', 'walk-preview/walk.js', 'w/link.js'])
    assert.ok(PAGE.includes(`${f.split('/').pop()}?v=${sha(readFileSync(join(ROOT, f))).slice(0, 8)}`), `${f}: run node tools/dev/stamp.mjs`);
});

// ── in Chrome ──
const b = await browser();
const opts = { skip: b ? false : 'no Chrome here' };
after(() => b?.close());
const link = (id, more = '') => { const f = startOf(id), t = placeOf(id), at = p => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`; return `/w/#v=1&from=${at(f)}&to=${at(t)}${more}&src=link`; };
const api = id => u => { const a = answerFor(id, startOf(id), placeOf(id)); return u.pathname === '/public/walk' ? { status: a.http, body: JSON.parse(a.raw) } : null; };

for (const [size, w, h] of [['phone', 393, 852], ['small phone', 320, 568], ['desktop', 1440, 900]]) {
  test(`${size}: nothing leaves before “Show this walk”; then one request, and the walk`, opts, async () => {
    const p = await b.page(link('us', '&fn=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&tn=Union%20Station'), { w, h, api: api('us') });
    try {
      await sleep(600);
      assert.deepEqual(p.requests, []); assert.deepEqual(p.tiles, []);
      assert.equal(await p.ev('location.href.includes("#")'), false, 'the walk is out of the address');
      assert.equal(await p.ev(`document.querySelectorAll('#ends img').length`), 0);
      assert.equal(await p.ev(`document.getElementById('ends').textContent`), 'From: <img src=x onerror=alert(1)>To: Union Station');
      assert.equal(await p.ev(`!!document.querySelector('.leaflet-container')`), false, 'no map yet');
      assert.ok(await p.ev(`document.getElementById('go').getBoundingClientRect().bottom`) <= h, 'the button is on the first screen');
      await p.ev(`document.getElementById('go').click()`);
      await p.until(`document.querySelector('#detail section')`);
      await sleep(600);
      assert.equal(p.requests.length, 1); assert.match(p.requests[0], /^\/public\/walk\?from=-?\d+\.\d{3},-?\d+\.\d{3}&to=-?\d+\.\d{3},-?\d+\.\d{3}&via=link$/);
      assert.ok(p.tiles.length > 0);
      assert.match(await p.ev(`document.getElementById('detail').textContent`), /Lights on record/);
      assert.ok(await p.ev(`document.querySelectorAll('#map path').length`) > 2);
      assert.ok(await p.ev('document.documentElement.scrollWidth') <= w);
      assert.deepEqual(p.errors, []);
    } finally { await p.close(); }
  });
}
test('reports without a position are said here too, under a count and under a 0', opts, async () => {
  for (const [id, says] of [['uk-no-position', '41 reports'], ['uk-no-position-zero', 'No reports']]) {
    const p = await b.page(link(id), { w: 320, h: 568, api: api(id) });
    try {
      await p.ev(`document.getElementById('go').click()`);
      await p.until(`document.querySelector('#detail section')`);
      const lines = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('#detail p.say')].map(e => e.textContent))`)), i = lines.indexOf('Some reports here have no position and aren’t counted.');
      assert.ok(i > 0 && lines[i - 1].startsWith(says), lines.join(' | '));
      assert.ok(await p.ev('document.documentElement.scrollWidth') <= 320);
      assert.deepEqual(p.errors, []);
    } finally { await p.close(); }
  }
});
test('a bad or newer link says so and leads to the planner; a reload asks for the link again', opts, async () => {
  for (const [path, says] of [['/w/#v=2&from=1,1&to=2,2', 'This walk link is incomplete.'], ['/w/#v=1&from=1,1', 'This walk link is incomplete.'], ['/w/', 'Open the link again to see the walk.']]) {
    const p = await b.page(path, { w: 393, h: 852 });
    try {
      assert.equal(await p.ev(`document.getElementById('msg').textContent`), says, path);
      assert.equal(await p.ev(`document.getElementById('ask').offsetParent === null`), true);
      assert.equal(await p.ev(`document.querySelector('#other a').getAttribute('href')`), '/walk-preview/');
      assert.deepEqual([...p.requests, ...p.tiles, ...p.errors], []);
    } finally { await p.close(); }
  }
});
test('a link that names one end shows that name', opts, async () => {
  for (const [more, says] of [['&fn=Union%20Station', 'From: Union Station'], ['&tn=Union%20Station', 'To: Union Station'], ['', '']]) {
    const p = await b.page(link('us', more), { w: 393, h: 852 });
    try { assert.equal(await p.ev(`document.getElementById('ends').textContent`), says); } finally { await p.close(); }
  }
});
test('ends too far apart get the planner’s line; a second link in the same tab starts again', opts, async () => {
  const p = await b.page('/w/#v=1&from=41.881,-87.633&to=42.100,-87.633&src=link', { w: 393, h: 852, api: () => ({ body: { status: 'outOfRange', minMetres: 100, maxMetres: 4000 } }) });
  try {
    await p.ev(`document.getElementById('go').click()`);
    await p.until(`/miles apart in a straight line/.test(document.getElementById('msg').textContent)`);
    assert.deepEqual(p.tiles, []);
    p.api = api('london');
    await p.ev(`location.hash = ${JSON.stringify(link('london').split('#')[1])}`);
    await p.until(`document.getElementById('msg').textContent === ''`);
    assert.equal(p.requests.length, 1, 'opening it asked nobody');
    await p.ev(`document.getElementById('go').click()`);
    await p.until(`document.querySelector('#detail section')`);
    assert.equal(await p.ev(`document.querySelector('#help a').getAttribute('href')`), 'tel:999');
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
});
