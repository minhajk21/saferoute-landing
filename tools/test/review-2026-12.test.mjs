// node --test tools/test/*.test.mjs
// What the review of 27 December 2026 found on the safety pages, kept from
// coming back with a monthly rebuild. The page tests read the built pages: run
// render-pages.mjs first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { centred, homesInside, mapFits } from '../centre-on-homes.mjs';
import { judge } from '../audit-homes.mjs';
import { hourCounts, realTimeOfDay } from '../time-of-day.mjs';
import { BUSY } from '../busy-areas.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (...p) => JSON.parse(readFileSync(join(ROOT, 'tools', ...p), 'utf8'));
const HOMES = json('data', 'homes.json');
const YML = readFileSync(join(ROOT, '.github', 'workflows', 'rebuild-safety-pages.yml'), 'utf8');
const NOTE = /<p class="notice"><strong>This is not the whole of /;

const pages = [];
(function walk(dir) {
  for (const d of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (d.isDirectory()) walk(`${dir}/${d.name}`);
    else if (d.name === 'index.html') pages.push({ rel: `${dir}/${d.name}`, html: readFileSync(join(ROOT, dir, d.name), 'utf8') });
  }
})('safety');
const page = rel => pages.find(p => p.rel === `safety/${rel}/index.html`)?.html;
const areas = Object.keys(BUSY).flatMap(city => json('gazetteer', `${city}.json`).areas.map(g => {
  const f = join(ROOT, 'tools', 'data-cache', city, `${g.slug}.json`), html = page(`${city}/${g.slug}`);
  return existsSync(f) && html ? { city, slug: g.slug, g, a: JSON.parse(readFileSync(f)), html } : null;
}).filter(x => x && !x.a.noScore));   // no-score.test.mjs has those

test('sentences the data cannot support are on no page', () => {
  assert.ok(pages.length > 2500);
  const GONE = [/rather than violence against strangers/i, /worth taking seriously when walking/i, /Feed current to/,
    /severity-weighted (reports|incidents|calls)/i, /normalises against national crime rates/, /the full mix is broken down/, /More city pages are on the way/,
    /\(serious ones count for more\) are reported/, /reports \(serious ones count for more\) come in/, /[^\d,]1 (reported )?incidents\b/, /mapped as lit/, /detectRetina/];
  const bad = pages.flatMap(p => GONE.filter(g => g.test(p.html)).map(g => `${p.rel}: ${g}`));
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} pages`);
});

// ── the circle and the homes ──
test('a centre moves only from where it was measured, and only once', () => {
  const homes = { x: { a: { at: { lat: 30, lng: -90 }, share: 0.09, move: { lat: 30.02, lng: -90, share: 0.6, on: '2026-12-27', was: 95 } } } };
  const one = centred('x', [{ slug: 'a', name: 'A', lat: 30, lng: -90 }], homes);
  assert.equal(one.areas[0].lat, 30.02);
  assert.deepEqual(centred('x', one.areas, homes), { areas: one.areas, skipped: [] });
  assert.deepEqual(centred('x', [{ slug: 'a', name: 'A', lat: 30.01, lng: -90 }], homes).skipped, ['A']);
  // The share is of the circle the figures were fetched for, not of the plan.
  assert.deepEqual(homesInside('x', 'a', { lat: 30, lng: -90 }, homes), { share: 0.09 });
  assert.equal(homesInside('x', 'a', { lat: 31, lng: -90 }, homes), null);
  assert.equal(homesInside('x', 'a', { lat: 30.02, lng: -90 }, homes).share, 0.6);
  assert.equal(homesInside('x', 'b', { lat: 30, lng: -90 }, homes), null);
  // A map drawn round the old centre is not the new one's.
  assert.equal(mapFits('x', { slug: 'a', lat: 30.02, lng: -90 }, {}, homes), false);
  assert.equal(mapFits('x', { slug: 'a', lat: 30.02, lng: -90 }, { at: { lat: 30.02, lng: -90 } }, homes), true);
  assert.equal(mapFits('x', { slug: 'b', lat: 30, lng: -90 }, {}, homes), true);
});
test('the gazetteers have the moved centres, and Village de l’Est is among its residents', () => {
  let moved = 0;
  for (const [city, list] of Object.entries(HOMES)) {
    const { areas: out, skipped } = centred(city, json('gazetteer', `${city}.json`).areas);
    assert.deepEqual(skipped, [], city);
    assert.deepEqual(out, json('gazetteer', `${city}.json`).areas, city);
    moved += Object.values(list).filter(h => h.move).length;
  }
  assert.ok(moved > 30);
  const v = json('data-cache', 'neworleans', 'village-de-lest.json');
  assert.ok(homesInside('neworleans', 'village-de-lest', v).share > 0.5);
  assert.ok(v.totalIncidents > 300);
});
test('the monthly job moves the centres after the builders and before the data', () => {
  const at = s => { const i = YML.indexOf(s); assert.ok(i > 0, s); return i; };
  const move = at('run: node tools/centre-on-homes.mjs');
  assert.ok(at('node tools/build-gazetteer') < move && YML.lastIndexOf('node tools/build-gazetteer') < move);
  assert.ok(move < at('node tools/refresh-cities.mjs') && move < at('- name: Refresh basemaps'));
});
test('a page whose circle holds under half the residents says so, and no other', () => {
  const bad = areas.filter(x => NOTE.test(x.html) !== (homesInside(x.city, x.slug, x.a)?.share < 0.5)).map(x => `${x.city}/${x.slug}`);
  assert.deepEqual(bad, []);
  for (const x of areas.filter(x => homesInside(x.city, x.slug, x.a)?.moved)) assert.match(x.html, /Correction, .*202[67]: until then this page described a circle/, x.slug);
});

// ── counts ──
test('the category table has every category and adds up to the total', () => {
  const bad = areas.filter(x => {
    const rows = [...(x.html.match(/<table class="cats">([\s\S]*?)<\/table>/)?.[1] ?? '').matchAll(/<td class="n">([\d,]+) · /g)].map(m => Number(m[1].replace(/,/g, '')));
    return rows.reduce((s, n) => s + n, 0) !== x.a.totalIncidents;
  }).map(x => `${x.city}/${x.slug}`);
  assert.deepEqual(bad, []);
});
test('sexual offences are only added up where the police data has them, and their absence is said', () => {
  const NONE = ['toronto', 'vancouver', 'denver'], FEW = ['boston', 'dallas', 'sandiego'], UK = ['london', 'birmingham', 'liverpool', 'bristol', 'cardiff', 'leeds'];
  for (const { city, slug, html } of areas) {
    const id = `${city}/${slug}`, says = /The police data used here has (no|very few) sexual offen[cs]es\. That does not mean/.exec(html)?.[1];
    assert.equal(says, NONE.includes(city) ? 'no' : FEW.includes(city) ? 'very few' : undefined, id);
    if (says) assert.doesNotMatch(html, /sexual offen[cs]es together are|None are for[^.]*sexual/, id);
    if (UK.includes(city)) assert.doesNotMatch(html, /<td>Violent crime<\/td>|None are for violent crime/, id);
  }
  assert.ok(areas.some(x => /Violence, sexual offences and robbery together are \d+%/.test(x.html)));
  assert.match(page('leeds'), /Violence and sexual offences/);
});
test('New Orleans is never said to have reported crime or incidents of its own', () => {
  const of = pages.filter(p => p.rel.startsWith('safety/neworleans/'));
  assert.ok(of.length > 60);
  for (const p of of) assert.doesNotMatch(p.html, /most reported crime|what is reported there|Where incidents cluster|whose few incidents/, p.rel);
  assert.match(page('neworleans/algiers-point'), /see the most crime-related 911 calls after dark/);
});
test('a district page adds nothing up: its areas’ circles overlap', () => {
  const of = pages.filter(p => /\/district\//.test(p.rel));
  assert.ok(of.length > 50);
  for (const p of of) assert.doesNotMatch(/<div class="citychips">.*?<\/div>/.exec(p.html)[0], /incidents|calls/, p.rel);
});
test('New Orleans counts calls in every table', () => {
  for (const p of ['neworleans', 'neworleans/night']) assert.doesNotMatch(page(p), />Incidents<\/th>/, p);
});
test('night figures are marked as estimates and rounded, unless every area has the real count', () => {
  const all = pages.filter(p => /\/night\/index\.html$/.test(p.rel));
  assert.ok(all.length > 10);
  const counted = p => { const list = areas.filter(x => p.rel.includes(`/${x.city}/`) && realTimeOfDay(x.a)); return list.length > 0 && list.every(x => hourCounts(x.a)); };
  for (const p of all.filter(counted)) assert.doesNotMatch(p.html, /≈|\(est\.\)|estimate/, p.rel);
  const nights = all.filter(p => !counted(p));
  for (const p of nights) {
    assert.match(p.html, /6pm–6am \(est\.\)/, p.rel);
    assert.match(p.html, /are estimates, not counts/, p.rel);
    const n = [...p.html.matchAll(/≈([\d,]+)/g)].map(m => Number(m[1].replace(/,/g, '')));
    assert.ok(n.length && n.every(v => v < 20 || v % (v >= 1000 ? 100 : 10) === 0), p.rel);
  }
  assert.match(page('neworleans/night'), /911 calls, not confirmed reports/);
});
test('every ranking says it is not per person, and equal scores share a rank', () => {
  for (const city of Object.keys(BUSY)) assert.match(page(city), /in each square kilomet(er|re), not per person/, city);
  for (const p of pages.filter(p => p.rel.includes('/district/'))) assert.match(p.html, /not per person/, p.rel);
  for (const city of Object.keys(BUSY)) {
    const list = areas.filter(x => x.city === city);
    for (const x of list) {
      const n = 1 + list.filter(y => y.a.safetyScore > x.a.safetyScore).length, tied = list.some(y => y !== x && y.a.safetyScore === x.a.safetyScore);
      const said = x.html.match(/ranking (joint )?(\d+)(?:st|nd|rd|th) of/);
      assert.deepEqual([Number(said?.[2]), Boolean(said?.[1])], [n, tied], `${city}/${x.slug}`);
    }
  }
});
test('busy places say many visitors come, and every one on the list has a page', () => {
  for (const [city, slugs] of Object.entries(BUSY)) for (const s of slugs) assert.match(page(`${city}/${s}`) ?? '', /Many people come here who do not live here/, `${city}/${s}`);
  assert.doesNotMatch(page('neworleans/village-de-lest'), /come here who do not live here/);
});
test('London says one month cannot tell close neighbours apart', () => {
  for (const p of ['london', 'london/west-end']) assert.match(page(p), /cover one month, so small differences between nearby neighbourhoods are not meaningful/, p);
});
test('patrol: said wherever such figures are shown, and only there', () => {
  for (const city of Object.keys(BUSY)) {
    const has = areas.some(x => x.city === city && x.a.breakdown.some(c => ['public-order', 'drugs', 'possession-of-weapons'].includes(c.category) && c.count));
    assert.equal(/partly show where police patrol/.test(page(city)), has, city);
  }
});
test('every area page links to its schools and home values', () => {
  const bad = areas.filter(x => !['schools', 'prices'].every(k => x.html.includes(`<a href="/check/?${k}&lat=${x.a.lat}&lng=${x.a.lng}&name=`))).map(x => `${x.city}/${x.slug}`);
  assert.deepEqual(bad, []);
});
test('every hub explains the score, and its area pages point there', () => {
  for (const city of Object.keys(BUSY)) assert.match(page(city), /<h3 id="how-the-score-works" style="scroll-margin-top:/, city);
  const bad = areas.filter(x => !x.html.includes(`/safety/${x.city}/#how-the-score-works`)).map(x => x.slug);
  assert.deepEqual(bad, []);
});
test('every hub links to Compare, opened on its own city', () => {
  const compare = readFileSync(join(ROOT, 'compare', 'index.html'), 'utf8');
  for (const city of Object.keys(BUSY)) {
    assert.ok(page(city).includes(`<a href="/compare/#${city}">Compare `), city);
    assert.ok(compare.includes(`<option value="${city}">`), city);
  }
});
test('an area left out for want of data is named on its hub', () => {
  assert.match(page('neworleans'), /Viavant - Venetian Isles is left out too/);
});
test('an area fetched apart from its city goes by its own month, and does not change the city’s', () => {
  const chicago = areas.find(x => x.city === 'chicago' && !homesInside('chicago', x.slug, x.a)?.moved);
  const month = d => new Date(`${d.slice(0, 7)}-15`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  assert.ok(page('chicago').includes(`These pages use data to ${month(chicago.a.crimeDate)}`));
  const x = areas.find(x => x.city === 'chicago' && x.slug === 'ohare') ?? areas.find(x => x.city === 'chicago' && homesInside('chicago', x.slug, x.a)?.moved);
  assert.match(x.html, new RegExp(`through ${month(x.a.crimeDate)}`));
});

// ── the shared menu ──
test('the walk preview is in every page’s menu and footer', () => {
  const all = [...pages, ...['404.html', 'tonight/index.html', 'privacy-choices/index.html', 'transparency/index.html'].map(rel => ({ rel, html: readFileSync(join(ROOT, rel), 'utf8') }))];
  const bad = all.filter(p => !/http-equiv="refresh"/.test(p.html) && !(p.html.includes('<a href="/walk-preview/">Walk</a>') && p.html.includes('<li><a href="/walk-preview/">Preview a walk</a></li>'))).map(p => p.rel);
  assert.deepEqual(bad, []);
  // Tonight's own tab is hidden on a phone, so its footer row carries the mark.
  assert.match(readFileSync(join(ROOT, 'tonight', 'index.html'), 'utf8'), /<li><a aria-current="page" href="\/tonight\/">/);
  assert.match(readFileSync(join(ROOT, 'safety', 'index.html'), 'utf8'), /On the Map only[\s\S]*Mexico City/);
});
test('the transparency page no longer says every score is set within its own city', () => {
  assert.doesNotMatch(readFileSync(join(ROOT, 'transparency', 'index.html'), 'utf8'), /calibrated <strong>within<\/strong> each city and never across/);
});
test('judge: a circle that clearly misses is moved, a fair one or a park is not', () => {
  const pts = Array.from({ length: 20 }, (_, i) => ({ lat: 30.05 + i * 0.0002, lng: -90, n: 100 }));
  const miss = judge({ lat: 30, lng: -90 }, pts);
  assert.equal(miss.share, 0);
  assert.ok(miss.move.share > 0.9);
  assert.equal(judge({ lat: 30, lng: -90 }, pts, true).move, undefined);
  assert.equal(judge(pts[10], pts).move, undefined);
});
