import { dayKey } from './dates.js';

// The matches of a week by day, Monday first; a day without a match keeps its column.
export function byDay(matches, monday) {
  const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(new Date(monday).getTime() + i * 86400000).toISOString()));
  return days.map((day) => ({ day, matches: matches.filter((m) => dayKey(m.kickoff) === day) }));
}
