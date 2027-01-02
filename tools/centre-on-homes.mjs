#!/usr/bin/env node
// tools/centre-on-homes.mjs
//
// Puts the centres that tools/audit-homes.mjs moved onto the homes into the
// gazetteers. The monthly job runs it right after the builders, which write
// every gazetteer again from the city's boundaries and know nothing of them.
//
// A centre moves only from where it stood when it was measured. If a builder
// now puts it somewhere else (new boundaries, or an override of its own), it
// stays there and this says so: run audit-homes.mjs for that city again.
//
// A move with a `why` is another kind: the centre was outside the area the city's police
// report for, where the backend gives no score (January 2027). It is at the census point,
// inside both the neighborhood's outline and the city's, whose kilometre holds the most of
// the residents. Chosen with covers() in the backend repository; audit-homes.mjs keeps it.
//
// Run: node tools/centre-on-homes.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const FILE = join(TOOLS, 'data', 'homes.json');
const HOMES = existsSync(FILE) ? JSON.parse(readFileSync(FILE)) : {};   // without it: no area moved, no share known
const metres = (a, b) => Math.hypot((a.lng - b.lng) * Math.cos((a.lat + b.lat) * Math.PI / 360), a.lat - b.lat) * 111_320;
const SAME = 60;   // metres; a boundary file re-digitised by a hair is the same place

/**
 * How much of an area's homes the circle a page was scored on holds, or null
 * where that is not known (not measured, or the centre has changed since).
 * `record`: anything with lat and lng, normally the area's data-cache record.
 */
export function homesInside(city, slug, record, homes = HOMES) {
  const h = homes[city]?.[slug];
  if (!h) return null;
  if (h.move && metres(record, h.move) < SAME) return { share: h.move.share, moved: h.move, from: h.at, before: h.share };
  return metres(record, h.at) < SAME ? { share: h.share } : null;
}

/** Whether a stored street map was drawn around this centre. One drawn before maps kept their centre was, unless the area has moved. */
export function mapFits(city, a, basemap, homes = HOMES) {
  if (basemap?.at) return metres(a, basemap.at) < SAME;
  const move = homes[city]?.[a.slug]?.move;
  return !(move && metres(a, move) < SAME);
}

/** The gazetteer's areas with the moved centres in; `skipped` are the ones a builder now puts elsewhere. */
export function centred(city, areas, homes = HOMES) {
  const skipped = [];
  const out = areas.map(a => {
    const h = homes[city]?.[a.slug];
    if (!h?.move || metres(a, h.move) < SAME) return a;
    if (metres(a, h.at) >= SAME) { skipped.push(a.name); return a; }
    return { ...a, lat: h.move.lat, lng: h.move.lng };
  });
  return { areas: out, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const city of Object.keys(HOMES)) {
    const file = join(TOOLS, 'gazetteer', `${city}.json`);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8'), gaz = JSON.parse(text);
    const { areas, skipped } = centred(city, gaz.areas);
    if (skipped.length) console.log(`::warning::${city}: the centre is no longer where it was measured, so it was not moved: ${skipped.join(', ')} (run tools/audit-homes.mjs)`);
    const n = areas.filter((a, i) => a !== gaz.areas[i]).length;
    if (!n) continue;
    writeFileSync(file, JSON.stringify({ ...gaz, areas }, null, /^{\n( +)/.exec(text)?.[1].length ?? 2) + (text.endsWith('\n') ? '\n' : ''));
    console.log(`${city}: ${n} centre(s) moved onto the homes`);
  }
}
