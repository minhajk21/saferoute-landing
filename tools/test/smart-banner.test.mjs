// node --test tools/test/*.test.mjs
// The Smart App Banner's content (tools/smart-banner.mjs) and the built pages
// that carry it. From 1.4.4 the app reads
//   saferoute://check?lat=<lat>&lng=<lng>&name=<name>&src=banner
// from the banner's app-argument; an area page passes it for its own area, and
// every other page (the city, district and night hubs included) the bare
// app-id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bannerContent, BANNER_NAME_MAX } from '../smart-banner.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ID = '6768244297';
// The content attribute as Safari reads it: comma-separated key=value pairs.
const parse = content => Object.fromEntries(content.split(',').map(s => s.trim())
  .map(s => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]));
const arg = place => new URL(parse(bannerContent(ID, place))['app-argument']);

test('format: app-id, then the app-argument URL the app reads', () => {
  assert.equal(bannerContent(ID, { lat: 40.77349, lng: -73.95651, name: 'Upper East Side' }),
    `app-id=${ID}, app-argument=saferoute://check?lat=40.7735&lng=-73.9565&name=Upper%20East%20Side&src=banner`);
  const u = arg({ lat: 40.7735, lng: -73.9565, name: 'Upper East Side' });
  assert.equal(u.protocol, 'saferoute:');
  assert.equal(u.host, 'check');
  assert.deepEqual([...u.searchParams.keys()], ['lat', 'lng', 'name', 'src']);
  assert.equal(u.searchParams.get('src'), 'banner');
});

test('coordinates: at most 4 dp, no trailing zeros, no negative zero', () => {
  const at = (lat, lng) => { const u = arg({ lat, lng, name: 'X' }); return [u.searchParams.get('lat'), u.searchParams.get('lng')]; };
  assert.deepEqual(at(51.5, -0.12), ['51.5', '-0.12']);
  assert.deepEqual(at(40.123456, -73.987654), ['40.1235', '-73.9877']);
  assert.deepEqual(at(0.00004, -0.00004), ['0', '0']);
});

test('name: percent-encoded to the unreserved set, so no comma or quote survives', () => {
  const name = `Prince's Bay, Staten Island (North) & #1/2: Tremé *!`;
  const content = bannerContent(ID, { lat: 40.5, lng: -74.2, name });
  const raw = /[?&]name=([^&]*)/.exec(content)[1];
  assert.match(raw, /^[A-Za-z0-9\-._~%]+$/);
  // One comma only, the one between the two parameters.
  assert.equal(content.split(',').length, 2);
  assert.equal(arg({ lat: 40.5, lng: -74.2, name }).searchParams.get('name'), name);
  assert.equal(arg({ lat: 40.5, lng: -74.2, name: 'Washington, D.C.' }).searchParams.get('name'), 'Washington, D.C.');
});

test(`name: whitespace collapsed, cut to ${BANNER_NAME_MAX} characters`, () => {
  assert.equal(arg({ lat: 1, lng: 1, name: '  Lake   Terrace \n & Oaks ' }).searchParams.get('name'), 'Lake Terrace & Oaks');
  assert.equal(arg({ lat: 1, lng: 1, name: 'a'.repeat(120) }).searchParams.get('name'), 'a'.repeat(BANNER_NAME_MAX));
  // Characters, not UTF-16 units: an astral character counts once and is never split.
  const astral = '🏙'.repeat(90);
  assert.equal([...arg({ lat: 1, lng: 1, name: astral }).searchParams.get('name')].length, BANNER_NAME_MAX);
});

test('no usable place: the bare app-id, never half a URL', () => {
  for (const place of [null, undefined, {}, { lat: NaN, lng: 1, name: 'X' }, { lat: 1, lng: null, name: 'X' },
    { lat: '40.7', lng: '-73.9', name: 'X' }, { lat: 91, lng: 1, name: 'X' }, { lat: 1, lng: -181, name: 'X' },
    { lat: 1, lng: 1, name: '' }, { lat: 1, lng: 1, name: '   ' }, { lat: 1, lng: 1 }]) {
    assert.equal(bannerContent(ID, place), `app-id=${ID}`, JSON.stringify(place));
  }
});

// The built pages against the committed data cache. Run after render-pages.mjs.
const unescapeAttr = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function builtPages() {
  const out = [];
  const walk = d => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === 'index.html') out.push(p.slice(ROOT.length + 1));
    }
  };
  walk(join(ROOT, 'safety'));
  return out;
}
const bannerOf = rel => {
  const metas = [...readFileSync(join(ROOT, rel), 'utf8').matchAll(/<meta name="apple-itunes-app" content="([^"]*)">/g)];
  assert.equal(metas.length, 1, `${rel}: ${metas.length} banner tags`);
  return unescapeAttr(metas[0][1]);
};

test('pages: every area page opens the app on its area; the hubs and the rest carry the bare app-id', () => {
  const idx = JSON.parse(readFileSync(join(ROOT, 'safety', 'search-index.json'), 'utf8'));
  const centres = new Set(idx.map(a => `${a.la},${a.lo}`));
  const kinds = { area: 0, city: 0, district: 0, night: 0 };
  for (const rel of builtPages()) {
    const content = bannerOf(rel);
    if (rel === 'safety/index.html') { assert.equal(content, `app-id=${ID}`, rel); continue; }
    const kind = /\/night\/index\.html$/.test(rel) ? 'night' : /\/district\//.test(rel) ? 'district'
      : /^safety\/[^/]+\/index\.html$/.test(rel) ? 'city' : 'area';
    kinds[kind]++;
    // A hub is about a whole city or district: no one point's 1 km score
    // stands for it, so its banner names none.
    // Nor for an area without a score: there is nothing to open the app on.
    if (kind !== 'area' || /<title>[^<]*: No Safety Score — /.test(readFileSync(join(ROOT, rel), 'utf8'))) { assert.equal(content, `app-id=${ID}`, rel); continue; }
    const kv = parse(content);
    assert.equal(kv['app-id'], ID, rel);
    const u = new URL(kv['app-argument']);
    assert.equal(`${u.protocol}//${u.host}`, 'saferoute://check', rel);
    assert.deepEqual([...u.searchParams.keys()], ['lat', 'lng', 'name', 'src'], rel);
    assert.equal(u.searchParams.get('src'), 'banner', rel);
    for (const k of ['lat', 'lng']) assert.match(u.searchParams.get(k), /^-?\d+(\.\d{1,4})?$/, `${rel} ${k}`);
    // Always a point the site scores: a published area's centre.
    assert.ok(centres.has(`${+u.searchParams.get('lat')},${+u.searchParams.get('lng')}`), `${rel}: not an area centre`);
    const name = u.searchParams.get('name');
    assert.ok(name && [...name].length <= BANNER_NAME_MAX, rel);
    // The place the page's own heading asks about.
    const h1 = unescapeAttr((readFileSync(join(ROOT, rel), 'utf8').match(/<h1>([\s\S]*?)<\/h1>/) || [])[1].replace(/<wbr>/g, ''));
    assert.equal(h1, `Is ${name} safe?`, rel);
  }
  assert.ok(kinds.area > 2000 && kinds.city >= 20 && kinds.district > 0 && kinds.night > 0, JSON.stringify(kinds));
  // The hand-written pages keep the bare app-id.
  for (const rel of ['index.html', 'check/index.html', 'tonight/index.html', 'transparency/index.html']) {
    if (existsSync(join(ROOT, rel))) assert.equal(bannerOf(rel), `app-id=${ID}`, rel);
  }
});
