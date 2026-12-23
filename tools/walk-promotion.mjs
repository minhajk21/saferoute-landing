// tools/walk-promotion.mjs
//
// Where the website points people to /walk-preview/, and the words it uses. ONE
// table (the owner's answer to Q12, 9 December 2026): a place is promoted only
// where a preview has something to show. render-pages.mjs and the tests read
// this file. /check/ has no build step, so it carries a copy between
// "BEGIN walkPreview" and "END walkPreview"; tools/test/walk-promotion.test.mjs
// fails when the two differ.

// Backend region ids, NOT page slugs (new-york's id is nyc). Exactly the
// regions whose incident times the backend counts (lateHourTimes). Fort Worth,
// Memphis, Mexico City and Nashville have no pages here, only /check/.
export const PROMOTED_REGIONS = ['baltimore', 'boston', 'chicago', 'cleveland', 'dallas', 'dc', 'denver', 'detroit',
  'fortworth', 'kansascity', 'la', 'memphis', 'mexicocity', 'nashville', 'nyc', 'seattle', 'sf', 'toronto', 'philly'];

// UK police publish no times, so there the lighting has to carry a preview: the
// boroughs where OpenStreetMap records it for half the streets or more. Newham
// has no pages here, only /check/.
export const PROMOTED_BOROUGHS = ['Islington', 'Westminster', 'City of London', 'Hackney', 'Tower Hamlets', 'Newham',
  'Camden', 'Kensington and Chelsea'];

// Page slug -> backend region id.
export const SLUG_TO_REGION = { 'new-york': 'nyc', london: 'uk', birmingham: 'uk', liverpool: 'uk',
  bristol: 'uk', cardiff: 'uk', leeds: 'uk', chicago: 'chicago', la: 'la', sf: 'sf',
  seattle: 'seattle', detroit: 'detroit', minneapolis: 'minneapolis', cleveland: 'cleveland',
  kansascity: 'kansascity', dallas: 'dallas', toronto: 'toronto', dc: 'dc', boston: 'boston',
  philly: 'philly', denver: 'denver', vancouver: 'vancouver', baltimore: 'baltimore',
  longbeach: 'longbeach', neworleans: 'neworleans', sandiego: 'sandiego' };

// 3 decimals (about 100 m), and in the fragment only, which browsers never
// send. The grammar is walk-preview/walk.js's. "|| 0" stops "-0.000".
const at = x => (Math.round(x * 1000) / 1000 || 0).toFixed(3);
export const plannerHref = (lat, lng, src) => `/walk-preview/#from=${at(lat)},${at(lng)}&src=${src}`;

export const cityPromoted = citySlug => PROMOTED_REGIONS.includes(SLUG_TO_REGION[citySlug]);
export const areaPromoted = (citySlug, borough) => cityPromoted(citySlug)
  || (citySlug === 'london' && PROMOTED_BOROUGHS.includes(borough));

// What a preview there can show, and no more: no lighting figure for any city,
// no times for the UK. Philadelphia's times are when police were sent.
const COUNTS = {
  philly: 'how many reports near the walk had police dispatched in the evening and late at night',
  toronto: 'how many major-crime reports near the walk are recorded in the evening and late at night',
};
const shows = citySlug => (citySlug === 'london'
  ? 'which stretches OpenStreetMap maps as lit and which have no lighting record. UK police don’t publish incident times, so there is no late-night count.'
  : `${COUNTS[SLUG_TO_REGION[citySlug]] || 'how many reports near the walk are recorded in the evening and late at night'}, and the stretches OpenStreetMap maps as lit. Many streets have no lighting record.`);

// The line on an area page and the box on a city or night hub, each with its
// own line break so an unpromoted page is unchanged. A hub is about a whole
// city, so its link carries no point.
export const areaLine = (citySlug, a) => (areaPromoted(citySlug, a.borough)
  ? `\n<p style="margin:0 0 10px;font-size:15.5px"><a href="${plannerHref(a.lat, a.lng, 'centre').replace('&', '&amp;')}">Preview a walk from here at night →</a> Choose where you’re going to see ${shows(citySlug)}</p>`
  : '');
export const hubBox = (citySlug, name) => (cityPromoted(citySlug)
  ? `\n<p class="notice"><a href="/walk-preview/">Preview a walk at night in ${name} →</a> Choose a start and an end to see ${shows(citySlug)}</p>`
  : '');
