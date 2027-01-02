// node --test tools/test/*.test.mjs
// The words of a /check/ report: the resultWords block of check/index.html, run
// as the page runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../assets/places.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const page = readFileSync(join(ROOT, 'check', 'index.html'), 'utf8');
const a = page.indexOf('// ── BEGIN resultWords'), b = page.indexOf('// ── END resultWords');
assert.ok(a > 0 && b > a, 'markers not found');
const line = re => { const m = page.match(re); assert.ok(m, String(re)); return m[0]; };
const W = new Function('fmt', `
  ${line(/^const BAND = .*$/m)}
  ${line(/^const bandOf = .*$/m)}
  ${line(/^function byCount\(.*$/m)}
  ${line(/^const TOD3 = .*$/m)}
  ${line(/^function esc\(.*$/m)}
  ${page.slice(a, b)}
  return { scaleNote, missingNote, mixRows, patrolNote, todHtml, uncoveredWhy, resultSentence, UK_OWN_SCALE };`)(n => Number(n).toLocaleString('en-US'));
const plain = h => h.replace(/<[^>]*>/g, ' ');

test('a UK police area without its own scale is told so, one with it is not', () => {
  const own = W.scaleNote({ region: 'uk', policeForce: 'merseyside' }), none = W.scaleNote({ region: 'uk', policeForce: 'nottinghamshire' });
  assert.match(own, /its own scale/); assert.doesNotMatch(own, /inner London/);
  assert.match(none, /The Nottinghamshire police area has no scale of its own yet/); assert.match(none, /inner London/);
  assert.match(W.scaleNote({ region: 'uk', policeForce: null }), /no scale of its own/, 'unknown force: the careful answer');
  assert.match(W.scaleNote({ region: 'uk', policeForce: 'constructor' }), /no scale of its own/);
  assert.match(W.scaleNote({ region: 'philly' }), /other places in Philadelphia/);
  assert.doesNotMatch(W.scaleNote({ region: 'philly' }), /high-impact/);
  assert.match(W.scaleNote({ region: 'mexicocity' }), /figures cover high-impact crimes only\.$/, 'the same words as the walk preview');
});
test('what a UK count leaves out is said when the server says so, and only then', () => {
  assert.equal(W.missingNote({}), '');
  assert.equal(W.missingNote({ noPosition: { force: 'avon-and-somerset', name: 'Avon and Somerset Constabulary' } }), ' Some reports here have no position and aren’t counted.');
  assert.match(W.missingNote({ noSupplyPart: { name: 'Greater Manchester Police', share: 0.11 } }), /^ About 11% of this circle belongs to Greater Manchester Police, .* reports there are missing\.$/);
  assert.doesNotMatch(W.missingNote({ noSupplyPart: { name: '<img src=x>', share: 0.5 } }), /<img/);
  assert.equal(W.missingNote({ noSupplyPart: {} }), '');
  assert.match(W.missingNote({ otherTowns: { share: 0.34 } }), /^ About 34% of this circle is outside the area the city’s data covers\./);
  assert.equal(W.missingNote({ otherTowns: { share: 0.02 } }), '');
});
test('the kinds listed add up to the total, and always name robbery and sexual offences', () => {
  const kinds = [['other-theft', 900], ['drugs', 500], ['burglary', 400], ['vehicle-crime', 300], ['public-order', 200], ['shoplifting', 100], ['robbery', 9], ['sexual-offences', 4]];
  const d = { totalIncidents: 2413, breakdown: kinds.map(([category, count]) => ({ category, count, weight: 1 })) };
  const m = W.mixRows(d);
  assert.deepEqual(m.rows.map(r => r.category).slice(-2), ['robbery', 'sexual-offences']);
  assert.equal(m.rows.reduce((n, r) => n + r.count, 0) + m.rest, 2413);
  assert.equal(m.restKinds, 1);
  assert.match(W.patrolNote(d), /where police patrol/);
  assert.equal(W.patrolNote({ breakdown: [{ category: 'robbery', count: 3 }] }), '');
});
test('the time-of-day bars are shares, with the hours spelled out', () => {
  const t = plain(W.todHtml([.48, .211, .071, .142, .061, .035], false));
  assert.match(t, /48%/); assert.match(t, /Evenings \(6 p\.m\. to midnight\) have about 27%/); assert.match(t, /nights \(midnight to 6 a\.m\.\) about 11%/);
  assert.match(t, /Day” is 12 hours long/);
  assert.match(W.todHtml([.9, .097, .003, 0, 0, 0], true), /&lt;1%|<1%/);
});
test('New Orleans is calls everywhere, never reports or incidents', () => {
  const s = W.resultSentence({ covered: true, region: 'neworleans', safetyScore: 50, band: 'elevated', totalIncidents: 1200 }, 'Bourbon Street') + plain(W.todHtml([.5, .1, .1, .1, .1, .1], true));
  assert.match(s, /1,200 crime-related 911 calls/); assert.doesNotMatch(s, /reported|incident/i);
});
test('no data is never good news, and says whose figures are missing', () => {
  assert.match(W.uncoveredWhy({ policeForce: 'greater-manchester' }, { lat: 53.48, lng: -2.24 }), /The police force for this area, Greater Manchester, hasn’t published/);
  assert.match(W.uncoveredWhy({}, { lat: 42.04, lng: -87.7 }), /Chicago figures .* don’t reach here/);
  assert.match(W.uncoveredWhy({ region: 'longbeach', policeForce: 'LBPD' }, { lat: 33.81, lng: -118.08 }), /^Too few reports are on record here to give a score\.$/, 'in the city, so it is not the police who publish nothing');
  assert.match(W.uncoveredWhy({ region: 'neworleans', policeForce: 'NOPD' }, { lat: 30, lng: -90 }), /^Too few calls /);
  assert.match(W.resultSentence({ covered: false, region: 'longbeach' }, 'El Dorado Lakes'), /too few reports here for a score\. That doesn’t mean it is safe/);
  assert.match(W.uncoveredWhy({}, { lat: 48.85, lng: 2.35 }), /26 US cities/);
  assert.match(W.resultSentence({ covered: false }, 'Evanston'), /doesn’t mean it is safe/);
  assert.match(W.resultSentence({ available: false }, 'Leeds'), /Couldn’t load/);
});
test('every report is announced, and an old place leaves the address bar', () => {
  assert.match(page, /<p id="said" class="sr-only" role="status">/);
  assert.equal(page.split('sayResult(resultSentence(d, name))').length - 1, 2, 'a search and a moved map');
  assert.ok(page.split('forgetPlaceInUrl(lat, lng)').length - 1 >= 3);
});
