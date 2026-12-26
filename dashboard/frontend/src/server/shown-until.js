/**
 * Until when a page kept by the hosting may show what it was made with (docs/FAILURE_MODES_SITE_SPEED.md, OP-8): it can
 * be served hours or days later. The end of the next of its `matches`, which changes it, and a day at most. A match
 * that has just ended may not be counted yet: ten minutes, twice the time the page is kept for.
 */
const MINUTE = 60_000,
  HOUR = 60 * MINUTE;

export function shownUntil(matches, now) {
  let until = now + 24 * HOUR;
  for (const { date, time_utc } of matches || []) {
    const kickoff = Date.parse(time_utc),
      day = Date.parse(date);
    // Without its hour, a match is any time of its day.
    const [ends, counted] = Number.isFinite(kickoff)
      ? [kickoff + 105 * MINUTE, kickoff + 4 * HOUR]
      : [day, day + 28 * HOUR];
    if (counted > now)
      until = Math.min(until, Math.max(ends, now + 10 * MINUTE));
  }
  return until;
}
