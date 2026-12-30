// /assets/places.js: how the Map (/check/) and the walk preview read a search
// result, and how they print a distance. Pure functions, no DOM, no network,
// nothing kept: tools/test/places.test.mjs checks each one. A plain script
// (not a module) because /check/ is one; it adds a single name, SRPlaces.
//
// The search server passes Mapbox's own order through. That order can put a
// street above the exact address on it, or a place SafeRoute has nothing for
// above the one it covers, so the list is put in a better order here. Nothing
// is ever dropped from it, and nothing extra is sent.
(function (root) {
  'use strict';
  // Roughly where each region SafeRoute has crime data for lies: south, west,
  // north, east. Only for ordering a list and for which units to print. Whether
  // a point is covered is the server's answer (/public/area), never these boxes.
  // The same boxes as prices/data/index.json, plus Mexico City; a test checks.
  const AREAS = {
    nyc: ['New York', 40.49, -74.27, 40.92, -73.68], chicago: ['Chicago', 41.6, -87.95, 42.05, -87.5],
    sf: ['San Francisco', 37.7, -122.53, 37.84, -122.35], boston: ['Boston', 42.22, -71.2, 42.4, -70.98],
    seattle: ['Seattle', 47.48, -122.46, 47.74, -122.22], philly: ['Philadelphia', 39.86, -75.29, 40.14, -74.95],
    dc: ['Washington', 38.79, -77.12, 39, -76.9], denver: ['Denver', 39.61, -105.11, 39.84, -104.78],
    sandiego: ['San Diego', 32.53, -117.31, 33.05, -116.95], longbeach: ['Long Beach', 33.74, -118.25, 33.88, -118.06],
    la: ['Los Angeles', 33.7, -118.67, 34.34, -118.15], dallas: ['Dallas', 32.62, -97, 33.02, -96.46],
    detroit: ['Detroit', 42.255, -83.29, 42.45, -82.91], baltimore: ['Baltimore', 39.2, -76.71, 39.37, -76.53],
    memphis: ['Memphis', 35, -90.16, 35.27, -89.7], charlotte: ['Charlotte', 35, -81.06, 35.51, -80.55],
    nashville: ['Nashville', 35.96, -87.06, 36.41, -86.51], minneapolis: ['Minneapolis', 44.89, -93.33, 45.05, -93.19],
    cleveland: ['Cleveland', 41.39, -81.88, 41.6, -81.53], tucson: ['Tucson', 32.05, -111.1, 32.42, -110.7],
    fortworth: ['Fort Worth', 32.6, -97.5, 32.9, -97.2], hartford: ['Hartford', 41.72, -72.72, 41.82, -72.64],
    kansascity: ['Kansas City', 38.85, -94.7, 39.36, -94.39], houston: ['Houston', 29.52, -95.79, 30.11, -95.01],
    neworleans: ['New Orleans', 29.86, -90.16, 30.18, -89.62], lasvegas: ['Las Vegas', 35.98, -115.4, 36.3, -115.06],
    toronto: ['Toronto', 43.58, -79.64, 43.86, -79.12], vancouver: ['Vancouver', 49.2, -123.27, 49.32, -123.02],
    mexicocity: ['Mexico City', 19.18, -99.34, 19.6, -98.94],
  };
  const COUNTRY = { 'united kingdom': 'uk', 'united states': 'us', canada: 'ca', mexico: 'mx' };
  const inBox = (a, p) => p.lat >= a[1] && p.lng >= a[2] && p.lat <= a[3] && p.lng <= a[4];
  const areaOf = p => Object.keys(AREAS).find(k => inBox(AREAS[k], p)) || null;
  const countryOfRegion = r => (r === 'uk' ? 'uk' : r === 'toronto' || r === 'vancouver' ? 'ca' : r === 'mexicocity' ? 'mx' : Object.hasOwn(AREAS, r || '') ? 'us' : null);
  const countryOf = r => COUNTRY[String(r.address || '').split(',').pop().trim().toLowerCase()] || countryOfRegion(areaOf(r))
    || (inUK(r) ? 'uk' : null);
  // Rough on purpose, but not Dublin, Calais or Dieppe: the walk preview picks the
  // emergency number to show from this.
  const inUK = p => p.lat > 49.8 && p.lat < 61 && p.lng > -8.7 && p.lng < 1.9
    && !(p.lat < 54 && p.lng < -5.9) && !(p.lat < 51.05 && p.lng > 1.45) && !(p.lat < 50.4 && p.lng > -1);
  // Scotland publishes no street-level crime. A rough line is enough for order.
  const likelyCovered = r => (countryOf(r) === 'uk' ? !(r.lat > 55.85 || (r.lat > 55 && r.lng < -2.1 && r.lng > -5.2)) : !!areaOf(r));

  const LONG = { rd: 'road', blvd: 'boulevard', sq: 'square', ln: 'lane', hwy: 'highway', ct: 'court', pkwy: 'parkway', ctr: 'center', ter: 'terrace', cdmx: 'mexico city' };
  const words = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/[’']/g, '')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap(w => (Object.hasOwn(LONG, w) ? LONG[w].split(' ') : [w]));
  // "st" finds "street": a typed word matches any word it begins. A number has to be the whole number.
  const has = (list, w) => list.some(x => (/^\d+$/.test(w) ? x === w : x.startsWith(w)));

  // Mapbox writes "First Mexican Empire" (1821 to 1823) as the city of many
  // places in Mexico City. In the city that reads "Mexico City"; elsewhere it goes.
  function tidy(r) {
    if (!/Mexican Empire/i.test(r.address || '')) return r;
    const parts = String(r.address).split(',').map(s => s.trim()).filter(s => s && !/Mexican Empire/i.test(s));
    if (inBox(AREAS.mexicocity, r) && !parts.some(s => /^(Mexico City|Ciudad de M[eé]xico)$/i.test(s))) parts.splice(Math.max(0, parts.length - 1), 0, 'Mexico City');
    return { ...r, address: parts.join(', ') };
  }

  // Is this result a place called just what was typed ("Phoenix", "M6 6PU")?
  const same = (r, typed) => typed.length > 0 && words(r.name).join('') === typed.join('');
  // The covered city that was typed as a town: at the end, with at most a state
  // or postcode after it. "Houston Street", "Charlotte Street", "48th and
  // Baltimore" and "East Houston" name streets, not towns.
  const SIDE = new Set(['n', 's', 'e', 'w', 'north', 'south', 'east', 'west', 'and', 'at']);
  const AFTER_TOWN = /^(\d{5}|usa|us|canada|mexico|ny|il|ca|ma|wa|pa|dc|co|tx|mi|md|tn|nc|mn|oh|az|ct|mo|la|nv|on|bc)$/;
  function townTyped(typed) {
    const t = [...typed];
    while (t.length > 1 && AFTER_TOWN.test(t[t.length - 1])) t.pop();
    return Object.keys(AREAS).find(k => {
      const c = words(AREAS[k][0]), at = t.length - c.length;
      return at > 0 && c.every((w, i) => t[at + i] === w) && !SIDE.has(t[at - 1]);
    }) || null;
  }

  // Best first, keeping the server's order between equals:
  //   6  the server's own first answer, when its name is all that was typed and no
  //      covered place has that name ("Phoenix" is not Phoenix Street in the Bronx)
  //   4  in the covered city whose name was typed ("McPherson Square, Philadelphia")
  //   2  has the house number that was typed, above the bare street
  //   1.5 has every word that was typed
  //   1  somewhere SafeRoute is likely to have data for
  function order(items, text) {
    const typed = words(text), city = townTyped(typed);
    const itself = items[0] && same(items[0], typed) && !items.some(r => likelyCovered(r) && same(r, typed)) ? items[0] : null;
    const house = /^\d+$/.test(typed[0] || '') && typed.length > 1 ? typed[0] : null;
    const worth = r => {
      const all = words(`${r.name} ${r.address || ''}`);
      return (city && inBox(AREAS[city], r) ? 4 : 0) + (house && words(r.name).includes(house) ? 2 : 0)
        + (typed.length && typed.every(w => has(all, w)) ? 1.5 : 0) + (likelyCovered(r) ? 1 : 0);
    };
    return items.map((r, i) => ({ r: tidy(r), i, w: worth(tidy(r)) + (r === itself ? 6 : 0) })).sort((a, b) => b.w - a.w || a.i - b.i).map(x => x.r);
  }

  // Is this result what was typed, or only something that shares a word with
  // it? "Times Square" is; "Jones Funeral Home" for "home" is not, nor is "Home
  // Street", nor Homerton. Every typed word has to be in it, whole but for the usual
  // short forms ("st", "ave", "n"), and they have to make up most of its name.
  const SHORTENED = ['street', 'saint', 'avenue', 'drive', 'place', 'mount', 'fort', 'station', 'north', 'south', 'east', 'west', 'northwest', 'northeast', 'southwest', 'southeast'];
  const SHORT = { nw: 'northwest', ne: 'northeast', sw: 'southwest', se: 'southeast', mt: 'mount', ft: 'fort', dr: 'drive' };
  const is = (x, w) => x === w || SHORT[w] === x || SHORT[x] === w || (SHORTENED.includes(x) && x.startsWith(w)) || (SHORTENED.includes(w) && x.length > 1 && w.startsWith(x));
  function matches(r, text) {
    const typed = words(text), name = words(r.name), all = [...name, ...words(r.address)];
    if (same(r, typed)) return true;                      // "M66PU" is M6 6PU
    if (!typed.length || !name.length || !typed.every(w => all.some(x => is(x, w)))) return false;
    return name.filter(n => typed.some(w => is(n, w))).length * 2 > name.length;
  }

  // What kind of place a result is, where the server says and it helps: a station and
  // a sandwich shop can both be called "Subway".
  // The words these two use; a page in another language hands in its own (walk-preview/words.js).
  const EN = {
    kind: { transit: 'Transport', shop: 'Shop', restaurant: 'Food and drink' },
    ft: 'ft',
    ways: ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'],
    away: (dist, way, label) => `${dist} ${way} of ${label}`,
    first: n => `The first of ${n} with this name`, firstOne: 'the first one',
  };
  const kindOf = (r, say = EN) => (Object.hasOwn(say.kind, r.category || '') ? say.kind[r.category] : '');

  function metresBetween(a, b) {
    const rad = Math.PI / 180, s = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  // Feet and miles for the US, miles for the UK's longer distances, metres and
  // kilometres everywhere else. Rounded: these say how far away a thing is.
  function dist(m, country, ft = EN.ft) {
    if (country === 'us') { const n = Math.max(10, Math.round(m / 0.3048 / 10) * 10); return n < 1000 ? `${n} ${ft}` : `${(m / 1609.344).toFixed(1)} mi`; }
    if (country === 'uk' && m >= 1000) return `${(m / 1609.344).toFixed(1)} mi`;
    return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
  }
  function wayTo(a, b, ways = EN.ways) {
    const east = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), north = b.lat - a.lat;
    return ways[(Math.round(Math.atan2(east, north) / (Math.PI / 4)) + 8) % 8];
  }
  // Results that read exactly alike get something that differs: how far each is
  // from `from` ({ lat, lng, label }) when there is one, else from the first of them.
  function twinNotes(items, from, say = EN) {
    const key = r => `${words(r.name).join(' ')}|${words(r.address).join(' ')}`;
    return items.map((r, i) => {
      const alike = items.filter(o => key(o) === key(r));
      if (alike.length < 2) return '';
      const c = countryOf(r);
      const away = (a, label) => say.away(dist(metresBetween(a, r), c, say.ft), wayTo(a, r, say.ways), label);
      if (from) return away(from, from.label);
      const first = alike[0];
      return r === first ? say.first(alike.length) : away(first, say.firstOne);
    });
  }

  root.SRPlaces = { AREAS, areaOf, countryOf, countryOfRegion, likelyCovered, tidy, order, matches, kindOf, metresBetween, dist, wayTo, twinNotes };
})(globalThis);
