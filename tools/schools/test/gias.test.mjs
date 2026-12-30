// node --test tools/schools/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOT_A_SCHOOL } from '../sources/gias.mjs';
import { readRowsFromTiles } from '../lib/tiles.mjs';

const TILES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'schools', 'data', 'tiles');

test('England’s secure units and secure academies are not on the map, and no other secure place is', () => {
  for (const t of ['Secure units', 'Academy secure 16 to 19']) assert.ok(NOT_A_SCHOOL.has(t), t);
  const { bySrc, index } = readRowsFromTiles(TILES), rows = bySrc.get('gias');
  assert.deepEqual(rows.filter(r => NOT_A_SCHOOL.has(r.type) || /\bsecure\b/i.test(`${r.type} ${r.name}`)).map(r => r.id), []);
  assert.equal(rows.length, index.sources.gias.rows);
  assert.ok(rows.length > 25000);
});
