// tools/smart-banner.mjs
//
// The Smart App Banner's content attribute for the /safety/ pages.
//
// Apple's format ("Promoting apps with Smart App Banners", developer.apple.com,
// read 1 Dec 2026) is
//   <meta name="apple-itunes-app" content="app-id=…, app-argument=…">
// where app-argument is optional and may be any valid URL. When the app is
// installed, the banner opens it and hands it that URL. From 1.4.4 the app
// registers the "saferoute" scheme and reads
//   saferoute://check?lat=<lat>&lng=<lng>&name=<name>&src=banner
// as "check this place", so a page about one place passes it: an area page
// its own centre (the point its score is measured from, as its link to /check/
// does) and its display name. The city, district and night hubs, the /safety/
// root and the hand-written pages keep the bare app-id: the app shows the
// link's name over the score for about 1 km around its point, and no single
// point's score stands for a whole city or district (a hub's banner once
// passed "New York City" at one area's centre, in Maspeth). An installed app
// older than 1.4.4 handles no URL at all (1.4.3 has no URL types and no
// onOpenURL), so the banner still just opens it, as before.
//
// Coordinates go at most 4 dp (about 11 m, search-index.json's grain). The
// name is cut to 80 characters and percent-encoded down to RFC 3986's
// unreserved set, so no comma (which would end the app-argument early inside
// the content attribute), quote or bracket is left in it. The caller
// HTML-escapes the content as a whole (render-pages.mjs head()), so each &
// reaches Safari as &amp;. A place with no usable point or name gets the bare
// app-id, never half a URL.

export const BANNER_NAME_MAX = 80;

const coord = v => String(+v.toFixed(4));
const placeName = n => [...String(n ?? '').replace(/\s+/g, ' ').trim()]
  .slice(0, BANNER_NAME_MAX).join('').trim();
const uriComponent = s => encodeURIComponent(s)
  .replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The content attribute, unescaped: `app-id=<id>`, plus the app-argument for a usable `place` ({ lat, lng, name }). */
export function bannerContent(appId, place) {
  const name = place ? placeName(place.name) : '';
  const ok = name && Number.isFinite(place.lat) && Number.isFinite(place.lng)
    && Math.abs(place.lat) <= 90 && Math.abs(place.lng) <= 180;
  return ok
    ? `app-id=${appId}, app-argument=saferoute://check?lat=${coord(place.lat)}&lng=${coord(place.lng)}&name=${uriComponent(name)}&src=banner`
    : `app-id=${appId}`;
}
