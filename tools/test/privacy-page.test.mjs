// node --test tools/test/*.test.mjs
// /privacy/ is the short version of the privacy policy. It must send people to
// the policy, say what this repository can check, and stay short.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const PAGE = read('privacy/index.html');
const text = PAGE.slice(PAGE.indexOf('<main'), PAGE.indexOf('</main>')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('it links to the full policy, says that one counts, and is linked from the homepage', () => {
  assert.match(PAGE, /<a href="https:\/\/minhajk21\.github\.io\/saferoute-privacy\/">Read the full privacy policy →<\/a> [^<]*it is the one that counts/);
  assert.match(read('index.html'), /href="\/privacy\/"/);
  assert.match(PAGE, /href="\/privacy-choices\/"/);
});
test('it is short, and never calls the counting anonymous', () => {
  assert.ok(text.split(' ').length < 210, `${text.split(' ').length} words`);
  assert.doesNotMatch(text, /anonymous|\bnever\b|collects? nothing/i);
});
test('the page itself does what it says: no cookies, nothing stored, only the site’s counter', () => {
  assert.doesNotMatch(PAGE, /document\.cookie|localStorage|sessionStorage/);
  assert.deepEqual([...PAGE.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]), ['/assets/analytics.js']);
});
