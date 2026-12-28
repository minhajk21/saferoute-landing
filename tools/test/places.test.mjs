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
test('a covered street does not push aside the town that was typed, nor open by itself', () => {
  const az = at('Phoenix', 'Arizona, United States', 33.45, -112.07), st = at('Phoenix Street', 'Bronx, New York, United States', 40.85, -73.86);
  assert.deepEqual(names([az, st], 'phoenix'), ['Phoenix', 'Phoenix Street']);
  assert.equal(P.matches(st, 'phoenix'), false);
  assert.equal(P.matches(at('Homerton', 'London, United Kingdom', 51.547, -0.042), 'home'), false);
  assert.equal(P.matches(at('M6 6PU', 'Salford, United Kingdom', 53.49, -2.29), 'm66pu'), true);
  assert.equal(P.matches(at('East 7th Street', 'New York, United States', 40.72, -73.98), 'e 7th st'), true);
  assert.equal(P.matches(at('4601 Market St', 'Philadelphia, United States', 39.95, -75.2), '4601 market street'), true);
});
test('a street called after a city names no city', () => {
  const ny = at('East Houston Street', 'New York, New York, United States', 40.72, -73.99), tx = at('Houston Street', 'Houston, Texas, United States', 29.76, -95.36);
  assert.equal(names([ny, tx], 'east houston st')[0], 'East Houston Street');
  const ldn = at('Charlotte Street', 'London, England, United Kingdom', 51.52, -0.135), nc = at('Charlotte Street', 'Charlotte, North Carolina, United States', 35.2, -80.8);
  assert.equal(P.order([ldn, nc], 'charlotte street')[0].lat, 51.52);
  const mo = at('48th and Baltimore', 'Kansas City, Missouri, United States', 39.04, -94.59), pa = at('Baltimore Avenue', 'Philadelphia, Pennsylvania, United States', 39.95, -75.21);
  assert.equal(P.order([mo, pa], '48th and baltimore philadelphia pa 19143')[0].lat, 39.95);
});
test('Dublin, Calais and Dieppe are not in the UK; its edges are', () => {
  for (const [lat, lng] of [[53.35, -6.26], [50.95, 1.85], [49.92, 1.08], [50.72, 1.6]]) assert.equal(P.countryOf({ lat, lng }), null, `${lat},${lng}`);
  for (const [lat, lng] of [[54.6, -5.93], [54.18, -6.34], [51.13, 1.31], [50.12, -5.53], [51.88, -5.27], [51.38, 1.44], [50.72, -1.88]]) assert.equal(P.countryOf({ lat, lng }), 'uk', `${lat},${lng}`);
});
test('a station and a sandwich shop say which they are, when the server does', () => {
  assert.equal(P.kindOf({ category: 'transit' }), 'Transport'); assert.equal(P.kindOf({ category: 'restaurant' }), 'Food and drink');
  assert.equal(P.kindOf({}), ''); assert.equal(P.kindOf({ category: 'constructor' }), '');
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
