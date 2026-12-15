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
// And of 10 December 2026 (owner: "fix both wording issues"):
//   - Philadelphia's night page still said its reported incidents "happen"
//     between 6pm and 6am, in its lead, description, FAQ, chart and notice,
//     though the times are dispatch times. New Orleans' notice said "reported
//     incidents", though its figures are 911 calls.
//   - /tonight/ said "No push notifications" and "No alerts". Since 27 August
//     2026 (app 1.3.0) the app has two opt-in notifications, "Area heads-up"
//     and "Fresh incident nearby".
//   - New Orleans' night page said a quiet neighborhood's few incidents
//     "mostly happen at night", though its times are when calls were logged.
// And of 15 December 2026: the same two cities' area pages and /check/ still
// headed their chart "When it happens".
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

// Philadelphia's times are when police were dispatched: the only "happen"
// left on its night page is the methodology saying so.
test('Philadelphia night page: says dispatch times, never that incidents "happen" at an hour', () => {
  const p = join(ROOT, 'safety', 'philly', 'night', 'index.html');
  if (!existsSync(p)) return;                   // no night page, nothing to say
  const html = readFileSync(p, 'utf8');
  const happen = html.match(/[^.>"]*\bhappen\w*[^.<"]*/g) || [];
  assert.deepEqual(happen.map(s => s.trim()), ['Philadelphia publishes when police were sent, not when an incident happened'],
    'every other "happen" on this page would claim an occurrence time');
  assert.match(html, /<p class="lead"><strong>\d+%<\/strong> of Philadelphia's reported incidents have dispatch times between 6pm and 6am/);
  assert.match(html, /<meta name="description" content="\d+% of Philadelphia reported incidents have dispatch times between 6pm and 6am/);
  assert.match(html, /aria-label="When police were dispatched to reported incidents in Philadelphia:/);
  assert.match(html, /<figcaption>When police were dispatched to reported incidents across Philadelphia,/);
  assert.match(html, /These figures describe <strong>when police were dispatched to reported incidents<\/strong>/);
});

// The notice names each page's own noun; every other night page keeps the
// default words.
test('night pages: the notice names what the figures count', () => {
  const pages = nightPages();
  for (const p of pages) {
    const html = readFileSync(p, 'utf8');
    const city = rel(p).split('/')[1];
    const want = city === 'philly' ? 'when police were dispatched to reported incidents'
      : city === 'neworleans' ? 'when crime-related 911 calls happen'
      : 'when reported incidents happen';
    assert.ok(html.includes(`These figures describe <strong>${want}</strong>`), `${city}: notice should say "${want}"`);
  }
});

// Both notifications exist (opt-in, silent, rate-limited), so the page must
// not deny them anywhere, its <head> (the link preview) included.
test('/tonight/: does not say there are no alerts or notifications', () => {
  const html = readFileSync(join(ROOT, 'tonight', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /\bno (push )?(alerts|notifications)\b|not an alert system/i);
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.match(main.replace(/\s+/g, ' '), /two silent notifications, both off until you switch them on/);
});

// Neither city's times are when incidents happened, so neither night page
// says a quiet area's few incidents "mostly happen at night".
test('night pages: Philadelphia and New Orleans say incidents "fall" at night, not "happen"', () => {
  for (const city of ['philly', 'neworleans']) {
    const p = join(ROOT, 'safety', city, 'night', 'index.html');
    if (!existsSync(p)) continue;
    const html = readFileSync(p, 'utf8');
    assert.doesNotMatch(html, /incidents mostly happen/, `${city}: still says incidents "mostly happen at night"`);
    assert.match(html, /whose few incidents mostly fall at night/, `${city}: the ranking note`);
  }
});

// Their area pages and /check/ say what the clock time is, in the same words.
test('Philadelphia and New Orleans area pages and /check/ do not say "When it happens"', () => {
  const SAYS = {
    philly: { heading: 'When police were dispatched', source: 'from police dispatch times.' },
    neworleans: { heading: 'When calls come in', source: 'from the time each call was logged.' },
  };
  const check = readFileSync(join(ROOT, 'check', 'index.html'), 'utf8');
  for (const [city, { heading, source }] of Object.entries(SAYS)) {
    assert.ok(check.includes(`${city}: '${heading}'`), `/check/: ${city}'s heading should be "${heading}"`);
    const dir = join(ROOT, 'safety', city);
    const charts = readdirSync(dir).map(a => join(dir, a, 'index.html'))
      .filter(p => existsSync(p) && /<div class="tod">/.test(readFileSync(p, 'utf8')) && !p.includes('/night/'));
    assert.ok(charts.length > 0, `${city}: no area page with a chart`);
    for (const p of charts) {
      const html = readFileSync(p, 'utf8');
      assert.doesNotMatch(html, /When it happens|reported incidents happen|incident timestamps|dispatch timestamps/, rel(p));
      assert.ok(html.includes(`<h2>${heading}</h2>`), `${rel(p)}: heading`);
      assert.ok(html.includes(source), `${rel(p)}: where the times come from`);
    }
  }
});
