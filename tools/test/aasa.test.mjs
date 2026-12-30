// node --test tools/test/*.test.mjs
// The file iOS reads to know which links SafeRoute may open. It must claim the
// shared walks under /w/ and nothing else: a wider claim would take the site's
// own pages into the app. open.safe-route.app serves the same bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const raw = readFileSync(join(ROOT, '.well-known', 'apple-app-site-association'));

test('one app, and only a version 1 walk under /w/', () => {
  const { applinks, ...rest } = JSON.parse(raw);
  assert.deepEqual(rest, {});
  assert.equal(applinks.details.length, 1);
  assert.deepEqual(applinks.details[0].appIDs, ['JAW852KL49.com.minhajkhan.SafeRoute']);
  assert.deepEqual(applinks.details[0].components.map(({ '/': path, '#': fragment }) => [path, fragment]), [['/w/', 'v=1&?*']]);
});
test('Pages serves the folder, and the bytes are the ones the subdomain has', () => {
  assert.ok(existsSync(join(ROOT, '.nojekyll')), 'without it Pages leaves out folders that begin with a dot');
  // Changing this file means changing the open.safe-route.app copy too.
  assert.equal(createHash('sha256').update(raw).digest('hex'), '799ae06ee8f32ae0da8920277acfe0b0ec433ff02312e5f4a6287680a3aa124a');
});
