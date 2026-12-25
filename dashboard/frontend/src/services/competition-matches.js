import { validDay } from "./fixtures.js";

function matchStatus(match) {
  if (match.status) return match.status;
  if (match.finished === true) return "finished";
  if (match.finished === false) return "not_started";
  return "unknown";
}

function matchDate(match) {
  const timestamp = match.time_utc || match.timeUtc;
  const day = validDay(match.date)
    ? match.date
    : typeof timestamp === "string" && validDay(timestamp.slice(0, 10))
      ? timestamp.slice(0, 10)
      : null;
  const parsed =
    typeof timestamp === "string" &&
    /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(timestamp)
      ? Date.parse(timestamp)
      : NaN;
  return { day, time: Number.isFinite(parsed) ? parsed : null };
}

/** Results newest first; upcoming matches in the order they will be played. */
export function orderCompetitionMatches(matches, { status }) {
  const direction = status === "not_started" ? 1 : -1;
  return (matches || [])
    .filter((match) => matchStatus(match) === status)
    .map((match, index) => ({ match, index, ...matchDate(match) }))
    .sort((a, b) => {
      if (!a.day || !b.day) return a.day ? -1 : b.day ? 1 : a.index - b.index;
      const dayOrder = a.day.localeCompare(b.day);
      if (dayOrder) return direction * dayOrder;
      if (a.time === null || b.time === null)
        return a.time !== null ? -1 : b.time !== null ? 1 : a.index - b.index;
      return direction * (a.time - b.time) || a.index - b.index;
    })
    .map(({ match }) => match);
}
