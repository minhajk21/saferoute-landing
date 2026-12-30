// tools/time-of-day.mjs
//
// The one test for whether an area's time-of-day mix may be drawn or quoted on
// a /safety/ page.
//
// The backend sends a six-bucket mix — [wkDay, wkEve, wkNight, wkndDay,
// wkndEve, wkndNight] — together with the provider's own timeOfDayIsRealData
// flag. Some feeds carry no time of the incident: San Diego and Vancouver give
// a date only, so every incident lands in one bucket, and Minneapolis and Long
// Beach give the time the report was filed. Their mix is not a pattern. Until
// this gate, every area page in those four cities drew it under "When it
// happens ... from police incident timestamps" and quoted an overnight share
// from it ("only about 0% of severity-weighted reports fall overnight" on
// every San Diego and Vancouver page).
//
// A record with no flag at all (an older cache file) counts as real, as it
// always has here; only an explicit false withholds the mix.
//
// Used by render-pages.mjs for the area page's chart and its timing sentence,
// the "safe at night?" answer, and the areas that feed the city's night page.
// /check/ reads the same flag in the browser, for its chart and its "Right
// now" line, but there the flag must be true: a missing flag hides both. Every
// record in tools/data-cache carries an explicit flag, so the two rules give
// the same pages today.

// The backend's own count of reports by hour ({ day, evening, overnight,
// untimed }, one each, not weighted), or null: an older record, a city it gives
// none for, or numbers that don't add up to the area's total. `night` is 6pm to
// 6am, `timed` leaves out the reports with no usable time.
export function hourCounts(a) {
  const h = realTimeOfDay(a) && a.hourCounts;
  if (!h || ![h.day, h.evening, h.overnight, h.untimed].every(n => Number.isInteger(n) && n >= 0)) return null;
  const timed = h.day + h.evening + h.overnight;
  return timed > 0 && timed + h.untimed === a.totalIncidents
    ? { night: h.evening + h.overnight, overnight: h.overnight, untimed: h.untimed, timed } : null;
}

export function realTimeOfDay(a) {
  return a && a.timeOfDayIsRealData !== false
    && Array.isArray(a.timeOfDay) && a.timeOfDay.length >= 6
    ? a.timeOfDay : null;
}
