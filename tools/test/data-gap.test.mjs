// node --test tools/test/*.test.mjs
// The data gap note (tools/data-gap.mjs) and the built /safety/ pages it
// governs. Boston, from 28 October 2026: Analyze Boston publishes every new
// report without a location, so SafeRoute's Boston figures end on the 27th.
// The note shows while the newest mapped report is more than afterDays older
// than the day the data was fetched, and goes with the first refresh that
// finds mapped reports again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAP_NOTES, dataGap } from '../data-gap.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BOS = GAP_NOTES.boston;
const BPD = 'Boston Police data';
// A Boston cache record as a keyed refetch on 10 December 2026 would leave it.
const rec = o => ({ crimeDate: '2026-10', latestIncidentDate: '2026-10-27', fetchedAt: '2026-12-10', ...o });

test('rule: a city with no note configured has no gap', () => {
  assert.equal(dataGap(undefined, BPD, [rec()], '2026-10'), null);
  assert.deepEqual(Object.keys(GAP_NOTES), ['boston']);
});

const CAUSE = 'Since 28 October, Analyze Boston has published new reports without locations, so they cannot be mapped or counted here yet.';

test('rule: Boston, refetched in December, names the day and the cause', () => {
  assert.deepEqual(dataGap(BOS, BPD, [rec(), rec({ latestIncidentDate: '2026-10-26' })], '2026-10'), {
    through: '27 October 2026',
    text: `Boston Police data through 27 October 2026. ${CAUSE}`,
  });
});

test('rule: the committed 3 December cache, which has no day, takes lastDay', () => {
  const dec3 = [rec({ latestIncidentDate: undefined, fetchedAt: '2026-12-03' })];
  assert.equal(dataGap(BOS, BPD, dec3, '2026-10').text, `Boston Police data through 27 October 2026. ${CAUSE}`);
  // A measured day wins over lastDay.
  assert.equal(dataGap(BOS, BPD, [rec({ latestIncidentDate: '2026-10-26' })], '2026-10').through, '26 October 2026');
  // Without lastDay, or in another month, a cache with no day says the month.
  assert.equal(dataGap({ ...BOS, lastDay: undefined }, BPD, dec3, '2026-10').through, 'October 2026');
  assert.equal(dataGap(BOS, BPD, [rec({ crimeDate: '2026-11', latestIncidentDate: undefined, fetchedAt: '2027-01-02' })], '2026-11').through, 'November 2026');
});

test('rule: an area left on an older cache does not date the whole city', () => {
  // After recovery, a keyless refresh (no day) where 2 of 25 areas failed and
  // kept a keyed gap-time cache: December's figures, so no note.
  const stale = [rec(), rec()];
  const fresh = Array.from({ length: 23 }, () => rec({ crimeDate: '2026-12', latestIncidentDate: null, fetchedAt: '2026-12-20' }));
  assert.equal(dataGap(BOS, BPD, [...stale, ...fresh], '2026-12'), null);
  // A measured day in the newest month still wins over the older one.
  const keyed = [...stale, rec({ crimeDate: '2026-12', latestIncidentDate: '2026-12-02', fetchedAt: '2026-12-20' })];
  assert.equal(dataGap(BOS, BPD, keyed, '2026-12').through, '2 December 2026');
});

test('rule: an ordinary lag shows nothing, with the day or without it', () => {
  const feb = o => rec({ crimeDate: '2027-02', fetchedAt: '2027-03-02', ...o });
  assert.equal(dataGap(BOS, BPD, [feb({ latestIncidentDate: '2027-02-27' })], '2027-02'), null);
  assert.equal(dataGap(BOS, BPD, [feb({ latestIncidentDate: '2027-02-16' })], '2027-02'), null);   // exactly afterDays
  assert.equal(dataGap(BOS, BPD, [feb({ latestIncidentDate: null })], '2027-02'), null);
});

test('rule: a gap that starts after this one gets the plain sentence, not its cause', () => {
  const g = dataGap(BOS, BPD, [rec({ crimeDate: '2027-03', latestIncidentDate: '2027-03-01', fetchedAt: '2027-04-02' })], '2027-03');
  assert.equal(g.text, 'Boston Police data through 1 March 2027. No newer reports with a location had been published by 2 April 2027, so newer incidents are not mapped or counted here yet.');
});

test('rule: dated by the fetch, never the clock', () => {
  const realNow = Date.now;
  try {
    Date.now = () => Date.parse('2030-01-01T00:00:00Z');
    assert.equal(dataGap(BOS, BPD, [rec({ crimeDate: '2027-02', latestIncidentDate: '2027-02-27', fetchedAt: '2027-03-02' })], '2027-02'), null);
  } finally { Date.now = realNow; }
});

// The built pages against the committed data cache. Run after render-pages.mjs.
// Every page of a city with a live gap carries the note and dates its data to
// the same "through"; no page of any other city carries one.
const NOTE = /<p class="notice">[^<]*? through ([^<]+?)\. (?:Since |No newer reports with a location)[^<]*<\/p>/g;
function cityPages(dir) {
  const out = [];
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else if (e.name === 'index.html') out.push(join(d, e.name));
    }
  };
  walk(dir);
  return out;
}

test('pages: the note is on every page of a city with a live gap, and on no other', () => {
  const cache = join(ROOT, 'tools', 'data-cache');
  const bad = [];
  for (const city of readdirSync(cache)) {
    const site = join(ROOT, 'safety', city);
    if (city.endsWith('-basemap') || !existsSync(join(site, 'index.html'))) continue;
    const areas = readdirSync(join(cache, city)).filter(f => f.endsWith('.json'))
      .map(f => JSON.parse(readFileSync(join(cache, city, f), 'utf8')))
      .filter(a => existsSync(join(site, a.slug, 'index.html')));         // the rendered set
    const cityYm = areas.map(a => a.crimeDate).filter(Boolean).sort().pop();
    const gap = dataGap(GAP_NOTES[city], 'x', areas, cityYm);
    for (const page of cityPages(site)) {
      const html = readFileSync(page, 'utf8');
      const notes = [...html.matchAll(NOTE)];
      const rel = page.slice(ROOT.length + 1);
      if (!gap) { if (notes.length) bad.push(`${rel}: a note with no gap`); continue; }
      if (notes.length !== 1) bad.push(`${rel}: ${notes.length} notes`);
      else if (notes[0][1] !== gap.through) bad.push(`${rel}: note says ${notes[0][1]}, data ${gap.through}`);
      if (!html.includes(`data through ${gap.through}`)) bad.push(`${rel}: no "data through ${gap.through}"`);
    }
  }
  assert.deepEqual(bad, []);
});
