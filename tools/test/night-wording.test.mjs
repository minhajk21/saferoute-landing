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
//     open now". The app shows how much of each route has lights on record but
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
// And of 15 December 2026:
//   - The same two cities' area pages and /check/ still headed their chart
//     "When it happens", and said incidents "are reported" or "are dispatched"
//     at an hour. New Orleans' night page still said "happens" of its calls.
//   - Los Angeles' pages gave counts without their period, which the homepage
//     says every page names.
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
  assert.match(html, /<p class="lead">About <strong>\d+%<\/strong> of Philadelphia's reported incidents have dispatch times between 6pm and 6am/);
  assert.match(html, /<meta name="description" content="About \d+% of Philadelphia reported incidents have dispatch times between 6pm and 6am/);
  assert.match(html, /aria-label="When police were dispatched to reported incidents in Philadelphia:/);
  assert.match(html, /<figcaption>When police were dispatched to reported incidents across Philadelphia,/);
  assert.match(html, /These figures describe <strong>when police were dispatched to reported incidents<\/strong>/);
});

// New Orleans' times are when each call was logged.
test('New Orleans night page: says when calls come in, never that they "happen" at an hour', () => {
  const p = join(ROOT, 'safety', 'neworleans', 'night', 'index.html');
  if (!existsSync(p)) return;
  const html = readFileSync(p, 'utf8');
  const happen = html.match(/[^.>"]*\bhappen\w*[^.<"]*/g) || [];
  assert.deepEqual(happen.map(s => s.trim()), ['New Orleans publishes when calls were logged, not when incidents happened']);
  assert.match(html, /<p class="lead">About <strong>\d+%<\/strong> of New Orleans's crime-related 911 calls come in between 6pm and 6am/);
  assert.match(html, /<meta name="description" content="About \d+% of New Orleans crime-related 911 calls come in between 6pm and 6am/);
  assert.match(html, /\d+% of what police were called to there comes in between 6pm and 6am/);
  assert.match(html, /That is a description of when calls come in, not a verdict/);
  assert.match(html, /aria-label="When crime-related 911 calls were logged in New Orleans:/);
  assert.match(html, /<figcaption>When crime-related 911 calls were logged across New Orleans,/);
});

// The notice names each page's own noun; every other night page keeps the
// default words.
test('night pages: the notice names what the figures count', () => {
  const pages = nightPages();
  for (const p of pages) {
    const html = readFileSync(p, 'utf8');
    const city = rel(p).split('/')[1];
    const want = city === 'philly' ? 'when police were dispatched to reported incidents'
      : city === 'neworleans' ? 'when crime-related 911 calls come in'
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
  for (const [city, noun] of [['philly', 'incidents'], ['neworleans', 'calls']]) {
    const p = join(ROOT, 'safety', city, 'night', 'index.html');
    if (!existsSync(p)) continue;
    const html = readFileSync(p, 'utf8');
    assert.doesNotMatch(html, /(incidents|calls) mostly happen/, `${city}: still says incidents "mostly happen at night"`);
    assert.match(html, new RegExp(`whose few ${noun} mostly fall at night`), `${city}: the ranking note`);
  }
});

// Their area pages and /check/ say what the clock time is, in the same words.
test('Philadelphia and New Orleans area pages and /check/ do not say "When it happens"', () => {
  const SAYS = {
    philly: { heading: 'When police were dispatched', source: 'from police dispatch times.' },
    neworleans: { heading: 'When calls come in', source: 'from the time each call was logged.' },
  };
  const check = readFileSync(join(ROOT, 'check', 'index.html'), 'utf8');
  assert.ok(check.includes("${TOD_HEADING[d.region]||'When it happens'}"), '/check/: the chart takes its heading from TOD_HEADING');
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

test('Philadelphia and New Orleans area pages say what happened at those hours', () => {
  const SAYS = {
    philly: /of incidents (in [^<"]+? )?\(serious ones count for more\) have dispatch times /,
    neworleans: /of calls (in [^<"]+? )?\(serious ones count for more\) come in /,
  };
  for (const [city, says] of Object.entries(SAYS)) {
    const dir = join(ROOT, 'safety', city);
    let read = 0;
    for (const a of readdirSync(dir)) {
      const p = join(dir, a, 'index.html');
      if (a === 'night' || !existsSync(p)) continue;
      const html = readFileSync(p, 'utf8');
      if (!/between 6 p\.m\. and 6 a\.m\./.test(html)) continue;
      read++;
      assert.match(html, says, rel(p));
      assert.doesNotMatch(html, /(incidents|calls)[^<".]*\(serious ones count for more\) are (reported|dispatched) |come in the evening|calls happen/, rel(p));
      if (city === 'neworleans') assert.doesNotMatch(html, /Incidents spread across the day/, rel(p));
    }
    assert.ok(read > 0, `${city}: no area page says how much falls at night`);
  }
  for (const p of ['index.html', join('night', 'index.html')])
    assert.doesNotMatch(readFileSync(join(ROOT, 'safety', 'neworleans', p), 'utf8'), /dispatch clock time/, `neworleans/${p}`);
});

// "Every page says what period its counts cover" (homepage). A city's pages
// share one, except in Los Angeles, whose feed goes back further in some areas
// than in others: there each area names the one its index was worked out over,
// as /check/ does, and the city's pages the range.
test('every safety page names the period its counts cover', () => {
  assert.match(readFileSync(join(ROOT, 'index.html'), 'utf8'), /Every page says what period its counts cover/);
  assert.ok(readFileSync(join(ROOT, 'check', 'index.html'), 'utf8').includes('within 1&nbsp;km${span?` over ${span}'), "/check/'s count names its period");
  const months = days => Math.max(1, Math.round(days / 30.44));
  const bad = [];
  let areas = 0;
  for (const city of readdirSync(join(ROOT, 'safety'))) {
    const dir = join(ROOT, 'safety', city), data = join(ROOT, 'tools', 'data-cache', city);
    if (!existsSync(join(dir, 'index.html'))) continue;
    const districts = existsSync(join(dir, 'district')) ? readdirSync(join(dir, 'district')).map(d => join('district', d)) : [];
    const own = [], isArea = a => existsSync(join(data, `${a}.json`)) && !JSON.parse(readFileSync(join(data, `${a}.json`), 'utf8')).noScore;   // no figures, no period
    for (const a of [...readdirSync(dir).filter(isArea), 'night', ...districts, '']) {   // the areas first
      const p = join(dir, a, 'index.html');
      if (!existsSync(p)) continue;
      const html = readFileSync(p, 'utf8');
      const credit = html.match(/covering the (month|[\d–]+ months) to /)?.[1];
      const says = (what, ok) => { if (!ok) bad.push(`${rel(p)}: ${what}`); };
      says('the credit names no period', credit);
      if (!credit) continue;
      const short = credit.replace(/^month$/, '1 month');
      if (!isArea(a)) {                                          // hub, night or district page
        says('the chip disagrees with the credit', html.includes(`<span>covers ${short}${city === 'la' ? ', by neighborhood' : ''}</span>`));
        if (city === 'la') says('not the range of its areas', short === `${months(Math.min(...own))}–${months(Math.max(...own))} months`);
        continue;
      }
      areas++;
      const { windowDays, totalIncidents } = JSON.parse(readFileSync(join(data, `${a}.json`), 'utf8'));
      if (city === 'la' && windowDays) own.push(windowDays);
      // The lead, and the "most common crime" answer on the page and in its JSON-LD.
      const over = [...html.matchAll(/ over the (month|[\d–]+ months) to /g)].map(m => m[1]);
      says('the lead or the answer', over.length >= (html.includes('No dominant category') ? 1 : 3) && over.every(o => o === credit));
      says('the chip', html.includes(` · ${short.toUpperCase()} OF DATA</p>`));
      if (!windowDays) continue;                                 // a partial refresh: the city's period stands in
      // A quiet area's own days start at its first few reports, not the feed's.
      const off = Math.abs(parseInt(short, 10) - months(windowDays));
      says(`${short} for an index worked out over ${windowDays} days`, city === 'la' ? off === 0 : off <= 1 || totalIncidents < 50);
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(areas > 2000, `${areas} area pages read`);
});

test('/check/ and the safety pages name a period the same way', () => {
  const from = (file, start, end) => {
    const src = readFileSync(join(ROOT, file), 'utf8'), at = src.indexOf(start);
    assert.ok(at >= 0, `${file}: windowPhrase not found`);
    return src.slice(at, src.indexOf(end, at) + end.length);
  };
  const page = new Function(`${from('tools/render-pages.mjs', 'const windowPhrase = ', '\n};')} return windowPhrase;`)();
  const check = new Function(`${from('check/index.html', 'function windowPhrase(', '; }')} return windowPhrase;`)();
  for (const days of [null, 0, 7, 13, 14, 30, 45, 46, 345, 365, 760, 761, 896, 1830, 1831]) assert.equal(check(days), page(days), `${days} days`);
  assert.equal(page(896), 'the 29 months');
  assert.equal(page([666, 969]), 'the 22–32 months');
  assert.equal(page([352, 360]), 'the 12 months');
  assert.equal(page([30, 345]), 'the 1–11 months');
});
