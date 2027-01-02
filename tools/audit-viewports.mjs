#!/usr/bin/env node
// tools/audit-viewports.mjs
//
// Loads the site's page types at a matrix of real screen sizes in headless
// Chrome and reports what the layout actually does at each — so "does it fit
// this screen?" is a measurement, not a guess, and can be re-run after any
// change.
//
// WHY THIS EXISTS
// Layout bugs here have all been size-specific and invisible at the size they
// were written at: four homepage cards that broke 3+1 only at laptop widths, a
// header that stacked only on phones, and a map fixed at 560px tall that used
// under 40% of a large monitor. Each was found by eye, by chance. This checks
// every page type at every size in a few minutes.
//
// WHAT IT CHECKS
//   overflow   the page scrolls sideways (FAIL — content is cut off; measured
//              against the device width, see AUDIT). Any exception must be
//              listed in KNOWN_OVERFLOW, which is empty and should stay so
//   offender   the widest element causing it, when it does
//   map fill   on map pages, how much of the viewport the map uses once
//              scrolled to it, against a target that fits what that map is for
//              (see MAPS) — and on stacked phone layouts, a band rather than a
//              floor, because a full-height map traps scrolling on touch
//   area       the share of the SCREEN (width x height) the map covers on
//              arrival and after a search. Height alone hid the old /check/
//              layout: its map was 93% of the height once scrolled to, but a
//              third of the screen on arrival.
//   pane       on /check/, that the side pane stays inside <main>
//   header     on every page type at every size (FAIL unless noted):
//     - ONE row: the wordmark and every visible nav item share a centre line.
//       It used to wrap to two rows at 372-375px on / and /tonight/ only
//       (their gutter was 2px wider), so an iPhone SE saw a 95px bar there
//       and a 61px one on the next tab.
//     - the SAME height on every page type at the same size — the check that
//       would have caught that drift, which no single page shows.
//     - Map and Safety index are visible and at least 24x24px, phones
//       included: phones once lost both, and the Map was then unreachable
//       from 127 pages.
//     - the current tab carries aria-current="page" — and only it (the
//       homepage and the 404 page mark none) — so the one thing colour and an
//       underline say to a sighted reader is said to a screen reader too.
//
// THE /check/ APP-SHELL CONTRACT (/check/ and /check/?schools, FAIL unless noted)
// /check/ is an app shell, not a page with a map in it. Each rule below was a
// real regression or a near-miss during the redesign that made it one, so each
// is locked in here rather than trusted to review:
//   desktop (>= 861 wide, >= 540 tall)
//     - the page never scrolls (document height = viewport). Anything taller
//       must live inside the pane, which scrolls; a page that scrolls again is
//       the old layout creeping back, and puts the search off-screen.
//     - the map sits directly under the header and runs to the right edge
//       (full-bleed); with the schools layer on, the schools toolbar is the
//       top strip of the map's stage and the map sits directly under it.
//     - the map covers the acceptance share of the screen AREA (A1: 50% at
//       861px, 55% at 1024, 63% at 1280, 66% at 1366, 67% at 1440, 70% at
//       1920, 74% at 2560), on arrival and after a search, and the page is
//       still at the top after a search (a search that scrolls the page moved
//       the search box away from the reader who might want a second one).
//     - the pane is on screen, ends at the bottom of the viewport and scrolls
//       itself (overflow-y auto/scroll); the h1 and the search box are fully
//       on screen under the header.
//   every size
//     - exactly one visible h1, and the lead (#lead) is shown on arrival: both
//       carry the page's SEO, and a fold-the-intro feature must only ever fold
//       it after the reader's own search.
//     - the autocomplete (#ac) is never clipped by an ancestor's overflow and
//       nothing paints over it: a three-item probe list is dropped in and each
//       item's centre must hit the list. The map's stacking context once came
//       within one z-index of covering it.
//   stacked (< 861 wide)
//     - #side's scroll-margin-top clears the header, whatever its height: a
//       school tap scrolls the pane into view, and a hard-coded 64px margin
//       once put its "Back" button under a 95px (two-row) header.
//     - the map height band is a FAIL here, not a WARN; after a search the map
//       is not under the header and >= 55% of it is on screen, and on 360x740
//       and 390x844 the search box is fully visible under the header too
//       (on a landscape phone only a WARN: there the map wins by design).
//   /check/?schools (in the matrix, loaded with the Europe/London time zone,
//   whatever the machine's, so the contract is the same everywhere)
//     - the schools layer draws within 3s (pins, not the "Zoom in" note that
//       the old z7 England view showed), centred on central London at zoom
//       >= 12 — or, on a map too small to show central London at 12, the
//       closest zoom that fits it. Its toolbar is shown, and on desktop it sits
//       inside the map's stage, not the column; WARN if the pane keeps < 55%
//       of the height under the header. On phones the toolbar stays inside
//       the screen: its filter row scrolls sideways within itself.
//     - at 1440x900, its "School data sources" list, once opened, links every
//       source's and every openly licensed scheme's licence (index.json
//       licenceUrl): CC BY 4.0 requires the link, the OGLs ask for it.
//   /check/?prices (in the matrix, Europe/London like ?schools)
//     - the home-prices layer draws within 3s (areas, not a note), its pill is
//       pressed and the Heatmap pill is not (the two fills are exclusive),
//       centred on central London at zoom >= index.minZoom, and at least 12
//       where central London fits at 12. Its legend is shown, inside the map.
//       The prices pane is aria-hidden and holds no Tab stop.
//     - the map's corners stay clear with the SCHOOLS layer on as well (the
//       two keys, the stack and Leaflet's controls; see "map stack", below).
//     - at 1440x900: the "Home value data sources" list links every source's
//       licence; a real mouse click on an area (on a point with nothing drawn
//       over it) opens #prview inside #side, with its attribution, its licence
//       linked and the area outlined, and Back returns to the report; a school
//       pin drawn over a price area is still the thing under the pointer.
//     - at every size, the states that show the layers' notes (both layers
//       zoomed out; both where neither has data; home values alone there;
//       both across a state line) keep every overlay inside the map and clear
//       of every other (see "map stack").
//     - at every size, both sides of New York City's two seams (Queens/Nassau,
//       Bronx/Yonkers), where the five boroughs' sale prices meet Nassau's and
//       Westchester's owners' estimates, with schools off and on, and of
//       Charlotte's and Minneapolis's county-line seams: the legend
//       is shown with its dashed seam line, which names what the colours on
//       each side show (visible even on an upright phone, whose legend drops
//       its metric line), and every overlay stays clear (see "map stack").
//   map stack, on every /check/ page at every size
//     - no two of the map's overlays overlap: the right-hand stack (pills,
//       status, notes), the keys (schools, home prices) and Leaflet's
//       controls (zoom, attribution, the Mapbox wordmark), and each stack item
//       and key sits inside the map. The stack was once four hard-coded
//       offsets, where a third pill would have landed on the status.
//     - no key lies where the pan status appears: it is transparent between
//       pans but fades in over whatever is there on every pan ("Updating
//       area…" once covered a 320px phone's legend title after every search).
//   default view by time zone, once per run at 1440x900: Europe/London opens on
//     Great Britain, America/New_York on the lower 48, America/Mexico_City on
//     Mexico City, Asia/Tokyo wide enough to hold both London and New York —
//     and no page load asks for geolocation. And /check/?schools opens on the
//     visitor's own school region (index.json regions[].tz): Europe/London on
//     central London, America/New_York on Midtown, America/Chicago on the
//     Loop, America/Detroit on Detroit, America/Mexico_City on the Centro,
//     Asia/Tokyo (no region's zone) on central London — pins drawn, and the
//     pane's hint naming where it started. /check/?prices likewise, from
//     prices/data/index.json: Europe/London on central London, New York on
//     Midtown, Toronto on downtown, and Tokyo and Mexico City (no price data)
//     on the index's first region — areas drawn, and the hint naming it (for
//     Mexico City, saying there is no open home-value data there).
//
// /walk-preview/ and, in Spanish, /es/walk-preview/ (FAIL)
//   ?result, at every size, for the London walk and for walks of 60 and 90
//     stretches (STRETCHY):
//     - the lighting bar's lit pixels are the lit share of the walk, and its
//       last stretch ends at the bar's end. Minimum widths and gaps once drew
//       17% lit as half, and pushed the end of the walk off the screen.
//     - the lit part of the line on the map is that share of the line too.
//   the form, on a phone and a laptop:
//     - an unchosen place's list comes back on Preview, on focus, on a click
//       and on the down arrow, without a second search; no walk is asked for.
//     - changing When reads out the new count.
//     - at 200% text the When choices stay inside their buttons, and at 100%
//       they are one row; with reduced motion the location icon doesn't spin.
//
// No npm dependencies: it drives an installed Chrome over the DevTools
// Protocol using Node's built-in WebSocket, and serves the site itself, so it
// needs no running preview server. (Leaflet and the fonts are files in this
// repo, under /assets/vendor and /assets/fonts, so they are served too; the
// SafeRoute backend is never called — the "search" state is reached through
// the page's own revealTool(), not a real lookup.)
//
// Usage:
//   node tools/audit-viewports.mjs                full matrix, exit 1 on any FAIL
//   node tools/audit-viewports.mjs /check/        one page (and its ?variants,
//                                                 so /check/ also runs ?schools);
//                                                 an unlisted /check/ URL (e.g.
//                                                 '/check/#schools') gets the
//                                                 /check/ or ?schools contract
//   node tools/audit-viewports.mjs --offline      Chrome can reach nothing but this
//                                                 machine (no map tiles; layout is
//                                                 the same without them)
//   node tools/audit-viewports.mjs --site <dir>   serve <dir> instead of this repo
//   node tools/audit-viewports.mjs --root <dir>   overlay: a file under <dir> wins
//                                                 over the same path in --site,
//                                                 so a prototype can be audited
//                                                 without copying it into the repo

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { SCENARIOS, answerFor, placeOf, startOf } from './dev/mock-walk-api.mjs';

// ── arguments ──────────────────────────────────────────────────────────────
let SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
let OVERLAY = null, FILTER = null, OFFLINE = false;
{
  const argv = process.argv.slice(2);
  const usage = m => { console.error(`audit-viewports: ${m}\nusage: node tools/audit-viewports.mjs [--offline] [--site <dir>] [--root <dir>] [/page/]`); process.exit(2); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--site' || a === '--root') {
      const v = argv[++i];
      if (!v) usage(`${a} needs a directory`);
      if (!existsSync(v)) usage(`${a} ${v}: no such directory`);
      if (a === '--site') SITE = resolve(v); else OVERLAY = resolve(v);
    } else if (a === '--offline') OFFLINE = true;
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else if (FILTER) usage('only one page filter');
    else FILTER = a;
  }
}

const VIEWPORTS = [
  { name: 'phone-xs',   w: 320,  h: 568  },
  { name: 'phone-s',    w: 360,  h: 740  },
  // iPhone SE and the 12/13 mini: the width where the header used to wrap on
  // two tabs and not the others.
  { name: 'phone-se',   w: 375,  h: 667  },
  { name: 'phone',      w: 390,  h: 844  },
  { name: 'tablet',     w: 768,  h: 1024 },
  // A phone on its side: still the stacked layout (under 861), and the
  // shortest screen the map band has to fit.
  { name: 'phone-land', w: 844,  h: 390, mobile: true },
  // The first width that gets the desktop shell, where the column is widest
  // relative to the map.
  { name: 'edge',       w: 861,  h: 700  },
  { name: 'tab-land',   w: 1024, h: 768  },
  // The shortest common laptop screen (and browser windows with toolbars).
  { name: 'laptop-xs',  w: 1280, h: 600  },
  { name: 'laptop-s',   w: 1280, h: 720  },
  { name: 'laptop',     w: 1366, h: 768  },
  { name: 'mac',        w: 1440, h: 900  },
  { name: 'fhd',        w: 1920, h: 1080 },
  { name: 'qhd',        w: 2560, h: 1440 },
];

// /tonight/ is audited through its #seattle deep link, which opens a city and
// so builds the map; the bare page has no map until someone picks a city.
// /check/?schools is where the homepage's Schools card and the old /schools/
// URL land, and it is the /check/ state with the most on screen at once.
// /safety/baltimore/medfield-hampden-woodberry-remington/ stands for the area
// pages whose names are slash-joined: a browser will not wrap after "/", and
// before render-pages.mjs added a <wbr> after each one, 24 such pages pushed a
// phone sideways by up to 264px while Peckham, the other area page here, was
// fine. /404.html is what Pages serves for every missing path, so it is a
// page type of its own with the same header and footer.
const ALL_PAGES = ['/', '/check/', '/check/?schools', '/check/?prices', '/walk-preview/', '/walk-preview/?result', '/es/walk-preview/', '/es/walk-preview/?result', '/tonight/#seattle', '/safety/', '/compare/#birmingham/ladywood,sutton-trinity,druids-heath-and-monyhull', '/safety/london/', '/safety/london/peckham/',
  '/safety/baltimore/medfield-hampden-woodberry-remington/', '/safety/sf/presidio/', '/transparency/', '/whats-new/', '/privacy/', '/404.html'];
// The tab each page type is ON, by its nav link's href (null: none — the
// homepage and the 404 page are not one of the tabs).
const CURRENT_TAB = p => p.startsWith('/check/') ? '/check/' : p.startsWith('/tonight/') ? '/tonight/'
  : /^\/(safety|compare)\//.test(p) ? '/safety/' : p.startsWith('/transparency/') ? '/transparency/' : p.startsWith('/walk-preview/') ? '/walk-preview/' : p.startsWith('/es/walk-preview/') ? '/es/walk-preview/' : null;
// A filter names one page; a listed page also brings its ?query variants.
const PAGES = !FILTER ? ALL_PAGES
  : ALL_PAGES.includes(FILTER) ? ALL_PAGES.filter(p => p === FILTER || p.startsWith(FILTER + '?'))
  : [FILTER];

// /walk-preview/ with a result on screen. The page is driven as a person would
// (type, choose, press Preview) with fetch answered from the dev mock, so
// nothing leaves the machine. The mock's London scenario: three walks, every
// kind of stretch, and the longest lines.
const walkData = id => ({ from: startOf(id), to: placeOf(id), raw: answerFor(id, startOf(id), placeOf(id)).raw });
const walkResult = id => `(async () => {
  const S = window.__walk = ${JSON.stringify(walkData(id))};
  let asked = 0;
  window.fetch = async u => {
    const url = new URL(u, location.href);
    if (url.pathname === '/public/walk') { asked++; return new Response(S.raw, { status: 200 }); }
    if (url.pathname === '/public/search') return new Response(JSON.stringify({ results: [url.searchParams.get('q') === 'from' ? S.from : S.to] }), { status: 200 });
    throw new Error('blocked by the audit');
  };
  const until = async f => { for (let i = 0; i < 60; i++) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } return null; };
  for (const k of ['from', 'to']) {
    const q = document.getElementById(k + '-q');
    if (!q) return 'no form';
    q.focus(); q.value = k; q.dispatchEvent(new Event('input', { bubbles: true }));
    const o = await until(() => document.querySelector('#' + k + '-ac [role="option"]'));
    if (!o) return 'no places listed for ' + k;
    o.click();
  }
  // A walk is worked out only on a press of Preview, and once for each press.
  await new Promise(r => setTimeout(r, 100));
  if (asked) return 'a walk was asked for before Preview was pressed';
  document.getElementById('go').click();
  if (!await until(() => document.querySelector('#detail section'))) return 'no result';
  if (asked !== 1) return asked + ' walk requests for one press';
  window.scrollTo(0, 0);
  return 'ok';
})()`;

// Walks whose drawing is measured. The answer is swapped under the same page
// and Preview pressed again.
const STRETCHY = ['london', 'stretches-60', 'stretches-90'];
const litShare = id => {
  const { runs } = SCENARIOS[id].body(startOf(id), placeOf(id)).walks[0].lighting;
  return runs.filter(r => r.kind === 'lit').reduce((s, r) => s + r.end - r.start, 0) / runs.at(-1).end;
};
const WALK_BAR = async raw => {
  window.__walk.raw = raw;
  // The same two places are not asked for twice; swapping there and back clears the walk.
  for (let i = 0; i < 2; i++) document.getElementById('swap').click();
  document.getElementById('go').click();
  for (let i = 0; i < 60 && !document.querySelector('#detail .lbar'); i++) await new Promise(r => setTimeout(r, 50));
  const bar = document.querySelector('#detail .lbar');
  if (!bar) return null;
  await new Promise(r => setTimeout(r, 50));
  bar.scrollIntoView({ block: 'center', behavior: 'instant' });
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const b = bar.getBoundingClientRect(), last = bar.lastElementChild.getBoundingClientRect(), css = getComputedStyle(document.documentElement);
  const line = v => [...document.querySelectorAll('#map path')].filter(p => p.getAttribute('stroke')?.toLowerCase() === css.getPropertyValue(v).trim().toLowerCase())
    .reduce((s, p) => s + p.getTotalLength(), 0);
  const lit = line('--lit');
  return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height, endsAt: last.right - b.left, right: b.right, vw: innerWidth,
    n: bar.children.length, mapLit: lit / (lit + line('--unlit') + line('--norec')) };
};
// Lit pixels across the middle of a picture of the bar, as a share of it.
const LIT_PIXELS = async png => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + png;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const lit = getComputedStyle(document.documentElement).getPropertyValue('--lit').trim().match(/\w\w/g).map(h => parseInt(h, 16));
  const row = g.getImageData(0, img.height >> 1, img.width, 1).data;
  let n = 0;
  for (let i = 0; i < row.length; i += 4) if (lit.every((v, k) => Math.abs(row[i + k] - v) < 24)) n++;
  return n / img.width;
};
// The form used as a person would. Returns what went wrong, in words.
const WALK_FORM = async S => {
  const says = document.documentElement.lang === 'es'
    ? { choose: /^Elige de la lista un lugar para “De”/, add: /^Pon un lugar en “De”/, here: 'Tu ubicación', evening: /entre la puesta del sol y las 10 p\.m\./, late: /entre las 10 p\.m\. y las 5 a\.m\./ }
    : { choose: /^Choose a place from the list for From/, add: /^Add a place for From/, here: 'Your location', evening: /between sunset and 10 p\.m\./, late: /between 10 p\.m\. and 5 a\.m\./ };
  const bad = [], $ = id => document.getElementById(id), nap = ms => new Promise(r => setTimeout(r, ms));
  let searches = 0, walks = 0, hold = 0;
  window.fetch = async u => {
    const url = new URL(u, location.href);
    if (url.pathname === '/public/walk') { walks++; return new Response(S.raw, { status: 200 }); }
    searches++;
    await nap(hold);
    return new Response(JSON.stringify({ results: [url.searchParams.get('q').startsWith('fr') ? S.from : S.to] }), { status: 200 });
  };
  const q = $('from-q'), listed = () => document.querySelectorAll('#from-ac [role="option"]').length;
  const until = async f => { for (let i = 0; i < 40; i++) { if (f()) return true; await nap(50); } return false; };
  const type = (el, t) => { el.focus(); el.value = t; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const key = k => q.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const leave = async () => { $('go').focus(); await nap(60); if (listed()) bad.push('the list stays open after the box is left'); };
  const back = async (what, n = 1) => { if (!await until(listed)) bad.push(`the list does not come back on ${what}`); await nap(320); if (searches !== n) bad.push(`${searches} searches after ${what} (want ${n})`); };
  type(q, 'from');
  await back('typing');
  await leave(); $('go').click();
  if (!says.choose.test($('msg').textContent) || document.activeElement !== q) bad.push('Preview does not ask for the missing place');
  await back('Preview');
  $('go').click(); await back('Preview with the box already in use');
  await leave(); q.focus(); await back('focus');
  key('Escape'); if (listed()) bad.push('Escape does not close the list');
  q.click(); await back('a click');
  key('Escape'); key('ArrowDown'); await back('the down arrow');
  // Left while the first reply was still on its way.
  hold = 300; type(q, 'fro'); await nap(270); await leave(); q.focus(); await back('focus, with the reply on its way', 2);
  hold = 0;
  if (walks) bad.push(`${walks} walk request(s) before both places were chosen`);
  document.querySelector('#from-ac [role="option"]')?.click();
  await nap(60); q.focus(); q.click(); await nap(60);
  if (listed()) bad.push('the list comes back for a place already chosen');
  type($('to-q'), 'to'); await until(() => document.querySelector('#to-ac [role="option"]'));
  document.querySelector('#to-ac [role="option"]')?.click();
  await nap(60);
  if (walks) bad.push('a walk was asked for before Preview was pressed');
  $('go').click();
  if (!await until(() => document.querySelector('#detail section'))) return [...bad, 'no result'];
  for (const [id, want] of [['evening', says.evening], ['late', says.late]]) {
    $('say').textContent = '';
    document.querySelector(`input[name="when"][value="${id}"]`).click();
    await nap(30);
    if (!want.test($('say').textContent)) bad.push(`changing When to ${id} reads out "${$('say').textContent}"`);
  }
  if (walks !== 1) bad.push(`${walks} walk requests for one press`);
  // To typed first, From chosen after: the old list was ranked around somewhere
  // else, so To is searched again near From. A search that failed is tried again.
  const asked = []; let ok = true;
  window.fetch = async u => { asked.push(new URL(u, location.href).searchParams); return ok ? new Response(JSON.stringify({ results: [S.from] }), { status: 200 }) : new Response('', { status: 503 }); };
  const to = $('to-q'), toList = () => document.querySelectorAll('#to-ac [role="option"]').length;
  type(q, ''); type(to, 'high street'); await until(toList);
  type(q, 'here'); await until(listed); document.querySelector('#from-ac [role="option"]')?.click();
  await until(toList); await nap(60);
  const tos = asked.filter(p => p.get('q') === 'high street');
  if (tos.length !== 2) bad.push(`${tos.length} searches for To typed before From was chosen (want 2)`);
  else if (tos[1].get('lat') !== S.from.lat.toFixed(2) || tos[1].get('lng') !== S.from.lng.toFixed(2)) bad.push('To typed first is not searched again near From');
  ok = false; type(to, 'mill lane'); await until(() => document.querySelector('#to-ac .acnote'));
  ok = true; const before = asked.length; to.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  await until(toList);
  if (asked.length !== before + 1 || !toList()) bad.push('a search that failed is not tried again on the down arrow');
  // A location on its way: To can be typed meanwhile; a place chosen since wins;
  // an old list closes when it arrives.
  let arrive = null;
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: f => { arrive = () => f({ coords: { latitude: 51.5, longitude: -0.1 } }); } } });
  type(q, ''); $('geo').click(); type(to, 'xyz'); await until(toList); document.querySelector('#to-ac [role="option"]')?.click();
  arrive(); if (q.value !== says.here) bad.push('typing in To drops the location asked for in From');
  type(q, 'here'); await until(listed); $('geo').click(); q.focus(); q.click(); await until(listed); arrive();
  if (q.value !== says.here || listed()) bad.push('an old list stays open over the location');
  type(q, 'here'); await until(listed); $('geo').click(); q.focus(); q.click(); await until(listed);
  document.querySelector('#from-ac [role="option"]')?.click(); arrive();
  if (q.value === says.here) bad.push('a location that arrives late replaces the place chosen since');
  type(q, 'a'); $('go').click(); if (!says.add.test($('msg').textContent)) bad.push('one letter is told to choose from a list that is not there');
  return bad;
};
const WHEN_TEXT = scale => {
  document.querySelector('#opts small').textContent = '12:59 p.m.';      // the widest "Now" can be
  if (scale !== 1) for (const [el, s] of [...document.querySelectorAll('main *')].map(el => [el, parseFloat(getComputedStyle(el).fontSize)])) el.style.fontSize = s * scale + 'px';
  const labels = [...document.querySelectorAll('#opts label')];
  return { rows: new Set(labels.map(l => Math.round(l.getBoundingClientRect().top))).size,
    spill: labels.filter(l => l.scrollWidth > l.clientWidth).map(l => `${l.innerText.replace(/\s+/g, ' ')} needs ${l.scrollWidth}px, has ${l.clientWidth}`) };
};

// Map pages, with targets that match what each map is FOR. The others are
// reading pages, where a constrained line length is correct and is not flagged.
//   /check/   is a tool — on a desktop layout the map should be the screen.
//   /tonight/ embeds its map under a city list, so about two-thirds is right.
// areaMin: [[minWidth, floor], ...] — the entry with the largest minWidth <= the
// viewport width applies (desktopMin may take the same form). strict: this
// page's map-fill and area WARNs become FAILs, so the layout cannot silently
// regress.
const MAPS = {
  // areaMin is acceptance A1 itself, size by size, so a regression that costs
  // a few points of map on a big screen cannot pass.
  '/check/':          { sel: '#map', desktopMin: 0.85, desktopWidthMin: 0.55, strict: true,
    areaMin: [[861, 0.50], [1024, 0.55], [1280, 0.63], [1366, 0.66], [1440, 0.67], [1920, 0.70], [2560, 0.74]] },
  // The schools toolbar sits above the map inside its stage, so the map gives
  // up some height here. The prepare step waits until the layer has actually
  // DRAWN (pins on the map, or its note shown): the note starts out hidden, so
  // "note not visible" alone is true before anything has happened, and a check
  // made then would pass whatever the layer later does.
  // At 861px the stage is ~490px wide and the toolbar wraps to four rows
  // (~155px), leaving the map 69% of the height; from 1024 it is 75%+. So the
  // height floor is 0.70 from 1024 and 0.65 at the edge, where one more row
  // (~40px) would still trip it.
  '/check/?schools':  { sel: '#map', desktopMin: [[861, 0.65], [1024, 0.70]], desktopWidthMin: 0.55, areaMin: [[1280, 0.50]], strict: true, schools: true,
    prepare: `(async () => {
      const note = () => document.querySelector('.schnote');
      const drawn = () => {
        try {
          if (typeof schBusy !== 'undefined' && schBusy) return false;
          if (typeof schLayer !== 'undefined' && schLayer && map.hasLayer(schLayer)) return true;
        } catch {}
        return note()?.hidden === false;
      };
      for (let i = 0; i < 20; i++) {
        if (drawn()) return 'ok';
        await new Promise(r => setTimeout(r, 150));
      }
      return drawn() ? 'ok' : 'timeout';
    })()` },
  // The home-prices layer has no toolbar, so the map keeps /check/'s own
  // floors. Its prepare waits, like ?schools', until the layer has DRAWN
  // (areas on the canvas, or its note shown), not merely switched on.
  '/check/?prices':   { sel: '#map', desktopMin: 0.85, desktopWidthMin: 0.55, strict: true, prices: true,
    areaMin: [[861, 0.50], [1024, 0.55], [1280, 0.63], [1366, 0.66], [1440, 0.67], [1920, 0.70], [2560, 0.74]],
    prepare: `(async () => {
      const drawn = () => {
        try {
          if (prBusy || prPending) return false;
          if (prOn && prLayers.size) return true;
          return prOn && prNote.hidden === false;
        } catch { return false; }
      };
      for (let i = 0; i < 20; i++) {
        if (drawn()) return 'ok';
        await new Promise(r => setTimeout(r, 150));
      }
      return drawn() ? 'ok' : 'timeout';
    })()` },
  // The map stays put beside a column that scrolls, and gives up one line to its
  // legend once there is a walk on it. On a phone it sits at the band's lower
  // end on purpose: the walks and their figures should show under it.
  '/walk-preview/':        { sel: '#map', desktopMin: 0.85, desktopWidthMin: 0.55, strict: true },
  '/walk-preview/?result': { sel: '#map', desktopMin: 0.80, desktopWidthMin: 0.55, strict: true, mustPrepare: true, prepare: walkResult('london') },
  // Its words are longer in Spanish, so it is measured too.
  '/es/walk-preview/':        { sel: '#map', desktopMin: 0.85, desktopWidthMin: 0.55, strict: true },
  '/es/walk-preview/?result': { sel: '#map', desktopMin: 0.80, desktopWidthMin: 0.55, strict: true, mustPrepare: true, prepare: walkResult('london') },
  // Tonight's Leaflet map is built only once LIVE data arrives, and the backend
  // answers only safe-route.app — so offline it never builds. What the audit
  // measures is the container, whose size does not depend on the data: the
  // card is static HTML, so .citymap is there from the first paint, and when
  // every city fetch fails the page keeps it at full size, marked .nomap ("No
  // live data to map"). So the prepare returns at once; its 'live' means the
  // container was found, not that live data was seen. The wait and the
  // ensureMap fallback date from when the error handler rewrote the slot and
  // could delete a container the audit had just built; they stay as a guard.
  // strict: its phone band (55-80%) FAILs rather than WARNs. On a landscape
  // phone its 340px floor once made the map 87% of the screen, a touch scroll
  // trap that sat in this report as a WARN nobody acted on.
  '/tonight/#seattle': { sel: '.citymap', desktopMin: 0.60, strict: true, prepare: `(async () => {
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('.citymap')) return 'live';
        if (/Couldn.t load the live layers/.test(document.body.innerText)) break;
        await new Promise(r => setTimeout(r, 150));
      }
      if (!document.querySelector('.citymap') && typeof ensureMap === 'function') { ensureMap(); return 'built'; }
      return document.querySelector('.citymap') ? 'live' : 'missing';
    })()` },
};
// Below 861px the pane stacks under the map. There the map must be big enough
// to use but must NOT fill the screen: on touch, one-finger drag pans the map,
// so a full-height map traps the page and the content under it is unreachable.
const STACKED_BELOW = 861;
const MOBILE_BAND = [0.55, 0.80];
// Where acceptance A7 requires the search box, not just the map, to be on
// screen after a search. 844x390 joined on 2026-09-28, once the header stopped
// pinning itself on a phone on its side: that freed the room, and a strict
// entry keeps it from quietly coming back as a WARN.
const Q_AFTER_SEARCH = new Set(['320x568', '360x740', '390x844', '844x390']);

// Sideways overflow that is known and tolerated: { page, w, tag, px }. An entry
// covers its page, width and offender up to the recorded overflow; a different
// offender or more overflow FAILs, and an entry that no longer reproduces
// WARNs, so the list can only shrink. EMPTY since 2026-09-25: measuring
// overflow against the device width (innerWidth reads 0 under mobile
// emulation) exposed six cases on pages outside /check/ — sr.css's nowrap
// .btn ("Get SafeRoute on the App Store", 296px) and the /safety/ ranking
// table (346px at its narrowest) — and both were fixed in CSS. Add to it only
// with a reason and a plan to remove it.
const KNOWN_OVERFLOW = [];
// Under 540px tall the shell lets the page scroll rather than crush the column.
const SHELL_MIN_H = 540;

// Where ?schools must open: central London, the densest schools data and the
// page's own VIEWS.schools box. [[south, west], [north, east]].
const CENTRAL_LONDON = [[51.47, -0.165], [51.535, -0.055]];
// /check/?prices, at every size: [label, centre, zoom, schools on too]. Each
// shows at least one note (zoom in; no data here; only this state's side).
const NOTE_STATES = [
  ['both layers zoomed out (z10 London)', [51.5, -0.12], 10, true],
  ['both layers where neither has data (Paris)', [48.8566, 2.3522], 12, true],
  ['home values alone where there are none (Paris)', [48.8566, 2.3522], 12, false],
  ['both layers across a state line (Jersey City)', [40.72, -74.035], 13, true],
];

// /check/?prices, at every size: where a city's sale prices meet the owners'
// estimates of the counties around it (New York City's Nassau and
// Westchester first). [label, centre, zoom, schools].
const SEAM_STATES = [
  ['the Queens/Nassau seam, New York City side', [40.728, -73.712], 14, false],
  ['the Queens/Nassau seam, Nassau side', [40.728, -73.695], 14, false],
  ['the Bronx/Yonkers seam, New York City side', [40.9005, -73.87], 14, true],
  ['the Bronx/Yonkers seam, Westchester side', [40.915, -73.87], 14, false],
  // Charlotte's and Minneapolis's sale prices beside their neighbouring
  // counties' owners' estimates (points ~300 m either side of the county
  // line, each checked to lie in the tract it names, Sept 2026). Their scale
  // names are longer than "Nassau and Westchester": the seam line must still
  // fit. Denver's pair (Sheridan Blvd, the Denver/Lakewood line: Denver side
  // [39.7403, -105.0497], Jefferson County side [39.7403, -105.0567]) comes
  // back when its sale prices do (tools/prices/parked/denver-sales.mjs).
  ['the Mecklenburg/Cabarrus seam, Charlotte side', [35.3536, -80.7063], 14, false],
  ['the Mecklenburg/Cabarrus seam, Cabarrus side', [35.358, -80.7089], 14, false],
  ['the Minneapolis/St Paul seam, Minneapolis side', [44.9854, -93.2083], 14, false],
  ['the Minneapolis/St Paul seam, St Paul side', [44.9876, -93.2038], 14, false],
];

// The time-zone pass (see WHAT IT CHECKS). Boxes are [[south, west], [north, east]].
const TZ_VIEWS = [
  { tz: 'Europe/London',       box: [[49.9, -8.2], [56.0, 1.8]],        minZoom: 5 },
  { tz: 'America/New_York',    box: [[24.5, -124.8], [49.6, -66.9]],    minZoom: 4, maxZoom: 5 },
  { tz: 'America/Mexico_City', box: [[19.18, -99.34], [19.6, -98.94]],  minZoom: 10 },
  { tz: 'Asia/Tokyo',          maxZoom: 4, holds: { London: [51.5074, -0.1278], 'New York': [40.7549, -73.984] } },
];

// The ?schools time-zone pass: zone -> the region whose view it must open on
// (read from the site's own index.json when the pass runs).
const TZ_SCHOOLS = [
  { tz: 'Europe/London', region: 'uk' }, { tz: 'America/New_York', region: 'nyc' }, { tz: 'America/Chicago', region: 'chicago' },
  { tz: 'America/Detroit', region: 'detroit' }, { tz: 'America/Mexico_City', region: 'mexicocity' }, { tz: 'Asia/Tokyo', region: 'uk' },
];
// The ?prices time-zone pass: zone -> region (null: the index's first region,
// the page's fallback). Mexico City has no open price data, so its visitors
// get the fallback too, never an empty map.
const TZ_PRICES = [
  { tz: 'Europe/London', region: 'uk' }, { tz: 'America/New_York', region: 'nyc' }, { tz: 'America/Toronto', region: 'toronto' },
  { tz: 'America/Mexico_City', region: null }, { tz: 'Asia/Tokyo', region: null },
];

const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(p => existsSync(p));

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── a static server for the site (plus an optional overlay), so the audit
// needs nothing else running ──
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
                '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
async function resolveIn(root, p) {
  let f = join(root, p);
  try { if ((await stat(f)).isDirectory()) f = join(f, 'index.html'); } catch {}
  return existsSync(f) ? f : null;
}
function serve() {
  const srv = createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = (OVERLAY && await resolveIn(OVERLAY, p)) || await resolveIn(SITE, p);
    try {
      if (!f) throw 0;
      const body = await readFile(f);
      res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// ── minimal DevTools Protocol client ───────────────────────────────────────
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) for (const w of [...waiters]) if (w.method === m.method) { w.resolve(m.params); waiters.splice(waiters.indexOf(w), 1); }
  };
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); }),
    once: method => new Promise(resolve => waiters.push({ method, resolve })),
    close: () => ws.close(),
  };
}

// Runs inside the page. Returns plain JSON.
// "Visible" means inside the viewport AND below the header: header.site is
// sticky and near-opaque, so whatever scrolls under it is covered.
const AUDIT = (mapSel, isCheck) => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const docW = document.documentElement.scrollWidth;
  // Under mobile emulation Chrome zooms a too-wide page OUT to fit it, which
  // widens innerWidth to the content: the old /check/ was 378px wide on a
  // 320px phone and read as 0px of overflow, and so did five other pages at
  // 320px. The layout viewport (clientWidth) stays at the device width, so
  // every page is measured against that.
  const edge = document.documentElement.clientWidth;
  const out = { overflow: Math.max(0, docW - edge) };
  // An element inside a clipping ancestor (the map's tiles, the phone filter
  // row's hidden end) cannot be what widens the page; naming it sent the old
  // 320px /check/ report to img.leaflet-tile instead of button#geo.
  const clipped = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  if (out.overflow) {
    let worst = null;
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const over = r.right - edge;
      if (over > 1 && (!worst || over > worst.over) && !clipped(el)) {
        worst = { over: Math.round(over), tag: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') };
      }
    }
    out.offender = worst;
  }
  const hdr = document.querySelector('header.site');
  const hdrBottom = hdr ? Math.max(0, hdr.getBoundingClientRect().bottom) : 0;
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect();
    return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), w: Math.round(r.width), h: Math.round(r.height) }; };
  if (mapSel) {
    const m = document.querySelector(mapSel);
    if (m) {
      const r = m.getBoundingClientRect();
      out.mapH = Math.round(r.height);
      out.mapW = Math.round(r.width);
      out.mapFill = +(Math.min(r.height, vh) / vh).toFixed(2);
      // How much of the SCREEN the map covers on ARRIVAL, before any scroll.
      const visW = Math.max(0, Math.min(vw, r.right) - Math.max(0, r.left));
      const visH = Math.max(0, Math.min(vh, r.bottom) - Math.max(hdrBottom, r.top));
      out.area = +(visW * visH / (vw * vh)).toFixed(3);
      out.mapTop = +r.top.toFixed(1);
      out.mapRight = +r.right.toFixed(1);
    }
    // .layout is gone in the app shell; <main> is the frame in both layouts.
    const side = document.querySelector('#side, aside');
    const lay = document.querySelector('main');
    if (isCheck && side && lay) {
      const s = side.getBoundingClientRect(), l = lay.getBoundingClientRect();
      out.paneOk = s.right <= l.right + 1 && s.left >= l.left - 1;
    }
  }
  if (isCheck) {
    out.hdrBottom = +hdrBottom.toFixed(1);
    // What the header can cover: its height while it is pinned, nothing when it
    // scrolls away with the page (sr.css does that on a phone on its side).
    out.hdrH = hdr && ['sticky', 'fixed'].includes(getComputedStyle(hdr).position) ? hdr.offsetHeight : 0;
    out.docH = document.documentElement.scrollHeight;
    const h1s = [...document.querySelectorAll('h1')];
    const shown = h1s.filter(h => { const r = h.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    out.h1Visible = shown.length;
    out.h1Rect = box(shown[0] || h1s[0]);
    const lead = document.getElementById('lead');
    out.leadVisible = !!lead && getComputedStyle(lead).display !== 'none' && lead.offsetHeight > 0;
    out.leadMissing = !lead;
    out.qRect = box(document.getElementById('q'));
    const side = document.getElementById('side');
    out.side = side ? { ...box(side), overflowY: getComputedStyle(side).overflowY } : null;
    out.sideMargin = side ? parseFloat(getComputedStyle(side).scrollMarginTop) || 0 : null;
    // Every ancestor that could clip the autocomplete. The root's overflow (and
    // the body's, when the root's is visible) applies to the viewport rather
    // than to that element's box, so it clips nothing the viewport would not.
    const ac = document.getElementById('ac');
    out.acClip = [];
    const rootVisible = ['overflowX', 'overflowY'].every(k => getComputedStyle(document.documentElement)[k] === 'visible');
    for (let el = ac && ac.parentElement; el && el !== document.documentElement; el = el.parentElement) {
      if (el === document.body && rootVisible) continue;
      const cs = getComputedStyle(el);
      const vals = [cs.overflow, cs.overflowX, cs.overflowY];
      if (vals.some(v => v !== 'visible')) out.acClip.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : ''} (overflow ${cs.overflowX}/${cs.overflowY})`);
    }
    // The schools toolbar may legitimately sit between the header and the map,
    // as the top strip of the map's stage.
    const sb = document.getElementById('schbar'), stage = document.querySelector('.stage');
    const sbShown = sb && getComputedStyle(sb).display !== 'none' && sb.getBoundingClientRect().height > 0;
    out.topStrip = sbShown && stage && stage.contains(sb) ? box(sb) : null;
  }
  return out;
};

// Runs inside the page: the autocomplete z-order probe. Three fake rows go into
// #ac and each row's centre must land on #ac itself — anything else there is
// painting over the list. On a stacked layout the list may start below the
// fold, so it is scrolled into view first, as a reader would; the desktop shell
// cannot scroll, so there a row off the bottom of the screen is a miss.
const AC_PROBE = () => {
  const ac = document.getElementById('ac');
  if (!ac) return { missing: true };
  const de = document.documentElement, prevSB = de.style.scrollBehavior;
  de.style.scrollBehavior = 'auto';
  const sx = scrollX, sy = scrollY;
  ac.innerHTML = '<li><a><span class=nm>probe</span></a></li>'.repeat(3);
  const r0 = ac.getBoundingClientRect();
  if (r0.bottom > innerHeight) ac.scrollIntoView({ block: 'end', behavior: 'instant' });
  const hdr = document.querySelector('header.site');
  const misses = [];
  for (const li of ac.children) {
    const r = li.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !ac.contains(hit)) {
      const name = !hit ? 'nothing (off-screen)' : hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (typeof hit.className === 'string' && hit.className.trim() ? '.' + hit.className.trim().split(/\s+/)[0] : '')
        + (hdr && hdr.contains(hit) ? ' in header' : '');
      misses.push(`y=${Math.round(y)} hits ${name}`);
    }
  }
  ac.innerHTML = '';
  window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
  de.style.scrollBehavior = prevSB;
  return { misses };
};

// Runs inside the page, ?schools only: the layer's own state after prepare.
// fitZoom is the closest zoom at which central London fits this map with the
// page's 16px padding: z13 on a laptop, but z11 on a 320px-wide phone or a
// landscape phone's 248px-tall map, where z12 cannot show it.
const SCHOOLS = (london) => {
  // The device width, not innerWidth: a toolbar pushed past a phone's edge
  // widens the page, and mobile emulation then zooms out until it "fits".
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const hdr = document.querySelector('header.site');
  const hdrBottom = hdr ? Math.max(0, hdr.getBoundingClientRect().bottom) : 0;
  const sb = document.getElementById('schbar');
  const note = document.querySelector('.schnote');
  const bar = sb?.getBoundingClientRect();
  // The filter row, not just the bar: the bar is always the stage's full
  // width, so its box alone cannot show filters clipped past the edge. On a
  // phone the row must scroll sideways, and its LAST control must come fully
  // into view (and be the thing under the pointer) once it has. Its last
  // VISIBLE control: the page hides a filter no school in view publishes
  // (Charter over London), and a hidden control has nothing to reach.
  const row = sb?.querySelector('.sb-filters');
  let reach = null;
  if (row && sb.offsetParent) {
    const last = [...row.children].filter(e => !e.hidden && getComputedStyle(e).display !== 'none').pop(), keep = row.scrollLeft;
    const ox = getComputedStyle(row).overflowX;
    row.scrollLeft = row.scrollWidth;
    const r = last?.getBoundingClientRect(), rr = row.getBoundingClientRect();
    const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    reach = { overflows: row.scrollWidth > row.clientWidth + 1, ox, last: last?.id || last?.textContent.trim().slice(0, 20),
      ok: !!(r && r.width && r.left >= Math.max(0, rr.left) - 1 && r.right <= Math.min(vw, rr.right) + 1 && hit && last.contains(hit)) };
    row.scrollLeft = keep;
  }
  const side = document.getElementById('side')?.getBoundingClientRect();
  let zoom = null, fitZoom = null, centre = null;
  try {
    zoom = map.getZoom();
    const c = map.getCenter(); centre = [+c.lat.toFixed(4), +c.lng.toFixed(4)];
    fitZoom = map.getBoundsZoom(L.latLngBounds(london), false, L.point(32, 32));
  } catch {}
  return {
    schbarDisplay: sb ? getComputedStyle(sb).display : null,
    schbarInStage: !!(sb && sb.closest('.stage')),
    zoom, fitZoom, centre,
    noteVisible: !!(note && !note.hidden && getComputedStyle(note).display !== 'none' && note.getBoundingClientRect().height > 0),
    noteText: note?.textContent.trim() || '',
    bar: bar ? { left: Math.round(bar.left), right: Math.round(bar.right), w: Math.round(bar.width), h: Math.round(bar.height) } : null,
    reach,
    sideVisH: side ? Math.round(Math.max(0, Math.min(vh, side.bottom) - Math.max(hdrBottom, side.top))) : null,
    room: Math.round(vh - hdrBottom),
    vw,
  };
};

// Runs inside the page, ?prices only: the layer's own state after prepare.
// fitZoom is as for SCHOOLS.
const PRICES = (london) => {
  const note = document.querySelector('.prnote'), key = document.getElementById('prkey');
  const m = document.getElementById('map').getBoundingClientRect();
  const kr = key && !key.hidden ? key.getBoundingClientRect() : null;
  const out = { noteVisible: !!(note && !note.hidden && note.getBoundingClientRect().height > 0), noteText: note?.textContent.trim() || '',
    key: kr && kr.height > 0 ? { inMap: kr.left >= m.left - 1 && kr.right <= m.right + 1 && kr.top >= m.top - 1 && kr.bottom <= m.bottom + 1, title: key.innerText.split('\n')[0] } : null };
  try {
    const c = map.getCenter();
    Object.assign(out, { zoom: map.getZoom(), centre: [+c.lat.toFixed(4), +c.lng.toFixed(4)],
      fitZoom: map.getBoundsZoom(L.latLngBounds(london), false, L.point(32, 32)), minZoom: prIndex?.minZoom ?? null, drawn: prLayers.size,
      pr: prBtn.getAttribute('aria-pressed'), heat: hexBtn.getAttribute('aria-pressed'),
      paneHidden: map.getPane('prices')?.getAttribute('aria-hidden') === 'true',
      tabStops: document.querySelectorAll('.leaflet-prices-pane a, .leaflet-prices-pane button, .leaflet-prices-pane [tabindex]:not([tabindex="-1"])').length });
  } catch (e) { out.error = String(e); }
  return out;
};

// Runs inside the page: every pair of the map's overlays that overlap, and
// any stack item or key outside the map. "Overlays" are the right-hand stack
// (.mapstack: pills, status, notes), the keys (.mapkeys) and Leaflet's
// controls (zoom, attribution, the Mapbox wordmark). Only what is drawn
// counts: a hidden note, or the pan status while it is transparent, has
// nothing to collide.
const STACK = () => {
  const shown = el => { const cs = getComputedStyle(el); if (el.hidden || cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return null;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; };
  const name = el => el.id ? '#' + el.id : '.' + [...el.classList].filter(c => c !== 'on' && c !== 'leaflet-bar').slice(0, 2).join('.');
  const map = document.getElementById('map');
  if (!map) return ['no #map'];
  const m = map.getBoundingClientRect();
  const own = [...document.querySelectorAll('.mapstack > *, .mapkeys > *')].map(el => ({ n: name(el), r: shown(el), own: true }));
  const ctl = [...map.querySelectorAll('.leaflet-control')].map(el => ({ n: name(el), r: shown(el) }));
  const items = [...own, ...ctl].filter(x => x.r);
  const out = [];
  for (const x of items) if (x.own && (x.r.left < m.left - 1 || x.r.right > m.right + 1 || x.r.top < m.top - 1 || x.r.bottom > m.bottom + 1)) out.push(`${x.n} outside the map`);
  const meet = (a, b) => { const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); return ox > 0.5 && oy > 0.5 ? [ox, oy] : null; };
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const o = meet(items[i].r, items[j].r);
    if (o) out.push(`${items[i].n} overlaps ${items[j].n} (${Math.round(o[0])}x${Math.round(o[1])}px)`);
  }
  // The pan status while transparent: its place, against the keys only (over
  // the notes it is laid on purpose in the tight stack; see check/index.html).
  const st = document.querySelector('.mapstatus'), sr = st && !st.hidden ? st.getBoundingClientRect() : null;
  if (sr?.width && !(+getComputedStyle(st).opacity)) {
    for (const el of document.querySelectorAll('.mapkeys > *')) { const r = shown(el), o = r && meet(r, sr); if (o) out.push(`${name(el)} lies where the pan status appears (${Math.round(o[0])}x${Math.round(o[1])}px)`); }
  }
  return out;
};

// Runs inside the page: the state right after a search. revealTool() is what a
// search calls to bring the answer into view. It may scroll smoothly, so wait
// until the scroll position has held still before measuring.
const AFTER_SEARCH = `(async () => {
  if (typeof revealTool !== 'function') return null;
  document.documentElement.style.scrollBehavior = 'auto';
  revealTool();
  await new Promise(r => setTimeout(r, 900));
  for (let i = 0, last = scrollY, still = 0; i < 40 && still < 4; i++) {
    await new Promise(r => setTimeout(r, 50));
    if (scrollY === last) still++; else { still = 0; last = scrollY; }
  }
  const vw = innerWidth, vh = innerHeight;
  const hdr = document.querySelector('header.site');
  const hdrBottom = hdr ? Math.max(0, hdr.getBoundingClientRect().bottom) : 0;
  const m = document.querySelector('#map').getBoundingClientRect();
  const visW = Math.max(0, Math.min(vw, m.right) - Math.max(0, m.left));
  const visH = Math.max(0, Math.min(vh, m.bottom) - Math.max(hdrBottom, m.top));
  const q = document.getElementById('q')?.getBoundingClientRect();
  return {
    scrollY: Math.round(scrollY),
    area: +(visW * visH / (vw * vh)).toFixed(3),
    mapTop: +m.top.toFixed(1), hdrBottom: +hdrBottom.toFixed(1),
    visFrac: m.height ? +(visH / m.height).toFixed(2) : 0,
    qRect: q ? { top: +q.top.toFixed(1), bottom: +q.bottom.toFixed(1), left: +q.left.toFixed(1), right: +q.right.toFixed(1) } : null,
  };
})()`;

// Counts geolocation requests from the moment a document starts, for the
// time-zone pass: the page must never ask on load, only on a click.
const GEO_SPY = `(() => { window.__geoAsked = 0; const g = navigator.geolocation; if (!g) return;
  for (const k of ['getCurrentPosition', 'watchPosition']) { const f = g[k].bind(g); g[k] = (...a) => { window.__geoAsked++; return f(...a); }; } })()`;

// Runs inside the page: the site header as a reader sees it. A nav link's
// label may be shortened on phones ("Safety" for "Safety index", the rest
// kept for screen readers), so links are found by href, not by their text.
const HEADER = () => {
  const hdr = document.querySelector('header.site');
  if (!hdr) return { missing: true };
  const vw = document.documentElement.clientWidth;
  const shown = el => { const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 1 && r.height > 1 && r.left >= -1 && r.right <= vw + 1; };
  const items = [...hdr.querySelectorAll('.wordmark, .site-nav a')].filter(shown);
  const mids = items.map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
  const link = href => { const a = hdr.querySelector(`.site-nav a[href="${href}"]`); if (!a) return null;
    const r = a.getBoundingClientRect(); return { shown: shown(a), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  return {
    h: +hdr.getBoundingClientRect().height.toFixed(1),
    spread: mids.length ? +(Math.max(...mids) - Math.min(...mids)).toFixed(1) : 0,
    map: link('/check/'), safety: link('/safety/'),
    current: [...hdr.querySelectorAll('[aria-current="page"]')].map(a => a.getAttribute('href')),
  };
};

// ── helpers for the checks ────────────────────────────────────────────────
const pctOf = x => Math.round(x * 100);
// Area shortfalls print one decimal: 49.7% rounds to "50%", which would read
// as passing a 50% floor.
const pct1 = x => `${(x * 100).toFixed(1)}%`;
// A floor is a number, or [[minWidth, floor], ...] where the entry with the
// largest minWidth <= the viewport width applies (none applies: no floor).
const floorFor = (spec, vw) => {
  if (typeof spec === 'number') return spec;
  let best = null;
  for (const [w, min] of spec || []) if (w <= vw && (!best || w > best[0])) best = [w, min];
  return best ? best[1] : null;
};
const inside = (r, top, bottom, vw) => r && r.w > 0 && r.h > 0 && r.top >= top - 1 && r.bottom <= bottom + 1 && r.left >= -1 && r.right <= vw + 1;
const px = n => `${Math.round(n)}px`;

async function main() {
  if (!CHROME) { console.error('audit-viewports: no Chrome/Chromium found'); process.exit(2); }
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const profile = await mkdtemp(join(tmpdir(), 'sr-audit-'));
  // Port 0 lets Chrome pick a free port and write it to DevToolsActivePort.
  // A guessed port could collide with another audit running at the same time,
  // and the audit would then drive THAT run's browser.
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
    ...(OFFLINE ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : []), 'about:blank',
  ], { stdio: 'ignore' });
  const cleanup = () => { try { chrome.kill(); } catch {} };
  process.on('exit', cleanup);

  let port, version;
  for (let i = 0; i < 60 && !version; i++) {
    try {
      port ||= +(await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0] || undefined;
      if (port) version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {}
    if (!version) await sleep(150);
  }
  if (!version) { chrome.kill(); srv.close(); console.error('audit-viewports: Chrome did not start'); process.exit(2); }

  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Page.enable');
  await c.send('Runtime.enable');

  const ev = async (expression, awaitPromise = false) =>
    (await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise })).result?.result?.value;
  const load = async url => {
    // Navigating to the URL already open, differing only in its #fragment, is
    // a same-document jump in Chrome: no reload and no load event. A one-page
    // run of '/tonight/#seattle' or '/check/#schools' loads the same URL at
    // every size and measured the previous size's page, so go via a blank one.
    if (url.includes('#')) {
      const blank = c.once('Page.loadEventFired');
      await c.send('Page.navigate', { url: 'about:blank' });
      await Promise.race([blank, sleep(2000)]);
    }
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(8000)]);
    await sleep(350);   // let ResizeObservers and layout settle
  };

  let fails = 0, warns = 0;
  const knowns = new Set();
  const rows = [];
  const headerHeights = [];
  for (const vp of VIEWPORTS) {
    await c.send('Emulation.setDeviceMetricsOverride', {
      width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mobile ?? vp.w < 768,
    });
    const desktop = vp.w >= STACKED_BELOW;
    const heights = [];   // [page, header height] at this size, compared below
    for (const page of PAGES) {
      const isCheck = page.startsWith('/check/');
      // ?schools and ?prices open on the visitor's time-zone region; the
      // matrix holds them to Europe/London (central London) on every machine.
      // The time-zone pass below covers the other zones.
      const layerPage = isCheck && /[?&](schools|prices)\b|#(schools|prices)$/.test(page);
      await c.send('Emulation.setTimezoneOverride', { timezoneId: layerPage ? 'Europe/London' : '' });
      await load(base + page);
      // Web fonts swap in after load and change line breaks: the column's on
      // the shell, and the header's everywhere (its tabs are Plex Mono, and
      // whether they fit one row is measured to the pixel). Wait for them.
      await ev(`Promise.race([document.fonts.ready.then(() => 1), new Promise(r => setTimeout(r, 3000))])`, true);
      const hd = (await ev(`(${HEADER.toString()})()`)) || { missing: true };
      // An unlisted /check/ URL is still the app shell: it takes the contract
      // of the variant it is (schools mode or not), never none.
      const mapCfg = MAPS[page] || (isCheck ? MAPS[/[?&]schools\b|#schools$/.test(page) ? '/check/?schools' : /[?&]prices\b|#prices$/.test(page) ? '/check/?prices' : '/check/'] : null);
      const mapSel = mapCfg ? mapCfg.sel : null;
      let prepared = null;
      if (mapCfg?.prepare) {
        prepared = await ev(mapCfg.prepare, true);
        await sleep(250);
      }
      const a = (await ev(`(${AUDIT.toString()})(${JSON.stringify(mapSel)}, ${isCheck})`)) || {};
      const issues = [];
      const flag = (level, msg) => { issues.push(`${level} ${msg}`); if (level === 'FAIL') fails++; else warns++; };
      const sev = mapCfg?.strict ? 'FAIL' : 'WARN';
      // ── header ──
      if (hd.missing) flag('FAIL', 'no header.site');
      else {
        heights.push([page, hd.h]);
        if (hd.spread > 1.5) flag('FAIL', `header wraps to more than one row (${hd.h}px tall; items ${hd.spread}px apart)`);
        for (const [name, l] of [['Map', hd.map], ['Safety index', hd.safety]]) {
          if (!l) flag('FAIL', `header has no ${name} link`);
          else if (!l.shown) flag('FAIL', `header hides ${name} at this width`);
          else if (l.w < 24 || l.h < 24) flag('FAIL', `header ${name} target ${l.w}x${l.h}px (want >= 24x24)`);
        }
        // Markup, not layout: checked at the first size only, so a missing
        // attribute is one FAIL per page rather than one per size.
        const want = CURRENT_TAB(page);
        if (vp === VIEWPORTS[0] && (want ? hd.current.join() !== want : hd.current.length)) {
          flag('FAIL', `aria-current="page" on ${hd.current.length ? hd.current.join(', ') : 'no tab'} (want ${want || 'none'})`);
        }
      }
      if (a.overflow) {
        const tag = a.offender?.tag || '';
        const known = KNOWN_OVERFLOW.find(k => k.page === page && k.w === vp.w && (tag === k.tag || tag.startsWith(k.tag + '.')) && a.overflow <= k.px + 2);
        if (known) { issues.push(`KNOWN overflow ${a.overflow}px (${tag}) — fix outside /check/, see KNOWN_OVERFLOW`); knowns.add(known); }
        else flag('FAIL', `overflow ${a.overflow}px${tag ? ` (${tag})` : ''}`);
      }
      if (mapCfg && a.mapFill != null) {
        const pct = pctOf(a.mapFill);
        if (desktop) {
          const hMin = floorFor(mapCfg.desktopMin, vp.w);
          if (hMin != null && a.mapFill < hMin) flag(sev, `map uses ${pct}% of height (want >= ${pctOf(hMin)}%)`);
          const wFill = a.mapW / vp.w;
          if (mapCfg.desktopWidthMin && wFill < mapCfg.desktopWidthMin) flag(sev, `map uses ${pctOf(wFill)}% of width (want >= ${pctOf(mapCfg.desktopWidthMin)}%)`);
          const floor = floorFor(mapCfg.areaMin, vp.w);
          if (floor != null && a.area < floor) flag(sev, `map covers ${pct1(a.area)} of screen area on load (want >= ${pctOf(floor)}%)`);
        } else if (a.mapFill < MOBILE_BAND[0]) {
          flag(sev, `map uses ${pct}% of height — too small to use`);
        } else if (a.mapFill > MOBILE_BAND[1]) {
          flag(sev, `map uses ${pct}% of height — traps scrolling on touch`);
        }
      } else if (mapCfg && a.mapH == null) {
        flag('FAIL', 'map element not found');
      }
      if (a.paneOk === false) flag('FAIL', 'pane outside layout');
      if (mapCfg?.mustPrepare && prepared !== 'ok') flag('FAIL', `could not reach the state to measure (${prepared})`);
      if (prepared === 'built') issues.push('(container built offline — no live data)');

      if (isCheck) {
        // ── every size ──
        if (a.h1Visible !== 1) flag('FAIL', `${a.h1Visible} visible h1 (want exactly 1)`);
        if (!a.leadVisible) flag('FAIL', a.leadMissing ? 'lead not visible on arrival — no #lead element' : 'lead not visible on arrival');
        if (a.acClip?.length) flag('FAIL', `#ac clipped by ${a.acClip.join(', ')}`);
        const probe = await ev(`(${AC_PROBE.toString()})()`);
        if (!probe || probe.missing) flag('FAIL', '#ac not found');
        else if (probe.misses.length) flag('FAIL', `#ac covered at ${probe.misses.length} of 3 probe rows (${probe.misses.join('; ')})`);

        // ── desktop app shell ──
        if (desktop && vp.h >= SHELL_MIN_H) {
          if (a.docH > vp.h + 1) flag('FAIL', `page scrolls — app shell broken (document ${px(a.docH)}, viewport ${px(vp.h)})`);
          if (a.mapTop != null) {
            if (a.topStrip) {
              if (Math.abs(a.topStrip.top - a.hdrBottom) > 1) flag('FAIL', `schools toolbar not directly under header (toolbar top ${px(a.topStrip.top)}, header bottom ${px(a.hdrBottom)})`);
              if (Math.abs(a.mapTop - a.topStrip.bottom) > 1) flag('FAIL', `map not directly under the schools toolbar (map top ${px(a.mapTop)}, toolbar bottom ${px(a.topStrip.bottom)})`);
            } else if (Math.abs(a.mapTop - a.hdrBottom) > 1) {
              flag('FAIL', `map not directly under header (map top ${px(a.mapTop)}, header bottom ${px(a.hdrBottom)})`);
            }
            if (a.mapRight < vp.w - 1) flag('FAIL', `map not full-bleed (right edge ${px(a.mapRight)} of ${px(vp.w)})`);
          }
          const s = a.side;
          if (!s) flag('FAIL', 'no #side pane');
          else {
            if (s.left < -1 || s.right > vp.w + 1) flag('FAIL', `pane not inside the screen (x ${px(s.left)}–${px(s.right)} of ${px(vp.w)})`);
            if (s.bottom > vp.h + 1) flag('FAIL', `pane runs below the screen (bottom ${px(s.bottom)} of ${px(vp.h)})`);
            if (!['auto', 'scroll'].includes(s.overflowY)) flag('FAIL', `pane does not scroll itself (overflow-y ${s.overflowY})`);
          }
          if (!inside(a.qRect, a.hdrBottom, vp.h, vp.w)) flag('FAIL', `#q not fully on screen under the header (${a.qRect ? `y ${px(a.qRect.top)}–${px(a.qRect.bottom)}` : 'missing'})`);
          if (!inside(a.h1Rect, a.hdrBottom, vp.h, vp.w)) flag('FAIL', `h1 not fully on screen under the header (${a.h1Rect ? `y ${px(a.h1Rect.top)}–${px(a.h1Rect.bottom)}` : 'missing'})`);
        }
        // ── stacked ──
        if (!desktop && a.sideMargin != null && a.sideMargin < a.hdrH) {
          flag('FAIL', `Back would hide under the header (#side scroll-margin-top ${px(a.sideMargin)} < header ${px(a.hdrH)})`);
        }

        // ── /check/?schools ──
        if (mapCfg?.schools) {
          const x = await ev(`(${SCHOOLS.toString()})(${JSON.stringify(CENTRAL_LONDON)})`) || {};
          if (prepared !== 'ok') flag('FAIL', 'schools layer did not draw within 3s');
          if (!x.schbarDisplay || x.schbarDisplay === 'none') flag('FAIL', '#schbar not shown with the schools layer on');
          const zFloor = Math.min(12, x.fitZoom ?? 12);
          if (x.zoom == null || x.zoom < zFloor) flag('FAIL', `schools view at zoom ${x.zoom} (want >= ${zFloor}${zFloor < 12 ? ', the closest fit of central London on this map' : ''})`);
          const [[s, w], [n, e]] = CENTRAL_LONDON;
          if (!x.centre || x.centre[0] < s || x.centre[0] > n || x.centre[1] < w || x.centre[1] > e) flag('FAIL', `schools view not centred on central London (${x.centre ? x.centre.join(',') : 'no map'})`);
          if (x.noteVisible) flag('FAIL', `.schnote visible — "${x.noteText}"`);
          if (desktop) {
            if (!x.schbarInStage) flag('FAIL', '#schbar is not inside .stage (the toolbar belongs on the map, not in the column)');
            if (x.sideVisH != null && x.sideVisH < 0.55 * x.room) flag('WARN', `pane keeps ${px(x.sideVisH)} of ${px(x.room)} under the header (want >= 55%)`);
          } else if (!x.bar || !x.bar.w || x.bar.left < 0 || x.bar.right > x.vw) {
            flag('FAIL', `#schbar not inside the screen (${x.bar ? `x ${x.bar.left}–${x.bar.right} of ${x.vw}` : 'missing'})`);
          } else if (!x.reach || !x.reach.ok || (x.reach.overflows && !/^(auto|scroll)$/.test(x.reach.ox))) {
            flag('FAIL', `last school filter (${x.reach?.last ?? '?'}) cannot be scrolled fully into view (row overflow-x ${x.reach?.ox ?? '?'})`);
          } else if (x.bar.h > 60) {
            // One row of filters that scrolls sideways; a taller bar means they
            // have started wrapping and are pushing the map down the phone.
            flag('WARN', `#schbar is ${x.bar.h}px tall on a phone (want one row, <= 60px)`);
          }
          // Licence links in "School data sources", once per run.
          if (vp.w === 1440 && vp.h === 900) {
            const lic = await ev(`(async () => {
              const d = document.getElementById('schSources'); if (!d) return { error: 'no #schSources' };
              d.open = true;
              for (let i = 0; i < 40 && !d.dataset.done; i++) await new Promise(r => setTimeout(r, 100));
              const hrefs = new Set([...d.querySelectorAll('a[href]')].map(a => a.href));
              const want = [...Object.entries(schIndex.sources).map(([k, s]) => ['source ' + k, s.licenceUrl]),
                ...Object.entries(schIndex.schemes).filter(([, sc]) => sc.licenceUrl).map(([k, sc]) => ['scheme ' + k, sc.licenceUrl])];
              const missing = want.filter(([, u]) => !u || !hrefs.has(new URL(u, location.href).href)).map(([k]) => k);
              d.open = false;
              return { done: !!d.dataset.done, n: want.length, missing };
            })()`, true) || { error: 'no result' };
            if (lic.error || !lic.done) flag('FAIL', `School data sources list did not load (${lic.error || 'timeout'})`);
            else if (lic.missing.length) flag('FAIL', `School data sources list does not link the licence of ${lic.missing.join(', ')}`);
          }
        }

        // ── /check/?prices ──
        if (mapCfg?.prices) {
          const x = await ev(`(${PRICES.toString()})(${JSON.stringify(CENTRAL_LONDON)})`) || {};
          if (prepared !== 'ok') flag('FAIL', 'prices layer did not draw within 3s');
          if (x.error) flag('FAIL', `prices layer not readable (${x.error})`);
          else {
            if (x.pr !== 'true') flag('FAIL', `Prices pill aria-pressed="${x.pr}" with the layer on`);
            if (x.heat !== 'false') flag('FAIL', `Heatmap pill aria-pressed="${x.heat}" with prices on (the two fills are exclusive)`);
            const zFloor = Math.max(x.minZoom ?? 11, Math.min(12, x.fitZoom ?? 12));
            if (x.zoom == null || x.zoom < zFloor) flag('FAIL', `prices view at zoom ${x.zoom} (want >= ${zFloor})`);
            const [[s, w], [n, e]] = CENTRAL_LONDON;
            if (!x.centre || x.centre[0] < s || x.centre[0] > n || x.centre[1] < w || x.centre[1] > e) flag('FAIL', `prices view not centred on central London (${x.centre ? x.centre.join(',') : 'no map'})`);
            if (!x.drawn) flag('FAIL', 'prices layer drew no areas');
            if (x.noteVisible) flag('FAIL', `.prnote visible — "${x.noteText}"`);
            if (!x.key) flag('FAIL', 'home-values legend (#prkey) not shown');
            else if (!x.key.inMap) flag('FAIL', `home-values legend (${x.key.title}) runs outside the map`);
            if (!x.paneHidden || x.tabStops) flag('FAIL', `prices pane ${x.paneHidden ? '' : 'not aria-hidden'}${x.tabStops ? ` has ${x.tabStops} Tab stop(s)` : ''}`);
          }
          // Both layers on: the two keys stack beside the pills and the zoom
          // control without touching them, and (at 1440x900) a school pin
          // over a price area is still what the pointer finds.
          const probePin = vp.w === 1440 && vp.h === 900;
          const both = await ev(`(async () => {
            const wait = async () => { for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 150));
              try { if (schOn && !schBusy && !schPending && (schLayer || !schNote.hidden) && !prBusy && !prPending) return true; } catch {} } return false; };
            schBtn.click();
            const drew = await wait();
            await new Promise(r => setTimeout(r, 250));
            const overlaps = (${STACK.toString()})();
            let pin = null;
            if (${probePin} && schLayer) {
              const m = document.getElementById('map').getBoundingClientRect();
              for (const l of schLayer.getLayers()) {
                const ll = l.getLatLng();
                if (![...prLayers.values()].some(x => prContains(x.prArea, ll.lat, ll.lng))) continue;
                const p = map.latLngToContainerPoint(ll), x = m.left + p.x, y = m.top + p.y;
                if (x < m.left + 60 || x > m.right - 200 || y < m.top + 60 || y > m.bottom - 200) continue;
                const hit = document.elementFromPoint(x, y);
                if (!hit || hit.closest('.mapstack, .mapkeys, .leaflet-control, .leaflet-tooltip')) continue;
                pin = { ok: !!hit.closest('.leaflet-schools-pane'), hit: hit.tagName.toLowerCase() + (hit.closest('.leaflet-pane') ? ' in ' + hit.closest('.leaflet-pane').className.split(' ').pop() : '') };
                break;
              }
            }
            schBtn.click();
            await new Promise(r => setTimeout(r, 300));
            return { drew, overlaps, pin };
          })()`, true) || { drew: false, overlaps: [] };
          if (!both.drew) flag('FAIL', 'schools did not draw with prices on');
          for (const o of both.overlaps || []) flag('FAIL', `with schools on too: ${o}`);
          if (probePin && x.drawn && (!both.pin || !both.pin.ok)) flag('FAIL', `a school pin over a price area is not under the pointer (${both.pin ? both.pin.hit : 'no pin over an area found'})`);
          // The sources list and an area's pane, once per run. The area is
          // opened by a REAL click (the DevTools input API) on a point of it
          // with nothing drawn over it, so what is tested is what a pointer
          // reaches, not Leaflet's own event.
          if (probePin) {
            const pv = await ev(`(async () => {
              const d = document.getElementById('prSources'); if (!d) return { error: 'no #prSources' };
              d.open = true;
              for (let i = 0; i < 40 && !d.dataset.done; i++) await new Promise(r => setTimeout(r, 100));
              if (!d.dataset.done || !prIndex) { d.open = false; return { done: false, error: 'it never filled: is prices/data/index.json there?' }; }
              const hrefs = new Set([...d.querySelectorAll('a[href]')].map(a => a.href));
              const missing = Object.entries(prIndex.sources).filter(([, s]) => !s.licenceUrl || !hrefs.has(new URL(s.licenceUrl, location.href).href)).map(([k]) => k);
              d.open = false;
              const m = document.getElementById('map').getBoundingClientRect(), b = map.getBounds();
              // Well inside: every point 6px around it is in the area too
              // (Leaflet hit-tests the shape it drew, smoothed by a pixel).
              const deep = (a, p) => [[-6, 0], [6, 0], [0, -6], [0, 6], [-4, -4], [4, 4], [-4, 4], [4, -4]]
                .every(([dx, dy]) => { const q = map.containerPointToLatLng([p.x + dx, p.y + dy]); return prContains(a, q.lat, q.lng); });
              for (const l of prLayers.values()) {
                const a = l.prArea, [s, w, n, e] = a.bbox;
                for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
                  const la = s + (n - s) * i / 8, ln = w + (e - w) * j / 8;
                  if (!b.contains([la, ln]) || !prContains(a, la, ln)) continue;
                  const p = map.latLngToContainerPoint([la, ln]), x = m.left + p.x, y = m.top + p.y;
                  if (!deep(a, p)) continue;
                  if (x < m.left + 60 || x > m.right - 240 || y < m.top + 60 || y > m.bottom - 240) continue;
                  const hit = document.elementFromPoint(x, y);
                  if (!hit?.closest('.leaflet-prices-pane')) continue;
                  return { done: true, missing, key: a.key, x, y };
                }
              }
              return { done: true, missing, error: 'no area point in view with nothing over it' };
            })()`, true) || { error: 'no result' };
            if (pv.key) {
              for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
                await c.send('Input.dispatchMouseEvent', { type, x: pv.x, y: pv.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
              }
              await sleep(200);
              Object.assign(pv, await ev(`(() => {
                const key = ${JSON.stringify(pv.key)}, l = prLayers.get(key);
                const v = document.getElementById('prview'), side = document.getElementById('side');
                const vr = v.getBoundingClientRect(), sr = side.getBoundingClientRect(), src = prIndex.sources[l.prArea.src];
                const res = { open: !v.classList.contains('off') && panel.classList.contains('off') && prSelected === key,
                  inSide: side.contains(v) && vr.width > 0 && vr.left >= sr.left - 1 && vr.right <= sr.right + 1,
                  attribution: [].concat(src.attribution).every(t => v.textContent.includes(t)),
                  licence: [...v.querySelectorAll('a[href]')].some(a => a.href === new URL(src.licenceUrl, location.href).href),
                  outlined: l.options.weight === 2 && l.options.color === '#ffffff' };
                document.getElementById('prback')?.click();
                res.back = !panel.classList.contains('off') && v.classList.contains('off') && prSelected === null;
                return res;
              })()`) || { error: 'no result after the click' });
            }
            // One FAIL for a missing prerequisite, not one per check after it.
            if (!pv.done) flag('FAIL', `Home value data sources list did not load (${pv.error || 'timeout'})`);
            else {
              if (pv.missing.length) flag('FAIL', `Home value data sources list does not link the licence of ${pv.missing.join(', ')}`);
              if (pv.error) flag('FAIL', pv.error);
              else {
                if (!pv.open || !pv.inSide) flag('FAIL', 'a real click on an area does not open its #prview inside #side');
                if (!pv.attribution || !pv.licence) flag('FAIL', `#prview lacks the source's ${!pv.attribution ? 'attribution lines' : 'licence link'}`);
                if (!pv.outlined) flag('FAIL', 'the clicked area is not outlined');
                if (!pv.back) flag('FAIL', 'Back from #prview does not return to the report');
              }
            }
          }
        }

        // ── map stack: no two overlays overlap ──
        for (const o of (await ev(`(${STACK.toString()})()`)) || ['no result']) flag('FAIL', `map overlays: ${o}`);
        // ...and in the states where the layers show their notes, which the
        // default view never does: on a short map two notes under three pills
        // once ran off the map over the attribution (UX review, Sept 2026).
        // ?prices only, at every size; the view is put back afterwards.
        if (mapCfg?.prices) {
          const ns = await ev(`(async () => {
            const idle = async () => { for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 150));
              try { if (!prBusy && !prPending && (!schOn || (!schBusy && !schPending))) return true; } catch {} } return false; };
            const c0 = map.getCenter(), z0 = map.getZoom(), out = [];
            for (const [label, c, z, sch] of ${JSON.stringify(NOTE_STATES)}) {
              if (schOn !== sch) schBtn.click();
              map.setView(c, z, { animate: false });
              await idle(); await new Promise(r => setTimeout(r, 200));
              out.push({ label, notes: [...document.querySelectorAll('.mapnote')].filter(n => !n.hidden).map(n => n.textContent), overlaps: (${STACK.toString()})() });
            }
            if (schOn) schBtn.click();
            map.setView(c0, z0, { animate: false });
            await idle();
            return out;
          })()`, true) || [];
          if (!ns.length) flag('FAIL', 'the note states could not be run');
          for (const s of ns) {
            if (!s.notes.length) flag('FAIL', `with ${s.label}: no note shown`);
            for (const o of s.overlaps) flag('FAIL', `with ${s.label}: ${o}`);
          }
          // Where two kinds of figure meet: the legend's seam line says what
          // each side shows, visibly, and nothing collides.
          const ss = await ev(`(async () => {
            const idle = async () => { for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 150));
              try { if (!prBusy && !prPending && (!schOn || (!schBusy && !schPending))) return true; } catch {} } return false; };
            const c0 = map.getCenter(), z0 = map.getZoom(), out = [];
            for (const [label, c, z, sch] of ${JSON.stringify(SEAM_STATES)}) {
              if (schOn !== sch) schBtn.click();
              map.setView(c, z, { animate: false });
              await idle(); await new Promise(r => setTimeout(r, 200));
              const key = document.getElementById('prkey'), seam = key?.querySelector('.seam.dash');
              const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
              out.push({ label, legend: vis(key), seam: vis(seam) ? seam.innerText : '', overlaps: (${STACK.toString()})() });
            }
            if (schOn) schBtn.click();
            map.setView(c0, z0, { animate: false });
            await idle();
            return out;
          })()`, true) || [];
          if (!ss.length) flag('FAIL', 'the seam states could not be run');
          for (const s of ss) {
            if (!s.legend) flag('FAIL', `at ${s.label}: no legend shown`);
            // Its dashed side is always named as owners' estimates; on that side
            // the line also names the sale prices across it.
            else if (!/owners’ estimates/i.test(s.seam) || (/^owners’ estimates here/i.test(s.seam) && !/sale prices/.test(s.seam))) flag('FAIL', `at ${s.label}: the legend does not say, visibly, what each side's colours show (seam line "${s.seam}")`);
            for (const o of s.overlaps) flag('FAIL', `at ${s.label}: ${o}`);
          }
        }

        // ── after a search ──
        a.after = await ev(AFTER_SEARCH, true);
        const af = a.after;
        if (af) {
          if (desktop) {
            if (af.scrollY !== 0) flag('FAIL', `desktop page scrolled (scrollY ${af.scrollY} after a search)`);
            const floor = floorFor(mapCfg.areaMin, vp.w);
            if (floor != null && af.area < floor) flag(sev, `map covers ${pct1(af.area)} of screen area after a search (want >= ${pctOf(floor)}%)`);
          } else {
            if (af.mapTop < af.hdrBottom - 1) flag('FAIL', `map under the header after a search (map top ${px(af.mapTop)}, header bottom ${px(af.hdrBottom)})`);
            if (af.visFrac < 0.55) flag('FAIL', `only ${pctOf(af.visFrac)}% of the map on screen after a search (want >= 55%)`);
            if (!af.qRect || af.qRect.top < af.hdrBottom - 1 || af.qRect.bottom > vp.h + 1) flag(Q_AFTER_SEARCH.has(`${vp.w}x${vp.h}`) ? 'FAIL' : 'WARN', `#q not fully visible after a search (y ${af.qRect ? `${px(af.qRect.top)}–${px(af.qRect.bottom)}` : '?'}, header bottom ${px(af.hdrBottom)})`);
          }
        } else if (mapCfg) {
          flag('FAIL', 'no revealTool() — the after-search state could not be measured');
        }
      }
      let drawn = '';
      if (page.endsWith('/walk-preview/?result') && prepared === 'ok') {
        for (const id of STRETCHY) {
          const want = litShare(id), m = await ev(`(${WALK_BAR.toString()})(${JSON.stringify(walkData(id).raw)})`, true);
          if (!m) { flag('FAIL', `${id}: no lighting bar`); continue; }
          const shot = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: m.x, y: m.y, width: m.w, height: m.h, scale: 1 } });
          const lit = await ev(`(${LIT_PIXELS.toString()})(${JSON.stringify(shot.result?.data || '')})`, true);
          if (lit == null || Math.abs(lit - want) > 0.02) flag('FAIL', `${id}: the bar draws ${lit == null ? '?' : pct1(lit)} as lit (the data has ${pct1(want)})`);
          if (Math.abs(m.endsAt - m.w) > 0.5 || m.right > m.vw + 0.5) flag('FAIL', `${id}: the last stretch ends at ${px(m.endsAt)} of a ${px(m.w)} bar`);
          if (!(Math.abs(m.mapLit - want) <= 0.03)) flag('FAIL', `${id}: the map draws ${pct1(m.mapLit)} as lit (the data has ${pct1(want)})`);
          drawn += `${drawn ? '; ' : ' · lit drawn, bar/map (data): '}${pct1(lit ?? NaN)}/${pct1(m.mapLit)} (${pct1(want)})`;
        }
      }
      const mapCol = mapSel && a.mapH
        ? `${a.mapW}x${a.mapH} (${pctOf(a.mapFill)}% h, ${pctOf(a.mapW / vp.w)}% w, area ${pctOf(a.area)}% on load${a.after ? `, ${pctOf(a.after.area)}% after search` : ''})${drawn}`
        : '';
      rows.push({ vp: `${vp.name} ${vp.w}x${vp.h}`, page, map: mapCol, issues });
    }
    // One header, one height: every page type at this size must agree. No
    // single page can show this drift, which is how a 95px bar on two tabs
    // and a 61px bar on the rest went unnoticed.
    const hs = heights.map(([, h]) => h);
    if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 0.5) {
      fails++;
      const byH = {};
      for (const [p, h] of heights) (byH[h] ||= []).push(p);
      rows.push({ vp: `${vp.name} ${vp.w}x${vp.h}`, page: '(all pages)', map: '',
        issues: [`FAIL header height differs by page type: ${Object.entries(byH).map(([h, ps]) => `${h}px ${ps.join(' ')}`).join(' | ')}`] });
    }
    headerHeights.push(`${vp.w}x${vp.h} ${[...new Set(hs)].join('/')}px`);
  }

  // ── /walk-preview/: the form in use ──
  for (const form of ['/walk-preview/', '/es/walk-preview/'].filter(p => PAGES.includes(p))) {
    const url = base + form;
    for (const [w, h] of [[390, 844], [1280, 720], [320, 568], [844, 390]]) {
      const issues = [], flag = msg => { issues.push(`FAIL ${msg}`); fails++; };
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 861 });
      if (w === 390 || w === 1280) {
        await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        await load(url);
        for (const m of (await ev(`(${WALK_FORM.toString()})(${JSON.stringify(walkData('us'))})`, true)) || ['the form could not be driven']) flag(m);
        await c.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      }
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await load(url);
      const spin = await ev(`(() => { const g = document.getElementById('geo'); g.setAttribute('aria-busy', 'true'); const a = getComputedStyle(g.firstElementChild).animationName; g.removeAttribute('aria-busy'); return a; })()`);
      if (spin !== 'none') flag(`the location icon still moves with reduced motion (${spin})`);
      await c.send('Emulation.setEmulatedMedia', { features: [] });
      const one = await ev(`(${WHEN_TEXT.toString()})(1)`), two = await ev(`(${WHEN_TEXT.toString()})(2)`);
      if (!one || one.rows !== 1 || one.spill.length) flag(`When at 100% text: ${one?.rows} rows${one?.spill.length ? `, ${one.spill.join('; ')}` : ''}`);
      if (!two || two.spill.length) flag(`When at 200% text spills out of its buttons: ${two?.spill.join('; ')}`);
      rows.push({ vp: `form ${w}x${h}`, page: form, map: `When: ${one?.rows} row at 100% text, ${two?.rows} at 200%`, issues });
    }
  }

  // ── default view by time zone ──
  // The page picks its opening view from the browser's time zone, read at
  // load; a regression here sends a third of visitors to the wrong continent.
  if (PAGES.includes('/check/')) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const spy = await c.send('Page.addScriptToEvaluateOnNewDocument', { source: GEO_SPY });
    for (const v of TZ_VIEWS) {
      await c.send('Emulation.setTimezoneOverride', { timezoneId: v.tz });
      await load(base + '/check/');
      const s = await ev(`(() => { try {
        const c = map.getCenter(), b = map.getBounds();
        return { lat: c.lat, lng: c.lng, zoom: map.getZoom(), geo: window.__geoAsked || 0,
          holds: Object.fromEntries(Object.entries(${JSON.stringify(v.holds || {})}).map(([k, p]) => [k, b.contains(p)])) };
      } catch (e) { return { error: String(e) }; } })()`) || { error: 'no result' };
      const issues = [];
      const flag = msg => { issues.push(`FAIL ${msg}`); fails++; };
      if (s.error) flag(`default view not readable (${s.error})`);
      else {
        if (v.box) {
          const [[south, west], [north, east]] = v.box;
          if (s.lat < south || s.lat > north || s.lng < west || s.lng > east) flag(`centre ${s.lat.toFixed(2)},${s.lng.toFixed(2)} outside ${JSON.stringify(v.box)}`);
        }
        if (v.minZoom != null && s.zoom < v.minZoom) flag(`zoom ${s.zoom} (want >= ${v.minZoom})`);
        if (v.maxZoom != null && s.zoom > v.maxZoom) flag(`zoom ${s.zoom} (want <= ${v.maxZoom})`);
        for (const [k, ok] of Object.entries(s.holds)) if (!ok) flag(`${k} not in the opening view`);
        if (s.geo) flag(`geolocation requested on load (${s.geo}x) — only a click may ask`);
      }
      rows.push({ vp: 'time zone 1440x900', page: '/check/', map: `${v.tz}${s.error ? '' : ` opens on ${s.lat.toFixed(2)},${s.lng.toFixed(2)} z${s.zoom}`}`, issues });
    }
    // /check/?schools by time zone: the region's own view, pins drawn, the
    // hint naming it. Regions come from the site's own index.json.
    let schIdx = null;
    try { schIdx = JSON.parse(await readFile(join(SITE, 'schools', 'data', 'tiles', 'index.json'), 'utf8')); } catch {}
    for (const v of TZ_SCHOOLS) {
      const issues = [];
      const flag = msg => { issues.push(`FAIL ${msg}`); fails++; };
      const reg = schIdx?.regions?.find(r => r.id === v.region);
      if (!reg) { flag(`no region "${v.region}" in schools/data/tiles/index.json`); rows.push({ vp: 'time zone 1440x900', page: '/check/?schools', map: v.tz, issues }); continue; }
      await c.send('Emulation.setTimezoneOverride', { timezoneId: v.tz });
      await load(base + '/check/?schools');
      const s = await ev(`(async () => {
        for (let i = 0; i < 40; i++) { try { if (schOn && !schBusy && !schPending && (schLayer || !schNote.hidden)) break; } catch {} await new Promise(r => setTimeout(r, 150)); }
        try { const c = map.getCenter();
          return { lat: c.lat, lng: c.lng, zoom: map.getZoom(), pins: schLayer ? schLayer.getLayers().length : 0,
            note: schNote.hidden ? '' : schNote.textContent,
            start: document.body.classList.contains('sch-london') ? document.querySelector('.sch-hint .sch-start')?.textContent.trim() : '' };
        } catch (e) { return { error: String(e) }; } })()`, true) || { error: 'no result' };
      if (s.error) flag(`?schools view not readable (${s.error})`);
      else {
        const [[south, west], [north, east]] = reg.view;
        if (s.lat < south || s.lat > north || s.lng < west || s.lng > east) flag(`?schools centre ${s.lat.toFixed(3)},${s.lng.toFixed(3)} outside ${reg.id}'s view ${JSON.stringify(reg.view)}`);
        if (!s.pins) flag(`?schools drew no pins (${s.note || 'no note'})`);
        if (s.start !== `Starting in ${reg.viewName}.`) flag(`?schools hint reads "${s.start}" (want "Starting in ${reg.viewName}.")`);
      }
      rows.push({ vp: 'time zone 1440x900', page: '/check/?schools', map: `${v.tz}${s.error ? '' : ` opens on ${s.lat.toFixed(3)},${s.lng.toFixed(3)} z${s.zoom}, ${s.pins} pins`}`, issues });
    }
    // /check/?prices by time zone, from the served prices index (the overlay's
    // when --root gives one). A zone no region names, and Mexico City's (a
    // covered city with no open price data), open on the index's first region.
    let prIdx = null;
    try { const f = (OVERLAY && await resolveIn(OVERLAY, '/prices/data/index.json')) || await resolveIn(SITE, '/prices/data/index.json'); prIdx = f && JSON.parse(await readFile(f, 'utf8')); } catch {}
    const prRegs = (prIdx?.regions || []).filter(r => r.view && (!Array.isArray(r.sources) || r.sources.length));
    for (const v of TZ_PRICES) {
      const issues = [];
      const flag = msg => { issues.push(`FAIL ${msg}`); fails++; };
      const reg = v.region ? prRegs.find(r => r.id === v.region) : prRegs[0];
      if (!reg) { flag(`no region ${v.region ? `"${v.region}" ` : ''}in prices/data/index.json`); rows.push({ vp: 'time zone 1440x900', page: '/check/?prices', map: v.tz, issues }); continue; }
      await c.send('Emulation.setTimezoneOverride', { timezoneId: v.tz });
      await load(base + '/check/?prices');
      const s = await ev(`(async () => {
        for (let i = 0; i < 40; i++) { try { if (prOn && !prBusy && !prPending && (prLayers.size || !prNote.hidden)) break; } catch {} await new Promise(r => setTimeout(r, 150)); }
        try { const c = map.getCenter();
          return { lat: c.lat, lng: c.lng, zoom: map.getZoom(), areas: prLayers.size, note: prNote.hidden ? '' : prNote.textContent,
            start: document.body.classList.contains('pr-jumped') ? document.querySelector('.pr-hint .pr-start')?.textContent.trim() : '' };
        } catch (e) { return { error: String(e) }; } })()`, true) || { error: 'no result' };
      if (s.error) flag(`?prices view not readable (${s.error})`);
      else {
        const [[south, west], [north, east]] = reg.view;
        if (s.lat < south || s.lat > north || s.lng < west || s.lng > east) flag(`?prices centre ${s.lat.toFixed(3)},${s.lng.toFixed(3)} outside ${reg.id}'s view ${JSON.stringify(reg.view)}`);
        if (!s.areas) flag(`?prices drew no areas (${s.note || 'no note'})`);
        // A visitor from a covered city with no price data is told why the
        // map starts elsewhere (index.missing[].tz).
        const miss = (prIdx.missing || []).find(m => { try { return m.tz && new RegExp(m.tz).test(v.tz); } catch { return false; } });
        const hint = miss ? `SafeRoute has no open home-value data for ${miss.name}, so this starts in ${reg.viewName}.` : `Starting in ${reg.viewName}.`;
        if (reg.viewName && s.start !== hint) flag(`?prices hint reads "${s.start}" (want "${hint}")`);
      }
      rows.push({ vp: 'time zone 1440x900', page: '/check/?prices', map: `${v.tz}${s.error ? '' : ` opens on ${s.lat.toFixed(3)},${s.lng.toFixed(3)} z${s.zoom}, ${s.areas} areas`}`, issues });
    }
    await c.send('Emulation.setTimezoneOverride', { timezoneId: '' });
    await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: spy.result.identifier });
  }

  // A known overflow that did not show up on a run that covered it has been
  // fixed (or has moved to a different offender, which FAILed above).
  const stale = KNOWN_OVERFLOW.filter(k => PAGES.includes(k.page) && VIEWPORTS.some(v => v.w === k.w) && !knowns.has(k));
  warns += stale.length;

  c.close(); chrome.kill(); srv.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});

  const pad = (s, n) => String(s).padEnd(n);
  for (const r of rows) {
    if (!r.issues.length && !r.map) continue;
    console.log(`  ${pad(r.vp, 20)} ${pad(r.page, 19)} ${pad(r.map, 64)} ${r.issues.join('; ') || 'ok'}`);
  }
  for (const k of stale) console.log(`  WARN known overflow on ${k.page} at ${k.w}px (${k.tag}, ${k.px}px) no longer reproduces — remove it from KNOWN_OVERFLOW`);
  console.log(`\n  header height by size: ${headerHeights.join(' · ')}`);
  console.log(`\n  ${rows.length} page/size combinations · ${fails} FAIL · ${warns} WARN · ${knowns.size} KNOWN`);
  process.exit(fails ? 1 : 0);
}

main().catch(e => { console.error('audit-viewports failed:', e.message); process.exit(2); });
