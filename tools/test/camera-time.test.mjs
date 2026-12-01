// node --test tools/test/*.test.mjs
// I122: /check/'s New York camera popups say when each still was published or
// last updated, and carry NYSDOT's no-warranty line, as SafeRoute told NYSDOT
// they would (511NY Developer Access Agreement). This runs the page's own
// loadDatedStill (check/index.html) against stand-ins for fetch, URL and the
// clock: NYSDOT's proxied stills answer 200 with Last-Modified, NYC DOT's a
// 302 that redirect:'manual' turns into an opaqueredirect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const page = readFileSync(join(ROOT, 'check', 'index.html'), 'utf8');
const ago = /^const ago = .*$/m.exec(page)?.[0];
const from = page.indexOf('let camLoad=null');
const fnAt = page.indexOf('async function loadDatedStill');
const block = from >= 0 && fnAt > from ? page.slice(from, page.indexOf('\n}\n', fnAt) + 3) : null;

const URL_A = 'https://api.test/public/camera-image?region=nyc&id=NY511-1';
const NOW = Date.parse('2026-12-01T12:00:00Z');
const CADENCE = 'stills refresh every few minutes';
const LM = minAgo => new Date(NOW - minAgo * 60000).toUTCString();

// One page's worth of the camera-time code, with its own fetch, URL and clock.
function pageWith(fetchImpl) {
  assert.ok(ago && block, 'ago or the loadDatedStill block not found in check/index.html');
  const calls = [], revoked = [];
  let n = 0;
  const fakeURL = { createObjectURL: () => `blob:test/${++n}`, revokeObjectURL: u => revoked.push(u) };
  const clock = { now: () => NOW, parse: s => Date.parse(s) };
  const fetchSpy = (url, opts) => { calls.push({ url, opts }); return fetchImpl(url, opts, calls.length); };
  const api = new Function('fetch', 'URL', 'Date', `${ago}\n${block}\nreturn { loadDatedStill, updatedAgo, shown: () => camShown };`)(fetchSpy, fakeURL, clock);
  const img = { dataset: { still: URL_A }, src: 'data:image/gif;base64,placeholder' };
  const when = { dataset: { cadence: CADENCE }, textContent: CADENCE };
  return { ...api, calls, revoked, img, when };
}
const ok = lastModified => ({
  type: 'cors', ok: true, status: 200,
  headers: { get: h => (h.toLowerCase() === 'last-modified' ? lastModified ?? null : null) },
  blob: async () => ({ size: 1 }),
});
const redirect = () => ({ type: 'opaqueredirect', ok: false, status: 0, headers: { get: () => null } });

test('NYSDOT (proxied): fetched once, shown from a blob, "Updated N min ago" from Last-Modified', async () => {
  const p = pageWith(async () => ok(LM(6)));
  await p.loadDatedStill(p.img, p.when, false);
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].url, URL_A);
  // No credentials, no referrer, and a redirect is never followed.
  assert.equal(p.calls[0].opts.redirect, 'manual');
  assert.equal(p.calls[0].opts.referrerPolicy, 'no-referrer');
  assert.equal(p.calls[0].opts.credentials, 'omit');
  assert.match(p.img.src, /^blob:/);
  assert.equal(p.when.textContent, 'Updated 6 min ago');
  assert.equal(+p.when.dataset.t, NOW - 6 * 60000);
});

test('NYC DOT (a 302 to nyctmc.org): the <img> loads it, and the time is the one printed on it', async () => {
  const p = pageWith(async () => redirect());
  await p.loadDatedStill(p.img, p.when, false);
  assert.equal(p.img.src, URL_A);
  assert.equal(p.when.textContent, 'Time is printed on the image');
  assert.equal(p.when.dataset.t, undefined);
});

test('no readable time: the cadence stays, and a failed fetch falls back to the <img>', async () => {
  const none = pageWith(async () => ok(null));
  await none.loadDatedStill(none.img, none.when, false);
  assert.match(none.img.src, /^blob:/);
  assert.equal(none.when.textContent, CADENCE);
  const failed = pageWith(async () => { throw new TypeError('Failed to fetch'); });
  await failed.loadDatedStill(failed.img, failed.when, false);
  assert.equal(failed.img.src, URL_A);
  assert.equal(failed.when.textContent, CADENCE);
  const refused = pageWith(async () => ({ type: 'cors', ok: false, status: 429, headers: { get: () => null } }));
  await refused.loadDatedStill(refused.img, refused.when, false);
  assert.equal(refused.img.src, URL_A);
  assert.equal(refused.when.textContent, CADENCE);
});

test('a re-poll never keeps an earlier frame\'s time, and lets the earlier frame go', async () => {
  const p = pageWith(async (url, opts, i) => { if (i === 1) return ok(LM(2)); throw new TypeError('offline'); });
  await p.loadDatedStill(p.img, p.when, false);
  const first = p.img.src;
  assert.equal(p.when.textContent, 'Updated 2 min ago');
  await p.loadDatedStill(p.img, p.when, true);
  assert.equal(p.when.textContent, CADENCE);
  assert.equal(p.when.dataset.t, undefined);
  // The fallback asks the <img> for a fresh address.
  assert.match(p.img.src, /^https:\/\/api\.test\/public\/camera-image\?region=nyc&id=NY511-1&t=\d+$/);
  assert.deepEqual(p.revoked, [first]);
  assert.equal(p.shown(), null);
});

test('a load overtaken by a newer one changes nothing', async () => {
  let release;
  const slow = new Promise(r => { release = r; });
  const p = pageWith(async (url, opts, i) => {
    if (i === 1) { await slow; if (opts.signal.aborted) throw new DOMException('aborted', 'AbortError'); return ok(LM(30)); }
    return ok(LM(1));
  });
  const a = p.loadDatedStill(p.img, p.when, false);
  await p.loadDatedStill(p.img, p.when, true);
  release(); await a;
  assert.equal(p.when.textContent, 'Updated 1 min ago');
});

test('updatedAgo: minutes, then hours, then days; never below "just now"', () => {
  const p = pageWith(async () => ok(null));
  assert.equal(p.updatedAgo(NOW - 20000), 'Updated just now');
  assert.equal(p.updatedAgo(NOW + 5 * 60000), 'Updated just now');   // a device clock behind the server's
  assert.equal(p.updatedAgo(NOW - 60000), 'Updated 1 min ago');
  assert.equal(p.updatedAgo(NOW - 3 * 3600000), 'Updated 3 h ago');
  assert.equal(p.updatedAgo(NOW - 3 * 86400000), 'Updated 3 days ago');
});

test('the popup: New York stills wait for loadDatedStill, and every New York camera carries the no-warranty line', () => {
  // The same words as the app's About credit ("…, which makes no warranty regarding the data").
  assert.match(page, /^const NY_NO_WARRANTY = 'NYSDOT makes no warranty regarding the data\.';$/m);
  assert.match(page, /const dated = camRegion==='nyc';/);
  assert.match(page, /\$\{dated \? `data-still="\$\{esc\(still\(c\)\)\}" src="\$\{BLANK_IMG\}"` : `src="\$\{still\(c\)\}"`\}/);
  assert.match(page, /\$\{dated\?`<div class="src">\$\{NY_NO_WARRANTY\}<\/div>`:''\}/);
});
