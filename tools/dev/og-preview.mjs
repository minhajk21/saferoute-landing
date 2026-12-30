// tools/dev/og-preview.mjs
// Draws assets/og-preview.png, the picture shown with a shared link, from the
// homepage itself, so its headline is always the homepage's. Run it after
// changing the headline:   node tools/dev/og-preview.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from './chrome.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'og-preview.png');
const b = await browser();
if (!b) throw new Error('No Chrome here');
const p = await b.page('/', { w: 1200, h: 630 });
await p.ev(`(async () => {
  document.head.insertAdjacentHTML('beforeend', '<style>header.site nav,.walkbtn,form.check,.appstore,.noiphone,.strip,.strip~*,footer{display:none!important}'
    + '.hero{height:570px;overflow:hidden}.h1-hero{font-size:66px!important;white-space:nowrap}.lede{font-size:25px!important;text-wrap:balance}.fineprint{font-size:16.5px!important}</style>');
  await Promise.all([...document.images].map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); }));
})()`);
await sleep(500);
writeFileSync(OUT, await p.shot());
await b.close();
