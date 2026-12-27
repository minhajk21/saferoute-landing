// node --test tools/test/*.test.mjs
// assets/places.js: the order a search's results are shown in, what tells two
// alike apart, and how a distance reads. Pure functions, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../assets/places.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = globalThis.SRPlaces;
const at = (name, address, lat, lng) => ({ name, address, lat, lng });
const names = (items, text) => P.order(items, text).map(r => r.name);

test('the boxes are the home-values index’s own, plus Mexico City', () => {
  const regions = JSON.parse(readFileSync(join(ROOT, 'prices/data/index.json'), 'utf8')).regions.filter(r => r.id !== 'uk');
  const want = Object.fromEntries(regions.map(r => [r.id, r.bbox]));
  const have = Object.fromEntries(Object.entries(P.AREAS).filter(([k]) => k !== 'mexicocity').map(([k, a]) => [k, a.slice(1)]));
  assert.deepEqual(have, want);
});
test('a typed house number comes above the bare street, and nothing is dropped', () => {
  const list = [at('Market Street', 'Philadelphia, Pennsylvania, United States', 39.952, -75.18), at('4601 Market Street', 'Philadelphia, Pennsylvania 19139, United States', 39.957, -75.213)];
  assert.deepEqual(names(list, '4601 market st'), ['4601 Market Street', 'Market Street']);
});
test('the city that was typed comes first', () => {
  const list = [at('McPherson Square', 'Washington, District of Columbia, United States', 38.902, -77.034), at('McPherson Square', 'Philadelphia, Pennsylvania, United States', 39.995, -75.127)];
  assert.match(P.order(list, 'mcpherson square philadelphia')[0].address, /Philadelphia/);
});
test('a covered place comes above one with no data, and equals keep the server’s order', () => {
  const list = [at('Brixton', 'Queensland, Australia', -23.5, 144.8), at('Brixton', 'London, England, United Kingdom', 51.462, -0.114), at('Brixton Hill', 'London, England, United Kingdom', 51.45, -0.12)];
  const got = P.order(list, 'brixton');
  assert.deepEqual(got.map(r => r.lat), [51.462, 51.45, -23.5]);
});
test('“home” is not the Jones Funeral Home; “times sq” is Times Square', () => {
  assert.equal(P.matches(at('Jones Funeral Home', 'New Orleans, Louisiana, United States', 29.95, -90.07), 'home'), false);
  assert.equal(P.matches(at('Times Square', 'New York, New York, United States', 40.758, -73.985), 'times sq'), true);
  assert.equal(P.matches(at('46 Market Street', '', 39.9, -75.2), '4601 market st'), false, 'a number has to be the whole number');
});
test('Mexico City is not in the First Mexican Empire', () => {
  assert.equal(P.tidy(at('Zócalo', 'First Mexican Empire, Mexico', 19.4326, -99.1332)).address, 'Mexico City, Mexico');
  assert.equal(P.tidy(at('Zócalo', 'Mexico City, First Mexican Empire, Mexico', 19.4326, -99.1332)).address, 'Mexico City, Mexico');
});
test('two results that read alike each say something that differs', () => {
  const twins = [at('High Street', 'Bristol, England, United Kingdom', 51.455, -2.59), at('High Street', 'Bristol, England, United Kingdom', 51.495, -2.59), at('Other', 'Bristol', 51.4, -2.6)];
  const [a, b, c] = P.twinNotes(twins, null);
  assert.ok(a && b && a !== b); assert.equal(c, '');
  assert.match(b, /^2\.8 mi north of the first one$/);
  assert.match(P.twinNotes(twins, { lat: 51.455, lng: -2.6, label: 'your start' })[0], /^690 m east of your start$/);
});
test('feet and miles in the US, miles for longer UK distances, metres elsewhere', () => {
  assert.equal(P.dist(100, 'us'), '330 ft'); assert.equal(P.dist(1609, 'us'), '1.0 mi');
  assert.equal(P.dist(400, 'uk'), '400 m'); assert.equal(P.dist(3219, 'uk'), '2.0 mi');
  assert.equal(P.dist(400, 'ca'), '400 m'); assert.equal(P.dist(2000, 'mx'), '2.0 km');
});
test('Scotland and Greater London are told apart, by order only', () => {
  assert.equal(P.likelyCovered(at('Royal Mile', 'Edinburgh, Scotland, United Kingdom', 55.95, -3.19)), false);
  assert.equal(P.likelyCovered(at('Brixton', 'London, England, United Kingdom', 51.46, -0.11)), true);
});
