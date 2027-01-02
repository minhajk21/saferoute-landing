// node --test tools/test/basemap.test.mjs
// The street map (assets/basemap.js): one file for every map, its credits, and
// no image asked for that nobody looks at. Mapbox bills each one.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../dev/chrome.mjs';
import { answerFor, placeOf, startOf } from '../dev/mock-walk-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const HUBS = readdirSync(join(ROOT, 'safety')).map(c => `safety/${c}/index.html`).filter(f => existsSync(join(ROOT, f)) && read(f).includes('id="citymap"'));
const PAGES = ['check/index.html', 'tonight/index.html', 'walk-preview/index.html', 'es/walk-preview/index.html', 'w/index.html', ...HUBS];

test('every map page uses the one file, by its own hash, and holds no map address or token of its own', () => {
  const src = read('assets/basemap.js'), v = createHash('sha256').update(src).digest('hex').slice(0, 8);
  assert.ok(HUBS.length >= 26);
  for (const f of PAGES) {
    const html = read(f);
    assert.ok(html.includes(`<script src="/assets/basemap.js?v=${v}"></script>`), `${f}: run node tools/dev/stamp.mjs (hubs: node tools/render-pages.mjs)`);
    // ok(), not match(): a failure must not print the page's text.
    assert.ok(!/api\.mapbox\.com|MB_TOKEN|L\.tileLayer\(/.test(html), `${f} draws a map of its own`);
  }
  for (const s of ['https://www.mapbox.com/about/maps', 'https://www.openstreetmap.org/copyright', 'https://apps.mapbox.com/feedback/', 'mapbox-logo']) assert.ok(src.includes(s), s);
});

const b = await browser();
const opts = { skip: b ? false : 'no Chrome here' };
after(() => b?.close());
const visit = async (path, o, f) => { const p = await b.page(path, { settle: 1000, ...o }); try { await f(p); assert.deepEqual(p.errors, []); } finally { await p.close(); } };
const PHONE = { w: 393, h: 852 }, DESK = { w: 1440, h: 900 };

test('a city page asks for no map until the map is on screen; its credits are there already', opts, () => visit('/safety/boston/', PHONE, async p => {
  assert.equal(p.tiles.length, 0);
  assert.equal(await p.ev(`document.querySelectorAll('#citymap .mapbox-logo').length`), 1);
  assert.match(await p.ev(`document.querySelector('#citymap .leaflet-control-attribution').textContent`), /© Mapbox © OpenStreetMap · Improve this map/);
  await p.ev(`document.getElementById('citymap').scrollIntoView()`);
  await p.until(`document.querySelectorAll('#citymap img.leaflet-tile-loaded').length > 0`);
}));

test('zooming through five levels asks for the last one only, and the old images stay meanwhile', opts, () => visit('/check/?lat=42.36&lng=-71.06', DESK, async p => {
  const before = p.tiles.length;
  assert.ok(before > 0);
  for (let i = 0; i < 5; i++) { await p.ev('map.zoomOut(); 0'); await sleep(300); assert.ok(await p.ev(`document.querySelectorAll('.leaflet-tile-pane img').length`) > 0); }
  await sleep(900);
  const asked = p.tiles.slice(before), zooms = new Set(asked.map(t => t.split('/')[7]));
  const last = String(await p.ev('map.getZoom()') - 1);
  assert.ok(zooms.has(last)); assert.ok(zooms.size <= 2, `asked for zooms ${[...zooms]}`);
  // A pan is answered at once.
  const n = p.tiles.length;
  await p.ev('map.panBy([1100, 0], { animate: false }); 0'); await sleep(60);
  assert.ok(p.tiles.length > n);
}));

test('a view the page is about to leave is not drawn', opts, async () => {
  await visit('/check/?schools', DESK, async p => {
    await sleep(1500);
    assert.ok(p.tiles.length > 0);
    assert.deepEqual(p.tiles.filter(t => +t.split('/')[7] < 8), [], 'the whole country was fetched first');
  });
  // Nothing found for what was handed over: the opening view is drawn after all.
  await visit('/check/#q=zzzz', PHONE, async p => { await p.until(`document.querySelectorAll('.leaflet-tile-pane img').length > 0`, 4000); });
});

test('a failed image is still said', opts, () => visit('/walk-preview/', { ...PHONE, tiles: 'fail' }, p => p.until(`!document.getElementById('tiles').hidden && document.getElementById('tiles').textContent`)));

test('if this file does not arrive, each page runs on without streets and says so where it has a line for it', opts, async () => {
  const gone = { ...PHONE, missing: '/assets/basemap.js' };
  for (const at of ['/check/', '/check/?prices', '/check/?schools']) await visit(at, gone, async p => {
    assert.match(await p.ev(`document.querySelector('.mapstatus').textContent`), /Some of the street map didn’t load\./, at);
    assert.equal(await p.ev('typeof map.getZoom()'), 'number');
    assert.deepEqual(p.tiles, []);
  });
  for (const [at, says] of [['/walk-preview/', 'Some of the street map didn’t load.'], ['/es/walk-preview/', 'Parte del mapa no se cargó.']]) await visit(at, gone, async p => {
    assert.equal(await p.ev(`!document.getElementById('tiles').hidden && document.getElementById('tiles').textContent`), says);
    assert.ok(await p.ev(`document.querySelectorAll('#opts input').length`) > 0, 'the script ran to its end');
  });
  // A walk from a link is still drawn.
  const from = startOf('us'), to = placeOf('us'), ll = e => `${e.lat.toFixed(3)},${e.lng.toFixed(3)}`, a = answerFor('us', from, to);
  await visit(`/w/#v=1&from=${ll(from)}&to=${ll(to)}`, { ...gone, api: u => (u.pathname === '/public/walk' ? { status: a.http, body: JSON.parse(a.raw) } : null) }, async p => {
    await p.ev(`document.getElementById('go').click()`);
    await p.until(`document.querySelector('#detail section')`);
    assert.ok(await p.ev(`document.querySelectorAll('#map path').length`) > 2);
    assert.equal(await p.ev(`!document.getElementById('tiles').hidden && document.getElementById('tiles').textContent`), 'Some of the street map didn’t load.');
  });
  await visit('/safety/boston/', gone, async p => assert.ok(await p.ev(`document.querySelectorAll('#citymap path').length`) > 5, 'the areas are still drawn'));
  const calls = { supported: true, available: true, count: 1, windowHours: 24, freshestMinutesAgo: 20, incidents: [{ lat: 47.61, lng: -122.33, minutesAgo: 20, type: 'Test', cat: 'other' }] };
  await visit('/tonight/', { ...gone, api: u => (u.pathname === '/public/recent' ? { body: calls } : null) }, p => p.until(`document.querySelectorAll('#m-map path').length > 0`));
});

test('no map zooms in past its images, from the start', opts, async () => {
  // ?schools holds its first image back; the limit does not wait for it.
  await visit('/check/?schools', { ...PHONE, settle: 200 }, async p => assert.equal(await p.ev('map.getMaxZoom()'), 19));
});

test('images only: no Mapbox GL JS on a map page or in the shared file', () => {
  // GL JS stores an identifier and sends usage events to Mapbox.
  for (const f of ['assets/basemap.js', ...PAGES]) assert.ok(!/mapbox-gl|mapboxgl|basemap-gl|events\.mapbox/.test(read(f)), f);
});
