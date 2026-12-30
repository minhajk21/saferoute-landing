// node --test tools/test/*.test.mjs
// /es/walk-preview/: the walk preview in Spanish. It is the English page with its
// words changed (tools/render-es.mjs) over the same walk.js, so what is tested here
// is the words: none missing, none left in English, and the same figures and the
// same care about them as tools/test/walk-preview.test.mjs asks of the English.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as W from '../../walk-preview/walk.js';
import { WORDS } from '../../walk-preview/words.js';
import '../../assets/places.js';
import { ES, spanish } from '../render-es.mjs';
import { SCENARIOS, answerFor, placeOf, startOf } from '../dev/mock-walk-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The map token's line is taken out, so no failure can print it.
const read = p => readFileSync(join(ROOT, p), 'utf8').replace(/^const MB_TOKEN =.*$/m, 'const MB_TOKEN = 0;');
const EN_PAGE = read('walk-preview/index.html'), PAGE = read(ES);
const plain = html => html.replace(/<\/(p|h3|li|legend|label|section|summary)>/g, '\n').replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\n+/g, '\n').trim();
after(() => W.speak('en'));

const NOWS = [new Date('2026-12-22T23:30:00Z'), new Date('2026-12-22T18:30:00Z')];
const say = (lang, id) => {
  W.speak(lang);
  const raw = answerFor(id, startOf(id), placeOf(id));
  let body = null; try { body = JSON.parse(raw.raw); } catch { /* not JSON */ }
  const a = W.readAnswer(raw.http, body);
  if (a.status !== 'ok') return [W.statusLine(a), W.statusLine(a, { from: startOf(id), to: placeOf(id), country: 'us' })];
  return NOWS.flatMap(now => W.WHENS.flatMap(({ id: choice }) => a.walks.map((_, i) => {
    const w = W.whenContext(choice, now, a, 'Europe/London');
    return plain(`${W.walkListHtml(a, i)}${W.detailHtml(a, i, w)}`) + `\n${W.sayWalk(a, i)}\n${W.sayReports(a.walks[i].reports, a.region, w)}`;
  })));
};

test('every line is there in both languages, of the same kind', () => {
  const walk = (en, es, at) => {
    if (en && typeof en === 'object') {
      assert.equal(typeof es, 'object', at);
      // Offence spellings differ between the US and UK in English only.
      if (at !== 'kindUS') assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort(), at);
      for (const k of Object.keys(es)) walk(en[k], es[k], at ? `${at}.${k}` : k);
    } else if (at !== 'places') assert.equal(typeof es, typeof en, at);
  };
  walk(WORDS.en, WORDS.es, '');
  // places.js's own English has the same shape as the Spanish handed to it.
  assert.deepEqual(Object.keys(WORDS.es.places).sort(), ['away', 'first', 'firstOne', 'ft', 'kind', 'ways']);
  assert.equal(W.speak('fr'), undefined);
  assert.equal(W.T.walk(1), 'Walk 1', 'a language there are no words for is English');
});
test('the Spanish page gives every figure the English one gives, in every state', () => {
  const figures = t => (t.match(/\d[\d.,:]*\d|\d/g) || []).sort();
  for (const id of Object.keys(SCENARIOS)) {
    const en = say('en', id), es = say('es', id);
    assert.equal(es.length, en.length, id);
    en.forEach((t, i) => assert.deepEqual(figures(es[i]), figures(t), `${id}:\n${es[i]}`));
  }
});
test('no English is left, bar the names of sources, streets and places', () => {
  const english = /\b(the|and|with|this|walk|reports?|lights?|unlit|record|within|between|sunset|today|couldn|doesn|from|street by)\b/i;
  for (const id of Object.keys(SCENARIOS)) {
    if (id === 'notcovered') continue;            // its places have English names
    // Credits keep the source's own words; so do street names.
    for (const l of say('es', id).join('\n').split('\n')) if (!/^Reportes: /.test(l)) assert.doesNotMatch(l.replace(/ en [A-Z][^,.]*/g, ''), english, `${id}: ${l}`);
  }
  const main = PAGE.slice(PAGE.indexOf('<body>'), PAGE.indexOf('<script src')).replace(/<!--[^]*?-->/g, '').replace(/<a class="lang"[^>]*>English<\/a>/, '');
  for (const l of [plain(main), ...[...main.matchAll(/(?:aria-label|title|placeholder)="([^"]*)"/g)].map(m => m[1])]) assert.doesNotMatch(l, english, l);
});
test('the same care: nothing called safe or dark, no advice, and what is missing is said', () => {
  const all = Object.keys(SCENARIOS).map(id => say('es', id).join('\n'));
  for (const t of all) {
    assert.doesNotMatch(t.replaceAll('Eso no significa que sea seguro.', '').replaceAll('Sin registro no quiere decir oscuro.', ''), /segur[oa]s?\b|oscur|peligros|evita|mejor|recomend/i);
    if (/\nSin registro/.test(t)) assert.match(t, /Sin registro no quiere decir oscuro\./);
    if (/\d de [\d,]+ (reportes|denuncias)|Ningun[oa] de/.test(t)) assert.match(t, /Cuenta reportes, no riesgo\./);
  }
  const of = id => say('es', id).join('\n');
  assert.match(of('us-no-reports'), /Sin reportes a menos de 150 m[^]*Eso no significa que sea seguro\./);
  assert.match(of('us-zero'), /Ninguno de 9 reportes[^\n]*Eso no significa que aquí no pase nada\./);
  assert.match(of('mexico-city'), /37 de 212 denuncias ante la fiscalía \(FGJ\)[^]*solo delitos de alto impacto/);
  assert.match(of('philadelphia'), /Se envió a la policía a 37 de 212 reportes/);
  assert.match(of('hidden-calltime'), /Nueva Orleans publica llamadas al 911, no reportes confirmados/);
  assert.match(of('uk-month'), /41 reportes a menos de 150 m en octubre de 2026\. La policía no publica las horas\./);
  assert.match(of('uk-no-position'), /41 reportes a menos de 150 m[^\n]*\nAlgunos reportes de aquí no tienen ubicación y no se cuentan\.\n/);
  assert.match(of('uk-no-position-zero'), /Sin reportes a menos de 150 m[^\n]*Eso no significa que sea seguro\.[^\n]*\nAlgunos reportes de aquí no tienen ubicación y no se cuentan\.\n/);
  assert.doesNotMatch(of('uk-month'), /no tienen ubicación/);
  assert.match(of('usual-too-few'), /Estas horas son el 23% de los reportes con hora en Chicago\. Hay muy pocos reportes/);
  assert.match(PAGE, /Pedimos a Mapbox la caminata y, en algunos lugares, a la fuente de datos de la policía o de la ciudad los reportes/);
  assert.match(of('us'), /para la 1[2:]|para las 12:30 p\.m\./);
});
test('small words agree', () => {
  W.speak('es');
  assert.match(W.mapsHtml({ lat: 1, lng: 1 }, { lat: 1, lng: 2 }, true), />Abrir en Mapas<\/a> Mapas elige su propia ruta\.<\/p>$/);
  assert.equal(W.T.notThisHour('1:05 p.m.'), 'No es una cifra para la 1:05 p.m.');
  assert.equal(W.T.notThisHour('10 p.m.'), 'No es una cifra para las 10 p.m.');
  assert.equal(W.T.recorded('Menos del 1%', true), 'Menos del 1% de esta caminata tiene registro de alumbrado.');
  assert.match(W.T.zone('el Reino Unido'), /local del Reino Unido/);
  assert.equal(W.T.counted({ n: 0, of: '3 denuncias', noun: W.T.noun.prosecutorReports, near: 'x', dates: 'y' }).slice(0, 7), 'Ninguna');
  const untimed = (of, noun) => W.T.allUntimed(of, noun, 'x', 'y').split('. ')[1].slice(0, 8);
  assert.deepEqual([untimed('1 reporte', W.T.noun.reports), untimed('1,234 reportes', W.T.noun.reports), untimed('3 denuncias', W.T.noun.prosecutorReports)], ['No tiene', 'Ninguno ', 'Ninguna ']);
  // The note names the share by the same word as the verdict it explains.
  for (const k of ['larger', 'smaller']) assert.match(W.T.verdict[k], /^una proporción /);
  assert.match(W.T.smallerNote, /^Una proporción menor /);
  const P = globalThis.SRPlaces, two = [{ name: 'A', address: 'B, United States', lat: 41.9, lng: -87.6 }, { name: 'A', address: 'B, United States', lat: 41.901, lng: -87.6 }];
  assert.deepEqual(P.twinNotes(two, null, W.T.places), ['El primero de 2 con este nombre', 'A 360 pies al norte del primero']);
  assert.equal(P.twinNotes(two, { lat: 41.899, lng: -87.6, label: W.T.yourStart }, W.T.places)[0], 'A 360 pies al norte de tu inicio');
  assert.equal(P.kindOf({ category: 'shop' }, W.T.places), 'Tienda');
});
test('the page is the English one with its words changed, and nothing else', () => {
  const english = readFileSync(join(ROOT, 'walk-preview/index.html'), 'utf8');
  assert.ok(spanish(english) === readFileSync(join(ROOT, ES), 'utf8'), 'walk-preview/index.html changed: run node tools/dev/stamp.mjs');
  const script = h => h.slice(h.indexOf('<script type="module">'));
  assert.ok(script(PAGE) === script(EN_PAGE), 'the same script');
  assert.throws(() => spanish(english.replace('Many streets have no record.', 'Many have none.')), /Reworded/);
  const hash = createHash('sha256').update(readFileSync(join(ROOT, 'walk-preview/words.js'))).digest('hex').slice(0, 8);
  assert.equal(/words\.js\?v=([0-9a-f]+)/.exec(read('walk-preview/walk.js'))[1], hash, 'words.js changed: run node tools/dev/stamp.mjs');
});
test('each page names the other, for readers and for search engines', () => {
  const alt = h => [...h.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(alt(EN_PAGE), [['en', 'https://safe-route.app/walk-preview/'], ['es', 'https://safe-route.app/es/walk-preview/'], ['x-default', 'https://safe-route.app/walk-preview/']]);
  assert.deepEqual(alt(PAGE), alt(EN_PAGE));
  assert.match(PAGE, /<html lang="es">/);
  assert.match(PAGE, /<link rel="canonical" href="https:\/\/safe-route\.app\/es\/walk-preview\/">/);
  assert.match(EN_PAGE, /<a class="lang" lang="es" hreflang="es" href="\/es\/walk-preview\/">Español<\/a>/);
  assert.match(PAGE, /<a class="lang" lang="en" hreflang="en" href="\/walk-preview\/">English<\/a>/);
  assert.match(read('sitemap.xml'), /<loc>https:\/\/safe-route\.app\/es\/walk-preview\/<\/loc>/);
});
