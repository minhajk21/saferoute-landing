// tools/dev/stamp.mjs
// Writes the ?v= on each page's own script: the first 8 hex digits of the
// file's sha256, so a page cached just before a release never runs with the
// other release's file. Run it after changing one of them; the page tests say
// so when it was forgotten. It also remakes the Spanish walk page.
//   node tools/dev/stamp.mjs
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from '../render-es.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const hash = f => createHash('sha256').update(readFileSync(join(ROOT, f))).digest('hex').slice(0, 8);
// walk.js first: it carries words.js's stamp, and the page carries walk.js's.
for (const [page, files] of Object.entries({ 'walk-preview/walk.js': ['walk-preview/words.js'], 'check/index.html': ['assets/basemap.js', 'assets/places.js'], 'tonight/index.html': ['assets/basemap.js'], 'walk-preview/index.html': ['assets/basemap.js', 'assets/places.js', 'walk-preview/walk.js'],
  'w/index.html': ['assets/basemap.js', 'assets/places.js', 'walk-preview/walk.js', 'w/link.js'] })) {
  let html = readFileSync(join(ROOT, page), 'utf8');
  for (const f of files) html = html.replace(new RegExp(`(${f.split('/').pop().replace('.', '\\.')}\\?v=)\\w+`), `$1${hash(f)}`);
  writeFileSync(join(ROOT, page), html);
}
// The city hubs carry the street map's too, as tools/render-pages.mjs writes it.
for (const city of readdirSync(join(ROOT, 'safety'))) {
  const f = join(ROOT, 'safety', city, 'index.html');
  if (!existsSync(f)) continue;
  const old = readFileSync(f, 'utf8'), now = old.replace(/(assets\/basemap\.js\?v=)\w+/, `$1${hash('assets/basemap.js')}`);
  if (now !== old) writeFileSync(f, now);
}
render();   // the Spanish page is made from the English one
