// node --test tools/test/*.test.mjs
// The four band colours (assets/sr.css): readable on the page, and told apart
// by readers with red-green colour blindness as well as by everyone else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const css = readFileSync(join(ROOT, 'assets/sr.css'), 'utf8');
const hex = v => { const m = css.match(new RegExp(`--${v}:\\s*(#[0-9A-Fa-f]{6})`)); assert.ok(m, v); return m[1]; };
const lin = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const mul = (m, v) => m.map(r => r.reduce((n, x, i) => n + x * v[i], 0));
// Machado, Oliveira and Fernandes (2009), full severity, on linear RGB.
const SIGHT = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const lab = rgb => {
  const [x, y, z] = mul([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], rgb.map(c => Math.min(1, Math.max(0, c))));
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), a = f(x / 0.9505), b = f(y), c = f(z / 1.089);
  return [116 * b - 16, 500 * (a - b), 200 * (b - c)];
};
const lum = h => { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const BANDS = ['low', 'moderate', 'elevated', 'high'].map(b => [b, hex(`band-${b}`)]);

test('every pair of bands is told apart, colour-blind or not', () => {
  for (const [sight, m] of Object.entries(SIGHT)) for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const a = lab(mul(m, lin(BANDS[i][1]))), b = lab(mul(m, lin(BANDS[j][1])));
    const d = Math.hypot(...a.map((x, k) => x - b[k]));
    assert.ok(d >= 24, `${BANDS[i][0]} and ${BANDS[j][0]}, ${sight}: ${d.toFixed(1)}`);
  }
});
test('each is readable as text on the page and on a card', () => {
  for (const ground of ['#0A0D12', '#141B24']) for (const [b, h] of BANDS) {
    const c = (lum(h) + 0.05) / (lum(ground) + 0.05);
    assert.ok(c >= 4.5, `${b} on ${ground}: ${c.toFixed(2)}`);
  }
});
