#!/usr/bin/env node
// tools/refresh-cities.mjs
//
// The data step of the monthly rebuild (.github/workflows/rebuild-safety-pages.yml):
// generate-data.mjs for every published city, so that one city's trouble doesn't
// cost the others their month.
//
// A city that fails is asked again when the others are done. Detroit writes its
// whole feed again most mornings, about when this runs, and the backend refuses
// it until that is done: a quarter of an hour, and once all day. One that fails
// twice, or that time runs out on, keeps last month's figures, all of them: its
// pages give one month for the whole city, which would misdate the older half of
// a mixture. The job publishes the rest and then fails for the cities named in
// the second file. It mails nobody: the backend's monitor does, once a city's
// figures are over 35 days old (safety/refreshed.json, which render-pages.mjs
// writes).
//
// Run:  node tools/refresh-cities.mjs <file of cities> <file for those that kept last month's>
// Env:  REFRESH_CITY_MINUTES (40, the first time), REFRESH_MINUTES (200), and
//       generate-data.mjs's
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
// GitHub kills the job at 300 minutes, and then nothing is published. In December
// 2026 all 26 cities took 104, London 18 of them, and the steps that follow one.
const minutes = (name, usual) => Number(process.env[name] || usual) * 60_000;
const CITY_MS = minutes('REFRESH_CITY_MINUTES', 40), end = Date.now() + minutes('REFRESH_MINUTES', 200);
const [list, keptFile] = process.argv.slice(2);
const cities = readFileSync(list, 'utf8').split(/\s+/).filter(Boolean);

/** Whether the city is refreshed. If not, its figures are all as they were. */
function refresh(city, limit = CITY_MS) {
  const left = end - Date.now();
  if (left <= 0) { console.log(`${city}: no time left to ask`); return false; }
  const cache = join(TOOLS, 'data-cache', city), before = mkdtempSync(join(tmpdir(), 'last-month-'));
  mkdirSync(cache, { recursive: true });
  cpSync(cache, before, { recursive: true });
  const { status } = spawnSync(process.execPath, [join(TOOLS, 'generate-data.mjs'), '--force', '--city', city],
    { stdio: 'inherit', timeout: Math.min(limit, left) });
  if (status === null) console.log(`${city}: stopped, it took too long`);
  if (status !== 0) {
    rmSync(cache, { recursive: true });
    cpSync(before, cache, { recursive: true });
  }
  rmSync(before, { recursive: true });
  return status === 0;
}

const failed = cities.filter(city => !refresh(city));
if (failed.length) console.log(`asking again: ${failed.join(', ')}`);
const kept = failed.filter(city => !refresh(city, Infinity));   // with all the time that is left
writeFileSync(keptFile, kept.map(city => `${city}\n`).join(''));
console.log(`${cities.length - kept.length} of ${cities.length} cities refreshed${kept.length ? `; last month's figures stay for ${kept.join(', ')}` : ''}`);
