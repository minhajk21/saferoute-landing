#!/usr/bin/env node
// tools/render-es.mjs
// The walk preview in Spanish: /es/walk-preview/index.html is the English page
// with the words below put in place of its own, and nothing else changed. The two
// share walk.js, words.js and the page's script, so neither can decide anything
// the other doesn't. Edit walk-preview/index.html, never the page this writes.
//
//   node tools/render-es.mjs           writes the page
//   node tools/render-es.mjs --check   writes nothing; exit 1 if it is out of date
//
// tools/dev/stamp.mjs runs it, and tools/test/walk-preview-es.test.mjs says when
// neither was run. English that was reworded or added stops this with an error
// rather than leaving a line of English on a Spanish page.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const EN = 'walk-preview/index.html', ES = 'es/walk-preview/index.html';

// [English, Spanish, how many times it is there (1)]. In the page's own order.
const PAIRS = [
  ['<html lang="en">', '<html lang="es">'],
  ['Preview a walk at night — SafeRoute', 'Mira tu caminata de noche — SafeRoute', 2],
  ['content="Pick where you start and where you\'re going to see the walk at night: where street lights are on record, its time, today\'s sunset, and the reports recorded near it late at night, where SafeRoute uses the city\'s incident times."',
    'content="Elige de dónde sales y a dónde vas para ver la caminata de noche: dónde hay alumbrado registrado, cuánto dura, la puesta del sol de hoy y los reportes nocturnos cercanos, donde SafeRoute usa las horas que publica la ciudad."'],
  ['content="Pick a start and an end to see where street lights are on record, and the reports recorded near the walk late at night, where SafeRoute uses the city\'s incident times."',
    'content="Elige un inicio y un final para ver dónde hay alumbrado registrado y los reportes nocturnos cercanos, donde SafeRoute usa las horas que publica la ciudad."'],
  ['<meta property="og:url" content="https://safe-route.app/walk-preview/">', '<meta property="og:url" content="https://safe-route.app/es/walk-preview/">'],
  ['<link rel="canonical" href="https://safe-route.app/walk-preview/">', '<link rel="canonical" href="https://safe-route.app/es/walk-preview/">'],
  ['Skip to content', 'Ir al contenido'],
  ['aria-label="Site"', 'aria-label="Sitio"'],
  ['<a href="/safety/">Safety<span class="nav-long"> index</span></a>', '<a hreflang="en" href="/safety/">Seguridad</a>'],
  ['<a href="/check/">Map</a>', '<a hreflang="en" href="/check/">Mapa</a>', 2],
  ['<a class="on" aria-current="page" href="/walk-preview/">Walk</a>', '<a class="on" aria-current="page" href="/es/walk-preview/">A pie</a>'],
  ['<a class="hide-sm" href="/tonight/">Tonight</a>', '<a class="hide-sm" hreflang="en" href="/tonight/">Esta noche</a>'],
  ['<a class="hide-sm" href="/transparency/">Transparency</a>', '<a class="hide-sm" hreflang="en" href="/transparency/">Transparencia</a>'],
  ['>Get the app</a>', '>La app</a>'],
  ['<h1>Preview a walk at night</h1>', '<h1>Mira tu caminata de noche</h1>'],
  ['<a class="lang" lang="es" hreflang="es" href="/es/walk-preview/">Español</a>', '<a class="lang" lang="en" hreflang="en" href="/walk-preview/">English</a>'],
  ['See the street lights on record and, in some cities, late-night reports.', 'Mira el alumbrado registrado y, en algunas ciudades, los reportes nocturnos.'],
  ['<label for="from-q">From</label>', '<label for="from-q">De</label>'],
  ['<label for="to-q">To</label>', '<label for="to-q">A</label>'],
  ['placeholder="Address or place"', 'placeholder="Dirección o lugar"', 2],
  ['title="Use my location" aria-label="Use my location as the start"', 'title="Usar mi ubicación" aria-label="Usar mi ubicación como inicio"'],
  ['aria-label="Matching places for From"', 'aria-label="Lugares para el inicio"'],
  ['title="Swap From and To" aria-label="Swap From and To"', 'title="Invertir inicio y final" aria-label="Invertir inicio y final"'],
  ['aria-label="Matching places for To"', 'aria-label="Lugares para el final"'],
  ['<span id="when-l">When</span>', '<span id="when-l">Hora</span>'],
  ['type="submit">Preview</button>', 'type="submit">Ver caminata</button>'],
  ['Preview sends both places, rounded to about 100 m, to SafeRoute. We ask Mapbox for the walk and, in some places, the police or city data source for reports around it. The time you choose stays on this page. <a href="https://minhajk21.github.io/saferoute-privacy/">Privacy</a>',
    'Al pulsar Ver caminata se envían los dos lugares, redondeados a unos 100 m, a SafeRoute. Pedimos a Mapbox la caminata y, en algunos lugares, a la fuente de datos de la policía o de la ciudad los reportes de alrededor. La hora que elijas se queda en esta página. <a hreflang="en" href="https://minhajk21.github.io/saferoute-privacy/">Privacidad (en inglés)</a>'],
  ['aria-label="Map of the walk"', 'aria-label="Mapa de la caminata"'],
  ['<aside id="side" aria-label="The walk">', '<aside id="side" aria-label="La caminata">'],
  ['aria-label="Footer"', 'aria-label="Pie de página"'],
  ['<a href="/safety/">Safety index</a>', '<a hreflang="en" href="/safety/">Índice de seguridad</a>'],
  ['<a aria-current="page" href="/walk-preview/">Preview a walk</a>', '<a aria-current="page" href="/es/walk-preview/">Ver una caminata</a>'],
  ['<a href="/tonight/">Tonight</a>', '<a hreflang="en" href="/tonight/">Esta noche</a>'],
  ['<a href="/transparency/">Transparency</a>', '<a hreflang="en" href="/transparency/">Transparencia</a>'],
  ['<a href="https://minhajk21.github.io/saferoute-support/">Support</a>', '<a hreflang="en" href="https://minhajk21.github.io/saferoute-support/">Ayuda</a>'],
  ['<li><a href="https://minhajk21.github.io/saferoute-privacy/">Privacy</a>', '<li><a hreflang="en" href="https://minhajk21.github.io/saferoute-privacy/">Privacidad</a>'],
  ['What you’ll see', 'Qué verás'],
  ['<b>Street lights</b>On record, mapped as unlit, or no record. Many streets have no record.', '<b>Alumbrado</b>Registrado, figura sin alumbrado o sin registro. Muchas calles no tienen registro.'],
  ['<b>Late-night reports</b>Where SafeRoute uses the city’s incident times. UK police don’t publish times.', '<b>Reportes nocturnos</b>Donde SafeRoute usa las horas que publica la ciudad. La policía del Reino Unido no las publica.'],
  ['Walks whose ends are 100 m to 4 km (2.5 miles) apart, in the <a href="/transparency/">areas SafeRoute covers</a>.', 'Caminatas con el inicio y el final a una distancia de entre 100 m y 4 km (2.5 millas), en las <a hreflang="en" href="/transparency/">zonas que cubre SafeRoute</a>.'],
];

export function spanish(english) {
  let html = english;
  for (const [en, es, times = 1] of PAIRS) {
    const n = html.split(en).length - 1;
    if (n !== times) throw new Error(`${EN}: expected ${times} of this, found ${n}. Reworded? Change it in tools/render-es.mjs too:\n  ${en}`);
    html = html.replaceAll(en, () => es);
  }
  return html.replace('<!DOCTYPE html>\n', `<!DOCTYPE html>\n<!-- Written by tools/render-es.mjs from /${EN}. Edit that page, not this one. -->\n`);
}

// Run only when asked for: a test that imports spanish() must find the page as it was
// committed, not one it has just remade.
export function render({ check = false } = {}) {
  const want = spanish(readFileSync(join(ROOT, EN), 'utf8')), file = join(ROOT, ES);
  const same = existsSync(file) && readFileSync(file, 'utf8') === want;
  if (!same && !check) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, want);
  }
  return same;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  if (!render({ check }) && check) { console.error(`${ES} is out of date: run node tools/render-es.mjs`); process.exitCode = 1; }
}
