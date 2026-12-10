// tools/data-gap.mjs
//
// A city's DATA GAP NOTE: what its /safety/ pages say while its feed has
// stopped giving SafeRoute reports it can place on a map. render-pages.mjs
// shows the note, and dates every "data through" line to the day, only while
// the city's newest mapped report is more than `afterDays` older than the day
// its data was FETCHED. That is the data's date, never the build's, so a
// re-render on any other day changes nothing, and the first refresh after
// located reports return drops the note with no edit here.
//
// BOSTON, from 28 October 2026. Analyze Boston has published every new report
// with Lat, Long and Location empty (none of November's 6,659 had them at the
// city's 8 December update). A report with no location cannot go on a map or
// inside anyone's 1 km, so the figures end on the 27th while the feed itself
// carries on. The feed normally
// runs a few days behind; 14 days is no ordinary lag, and under half the month
// between rebuilds. `since` and `cause` describe THIS gap only: a gap that
// starts after `since` gets the plain sentence instead, so the cause cannot
// outlive the outage it names.
//
// `lastDay` is that newest mapped report, for a cache that does not carry the
// day itself (fetched before generate-data.mjs kept latestIncidentDate; the
// 3 December 2026 cache is one). Checked 9 December against Analyze Boston:
// the last crime report inside any of the 25 areas' 1 km is 2026-10-27 21:40
// Boston time (the feed labels local times "+00"), and the only two located
// reports after it, just after midnight on 28 October, are over 1.6 km from
// every area centre. It applies only while the cache's month is lastDay's
// month; a measured day always wins. (The app's credit names the same day:
// saferoute-backend bostonProvider.js, "data through 27 Oct 2026".)
//
// A PARTIAL recovery also drops the note: one located report after the gap
// is enough, even if the reports published since 28 October are never given
// locations. Before deleting GAP_NOTES.boston, check that November 2026 has
// located reports again, not just the newest days.
export const GAP_NOTES = {
  boston: {
    afterDays: 14,
    since: '2026-10-28',
    lastDay: '2026-10-27',
    cause: 'Analyze Boston has published new reports without locations, so they cannot be mapped or counted here yet',
  },
};

const DAY_MS = 86_400_000;
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const newest = xs => xs.filter(Boolean).sort().pop();
// The same words as render-pages.mjs's monthName ("October 2026").
const monthLabel = ym => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
// "27 October 2026", or "28 October" without the year.
export const dayName = (ymd, withYear = true) => new Date(`${ymd}T00:00:00Z`)
  .toLocaleString('en-GB', { day: 'numeric', month: 'long', ...(withYear && { year: 'numeric' }), timeZone: 'UTC' });

// null, or { through, text }. `areas` are the city's cache records and
// `cityYm` its newest crimeDate month. The newest report is the day
// /area-safety sends (latestIncidentDate, kept by generate-data.mjs) in
// cityYm's month, else the note's lastDay in that month; with neither
// (keyless /public/area, say) the gap counts from the last day of cityYm's
// month, which can only under-state it. Only cityYm's days count: an area
// left on an older cache (a failed refresh) must not date the whole city.
export function dataGap(note, dataName, areas, cityYm) {
  if (!note) return null;
  const asOf = newest(areas.map(a => a.fetchedAt));
  const inMonth = d => isDay(d) && d.slice(0, 7) === cityYm;
  const day = newest(areas.map(a => a.latestIncidentDate).filter(inMonth))
    || (inMonth(note.lastDay) ? note.lastDay : null);
  const [y, m] = String(cityYm).split('-').map(Number);
  const last = day || new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  if (!isDay(asOf) || (Date.parse(asOf) - Date.parse(last)) / DAY_MS <= note.afterDays) return null;
  const through = day ? dayName(day) : monthLabel(cityYm);
  const known = day ? day <= note.since : cityYm <= note.since.slice(0, 7);
  return {
    through,
    text: known
      ? `${dataName} through ${through}. Since ${dayName(note.since, false)}, ${note.cause}.`
      : `${dataName} through ${through}. No newer reports with a location had been published by ${dayName(asOf)}, so newer incidents are not mapped or counted here yet.`,
  };
}
