#!/usr/bin/env node
// tools/fetch-uk-months.mjs
//
// How many reports there were within 1 km of each UK area's centre in each of
// the last 12 months, for "Month by month" on its page. Counted as the backend
// counts a page's own month (every report data.police.uk places inside the
// circle), from the same feed, so the two agree.
//
// One request covers a tile of the city for one month, not one area: about 60
// requests for a new month, about 700 for the whole year.
//
// A city's month is written only when every tile of it came. One that did not is
// left out, and the page draws a gap: a short count would read as a quiet month.
//
// Run:  node tools/fetch-uk-months.mjs [--city bristol]
// Out:  tools/data/uk-months.json  { city: { slug: { at: [lat, lng], n: { '2026-09': 123 } } } }

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
export const OUT = process.env.UK_MONTHS_FILE || join(TOOLS, 'data', 'uk-months.json');
const API = process.env.UK_MONTHS_API || 'https://data.police.uk/api';
const DELAY = Number(process.env.UK_MONTHS_DELAY_MS ?? 700);
export const MONTHS = 12;
const M = 111320, R = 1000, EARTH = 6371000;

export const metres = (a, b) => {   // the backend's haversine
  const r = Math.PI / 180, s = Math.sin((b.lat - a.lat) * r / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(s));
};
// The 12 months that end with this one, oldest first.
export const yearTo = ym => {
  const [y, m] = ym.split('-').map(Number);
  return Array.from({ length: MONTHS }, (_, i) => new Date(Date.UTC(y, m - MONTHS + i, 1)).toISOString().slice(0, 7));
};

const sleep = ms => new Promise(done => setTimeout(done, ms));
const until = Date.now() + 60_000 * Number(process.env.UK_MONTHS_MINUTES || Infinity);
let asked = 0;
// Null when there are too many reports in the tile (the feed says so with a 503).
async function ask(path) {
  for (let tries = 0; ; tries++) {
    if (Date.now() > until) throw new Error('time is up');
    await sleep(DELAY * (tries + 1) ** 2);
    asked++;
    let status = 0;
    try {
      const r = await fetch(`${API}/${path}`, { headers: { 'User-Agent': 'monthly-counts/1.0' }, signal: AbortSignal.timeout(60_000) });
      status = r.status;
      if (r.ok) return await r.json();
    } catch { /* tried again */ }
    if (status === 503 && tries >= 1) return null;
    if (tries >= 4) throw new Error(`data.police.uk gave no answer (${status || 'no reply'})`);
  }
}

const near = (a, t) => {   // does the circle touch the tile?
  const lat = Math.min(t.n, Math.max(t.s, a.lat)), lng = Math.min(t.e, Math.max(t.w, a.lng));
  return metres(a, { lat, lng }) <= R + 20;
};
async function reportsIn(t, areas, month, depth = 0) {
  if (!areas.some(a => near(a, t))) return [];
  const ring = [[t.s, t.w], [t.s, t.e], [t.n, t.e], [t.n, t.w]].map(p => p.map(x => x.toFixed(5)).join(',')).join(':');
  const got = await ask(`crimes-street/all-crime?poly=${ring}&date=${month}`);
  if (got) return got;
  if (depth >= 5) throw new Error('data.police.uk refuses even a small tile');
  const y = (t.s + t.n) / 2, x = (t.w + t.e) / 2, out = [];
  for (const q of [{ ...t, n: y, e: x }, { ...t, n: y, w: x }, { ...t, s: y, e: x }, { ...t, s: y, w: x }]) out.push(...await reportsIn(q, areas, month, depth + 1));
  return out;
}
export async function countMonth(areas, month) {
  const lat = areas.map(a => a.lat), lng = areas.map(a => a.lng), dy = 1100 / M, dx = dy / Math.cos(lat[0] * Math.PI / 180);
  const box = { s: Math.min(...lat) - dy, n: Math.max(...lat) + dy, w: Math.min(...lng) - dx, e: Math.max(...lng) + dx };
  const rows = Math.max(1, Math.round((box.n - box.s) * M / 6000)), cols = Math.max(1, Math.round((box.e - box.w) / dx * 1100 / 6000));
  const seen = new Map();
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const t = { s: box.s + (box.n - box.s) * i / rows, n: box.s + (box.n - box.s) * (i + 1) / rows, w: box.w + (box.e - box.w) * j / cols, e: box.w + (box.e - box.w) * (j + 1) / cols };
    // A report on the line between two tiles comes with both.
    for (const c of await reportsIn(t, areas, month)) if (c.location) seen.set(c.id, { lat: Number(c.location.latitude), lng: Number(c.location.longitude) });
  }
  const all = [...seen.values()];
  return new Map(areas.map(a => [a.slug, all.filter(p => metres(a, p) <= R).length]));
}

// Under half a city's usual month is a force that has not sent all of it (no
// city's month was under 0.8 of its own middle one in the year to October 2026).
export function complete(counts, otherMonths) {
  const sum = xs => xs.reduce((s, x) => s + x, 0), usual = otherMonths.map(sum).sort((a, b) => a - b);
  return sum(counts) > (usual.length >= 3 ? usual[usual.length >> 1] / 2 : 0);
}

export async function main(only) {
  const cache = join(TOOLS, 'data-cache');
  const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
  let failed = 0;
  for (const city of readdirSync(cache).filter(c => !c.endsWith('-basemap') && (!only || c === only)).sort()) {
    const areas = readdirSync(join(cache, city)).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(cache, city, f), 'utf8')));
    if (!areas.length || !areas.every(a => a.dataSource === 'data.police.uk')) continue;
    // Each page's own month is the last one drawn on it, so between them the pages need these.
    const months = [...new Set(areas.flatMap(a => (a.crimeDate ? yearTo(a.crimeDate) : [])))].sort();
    const old = out[city] || {};
    const kept = a => (old[a.slug]?.at?.join() === [a.lat, a.lng].join() ? old[a.slug].n : {});   // a moved centre starts again
    const n = Object.fromEntries(areas.map(a => [a.slug, Object.fromEntries(Object.entries(kept(a)).filter(([m]) => months.includes(m)))]));
    for (const month of months) {
      const wanted = areas.filter(a => n[a.slug][month] == null);
      if (!wanted.length) continue;
      const before = asked;
      try {
        const got = await countMonth(wanted, month);
        const others = months.filter(m => wanted.every(a => n[a.slug][m] != null)).map(m => wanted.map(a => n[a.slug][m]));
        if (!complete([...got.values()], others)) { console.warn(`::warning::${city} ${month}: too few reports to be the whole month, left out`); continue; }
        for (const a of wanted) n[a.slug][month] = got.get(a.slug);
        console.log(`${city} ${month}: ${wanted.length} areas, ${asked - before} requests`);
      } catch (e) { failed++; console.warn(`::warning::${city} ${month}: left out, ${e.message}`); }
    }
    out[city] = Object.fromEntries(areas.sort((a, b) => (a.slug < b.slug ? -1 : 1)).map(a => [a.slug, { at: [a.lat, a.lng], n: Object.fromEntries(Object.entries(n[a.slug]).sort()) }]));
    writeFileSync(OUT, `{\n${Object.entries(out).sort().map(([c, list]) => `${JSON.stringify(c)}: {\n${Object.entries(list).map(([s, v]) => `${JSON.stringify(s)}: ${JSON.stringify(v)}`).join(',\n')}\n}`).join(',\n')}\n}\n`);
  }
  console.log(`${asked} requests, ${failed} city-months left out`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--city');
  await main(i > -1 ? process.argv[i + 1] : null);
}
