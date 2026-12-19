// node --test tools/test/*.test.mjs
// The month on a UK city's pages. SafeRoute reads a month of data.police.uk only once a
// force has all of it, so two forces' figures can be a month apart in one city: the City
// of London's ward and the Met's 247.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..');

// Cardiff's pages with September's figures in all but the wards of `months` ({slug: its month}).
function cardiff(months) {
  const root = mkdtempSync(join(tmpdir(), 'uk-month-')), tools = join(root, 'tools');
  for (const d of ['gazetteer', 'data-cache/cardiff', 'data']) mkdirSync(join(tools, d), { recursive: true });
  for (const f of readdirSync(TOOLS).filter(f => f.endsWith('.mjs'))) copyFileSync(join(TOOLS, f), join(tools, f));
  copyFileSync(join(TOOLS, 'gazetteer', 'cardiff.json'), join(tools, 'gazetteer', 'cardiff.json'));
  cpSync(join(TOOLS, 'data-cache', 'cardiff-basemap'), join(tools, 'data-cache', 'cardiff-basemap'), { recursive: true });
  const wards = readdirSync(join(TOOLS, 'data-cache', 'cardiff')).map(f => f.replace('.json', ''));
  for (const w of wards) {
    const ward = JSON.parse(readFileSync(join(TOOLS, 'data-cache', 'cardiff', `${w}.json`)));
    writeFileSync(join(tools, 'data-cache', 'cardiff', `${w}.json`), JSON.stringify({ ...ward, crimeDate: months[w] ?? '2026-09' }));
  }
  const r = spawnSync(process.execPath, [join(tools, 'render-pages.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const read = (...p) => readFileSync(join(root, 'safety', 'cardiff', ...p, 'index.html'), 'utf8');
  const pages = { hub: read(), ...Object.fromEntries(wards.map(w => [w, read(w)])) };
  rmSync(root, { recursive: true });
  return { pages, wards };
}

const said = (html) => [...new Set(html.match(/\b(August|September|October) 2026\b/gi).map(m => m.toLowerCase()))];

test('a city has the month most of its areas have, and an area whose force is ahead or behind its own', () => {
  const { wards: [ahead, behind] } = cardiff({});
  const { pages, wards } = cardiff({ [ahead]: '2026-10', [behind]: '2026-08' });
  assert.equal(wards.length, 28);
  assert.match(pages.hub, /September 2026/);
  for (const w of wards) {
    const month = { [ahead]: 'october 2026', [behind]: 'august 2026' }[w] ?? 'september 2026';
    assert.deepEqual(said(pages[w]), [month], w);
    assert.match(pages[w], new RegExp(`DATA THROUGH ${month}`, 'i'));
    assert.doesNotMatch(pages[w], /latest report in this area/);
  }
});
