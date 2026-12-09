// node --test tools/test/*.test.mjs
// Wording fixes of 9 December 2026 (1.5 scope, Appendix A items 2, 3 and 5),
// on the built pages. Run after render-pages.mjs.
//   - Night pages: cta() ends its heading "at night?", and the night page
//     passed it "<city> at night", so all 16 read "Walking in Boston at night
//     at night?".
//   - Night pages: the methodology said every incident "carries an occurrence
//     time". Philadelphia publishes when police were dispatched, and New
//     Orleans when each 911 call was logged, not when the incident happened.
//   - /tonight/: its app card promised "lit-street routing, and safe places
//     open now". The app shows how much of each route is mapped as lit but
//     neither routes nor ranks by lighting, and checks no opening hours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = p => p.slice(ROOT.length + 1);
const nightPages = () => readdirSync(join(ROOT, 'safety'))
  .map(c => join(ROOT, 'safety', c, 'night', 'index.html')).filter(existsSync);

test('night pages: the app card heading says "at night" once', () => {
  const pages = nightPages();
  assert.ok(pages.length > 0, 'no night pages found');
  const bad = pages.filter(p => /at night at night/i.test(readFileSync(p, 'utf8')));
  assert.deepEqual(bad.map(rel), []);
});

// Cities whose published clock time is not when the incident happened, and
// what their methodology says the time is instead.
const NOT_OCCURRENCE = {
  philly: /carries its dispatch time/,
  neworleans: /carries the time it was logged/,
};
test('night pages: Philadelphia and New Orleans do not call their times occurrence times', () => {
  for (const [city, says] of Object.entries(NOT_OCCURRENCE)) {
    const p = join(ROOT, 'safety', city, 'night', 'index.html');
    if (!existsSync(p)) continue;               // no night page, nothing to say
    const html = readFileSync(p, 'utf8');
    assert.doesNotMatch(html, /occurrence time/, `${city}: still says "occurrence time"`);
    assert.match(html, says, `${city}: the methodology says what its time is`);
    assert.match(html, /not when (an )?incidents? happened/, `${city}: says it is not when the incident happened`);
  }
});

// Only the app card: a dated correction quoting the old words may follow it.
test('/tonight/: the app card promises no lit-street routing and no "open now"', () => {
  const html = readFileSync(join(ROOT, 'tonight', 'index.html'), 'utf8');
  const at = html.indexOf('<div class="cta">');
  assert.ok(at >= 0, 'app card not found in tonight/index.html');
  const card = html.slice(at, html.indexOf('</div>', at));
  assert.doesNotMatch(card, /lit-street routing|routing by lighting|open now/i);
});
