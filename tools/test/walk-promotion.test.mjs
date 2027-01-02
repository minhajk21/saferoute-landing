// node --test tools/test/*.test.mjs
// Where the site points people to /walk-preview/ (tools/walk-promotion.mjs):
// the table the owner approved, the line and box on the /safety/ pages, and the
// button on a /check/ report, which runs from the page's own code below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROMOTED_REGIONS, PROMOTED_BOROUGHS, SLUG_TO_REGION, areaLine, areaPromoted, cityPromoted, hubBox, plannerHref } from '../walk-promotion.mjs';
import { parseHandover } from '../../walk-preview/walk.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const CHECK = read('check/index.html');
const RENDER = read('tools/render-pages.mjs');
const gaz = city => JSON.parse(read(`tools/gazetteer/${city}.json`)).areas;
const CITIES = Object.keys(SLUG_TO_REGION);
const APP = '<a class="cta" href="https://apps.apple.com/app/apple-store/id6768244297?pt=128877797&ct=web-check-result&mt=8">Plan a walk in the app</a>';

// ── /check/'s own code, cut out of the page ──
const cut = (from, to) => {
  const a = CHECK.indexOf(from), b = CHECK.indexOf(to, a);
  assert.ok(a > 0 && b > a, `${from} … ${to} not found in check/index.html`);
  return CHECK.slice(a, b);
};
const BLOCK = cut('// ── BEGIN walkPreview', '// ── END walkPreview');
const page = new Function(`let prIndex, prFields, prSrcIds, prGrid, prIndexText, prIndexAt;
  ${cut('function tileGrid(', '// Which leaves does the current view')}
  ${cut('function prUseIndex(', 'function loadPrIndex(')}
  ${cut('function prRing(', '// A leaf\'s areas')}
  ${cut('function prContains(', '// The area at a point')}
  ${BLOCK}
  return { WALK_REGIONS, WALK_BOROUGHS, WALK_BUTTON, UNKNOWN_SRC, walkHref, inWalkBorough,
    useIndex: prUseIndex, leaf: (la, ln) => leafFor(prGrid, la, ln), areas: t => t.a.map(r => prArea(r, t.c)) };`)();

test('the table: the 19 regions whose incident times are counted, and 8 London boroughs', () => {
  assert.deepEqual([...PROMOTED_REGIONS].sort(), ['baltimore', 'boston', 'chicago', 'cleveland', 'dallas', 'dc', 'denver', 'detroit', 'fortworth',
    'kansascity', 'la', 'memphis', 'mexicocity', 'nashville', 'nyc', 'philly', 'seattle', 'sf', 'toronto']);
  assert.deepEqual([...PROMOTED_BOROUGHS].sort(), ['Camden', 'City of London', 'Hackney', 'Islington', 'Kensington and Chelsea', 'Newham', 'Tower Hamlets', 'Westminster']);
});
test('/check/ carries the same table', () => {
  assert.deepEqual(page.WALK_REGIONS, PROMOTED_REGIONS);
  assert.deepEqual(page.WALK_BOROUGHS, PROMOTED_BOROUGHS);
});
test('by page slug, not region id: 15 cities, and 115 London wards in 7 of the boroughs', () => {
  assert.deepEqual(CITIES.filter(cityPromoted).sort(), ['baltimore', 'boston', 'chicago', 'cleveland', 'dallas', 'dc', 'denver', 'detroit',
    'kansascity', 'la', 'new-york', 'philly', 'seattle', 'sf', 'toronto']);
  const wards = gaz('london').filter(a => areaPromoted('london', a.borough));
  assert.equal(wards.length, 115);
  assert.equal(new Set(wards.map(a => a.borough)).size, 7);
  // A borough's name only counts in London.
  assert.equal(areaPromoted('birmingham', 'Westminster'), false);
  assert.equal(areaPromoted('nowhere', 'Camden'), false);
  for (const c of readdirSync(join(ROOT, 'safety'), { withFileTypes: true })) {
    if (c.isDirectory() && c.name !== 'assets') assert.ok(SLUG_TO_REGION[c.name], `${c.name} has pages but no region id`);
  }
});

// ── the /safety/ pages ──
test('an area line only where the table says, opening the planner on that area’s own centre', () => {
  for (const city of CITIES) for (const a of gaz(city)) {
    const html = areaLine(city, a);
    if (!areaPromoted(city, a.borough)) { assert.equal(html, '', `${city}/${a.slug}`); continue; }
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1].replace('&amp;', '&'));
    assert.equal(hrefs.length, 1);
    assert.match(hrefs[0], /^\/walk-preview\/#from=-?\d+\.\d{3},-?\d+\.\d{3}&src=centre$/, `${city}/${a.slug}`);
    const end = parseHandover(hrefs[0].slice(hrefs[0].indexOf('#')));
    assert.ok(end && Math.abs(end.lat - a.lat) < 0.00051 && Math.abs(end.lng - a.lng) < 0.00051, `${city}/${a.slug}`);
  }
});
test('a hub box only on promoted cities, with no point in it, and never a search box', () => {
  for (const city of CITIES) {
    const html = hubBox(city, 'X');
    if (!cityPromoted(city)) { assert.equal(html, '', city); continue; }
    assert.deepEqual([...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]), ['/walk-preview/']);
    assert.doesNotMatch(html, /<(input|form|script)/);
  }
});
test('the words promise only what the place has, and call nothing safe', () => {
  const all = CITIES.flatMap(c => [hubBox(c, 'X'), ...gaz(c).slice(0, 60).map(a => areaLine(c, a))]).filter(Boolean);
  for (const h of all) assert.doesNotMatch(h, /\bsaf(e|er|est|ely|ety)\b|well.lit|best|quiet|%|—/i);
  const london = areaLine('london', gaz('london').find(a => a.borough === 'Camden'));
  assert.match(london, /UK police don’t publish incident times, so there is no late-night count\./);
  assert.doesNotMatch(london, /how many/);
  for (const c of CITIES.filter(cityPromoted)) assert.match(hubBox(c, 'X'), /evening and late at night.*Many streets have no lighting record\./, c);
  // Philadelphia's times are when police were sent.
  assert.match(hubBox('philly', 'X'), /had police dispatched/);
  assert.doesNotMatch(hubBox('philly', 'X'), /recorded in the evening/);
  assert.match(hubBox('toronto', 'X'), /major-crime reports/);
});
const menuless = html => html.replaceAll('<a href="/walk-preview/">Walk</a>', '').replaceAll('<li><a href="/walk-preview/">Preview a walk</a></li>', '');
test('the renderer uses the line once and the box twice (city hub, night hub)', () => {
  assert.equal(RENDER.split('${areaLine(citySlug, a)}').length - 1, 1);
  assert.equal(RENDER.split('${hubBox(citySlug, cfg.name)}').length - 1, 2);
  // Apart from the shared menu and footer, which every page has.
  assert.doesNotMatch(menuless(RENDER.replace(/^\s*(\/\/.*|\.\.\.hand\(.*)$/gm, '')), /walk-preview/, 'no other way onto a page');
});
// The committed pages gain the line on the first render after this file landed,
// all at once. Before that none has it; after it, exactly the promoted ones do.
test('built pages: nothing outside the table, and all of it or none of it', () => {
  const want = [], got = [];
  for (const city of CITIES) {
    const dir = join(ROOT, 'safety', city);
    if (!existsSync(dir)) continue;
    const borough = new Map(gaz(city).map(a => [a.slug, a.borough]));
    const look = (rel, promoted) => {
      if (!existsSync(join(ROOT, rel)) || /<title>[^<]*: No Safety Score — /.test(read(rel))) return;
      const n = menuless(read(rel)).split('/walk-preview/').length - 1;
      if (promoted) want.push(rel); else assert.equal(n, 0, `${rel} is outside the table`);
      if (n) { assert.equal(n, 1, rel); got.push(rel); }
    };
    look(`safety/${city}/index.html`, cityPromoted(city));
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      if (d.name === 'district') for (const x of readdirSync(join(dir, 'district'))) look(`safety/${city}/district/${x}/index.html`, false);
      else look(`safety/${city}/${d.name}/index.html`, d.name === 'night' ? cityPromoted(city) : borough.has(d.name) && areaPromoted(city, borough.get(d.name)));
    }
  }
  assert.ok(want.length > 1500);
  if (got.length) assert.deepEqual(got, want, 'only some of the promoted pages were rendered');
});
test('night hubs: the closing card says "at night" once', () => {
  assert.match(RENDER, /const cta = \(name\) => `<div class="cta">\n<h2>Walking in \$\{esc\(name\)\} at night\?<\/h2>/);
  for (const m of RENDER.matchAll(/\$\{cta\(([^)]*)\)\}/g)) assert.doesNotMatch(m[1], /night/, m[0]);
  for (const c of CITIES) {
    const f = `safety/${c}/night/index.html`;
    if (existsSync(join(ROOT, f))) assert.doesNotMatch(read(f), /at night at night/i, f);
  }
});
test('the hubs’ own search boxes still ask nobody', () => {
  const script = RENDER.slice(RENDER.indexOf('const IDX=${JSON'), RENDER.indexOf('// ── the city map ──'));
  assert.ok(script.length > 500);
  assert.match(script, /IDX\.filter\(/);
  for (const s of [script, read('safety/chicago/index.html'), read('safety/london/index.html')]) {
    assert.doesNotMatch(s, /fetch\(|XMLHttpRequest|sendBeacon|new WebSocket|EventSource/);
  }
});

test('the area line reads as one sentence', () => {
  assert.match(areaLine('chicago', gaz('chicago')[0]), /<\/a> Pick a destination to see how many reports near the walk are recorded/);
});

// ── /check/ ──
test('the button’s link: fragment only, 3 decimals, and the planner reads it', () => {
  for (const src of ['location', 'search', 'centre']) {
    const h = page.walkHref({ lat: 51.539, lng: -0.1426, src });
    assert.equal(h, `/walk-preview/#from=51.539,-0.143&src=${src}`);
    assert.equal(h, plannerHref(51.539, -0.1426, src));
    assert.equal(parseHandover(h.slice(h.indexOf('#'))).src, src);
  }
  assert.equal(page.walkHref({ lat: 51.5, lng: -0.0004, src: 'search' }), '/walk-preview/#from=51.500,0.000&src=search');
  for (const s of [CHECK, RENDER, read('tools/walk-promotion.mjs')]) assert.doesNotMatch(s, /walk-preview\/\?/);
});
test('each way a report gets on screen has an honest src', () => {
  assert.equal(page.UNKNOWN_SRC, 'search');
  // Every caller of lookup(), and no other: a new one has to be added here.
  const calls = [...CHECK.matchAll(/^.*\blookup\((?!\)|lat, lng, name, address, opts).*$/gm)].map(m => m[0].trim()).filter(l => !l.startsWith('//') && !/^\/?\*|^<!--/.test(l));
  const has = (re, what) => { const i = calls.findIndex(l => re.test(l)); assert.ok(i >= 0, `${what}: ${calls.join('\n')}`); calls.splice(i, 1); };
  has(/'Your location', '', \{ src:'location' \}/, 'the location button');
  has(/lookup\(r\.lat, r\.lng, r\.name, r\.address, \{ src:'search', \.\.\.opts \}\)/, 'a search result, and #q= and ?q=');
  has(/\$\{city\}, \$\{country\}`, \{ src:'centre' \}\)/, 'a coverage city');
  has(/lookup\(at\[0\], at\[1\], name, address, \{ src:from\.src \}\)/, 'Try again keeps the first src');
  has(/p\.get\('name'\)\|\|'Location', '', \{boot:true\}\)/, 'an address with a point in it says none');
  assert.deepEqual(calls.filter(l => /lookup\([^)]/.test(l) && !/^(const|\/\/)/.test(l)), []);
  assert.match(CHECK, /pick\(\{ name: b\.dataset\.name[^\n]*\}, \{ src:'centre' \}\);/, 'an example chip');
  assert.match(CHECK, /const from = \{ lat, lng, src: opts\?\.src \|\| UNKNOWN_SRC \};/);
  assert.match(cut('async function refetchAt(', '// ── hexagon heat map'), /src: UNKNOWN_SRC \};/, 'a panned map');
});
test('the src a report was asked with is the one its button gets', () => {
  // Nothing between the caller and the button may name a src of its own.
  for (const f of ['async function lookup(', 'async function refetchAt(']) {
    const body = cut(f, '}catch');
    assert.equal(body.match(/\bsrc\s*:/g).length, 1, f);
    const drawn = [...body.matchAll(/\brender\(([^;]*)\);/g)].map(m => m[1]);
    assert.ok(drawn.length >= 1, f);
    for (const args of drawn) assert.match(args, /, from$/, `${f} render(${args})`);
  }
  assert.match(CHECK, /function render\(d, name, address, from\)\{/);
});
test('elsewhere the button is an App Store link that promises nothing, and the header’s stays everywhere', () => {
  const button = new Function('d', 'from', 'WALK_REGIONS', 'walkHref', 'WALK_BUTTON', `return \`${cut('${WALK_REGIONS.includes(d.region)', '`;\n  syncBack();')}\``);
  const at = (region, src = 'search') => button({ region }, { lat: 41.9086, lng: -87.6776, src }, page.WALK_REGIONS, page.walkHref, page.WALK_BUTTON);
  for (const r of ['longbeach', 'minneapolis', 'sandiego', 'vancouver', 'neworleans', 'charlotte', 'hartford', 'houston', 'lasvegas', 'tucson', 'uk', null, undefined]) assert.equal(at(r), APP, String(r));
  for (const r of PROMOTED_REGIONS) assert.equal(at(r, 'location'), '<a class="cta" href="/walk-preview/#from=41.909,-87.678&src=location">Preview a walk from here at night</a>', r);
  assert.equal(CHECK.split('ct=web-check&mt=8').length - 1, 1);
});
test('London: the button changes only for the report still on screen, words and link together', async () => {
  const run = async ({ region = 'uk', leaf = 'k', inside = true, load = async () => [], reqId = 7 } = {}) => {
    const a = { href: 'app', textContent: 'app' }, asked = [];
    const offer = new Function('loadPrIndex', 'leafFor', 'prGrid', 'inWalkBorough', 'prLoadTile', 'lastReqId', 'panel', 'walkHref', 'WALK_BUTTON',
      `${cut('async function offerLondonWalk(', '// The zoom that frames')} return offerLondonWalk;`)(
      async () => asked.push('index'), () => leaf, null, () => inside, async k => { asked.push(k); return load(); }, 7,
      { querySelector: () => a }, page.walkHref, page.WALK_BUTTON);
    await offer(region, { lat: 51.539, lng: -0.143, src: 'location' }, reqId);
    return { ...a, asked };
  };
  const app = { href: 'app', textContent: 'app' };
  assert.deepEqual(await run(), { href: '/walk-preview/#from=51.539,-0.143&src=location', textContent: page.WALK_BUTTON, asked: ['index', 'k'] });
  assert.deepEqual(await run({ inside: false }), { ...app, asked: ['index', 'k'] });
  assert.deepEqual(await run({ leaf: null }), { ...app, asked: ['index'] });
  assert.deepEqual(await run({ reqId: 6 }), { ...app, asked: ['index', 'k'] }, 'an older report’s answer');
  assert.deepEqual(await run({ load: async () => { throw new Error('offline'); } }), { ...app, asked: ['index', 'k'] });
  assert.deepEqual(await run({ region: 'houston' }), { ...app, asked: [] }, 'outside the UK it does not even look');
});
test('London: only points whose whole square is in one of the 8 boroughs, from the areas the report already loads', () => {
  page.useIndex(read('prices/data/index.json'));
  const tiles = new Map();
  const promoted = (lat, lng) => {
    const la = Math.round(lat * 1000) / 1000, ln = Math.round(lng * 1000) / 1000, k = page.leaf(la, ln);
    if (!k) return false;
    if (!tiles.has(k)) tiles.set(k, page.areas(JSON.parse(read(`prices/data/tiles/${k}.json`))));
    return page.inWalkBorough(tiles.get(k), la, ln);
  };
  const n = { in: 0, missed: [] };
  for (const a of gaz('london')) {
    const yes = promoted(a.lat, a.lng);
    if (!PROMOTED_BOROUGHS.includes(a.borough)) assert.equal(yes, false, `${a.name}, ${a.borough}`);
    else if (yes) n.in++; else n.missed.push(a.name);
  }
  assert.ok(n.in >= 110, `only ${n.in} of 115 wards; missed ${n.missed}`);
  assert.equal(promoted(51.5255, 0.0352), true, 'Newham, which has no pages of its own');
  for (const c of ['birmingham', 'bristol', 'cardiff', 'leeds', 'liverpool']) for (const a of gaz(c)) assert.equal(promoted(a.lat, a.lng), false, `${c}/${a.slug}`);
  assert.equal(page.inWalkBorough([], 51.5, -0.1), false);
  // The middle of the square alone is not enough: each corner is asked too.
  // 20 m inside a straight edge, with a borough outside the list beyond it.
  const area = (name, w, e) => ({ src: 'ons-msoa', name, bbox: [51.4, w, 51.6, e], polys: [[[[51.4, w], [51.4, e], [51.6, e], [51.6, w]]]] });
  const pair = [area('Islington 011', -0.2, -0.1), area('Haringey 002', -0.1, 0)];
  assert.equal(page.inWalkBorough(pair, 51.5, -0.1003), false);
  assert.equal(page.inWalkBorough(pair, 51.5, -0.102), true);
  // It asks for nothing itself: both loads are fillPrices's own, shared.
  const offer = cut('async function offerLondonWalk(', '// The zoom that frames');
  assert.doesNotMatch(offer, /fetch\(/);
  for (const f of ['async function lookup(', 'async function refetchAt(']) assert.match(cut(f, '}catch'), /fillPrices\(lat, lng, reqId, d\.region\); offerLondonWalk\(d\.region, from, reqId\);/);
});
