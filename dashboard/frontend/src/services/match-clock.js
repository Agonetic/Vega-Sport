/* The half of an event and the order of a match (docs/FAILURE_MODES_SITE_HALVES.md). The first half's clock runs on past
 * 45 and the second half's starts again at 45: only the period tells them apart from 45 to 60. */

// By period, in either spelling (FirstHalf, first_half).
const RANK = {
  firsthalf: 1,
  secondhalf: 2,
  extratime: 3,
  extrafirsthalf: 3,
  extrasecondhalf: 4,
  penalties: 5,
};
const PLACES = ["first", "second", "extra", "extra", "penalties"];
const keyOf = (period) => String(period).replace(/_/g, "").toLowerCase();
const addedOf = (e) => e.minuteAdded ?? e.minute_added ?? 0;
// Before 60, only the first half has added time.
const isAdded = (e) => e.minute <= 60 && addedOf(e) > 0;

// Without a period, the likeliest half for the minute.
const rankOf = (e) =>
  RANK[keyOf(e.period)] ||
  (Number.isFinite(e.minute)
    ? e.minute <= 46 || isAdded(e)
      ? 1
      : e.minute <= 90
        ? 2
        : 3
    : undefined);

/** Where an event stands in its match: "first", "second", "extra" or "penalties". A place, never a claim: halfOf says what is known. */
export const placeOf = (e) => PLACES[rankOf(e) - 1];

/** "first", "second" or "other", from the period, else from a minute that proves it; null when neither says. */
export function halfOf(e) {
  const place = placeOf(e);
  if (!RANK[keyOf(e.period)]) {
    // From 45 to 60, either half; past 90, stoppage or extra time.
    if (!place || e.minute > 90) return null;
    if (e.minute >= 45 && e.minute <= 60 && !isAdded(e)) return null;
  }
  return place === "first" || place === "second" ? place : "other";
}

/** An event's minute on the clock of the whole match, where a half stops at its end: 45 for 45+7, 90 for 90+4. */
export const clockOf = (e) =>
  Math.min(e.minute, { first: 45, second: 90 }[placeOf(e)] ?? Infinity);

/** Sorts a match's events or shots: by half, then minute, then added time; one without a minute comes last.
 * The two periods of extra time share one name and the minutes from 105: the server's order tells them apart. */
export const byClock = (a, b) =>
  Number.isFinite(b.minute) - Number.isFinite(a.minute) ||
  rankOf(a) - rankOf(b) ||
  (rankOf(a) === 3 && a.period && b.period
    ? 0
    : a.minute - b.minute || addedOf(a) - addedOf(b));

/** The minute as readers write it: its number, or "45+7" for 52 of the first half; null without one. */
export function minuteOf(e) {
  const { minute } = e,
    key = keyOf(e.period);
  if (!Number.isFinite(minute)) return null;
  if (key === "penalties") return minute;
  const end =
    key === "extrafirsthalf"
      ? 105
      : ({ first: 45, second: 90, other: 120 }[halfOf(e)] ?? Infinity);
  const over = addedOf(e) || minute - end;
  return over > 0 ? `${Math.min(minute, end)}+${over}` : minute;
}
