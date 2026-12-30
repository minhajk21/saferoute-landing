// w/link.js
// Reads a shared walk out of the address of /w/ (link format v=1; the app
// writes the same). Pure, so the tests can run it as the page does.
//   #v=1&from=<lat>,<lng>&to=<lat>,<lng>[&fn=<name>][&tn=<name>]&src=link|web|banner
// v=1 comes first; the rest in any order, and an unknown key is ignored.

const POINT = /^(-?\d{1,2}(?:\.\d{1,8})?)(?:,|%2[Cc])(-?\d{1,3}(?:\.\d{1,8})?)$/;
// 3 decimals, about 100 m: all that is ever sent on. "|| 0" turns -0 into 0.
const round3 = x => Math.round(x * 1000) / 1000 || 0;
function point(text) {
  const m = POINT.exec(text || '');
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) > 90 || Math.abs(lng) > 180 ? null : { lat: round3(lat), lng: round3(lng) };
}
// A name is only ever something to read: none at all if it is too long, can't
// be decoded or holds a character that could hide or reorder the text round it.
function name(text) {
  try {
    const s = decodeURIComponent(text || '').trim();
    return s && [...s].length <= 80 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/u.test(s) ? s : '';
  } catch { return ''; }
}
// The two ends, or null for anything that is not a whole version 1 link.
export function parseWalkLink(hash) {
  const [version, ...rest] = String(hash || '').replace(/^#/, '').split('&');
  if (version !== 'v=1') return null;
  const got = new Map();
  for (const part of rest) {
    const i = part.indexOf('=');
    if (i > 0 && !got.has(part.slice(0, i))) got.set(part.slice(0, i), part.slice(i + 1));
  }
  const from = point(got.get('from')), to = point(got.get('to'));
  return from && to ? { from: { ...from, name: name(got.get('fn')) }, to: { ...to, name: name(got.get('tn')) } } : null;
}
