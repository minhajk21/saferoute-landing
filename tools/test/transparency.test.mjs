// The transparency page's sentences about the UK's police forces, which follow the
// dataset: the forces that supply nothing change, and one that is only late with a
// month is not one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = JSON.parse(readFileSync(join(TOOLS, 'data', 'transparency-index.json')));

// The page's text with those forces silent and those late ({force: the month it has}),
// of the 44. The busiest places of the others have 100 reports, 110, 120 and so on.
function page(silent, late) {
  const root = mkdtempSync(join(tmpdir(), 'transparency-'));
  mkdirSync(join(root, 'tools', 'data'), { recursive: true });
  copyFileSync(join(TOOLS, 'render-transparency.mjs'), join(root, 'tools', 'render-transparency.mjs'));
  let n = 90;
  const detail = DATA.ukForces.detail.map(f => silent.includes(f.force) ? { ...f, verdict: 'not-supplying', maxInSample: 5 }
    : late[f.force] ? { ...f, verdict: 'behind', month: late[f.force], maxInSample: 2 }
      : { ...f, verdict: 'supplies', maxInSample: n += 10 });
  writeFileSync(join(root, 'tools', 'data', 'transparency-index.json'), JSON.stringify({ ...DATA, ukForces: { ...DATA.ukForces, generatedFrom: '2026-10', detail } }));
  const r = spawnSync(process.execPath, [join(root, 'tools', 'render-transparency.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(join(root, 'transparency', 'index.html'), 'utf8');
  rmSync(root, { recursive: true });
  const text = html.replace(/<style>.*?<\/style>|<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return { description: html.match(/<meta name="description" content="([^"]+)"/)[1], text };
}

test('one force that supplies nothing, and two that are late', () => {
  const { description, text } = page(['greater-manchester'], { nottinghamshire: '2026-09', 'south-wales': '2026-08' });
  assert.match(description, / One UK police force publishes essentially nothing\.$/);
  assert.ok(description.length <= 160);
  assert.match(text, / One UK police force publishes essentially nothing It appears in the national open-data service, with a force page, .* but supplies no meaningful street-level crime, in its own /);
  assert.match(text, / Greater Manchester Police 5 crimes in the busiest neighbourhood sampled Measured across 44 local UK forces, for October 2026; the British Transport Police is not one of them\. For comparison, half of the forces that do supply had more than 300 in theirs\. Not counted, because their October 2026 is not complete yet: Nottinghamshire Police \(last full month: September 2026\) and South Wales Police \(last full month: August 2026\)\. /);
  assert.match(text, / looks flawless\. Greater Manchester would top a UK safety league table /);
  assert.doesNotMatch(text, /Gloucestershire/);
});

test('two, with nobody late', () => {
  const { description, text } = page(['gloucestershire', 'greater-manchester'], {});
  assert.match(description, / Two UK police forces publish essentially nothing\.$/);
  assert.match(text, / They appear in the national open-data service, with force pages, .* but supply no meaningful street-level crime, in their own /);
  assert.match(text, / Gloucestershire and Greater Manchester would top /);
  assert.doesNotMatch(text, /Not counted/);
});

test('none: nothing is said of forces that publish nothing', () => {
  const { description, text } = page([], { 'south-wales': '2026-09' });
  assert.doesNotMatch(description + text, /essentially nothing|league table|South Wales|undefined/);
  assert.match(text, / looks flawless\. The same problem /);
});
