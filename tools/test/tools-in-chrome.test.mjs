// node --test tools/test/*.test.mjs
// The homepage, the Map and the walk preview in a real headless Chrome, at a
// phone's size and a desktop's. Nothing leaves this machine: the answers and
// the map tiles are made up (tools/dev/chrome.mjs). Skipped where no Chrome is
// installed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { browser, sleep } from '../dev/chrome.mjs';
import { answerFor, startOf, placeOf } from '../dev/mock-walk-api.mjs';

const b = await browser();
const opts = { skip: b ? false : 'no Chrome here' };
after(() => b?.close());
const SIZES = [['phone', 393, 852], ['desktop', 1440, 900]];
const PHILLY = { covered: true, region: 'philly', safetyScore: 43, band: 'elevated', totalIncidents: 2842, radiusMetres: 1000, crimeDate: '2026-12', windowDays: 350,
  dataSource: 'OpenDataPhilly', policeForce: null, timeOfDayIsRealData: true, timeOfDay: [.48, .211, .071, .142, .061, .035],
  breakdown: [{ category: 'other-theft', count: 2000, weight: 4 }, { category: 'robbery', count: 842, weight: 9 }],
  incidents: Array.from({ length: 60 }, (_, i) => ({ lat: 39.957 + Math.sin(i) * .007, lng: -75.21 + Math.cos(i) * .009, w: 4, cat: 'other-theft' })), lat: 39.957, lng: -75.213 };
const MARKET = { name: '4601 Market Street', address: 'Philadelphia, Pennsylvania 19139, United States', lat: 39.957, lng: -75.213 };
const FUNERAL = { name: 'Jones Funeral Home', address: 'New Orleans, Louisiana, United States', lat: 29.95, lng: -90.07 };
const mapApi = results => u => ({ body: u.pathname === '/public/search' ? { results } : u.pathname === '/public/area' ? PHILLY : { supported: false } });
// The site's own visit counter is refused here like any other host; only
// SafeRoute's server is what these tests are about.
const ours = p => p.requests.filter(r => r.startsWith('/public/'));
const typeIn = (p, id, text) => p.ev(`(()=>{const q=document.getElementById('${id}');q.focus();q.value=${JSON.stringify(text)};q.dispatchEvent(new Event('input',{bubbles:true}))})()`);

for (const [size, w, h] of SIZES) {
  test(`${size}: the homepage is short, its two tools are on the first screen, and nothing is wider than it`, opts, async () => {
    const p = await b.page('/', { w, h });
    try {
      assert.ok(await p.ev('document.documentElement.scrollHeight') < (size === 'phone' ? 8000 : 5600));
      for (const s of ['form.check button', '.walkbtn']) assert.ok(await p.ev(`document.querySelector('${s}').getBoundingClientRect().bottom`) <= h, s);
      assert.ok(await p.ev('document.documentElement.scrollWidth') <= w);
      assert.deepEqual(ours(p), []); assert.deepEqual(p.errors, []);
      if (size === 'phone') assert.deepEqual(await p.ev(`[...document.querySelectorAll('main a,main button,main input')].filter(e=>e.offsetParent&&!e.closest('p')&&e.getBoundingClientRect().height<44).map(e=>e.textContent)`), []);
    } finally { await p.close(); }
  });
  test(`${size}: a first search sends no made-up location; after a place, it sends that one`, opts, async () => {
    const p = await b.page('/check/', { w, h, api: mapApi([MARKET]) });
    try {
      await typeIn(p, 'q', '4601 Market St');
      await p.until(`document.querySelector('#ac [role=option]')`);
      const first = p.requests.find(r => r.startsWith('/public/search'));
      assert.doesNotMatch(first, /lat=|lng=/);
      const before = p.tiles.length;
      await p.ev(`document.querySelector('#ac [role=option]').click()`);
      await p.until(`/43/.test(document.getElementById('said').textContent)`);
      await sleep(1200);
      assert.ok(p.tiles.length - before <= (size === 'phone' ? 12 : 30), `${p.tiles.length - before} map tiles for one address`);
      assert.match(await p.ev(`document.getElementById('said').textContent`), /^4601 Market Street: 43 out of 100, Elevated\. 2,842 incidents reported within 1 kilometer\.$/);
      await typeIn(p, 'q', 'pharmacy');
      await sleep(900);
      assert.match(p.requests.filter(r => r.startsWith('/public/search')).at(-1), /q=pharmacy&lat=39\.\d+&lng=-75\.\d+/);
      assert.deepEqual(p.errors, []);
    } finally { await p.close(); }
  });
  test(`${size}: “home” from the homepage shows the list and opens nothing`, opts, async () => {
    const p = await b.page('/check/#q=home', { w, h, api: mapApi([FUNERAL]) });
    try {
      await p.until(`document.querySelector('#ac [role=option]')`);
      await sleep(500);
      assert.ok(!p.requests.some(r => r.startsWith('/public/area')), 'no report opened by itself');
      if (size === 'desktop') {
        assert.equal(await p.ev('document.activeElement.id'), 'q');
        await p.key('ArrowDown');
        assert.ok(await p.ev(`document.getElementById('q').getAttribute('aria-activedescendant')`));
      }
    } finally { await p.close(); }
  });
  test(`${size}: the walk stays when the signal drops, and swapping says what to press`, opts, async () => {
    const place = id => ({ from: startOf(id), to: placeOf(id) }), { from, to } = place('us');
    let offline = false;
    const api = u => {
      if (offline) return 'offline';
      if (u.pathname === '/public/search') return { body: { results: [/start/i.test(u.searchParams.get('q')) ? from : { address: 'Chicago', ...to }] } };
      if (u.pathname === '/public/walk') { const a = answerFor('us', from, to); return { status: a.http, body: JSON.parse(a.raw) }; }
      return { body: {} };
    };
    const p = await b.page('/walk-preview/', { w, h, api });
    try {
      assert.equal(await p.ev(`document.querySelector('#help a').getAttribute('href')`), 'tel:911');
      for (const [id, text] of [['from', 'start'], ['to', 'chicago']]) {
        await typeIn(p, `${id}-q`, text);
        await p.until(`document.querySelector('#${id}-ac [role=option]')`);
        await p.ev(`document.querySelector('#${id}-ac [role=option]').click()`);
      }
      assert.ok(!p.requests.some(r => r.startsWith('/public/walk')), 'nothing is asked before Preview');
      await p.ev(`document.getElementById('go').click()`);
      await p.until(`document.querySelector('#out .ends')`);
      assert.match(await p.ev(`document.querySelector('#out a.maps').textContent + document.querySelector('#out a.maps').href`), /^Open in Mapshttps:\/\/(maps\.apple|www\.google)\.com\/(\?|maps)/);
      assert.ok(!p.requests.some(r => /maps/.test(r)), 'no maps service hears of the walk before a press');
      offline = true;
      // The same ends an hour on: the page asks again, and gets nothing.
      await p.ev(`(()=>{const d=Date.now.bind(Date);Date.now=()=>d()+2*3600e3})()`);
      await p.ev(`document.getElementById('go').click()`);
      await sleep(700);
      assert.ok(await p.ev(`!!document.querySelector('#out .ends')`), 'the old walk is still there');
      await p.ev(`document.getElementById('swap').click()`);
      assert.match(await p.ev(`document.getElementById('msg').textContent + document.getElementById('say').textContent`), /Press Preview for the walk back/);
      assert.equal(p.requests.filter(r => r.startsWith('/public/walk')).length <= 2, true);
      assert.deepEqual(p.errors, []);
    } finally { await p.close(); }
  });
}
test('the Spanish planner speaks Spanish from the list to the walk, and each page leads to the other', opts, async () => {
  const from = startOf('mexico-city'), to = placeOf('mexico-city');
  const api = u => (u.pathname === '/public/search' ? { body: { results: u.searchParams.get('q') === 'inicio' ? [from, { ...from, lat: from.lat + 0.004 }] : [to] } }
    : { body: JSON.parse(answerFor('mexico-city', from, to).raw) });
  const p = await b.page('/walk-preview/', { w: 393, h: 852, tz: 'America/Mexico_City', api });
  try {
    await p.ev(`document.querySelector('a.lang').click()`);
    await p.until(`location.pathname === '/es/walk-preview/' && document.querySelector('#help a')`);
    assert.match(await p.ev(`document.getElementById('help').textContent`), /^¿Estás en peligro\? Llama al 911\./);
    await typeIn(p, 'from-q', 'inicio');
    await p.until(`document.querySelector('#from-ac [role=option]')`);
    assert.match(await p.ev(`document.getElementById('from-ac').textContent`), /El primero de 2 con este nombre.*A 440 m al norte del primero/);
    await p.ev(`document.querySelector('#from-ac [role=option]').click()`);
    await typeIn(p, 'to-q', 'final');
    await p.until(`document.querySelector('#to-ac [role=option]')`);
    await p.ev(`document.querySelector('#to-ac [role=option]').click()`);
    await p.ev(`document.getElementById('go').click()`);
    await p.until(`document.querySelector('#out .ends')`);
    assert.match(await p.ev(`document.getElementById('detail').textContent`), /de 212 denuncias ante la fiscalía \(FGJ\)/);
    assert.match(await p.ev(`document.getElementById('mapkey').textContent`), /Alumbrado registrado/);
    assert.equal(await p.ev(`document.querySelector('#out a.maps').textContent`), 'Abrir en Mapas');
    assert.equal(p.requests.filter(r => r.startsWith('/public/walk')).length, 1);
    assert.deepEqual(p.errors, []);
    await p.ev(`document.querySelector('a.lang').click()`);
    await p.until(`location.pathname === '/walk-preview/'`);
  } finally { await p.close(); }
});
test('in the UK the planner says 999', opts, async () => {
  const p = await b.page('/walk-preview/', { w: 393, h: 852, tz: 'Europe/London' });
  try { assert.equal(await p.ev(`document.querySelector('#help a').getAttribute('href')`), 'tel:999'); } finally { await p.close(); }
});
test('a name with no report offers the Map, and sends nothing until pressed', opts, async () => {
  const p = await b.page('/', { w: 393, h: 852 });
  try {
    await typeIn(p, 'hl-q', 'Sneinton Dale 12');
    assert.equal(await p.until(`document.querySelector('#hl-out a')?.getAttribute('href')`), '/check/#q=Sneinton%20Dale%2012');
    assert.deepEqual(ours(p), []);
  } finally { await p.close(); }
  const old = await b.page('/#since-1-4-3', { w: 393, h: 852 });
  try { assert.equal(await old.until(`location.pathname === '/whats-new/' && location.hash`), '#since-1-4-3'); } finally { await old.close(); }
});
test('an area page’s schools and home-values links stay on that place, in its country’s words', opts, async () => {
  const at = { chicago: [41.8781, -87.6298], london: [51.5072, -0.1276], toronto: [43.6532, -79.3832] };
  for (const [city, layer, says] of [['chicago', 'schools', /Preschool.*Elementary.*Middle \/ high/s], ['london', 'schools', /Nursery.*Primary.*Secondary/s], ['toronto', 'schools', /Elementary.*Secondary/s], ['chicago', 'prices', null]]) {
    // A visitor at home in London, so a jump to the "home region" would show.
    const p = await b.page(`/check/?${layer}&lat=${at[city][0]}&lng=${at[city][1]}&name=X`, { w: 1280, h: 800, tz: 'Europe/London', api: mapApi([]) });
    try {
      await sleep(1200);
      const c = await p.ev('(()=>{const c=map.getCenter();return [c.lat,c.lng]})()');
      assert.ok(Math.abs(c[0] - at[city][0]) < .05 && Math.abs(c[1] - at[city][1]) < .05, `${city} ${layer}: ${c}`);
      if (says) {
        const key = await p.ev(`document.getElementById('schkey').textContent`), list = await p.ev(`document.getElementById('sPhase').textContent`);
        assert.match(key, says, city); assert.match(list, says, city);
        assert.equal(await p.ev(`document.querySelector('#sSector [data-v=state]').textContent`), city === 'london' ? 'State' : 'Public');
        assert.deepEqual(await p.ev(`[...document.getElementById('sPhase').options].map(o=>o.value)`), ['', 'Nursery', 'Primary', 'Secondary']);
      } else assert.equal(await p.ev(`document.getElementById('prkey').hidden`), false);
      assert.deepEqual(p.errors, []);
    } finally { await p.close(); }
  }
});
test('the planner opens with the address you checked, and the link and the tab keep no name', opts, async () => {
  const p = await b.page('/check/', { w: 393, h: 852, api: mapApi([MARKET]) });
  try {
    await typeIn(p, 'q', '4601 Market St');
    await p.until(`document.querySelector('#ac [role=option]')`);
    await p.ev(`document.querySelector('#ac [role=option]').click()`);
    const href = await p.until(`document.querySelector('a[href^="/walk-preview/#"]')?.getAttribute('href')`);
    assert.equal(href, '/walk-preview/#from=39.957,-75.213&src=search');
    await p.ev(`document.querySelector('a[href^="/walk-preview/#"]').click()`);
    assert.equal(await p.until(`document.getElementById('from-q')?.value`), '4601 Market Street');
    assert.deepEqual(await p.ev(`[location.href.includes('Market'), location.hash, window.name, Object.keys(localStorage).length + Object.keys(sessionStorage).length]`), [false, '', '', 0]);
    assert.ok(!p.requests.some(r => /walk/.test(r)), 'nothing asked');
    assert.deepEqual(p.errors, []);
    // The same link with no name in the tab, as one pasted would be.
    await p.goto('/check/'); await p.goto(href);
    assert.equal(await p.ev(`document.getElementById('from-q').value`), 'The place you checked');
  } finally { await p.close(); }
});
test('a map moved since hands over the point and no name', opts, async () => {
  const api = u => (u.pathname === '/public/reverse' ? { body: { name: 'Spruce Hill' } } : mapApi([MARKET])(u));
  const p = await b.page('/check/', { w: 1440, h: 900, api });
  try {
    await typeIn(p, 'q', '4601 Market St');
    await p.until(`document.querySelector('#ac [role=option]')`);
    await p.ev(`document.querySelector('#ac [role=option]').click()`);
    await p.until(`document.querySelector('a[href^="/walk-preview/#"]')`);
    await sleep(1500);
    await p.ev(`void map.fire('dragstart').panBy([600, 0], { animate: false })`);
    await p.until(`/Spruce Hill/.test(document.querySelector('.place')?.textContent)`);
    await p.ev(`document.querySelector('a[href^="/walk-preview/#"]').click()`);
    assert.equal(await p.until(`document.getElementById('from-q')?.value`), 'The place you checked');
    assert.equal(await p.ev('window.name'), '');
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
});
test('the Map with schools and home values both on is never wider than the phone', opts, async () => {
  for (const tz of ['America/New_York', 'Europe/London']) for (const w of [320, 360]) {
    const p = await b.page('/check/?schools&prices', { w, h: 568, tz, settle: 1500 });
    try { assert.deepEqual(await p.ev('[document.documentElement.scrollWidth, innerWidth]'), [w, w], `${tz} ${w}`); } finally { await p.close(); }
  }
});
test('compare: two or three areas of one city, in the order picked, no winner, and the picks stay in the fragment', opts, async () => {
  const at = async p => p.ev(`[...document.querySelectorAll('table.side thead th')].map(th => th.textContent)`);
  const pick = (p, i, v) => p.ev(`(() => { const s = document.querySelectorAll('select.area')[${i}]; s.value = '${v}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const p = await b.page('/compare/#birmingham/ladywood,sutton-trinity', { w: 320, h: 568 });
  try {
    await p.until(`document.querySelector('table.side')`);
    assert.deepEqual(await at(p), ['Ladywood', 'Sutton Trinity']);
    await pick(p, 0, 'sutton-vesey'); await pick(p, 2, 'ladywood');
    assert.deepEqual(await at(p), ['Sutton Vesey', 'Sutton Trinity', 'Ladywood'], 'the order picked, whatever the index');
    assert.equal(await p.ev('location.hash'), '#birmingham/sutton-vesey,sutton-trinity,ladywood');
    assert.equal(await p.ev(`document.querySelectorAll('select.area')[1].querySelector('[value=ladywood]').disabled`), true, 'an area is picked once');
    const text = await p.ev(`document.querySelector('main').innerText`);
    assert.doesNotMatch(text, /winner|best|worst|safest|better|undefined|NaN|null/i);
    assert.match(text, /In the order you picked/);
    assert.equal(await p.ev('document.documentElement.scrollWidth'), 320);
    // Another city starts again: never two cities' numbers side by side.
    await p.ev(`(() => { const c = document.getElementById('city'); c.value = 'neworleans'; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await p.until(`document.querySelector('select.area option[value=marigny]')`);
    assert.equal(await p.ev(`document.querySelector('table.side')`), null);
    await pick(p, 0, 'marigny'); await pick(p, 1, 'french-quarter');
    assert.match(await p.ev(`document.querySelector('main').innerText`), /911 calls within 1 km[\s\S]*A call is not a confirmed crime/);
    assert.deepEqual(p.errors, []);
    await p.goto('/compare/#cardiff/pentyrch-and-st-fagans,cathays'); await p.until(`document.querySelector('table.side')`);
    const none = await p.ev(`document.querySelector('main').innerText`);
    if (/Reports within 1 km\s+0\b/.test(none)) assert.match(none, /Most reported\s+—[^]*No reports doesn’t mean safe\./);
    await p.goto('/compare/#nowhere/x'); assert.equal(await p.ev(`document.getElementById('city').value`), '');
  } finally { await p.close(); }
});
