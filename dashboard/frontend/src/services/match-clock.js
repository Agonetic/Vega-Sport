/* The half of an event and the order of a match (docs/FAILURE_MODES_SITE_HALVES.md). The first half's clock runs on past
 * 45 and the second half's starts again at 45: only the period tells them apart from 45 to 60. */

// By period, in either spelling (FirstHalf, first_half). 2 is the place of an unknown half, between the two.
const RANK = {
  firsthalf: 1,
  secondhalf: 3,
  extratime: 4,
  extrafirsthalf: 4,
  extrasecondhalf: 5,
  penalties: 6,
};
const addedOf = (e) => e.minuteAdded ?? e.minute_added ?? 0;

function rankOf({ period, minute, ...e }) {
  const known = RANK[String(period).replace(/_/g, "").toLowerCase()];
  if (known || !Number.isFinite(minute)) return known;
  if (minute < 45 || (minute === 45 && addedOf(e) > 0)) return 1;
  return minute > 60 ? 3 : 2;
}

/** "first", "second" or "other", from the period, else from a minute that proves it; null when neither says. */
export function halfOf(e) {
  const rank = rankOf(e);
  // Past 90 without a period: stoppage or extra time.
  if (!rank || rank === 2 || (!e.period && e.minute > 90)) return null;
  return rank === 1 ? "first" : rank === 3 ? "second" : "other";
}

/** Sorts a match's events or shots: by half, then minute, then added time; one without a minute comes last. */
export const byClock = (a, b) =>
  Number.isFinite(b.minute) - Number.isFinite(a.minute) ||
  rankOf(a) - rankOf(b) ||
  a.minute - b.minute ||
  addedOf(a) - addedOf(b);
