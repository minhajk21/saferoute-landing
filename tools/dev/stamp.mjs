// tools/dev/stamp.mjs
// Writes the ?v= on each page's own script: the first 8 hex digits of the
// file's sha256, so a page cached just before a release never runs with the
// other release's file. Run it after changing one of them; the page tests say
// so when it was forgotten.
//   node tools/dev/stamp.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const hash = f => createHash('sha256').update(readFileSync(join(ROOT, f))).digest('hex').slice(0, 8);
for (const [page, files] of Object.entries({ 'check/index.html': ['assets/places.js'], 'walk-preview/index.html': ['assets/places.js', 'walk-preview/walk.js'],
  'w/index.html': ['assets/places.js', 'walk-preview/walk.js', 'w/link.js'] })) {
  let html = readFileSync(join(ROOT, page), 'utf8');
  for (const f of files) html = html.replace(new RegExp(`(${f.split('/').pop().replace('.', '\\.')}\\?v=)\\w+`), `$1${hash(f)}`);
  writeFileSync(join(ROOT, page), html);
}
