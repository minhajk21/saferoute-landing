// node --test tools/test/*.test.mjs
// The homepage stays short and leads with the two things anyone can do; the
// release notes and their dated corrections are on /whats-new/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const HOME = read('index.html'), NEW = read('whats-new/index.html'), LOST = read('404.html');
const main = html => html.slice(html.indexOf('<main'), html.indexOf('</main>')).replace(/<!--[\s\S]*?-->/g, '');
const words = html => main(html).replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;

test('the homepage is short, and leads with street lights: a walk, then an address', () => {
  assert.ok(words(HOME) < 400, `${words(HOME)} words`);
  const m = main(HOME), order = ['<h1', 'street lights', 'Lighting records vary by city. We show you where we have none.', 'href="/walk-preview/"', 'action="/check/"', 'apps.apple.com', 'No iPhone?', '<h2'].map(s => m.indexOf(s));
  assert.ok(order.every((x, i) => x > 0 && (!i || x > order[i - 1])), String(order));
  assert.doesNotMatch(m, /Version 1\.\d|New in 1\.|Since 1\.|Correction,/);
});
test('what search engines and the App Store banner read is still there', () => {
  for (const s of ['<link rel="canonical" href="https://safe-route.app/">', 'name="apple-itunes-app" content="app-id=6768244297"', '"@type":"SoftwareApplication"', 'name="description"', 'Requires iOS '])
    assert.ok(HOME.includes(s), s);
  for (const c of ['New York', 'Hartford', 'Toronto', 'Mexico City', 'Scotland']) assert.ok(main(HOME).includes(c), c);
});
test('release notes and corrections moved whole, and old links to them arrive', () => {
  for (const id of ['new', 'since-1-4-3', 'since-1-4-2', 'schools-values', 'live', 'walk']) {
    assert.match(NEW, new RegExp(`id="${id}"`)); assert.doesNotMatch(HOME, new RegExp(`id="${id}"`)); assert.ok(HOME.includes(id), `redirect for #${id}`);
  }
  assert.match(NEW, /Correction, 24 October 2026/); assert.match(NEW, /Correction, 14 November 2026/);
  assert.match(NEW, /rel="canonical" href="https:\/\/safe-route\.app\/whats-new\/"/);
  assert.match(HOME, /href="\/whats-new\/"/);
  for (const [, src] of NEW.matchAll(/(?:src|href)="(\/assets\/[^"?]+)"/g)) assert.ok(existsSync(join(ROOT, src)), src);
  assert.doesNotMatch(NEW, /src="assets\//);
});
test('Walk is in the menu and footer of every page that is not generated', () => {
  for (const p of ['index.html', 'check/index.html', 'walk-preview/index.html', 'tonight/index.html', 'transparency/index.html', 'whats-new/index.html', 'privacy/index.html', 'privacy-choices/index.html', '404.html']) {
    const h = read(p), nav = h.slice(h.indexOf('<nav class="site-nav"'), h.indexOf('</nav>'));
    assert.match(nav, /href="\/walk-preview\/"[^>]*>Walk<\/a>/, p);
    assert.match(h.slice(h.lastIndexOf('<footer')), /href="\/walk-preview\/"[^>]*>Preview a walk<\/a>/, p);
  }
});
test('a name with no report leads to the Map, never a dead end', () => {
  for (const h of [HOME, LOST]) { assert.match(h, /'\/check\/#q=' \+ encodeURIComponent\(/); assert.doesNotMatch(h, /try another spelling/); }
});
