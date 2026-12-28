// /walk-preview/walk.js: everything the walk preview decides or says, as pure
// functions with no DOM and no network, so tools/test/walk-preview.test.mjs can
// check each one. walk-preview/index.html holds the page itself (map, boxes,
// the one request). The answer's shape is the backend's GET /public/walk.
//
// Two rules run through this file:
//   - nothing may read quieter or better lit than the data says. A figure that
//     is missing or malformed is "couldn't load", never 0; a gap in the
//     lighting data is "no lighting record", never dark and never lit;
//   - every string from a server or from the address goes through esc().
//
// THE HANDOVER (/check/ to this page). One end, in the fragment only, so it
// never reaches a server or a log:
//   /walk-preview/#from=<lat>,<lng>&src=location|search|centre
// Plain decimals, exactly these two keys in this order; the comma may be
// written %2C. src says where the point came from: the visitor's own location,
// a /check/ search result, or one of our own area centres. /check/ also sends
// 'search' for a point it can't place (a panned map, an address with a point in
// it), because that is the one a shared link must leave out. A link made from
// this walk one day has to treat the three differently, so it is kept with the
// end. The page reads the fragment once, then clears it with
// history.replaceState. Anything that does not match exactly is ignored whole.

export const PROD_API = 'https://saferoute-backend-w5yf.onrender.com';

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const isNum = x => typeof x === 'number' && Number.isFinite(x);
const isCount = x => Number.isInteger(x) && x >= 0;
const fmt = n => Number(n).toLocaleString('en-US');

// ── what is sent ───────────────────────────────────────────────────────────
// 3 decimals is about 100 m. "|| 0" turns -0 into 0, which would print "-0.000"
// on the Greenwich meridian.
export const round3 = x => Math.round(x * 1000) / 1000 || 0;
export const roundPoint = p => ({ lat: round3(p.lat), lng: round3(p.lng) });
const pair = p => `${round3(p.lat).toFixed(3)},${round3(p.lng).toFixed(3)}`;
export function walkUrl(api, from, to, via = 'planner') {
  return `${api}/public/walk?from=${pair(from)}&to=${pair(to)}&via=${via}`;
}
// Results near the other end are the likely ones. 2 decimals (about 1 km) is
// plenty for that, and less than a person's own point.
export function searchUrl(api, text, near) {
  const at = near && isNum(near.lat) && isNum(near.lng)
    ? `&lat=${near.lat.toFixed(2)}&lng=${near.lng.toFixed(2)}` : '';
  return `${api}/public/search?q=${encodeURIComponent(text)}${at}`;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const LOCAL_API = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
// Only a page that is itself on this machine may be pointed at another server,
// and only at one on this machine. Without ?api= it asks its own origin, so a
// development page never reaches the live backend by accident.
export function apiBase(loc) {
  if (!LOCAL_HOST.test(loc.hostname)) return PROD_API;
  const asked = new URLSearchParams(loc.search).get('api');
  return asked && LOCAL_API.test(asked) ? asked : loc.origin;
}

const HANDOVER = /^#from=(-?\d{1,2}(?:\.\d{1,8})?)(?:,|%2[Cc])(-?\d{1,3}(?:\.\d{1,8})?)&src=(location|search|centre)$/;
const HANDOVER_NAME = { location: 'Your location', search: 'The place you checked', centre: 'The area you checked' };
export function parseHandover(hash) {
  const m = HANDOVER.exec(String(hash || ''));
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]), src = m[3];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { ...roundPoint({ lat, lng }), src, name: HANDOVER_NAME[src] };
}

// ── times ──────────────────────────────────────────────────────────────────
// The two counts an answer holds, and "now". It used to offer 21:00, 23:00 and
// 01:00, but the last two always showed the same count and nothing said so.
export const WHENS = [
  { id: 'now', label: 'Now' },
  { id: 'evening', label: 'Evening', hint: 'to 10 p.m.', window: 'evening' },
  { id: 'late', label: 'Late', hint: 'after 10 p.m.', window: 'late' },
];
export function clock(minute) {
  const h = Math.floor(minute / 60) % 24, m = minute % 60;
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`;
}
// The wall clock in a time zone, or null when the browser doesn't know the zone.
export function wallClock(date, timeZone) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(date).map(p => [p.type, p.value]));
    return { y: +parts.year, m: +parts.month, d: +parts.day, minute: +parts.hour * 60 + +parts.minute };
  } catch { return null; }
}
// Sunset on one calendar date (the usual NOAA equations, good to about a
// minute at these latitudes). null where the sun doesn't set that day.
export function sunsetUtc(lat, lng, y, m, d) {
  const rad = Math.PI / 180, day0 = Date.UTC(y, m - 1, d);
  let mins = 1080 - 4 * lng;                         // first guess: 6 p.m. by the sun
  for (let i = 0; i < 3; i++) {
    const t = ((day0 + mins * 6e4) / 864e5 + 2440587.5 - 2451545) / 36525;
    const L = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
    const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    const C = Math.sin(M * rad) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * t) + Math.sin(3 * M * rad) * 0.000289;
    const om = 125.04 - 1934.136 * t;
    const sunLng = L + C - 0.00569 - 0.00478 * Math.sin(om * rad);
    const tilt = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * rad);
    const decl = Math.asin(Math.sin(tilt * rad) * Math.sin(sunLng * rad));
    const k = Math.tan(tilt / 2 * rad) ** 2;
    const eq = 4 / rad * (k * Math.sin(2 * L * rad) - 2 * e * Math.sin(M * rad) + 4 * e * k * Math.sin(M * rad) * Math.cos(2 * L * rad)
      - 0.5 * k * k * Math.sin(4 * L * rad) - 1.25 * e * e * Math.sin(2 * M * rad));
    const cosH = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
    if (!(cosH >= -1 && cosH <= 1)) return null;
    mins = 720 - 4 * lng - eq + 4 * Math.acos(cosH) / rad;
  }
  return new Date(day0 + mins * 6e4);
}

// Which report window the chosen time falls in, on the walk's own clock:
//   late     10 p.m. to 5 a.m.
//   evening  today's sunset to 10 p.m.
//   other    neither, so the late count is shown and says what it covers
// `here` is the visitor's own time zone, used only to say when the two differ.
export function whenContext(choice, now, answer, here) {
  const w = WHENS.find(x => x.id === choice) || WHENS[0];
  const zone = answer.timeZone && wallClock(now, answer.timeZone);
  const local = zone || wallClock(now, here) || wallClock(now, 'UTC');
  const at = zone && answer.from ? sunsetUtc(answer.from.lat, answer.from.lng, local.y, local.m, local.d) : null;
  const sunset = at ? wallClock(at, answer.timeZone).minute : null;
  const minute = local.minute;
  const window = w.window || (minute >= 22 * 60 || minute < 5 * 60 ? 'late'
    : sunset != null && minute >= sunset ? 'evening' : 'other');
  const mine = here && wallClock(now, here);
  const differs = !!(zone && mine && (mine.minute !== zone.minute || mine.d !== zone.d));
  return { minute, time: clock(minute), window, sunset, differs, zoned: !!zone, now: local.minute };
}

// ── the regions ────────────────────────────────────────────────────────────
const CITY = {
  baltimore: 'Baltimore', boston: 'Boston', charlotte: 'Charlotte', chicago: 'Chicago', cleveland: 'Cleveland', dallas: 'Dallas',
  dc: 'Washington, DC', denver: 'Denver', detroit: 'Detroit', fortworth: 'Fort Worth', hartford: 'Hartford', houston: 'Houston',
  kansascity: 'Kansas City', la: 'Los Angeles', lasvegas: 'Las Vegas', longbeach: 'Long Beach', memphis: 'Memphis',
  mexicocity: 'Mexico City', minneapolis: 'Minneapolis', nashville: 'Nashville', neworleans: 'New Orleans', nyc: 'New York City',
  philly: 'Philadelphia', sandiego: 'San Diego', seattle: 'Seattle', sf: 'San Francisco', toronto: 'Toronto', tucson: 'Tucson',
  uk: 'the UK', vancouver: 'Vancouver',
};
export const REGIONS = Object.keys(CITY);
const inFeet = region => !['uk', 'toronto', 'vancouver', 'mexicocity'].includes(region);
export const cityName = region => (Object.hasOwn(CITY, region) ? CITY[region] : 'this area');
const cap = s => s[0].toUpperCase() + s.slice(1);
const AGENCY = {
  charlotte: 'The Charlotte-Mecklenburg Police Department',
  sandiego: 'The San Diego Police Department',
  lasvegas: 'The Las Vegas Metropolitan Police Department',
  longbeach: 'The Long Beach Police Department',
};
const agency = region => (Object.hasOwn(AGENCY, region) ? AGENCY[region] : 'This city');
// What a feed leaves out, so a low count here is not read as good news.
const MISSING = {
  seattle: 'Seattle withholds the location of about 16% of its reports.',
  memphis: 'Memphis leaves out sex crimes.',
  dc: 'Washington, DC publishes only the most serious categories of offence (Part I).',
  toronto: 'Toronto publishes five categories only.',
  mexicocity: 'Mexico City’s figures cover high-impact crimes only.',
};

// ── one line for every way it can end ──────────────────────────────────────
export const STATUSES = ['ok', 'notCovered', 'outOfRange', 'noRoute', 'badRequest', 'forbidden', 'busy', 'off', 'unavailable'];
const metres = m => (m >= 1000 ? `${+(m / 1000).toFixed(1)} km` : `${m} m`);
// A limit or a gap between two places, in the reader's units first.
const reach = (m, country) => (country === 'us' || country === 'uk'
  ? (country === 'us' && m < 400 ? `${fmt(Math.round(m / 0.3048 / 10) * 10)} feet` : `${+(m / 1609.344).toFixed(1)} miles`) : metres(m));
const endName = e => (e && e.name ? `${e.name}${e.address ? `, ${e.address}` : ''}` : '');
// `ends` is what the reader chose, for the two answers it can explain: { from,
// to, country }, each end with its name, address and point.
export function statusLine(a, ends = null) {
  switch (a.status) {
    case 'notCovered': return `SafeRoute can’t preview this walk. Both ends need to be in the same area that SafeRoute covers.${ends && endName(ends.from) && endName(ends.to)
      ? ` You chose from “${endName(ends.from)}” to “${endName(ends.to)}”. If one is the wrong place, choose it again.` : ''}`;
    case 'outOfRange': {
      const min = isCount(a.minMetres) && a.minMetres ? a.minMetres : 100, max = isCount(a.maxMetres) && a.maxMetres ? a.maxMetres : 4000;
      const m = ends && ends.from && ends.to ? gap([ends.from.lng, ends.from.lat], [ends.to.lng, ends.to.lat]) : null, c = ends && ends.country;
      if (m == null || (m >= min && m <= max)) return `Walk previews cover walks whose ends are ${reach(min, c)} to ${reach(max, c)} apart.`;
      if (m < min) return `These two places are less than ${reach(min, c)} apart, too close for a preview.`;
      return `These two places are ${reach(Math.round(m / 100) * 100, c)} apart in a straight line. Previews cover up to ${reach(max, c)}. Going by train or bus? Preview the walk to your stop, then the walk from the last stop to your door.`;
    }
    case 'noRoute': return 'No walking route was found between these two places.';
    case 'badRequest': return 'Those two places couldn’t be read. Choose them again, then press Preview.';
    case 'forbidden': return 'Walk previews only work on safe-route.app. Open this page there and try again.';
    case 'busy': return a.scope === 'client' ? 'You’ve asked for several walks in the last minute. Wait a minute, then press Preview again.'
      : a.scope === 'day' ? 'Walk previews have reached their limit for today. Try again tomorrow.'
      : 'Lots of walks are being previewed right now. Wait a minute, then press Preview again.';
    case 'off': return 'Walk previews are switched off at the moment.';
    case 'unavailable': return 'The walk couldn’t be worked out just now. Try again in a moment.';
    default: return 'Couldn’t load the walk. Check your connection, then press Preview again.';
  }
}

const goodPoint = c => Array.isArray(c) && isNum(c[0]) && isNum(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
// The answer as the page may use it. An answer that says ok but holds no walk
// that can be drawn is a failure, not an empty result.
export function readAnswer(httpStatus, body) {
  const status = body && typeof body === 'object' && STATUSES.includes(body.status) ? body.status : null;
  if (!status) return { status: httpStatus === 429 ? 'busy' : 'failed' };
  if (status !== 'ok') return body;
  const walks = (Array.isArray(body.walks) ? body.walks : []).filter(w => w && isNum(w.distance) && w.distance > 0 && isNum(w.duration) && w.duration > 0
    && Array.isArray(w.coordinates) && w.coordinates.length > 1 && w.coordinates.every(goodPoint)).slice(0, 3);
  const from = body.from && goodPoint([body.from.lng, body.from.lat]) ? body.from : null;
  return walks.length ? { ...body, from, walks } : { status: 'unavailable' };
}

// Whether some walk's lighting or reports failed to load, so asking again may help.
export const partMissing = a => a.walks.some(w => readLighting(w.lighting, w.distance).state === 'unavailable' || readReports(w.reports).state === 'unavailable');

// ── the list of walks ──────────────────────────────────────────────────────
export const minutes = s => `${fmt(Math.max(1, Math.round(s / 60)))} min`;
export function distance(m, country) {
  const km = m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
  return country === 'us' || country === 'uk' ? `${(m / 1609.344).toFixed(1)} mi · ${km}` : km;
}
// In the order the answer gives them. Only time and distance here: a figure
// for every walk side by side would be read as a ranking.
export function walkListHtml(a, selected) {
  const rows = a.walks.map((w, i) => `<label class="walk"><input type="radio" name="walk" value="${i}"${i === selected ? ' checked' : ''}>`
    + `<span class="wn">Walk ${i + 1}</span> <span class="wt">${minutes(w.duration)}</span> <span class="wd">${distance(w.distance, a.country)}</span></label>`).join('');
  const n = a.walks.length;
  return `<fieldset class="walks"><legend>${n === 1 ? 'One walk found' : `${n} walks found`}</legend>${rows}</fieldset>`
    + (n > 1 ? '<p class="tiny">SafeRoute doesn’t score or rank these. Choose one to see its details.</p>' : '');
}

// ── lighting ───────────────────────────────────────────────────────────────
export const KINDS = ['lit', 'unlit', 'noRecord'];
export const KIND_LABEL = { lit: 'Mapped as lit', unlit: 'Mapped as unlit', noRecord: 'No lighting record' };
// How each kind is drawn: also told apart without colour (a solid line, a
// hollow one, a dashed one). No green and no red. No record is the neutral
// grey, and lighter than mapped unlit, so a gap in the data never looks like
// the worst stretch. index.html's --lit, --unlit and --norec are these.
export const LINE = { lit: '#F2CF7A', unlit: '#8F9BFF', noRecord: '#A8B6C4' };

// Stretches in order, covering the walk without a gap. A hole or an unknown
// kind becomes "no record": it must not vanish or pass for lit. null when there
// is nothing usable. `metres` is the walk's own length: a list that stops short
// of it ends in "no record", or its last stretch would be drawn over the part
// nobody described.
export function readRuns(runs, metres) {
  if (!Array.isArray(runs)) return null;
  const out = [];
  let at = 0;
  const add = (kind, start, end) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.end = end; else out.push({ kind, start, end });
  };
  for (const r of runs) {
    if (!r || !isNum(r.start) || !isNum(r.end) || r.end <= at || r.end <= r.start) continue;
    if (r.start > at) add('noRecord', at, r.start);
    add(KINDS.includes(r.kind) ? r.kind : 'noRecord', at = Math.max(at, r.start), r.end);
    at = r.end;
  }
  if (out.length && isNum(metres) && metres - at > 2) add('noRecord', at, metres);
  return out.length ? out : null;
}
export function readLighting(l, metres) {
  const state = l && l.state;
  if (state === 'notCovered') return { state };
  if (state !== 'ok' && state !== 'none') return { state: 'unavailable' };
  const runs = readRuns(l.runs, metres);
  if (!runs || ![l.lit, l.unlit, l.noRecord, l.recorded].every(x => isNum(x) && x >= 0 && x <= 1)) return { state: 'unavailable' };
  return { ...l, runs };
}
// A share in words. A part that exists is never rounded away to 0%, and a part
// that isn't the whole walk is never rounded up to 100%.
export function share(fraction, there, whole) {
  const p = Math.round(fraction * 100);
  if (there && p === 0) return 'Under 1%';
  if (!whole && p === 100) return 'Over 99%';
  return `${p}%`;
}
const kindMetres = runs => Object.fromEntries(KINDS.map(k => [k, Math.round(runs.filter(r => r.kind === k).reduce((s, r) => s + r.end - r.start, 0))]));
const NO_LIGHTING = 'Couldn’t load lighting for this walk.';

// Each stretch is as wide as its share of the walk and nothing else. A gap or a
// minimum width here (or in .lbar's CSS) would make many short lit stretches
// read as far more light than there is; tools/audit-viewports.mjs measures it.
// A length in this walk's own units: feet beside the metres for a US walk.
const long1 = (m, country) => `${fmt(Math.round(m))} m${country === 'us' ? ` (${fmt(Math.round(m / 0.3048 / 10) * 10)} ft)` : ''}`;
export function lightingBar(l, country) {
  const runs = l.runs, total = runs[runs.length - 1].end, m = kindMetres(runs);
  // The backend folds stretches under 15 m into their neighbours but still
  // counts them in the shares, so a kind can have a share and no stretch.
  const long = Object.fromEntries(KINDS.map(k => [k, m[k] ? long1(m[k], country) : l[k] > 0 ? 'short stretches only' : 'none']));
  const name = KINDS.map(k => `${KIND_LABEL[k]}: ${long[k]}`).join('. ');
  return `<div class="lbar" role="img" aria-label="${esc(`The walk from start to end. ${name}.`)}">`
    + runs.map(r => `<i class="k-${r.kind}" style="flex-grow:${((r.end - r.start) / total * 1000).toFixed(3)}"></i>`).join('') + '</div>'
    + `<ul class="lkey" aria-hidden="true">${KINDS.map(k => `<li><i class="k-${k}"></i><span>${KIND_LABEL[k]}</span><b>${long[k]}</b></li>`).join('')}</ul>`;
}

export function lightingHtml(raw, metres, country) {
  const l = readLighting(raw, metres);
  if (l.state === 'notCovered') return '<p class="say">Lighting isn’t available here.</p>';
  if (l.state === 'unavailable') return `<p class="say">${NO_LIGHTING}</p>`;
  const has = k => l.runs.some(r => r.kind === k);
  const out = [];
  if (l.state === 'none' || (l.recorded === 0 && l.runs.every(r => r.kind === 'noRecord'))) {
    out.push('<p class="say">There’s no lighting record for this walk.</p>');
  } else if (l.headline === true) {
    const only = k => l.runs.every(r => r.kind === k);
    out.push(`<p class="big">${share(l.lit, has('lit'), only('lit'))} of this walk is mapped as lit</p>`
      + `<p class="say">${share(l.noRecord, has('noRecord'), only('noRecord'))} has no lighting record.${has('unlit') ? ` ${share(l.unlit, true, only('unlit'))} is mapped as unlit.` : ''}</p>`);
  } else {
    out.push(`<p class="say">Lighting is mapped on ${share(l.recorded, true, !has('noRecord')).replace(/^[UO]/, c => c.toLowerCase())} of this walk.</p>`);
  }
  out.push(lightingBar(l, country));
  const u = l.longestUnlit;
  if (u && isNum(u.metres) && isNum(u.start)) {
    out.push(`<p class="say">Longest stretch beside a way mapped as unlit: ${long1(u.metres, country)}, ${u.start < 1 ? 'from the start' : `starting ${long1(u.start, country)} in`}.</p>`);
  }
  // Only where most of the walk is recorded. Elsewhere this would name ordinary,
  // often main, streets for a gap in the map.
  const g = l.headline === true && l.longestNoRecord;
  if (g && isNum(g.metres)) {
    out.push(`<p class="say">Longest stretch with no lighting record: ${long1(g.metres, country)}${typeof g.street === 'string' && g.street ? ` on ${esc(g.street)}` : isNum(g.start) ? `, ${g.start < 1 ? 'from the start' : `starting ${long1(g.start, country)} in`}` : ''}.</p>`);
  }
  return out.join('');
}

// ── reports ────────────────────────────────────────────────────────────────
const NOUN = {
  reports: ['report', 'reports'],
  majorCrimeReports: ['major-crime report', 'major-crime reports'],
  prosecutorReports: ['report to the city prosecutor (FGJ)', 'reports to the city prosecutor (FGJ)'],
};
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dateText(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m && MONTH[+m[2] - 1] ? `${+m[3]} ${MONTH[+m[2] - 1]} ${m[1]}` : null;
}
const NO_REPORTS = 'Couldn’t load reports for this walk.';
const NO_COUNT = 'so this walk has no late-hour count.';
export const HIDDEN_REASONS = ['monthOnly', 'dateOnly', 'filedTime', 'withheld', 'callTime', 'notUsed', 'shortWindow'];
// `none`: the police force there that publishes next to nothing, when the server
// names one ({ name, all }, `all` when the whole walk is in its area).
export function hiddenLine(reason, region, days, none) {
  if (none) {
    const who = typeof none.name === 'string' && none.name ? none.name : 'The police force there';
    return `${none.all === true ? '' : 'Part of this walk is in an area with almost no police figures. '}${who} publishes almost no street-level reports, ${NO_COUNT} That doesn’t mean nothing happens here.`;
  }
  switch (reason) {
    case 'monthOnly': return `Police in England, Wales and Northern Ireland publish only the month of each report, ${NO_COUNT}`;
    case 'dateOnly': return `${agency(region)} publishes the date of each report, not the time, ${NO_COUNT}`;
    case 'filedTime': return `${agency(region)} publishes when a report was filed, not when it happened, ${NO_COUNT}`;
    case 'withheld': return `Vancouver Police withhold the time of offences against a person, so a late-hour count here would leave out assaults. This walk has no late-hour count.`;
    case 'callTime': return `${cap(cityName(region))} publishes 911 calls, not confirmed reports, ${NO_COUNT}`;
    case 'notUsed': return `SafeRoute doesn’t use this city’s incident times yet, ${NO_COUNT}`;
    case 'shortWindow': {
      const weeks = isNum(days) ? Math.floor(days / 7) : null;
      // Why it is short isn't known here: a new year's set, or a feed that lost rows.
      const held = weeks == null ? 'less than three months' : weeks < 1 ? 'less than a week' : `only ${weeks} week${weeks === 1 ? '' : 's'}`;
      return `SafeRoute has ${held} of reports for ${cityName(region)} so far, so this walk has no late-hour count yet.`;
    }
    default: return 'This walk has no late-hour count.';
  }
}

// shown | hidden | unavailable. A count that is missing, or that doesn't add
// up, makes the whole block unavailable: it is never printed as 0.
export function readReports(r) {
  if (r && r.state === 'hidden') return r;
  if (!r || r.state !== 'shown') return { state: 'unavailable' };
  const { total, late, evening, timed, untimed } = r;
  if (![total, late, evening, timed, untimed].every(isCount) || timed + untimed !== total || late + evening > timed) return { state: 'unavailable' };
  if (!r.window || !dateText(r.window.from) || !dateText(r.window.to)) return { state: 'unavailable' };
  return r;
}

// How the walk's late share compares with its own city's, or ''. The server decides
// whether a difference is more than chance (verdict); this only says so. It compares
// parts, never how many reports there are, and says nothing about risk, which the line
// straight after it must repeat. Nothing for the evening: the city's figure is for
// 10 p.m. to 5 a.m.
//
// 'same' only means that chance and the usual differences between streets could explain it:
// a walk at 13% in a city at 23% gets it. "About the same" is said when the two are within
// ABOUT, and more than half of ordinary walks aren't (100 tried, 27 Dec 2026).
const ABOUT = 0.03;
export function cityShareLine(r, region) {
  const c = r.cityShare;
  if (!c || !Object.hasOwn(CITY, region) || !r.timed || !isNum(c.late) || c.late <= 0 || c.late >= 1) return '';
  const near = Math.abs(r.late / r.timed - c.late) <= ABOUT;
  const says = { same: near ? 'about the same' : 'within the usual range for the city', larger: 'a larger part than usual', smaller: 'a smaller part than usual' };
  const all = `Across ${CITY[region]}, ${share(c.late)} of reports are from these hours.`;
  if (c.verdict === 'tooFew') return `${all} There are too few reports near this walk to compare.`;
  if (!Object.hasOwn(says, c.verdict)) return '';
  return `${all} Near this walk it’s ${share(r.late / r.timed, r.late > 0, r.late === r.timed).toLowerCase()}, ${says[c.verdict]}.`;
}

export function reportsHtml(raw, region, when) {
  const r = readReports(raw);
  if (r.state === 'unavailable') return `<p class="say">${NO_REPORTS}</p>`;
  if (r.state === 'hidden') return `<p class="say">${esc(hiddenLine(r.reason, region, r.days, r.noSupply))}</p>`;
  const [one, many] = Object.hasOwn(NOUN, r.noun) ? NOUN[r.noun] : NOUN.reports;
  const dates = `${dateText(r.window.from)} to ${dateText(r.window.to)}`;
  const near = `within 150 m${Object.hasOwn(CITY, region) && inFeet(region) ? ' (500 ft)' : ''} of this walk`;
  const out = [], more = [], p = t => out.push(`<p class="say">${t}</p>`), small = t => out.push(`<p class="tiny">${t}</p>`);
  if (r.total === 0) {
    p(`No ${many} ${near}, ${dates}. That doesn’t mean it’s safe.`);
  } else {
    const evening = when.window === 'evening';
    const n = evening ? r.evening : r.late;
    const span = evening ? 'between sunset and 10 p.m.' : 'between 10 p.m. and 5 a.m.';
    const dispatch = r.kind === 'dispatch';
    const of = r.total === 1 ? `the 1 ${one}` : `the ${fmt(r.total)} ${many}`;
    if (r.timed === 0) {
      // "None were recorded at night" would be true and misleading: none has
      // a time at all.
      p(`${cap(of)} ${near} ${r.total === 1 ? 'has' : 'have'} no recorded time, so there is no count for ${evening ? 'the evening' : 'late hours'}, ${dates}.`);
    } else if (n === 0) {
      p(`None of ${of} ${near} ${dispatch ? `were ones where police were dispatched ${span}` : `were recorded ${span}`}, ${dates}. That doesn’t mean nothing happens here.`);
    } else {
      const was = n === 1 ? 'was' : 'were';
      p(`<b class="n">${fmt(n)}</b> of ${of} ${near} ${dispatch ? `${was} ${n === 1 ? 'one' : 'ones'} where police were dispatched ${span}` : `${was} recorded as happening ${span}`}, ${dates}.`);
      if (r.timed >= 20) more.push(`That is ${share(n / r.timed, true, n === r.timed).toLowerCase()} of the ${fmt(r.timed)} with a recorded time.`);
    }
    if (dispatch) p('Philadelphia publishes when police were sent, not when it happened.');
    if (when.window === 'other' && r.timed > 0) p(`This count covers 10 p.m. to 5 a.m., not ${when.time}`);   // "p.m." ends the sentence
    if (r.untimed > 0 && r.timed > 0) more.push(`${fmt(r.untimed)} ${r.untimed === 1 ? 'has' : 'have'} no recorded time.`);
    if (more.length) p(more.join(' '));
    if (evening && r.timed) small('Sunset here means sunset on the day of each report.');
    if (r.startOfWindow) small('Where the exact time isn’t known, this city gives the start of the period it could have happened in, so some may have happened later than counted here.');
  }
  const line = when.window === 'evening' ? '' : cityShareLine(r, region);
  if (line) p(`${line} This counts reports, not risk.${r.cityShare.verdict === 'smaller' ? ' A smaller part doesn’t mean fewer reports, or less risk.' : ''}`);
  small(`${line ? 'Busy streets report more.' : 'Busy streets report more; this counts reports, not risk.'} A low count isn’t reassurance.${Object.hasOwn(MISSING, region) ? ` ${MISSING[region]}` : ''}`);
  return out.join('');
}

// What is read out when the time is changed: the same sentences as on screen,
// without the small print.
export function sayReports(raw, region, when) {
  const html = block(() => reportsHtml(raw, region, when), NO_REPORTS);
  return [...html.matchAll(/<p class="say">(.*?)<\/p>/g)].map(m => m[1].replace(/<[^>]*>/g, '')).join(' ');
}

// ── credits ────────────────────────────────────────────────────────────────
const link = (url, text) => (/^https:\/\//.test(url || '') ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text));
export const LIGHTING_CREDIT = 'Lighting: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">ODbL</a>)';
// The source as the backend words it, its licence linked. A licence written
// into the credit as a bare address is dropped, because the link replaces it.
export function reportsCredit(r) {
  if (!r || typeof r.source !== 'string' || !r.source || r.noSupply?.all === true) return '';
  const lic = r.licence && typeof r.licence === 'object' && r.licence.name && r.licence.url ? r.licence : null;
  if (!lic) return `Reports: ${esc(r.source)}`;
  const at = lic.attribution && lic.attribution.name && lic.attribution.url ? lic.attribution : null;
  const text = r.source.replace(/:\s*(https?:\/\/)?creativecommons\.org\/\S*$/i, '').replace(/[.\s]+$/, '');
  if (at) return `Reports: ${link(at.url, at.name)}, licence ${link(lic.url, lic.name)}`;
  return `Reports: ${esc(text)}${text.includes(lic.name) ? '. Licence: ' : ', licence '}${link(lic.url, lic.name)}`;
}

export const FOOTNOTES = [
  '“Mapped as lit” means OpenStreetMap records street lighting there. No record means nobody has mapped it, not that it is dark. A mapped light can be out tonight.',
  'This is information, not a guarantee. The way itself can differ from the map.',
];

// ── if something is wrong now ──────────────────────────────────────────────
// Shown before a walk as well as with one: plain words and a number to tap. It
// is not a service of ours, so it promises nothing.
const DIAL = { us: ['911'], ca: ['911'], mx: ['911'], uk: ['999'] };
const HOME_US = /^(US|Canada)\/|^America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Toronto|Halifax|Winnipeg|Edmonton|Vancouver|Mexico_City|Monterrey|Tijuana|Cancun|Merida|Kentucky|Indiana)\b/;
export const countryOfZone = zone => (/^Europe\/(London|Belfast)$/.test(zone || '') ? 'uk' : HOME_US.test(zone || '') ? 'us' : null);
export function helpHtml(country) {
  const call = n => `<a href="tel:${n}">${n}</a>`;
  const who = Object.hasOwn(DIAL, country || '') ? `call ${call(DIAL[country][0])}` : `call ${call('911')} in the US, Canada and Mexico, or ${call('999')} in the UK`;
  return `<b>In danger now?</b> ${who[0].toUpperCase()}${who.slice(1)}. <b>Someone following you?</b> Go somewhere lit with people, like an open shop, and stay there. Don’t lead them home.`;
}

// Both ends in full: the boxes cut long names short.
export function endsHtml(from, to) {
  const one = e => `<b>${esc(e.name)}</b>${e.address ? `, ${esc(e.address)}` : ''}`;
  return from && to ? `<p class="ends">From ${one(from)}<br>to ${one(to)}</p>` : '';
}

// ── the selected walk, whole ───────────────────────────────────────────────
// Each block is built on its own, so one that throws says so and the others
// still show.
const block = (build, failed) => { try { return build(); } catch { return `<p class="say">${failed}</p>`; } };
export function sunsetHtml(a, when) {
  const line = when.sunset == null ? 'Today’s sunset couldn’t be worked out for this walk.' : `Sunset today: <b>${clock(when.sunset)}</b>`;
  const zone = when.differs ? `<p class="tiny">Times on this page are the walk’s local time (${esc(cityName(a.region))}), not yours.</p>`
    : when.zoned ? '' : '<p class="tiny">Times on this page are your device’s, because the walk’s time zone couldn’t be read.</p>';
  return `<p class="say">${line}</p>${zone}`;
}
// Only `selected` is ever read for its reports: the other walks' counts are
// not shown anywhere.
export function detailHtml(a, selected, when) {
  const w = a.walks[selected];
  const read = (() => { try { return readLighting(w.lighting, w.distance); } catch { return { state: 'unavailable' }; } })();
  const lit = read.state, rep = (() => { try { return readReports(w.reports).state; } catch { return 'unavailable'; } })();
  const lighting = block(() => lightingHtml(w.lighting, w.distance, a.country), NO_LIGHTING);
  const reports = block(() => reportsHtml(w.reports, a.region, when), NO_REPORTS);
  // Lighting leads only where most of this walk is recorded.
  const lead = lit === 'ok' && read.headline === true;
  // No count is published here, and lighting has little to say: open with what a
  // preview here can do and why there's no count. The reason is not then
  // repeated in a block of its own. Reports that failed to load are not this: a
  // failure must not read as a limit of the city.
  // Nor is a city that has counts but too few weeks of reports for one yet.
  const opener = rep === 'hidden' && w.reports.reason !== 'shortWindow' && !lead;
  const h = t => `<h3 class="h3">${t}</h3>`;
  const out = [];
  if (opener) {
    out.push(`<section class="opener"><p class="say">In ${esc(cityName(a.region))}, a walk preview can show the walk’s time, today’s sunset and lighting where OpenStreetMap maps it.</p>${reports}</section>`);
  }
  const lightSec = `<section>${h('Lighting on this walk')}${lighting}</section>`;
  const repSec = opener ? '' : `<section>${h('Reports near this walk')}${reports}</section>`;
  out.push(lead || rep !== 'shown' ? lightSec + repSec : repSec + lightSec);
  out.push(`<section>${h('Sunset')}${block(() => sunsetHtml(a, when), 'Today’s sunset couldn’t be worked out for this walk.')}</section>`);
  const credits = [lit === 'ok' || lit === 'none' ? LIGHTING_CREDIT : '', block(() => reportsCredit(w.reports), '')].filter(Boolean);
  out.push(`<section class="notes">${FOOTNOTES.map(t => `<p>${t}</p>`).join('')}${credits.map(c => `<p>${c}</p>`).join('')}</section>`);
  return out.join('');
}
export function sayWalk(a, i) {
  const w = a.walks[i];
  return `Walk ${i + 1} of ${a.walks.length}: ${minutes(w.duration)}, ${distance(w.distance, a.country)}.`;
}

// ── the line on the map ────────────────────────────────────────────────────
const R = 6371000, rad = Math.PI / 180;
const gap = (a, b) => {
  const s = Math.sin((b[1] - a[1]) * rad / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
};
// The walk cut into its stretches: [{ kind, points: [[lat, lng], …] }], in
// Leaflet's order. Positions are shares of the whole, because the server's
// metres and this line's own length differ slightly. Without usable lighting:
// one piece of kind null, drawn plain rather than as "no record".
export function stretches(coords, rawLighting, metres) {
  const l = readLighting(rawLighting, metres);
  if (!l.runs) return [{ kind: null, points: coords.map(c => [c[1], c[0]]) }];
  const at = [0];
  for (let i = 1; i < coords.length; i++) at.push(at[i - 1] + gap(coords[i - 1], coords[i]));
  const len = at[at.length - 1], total = l.runs[l.runs.length - 1].end;
  const pointAt = d => {
    let i = 1;
    while (i < at.length - 1 && at[i] < d) i++;
    const seg = at[i] - at[i - 1], t = seg ? Math.min(1, Math.max(0, (d - at[i - 1]) / seg)) : 0;
    return [coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t, coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t];
  };
  return l.runs.map(r => {
    const s = r.start / total * len, e = r.end / total * len;
    const mid = coords.filter((_, i) => at[i] > s && at[i] < e).map(c => [c[1], c[0]]);
    return { kind: r.kind, points: [pointAt(s), ...mid, pointAt(e)] };
  });
}
