// A day's results against what was expected before kick-off and against the chances created.
// Failure modes: tests/analysis-pages.test.mjs.
import { matchChances } from "../../../shared/match-outcome.js";

const finite = Number.isFinite;
/** The gap in expected goals from which one side clearly had the better chances. */
export const CLEAR_GAP = 0.3;

/**
 * match: {id, home: {score, xg}, away: {score, xg}, outcome?: [home, draw, away], before: {home, draw, away} | null}.
 * Returns the result, its chance before the match, its chance from the xG, or null without a score.
 */
export function matchVerdict(match) {
  const { home, away, before } = match;
  if (!finite(home?.score) || !finite(away?.score)) return null;
  const gap = home.score - away.score;
  const result = gap > 0 ? "home" : gap < 0 ? "away" : "draw";
  const forecast =
    before && ["home", "draw", "away"].every((key) => finite(before[key]))
      ? before
      : null;
  const favourite =
    forecast && forecast.home !== forecast.away
      ? forecast.home > forecast.away
        ? "home"
        : "away"
      : null;
  const known = finite(home.xg) && finite(away.xg);
  const chances = matchChances(match, "home", home.xg, away.xg);
  const xgGap = known ? home.xg - away.xg : null;
  const earned = chances && {
    home: chances.win,
    draw: chances.draw,
    away: chances.loss,
  };
  return {
    id: match.id,
    result,
    gap,
    favourite,
    before: forecast,
    chance: forecast ? forecast[result] : null,
    earned,
    deserved: earned ? earned[result] : null,
    xgGap,
    // The side with clearly better chances did not win.
    contradicts: known
      ? Math.abs(xgGap) >= CLEAR_GAP && Math.sign(xgGap) !== Math.sign(gap)
      : null,
  };
}

const lowest = (list, key) =>
  list.reduce(
    (best, item) =>
      finite(item[key]) && (!best || item[key] < best[key]) ? item : best,
    null,
  );

export function dayReview(matches) {
  const verdicts = matches.map(matchVerdict).filter(Boolean);
  const forecast = verdicts.filter((v) => v.favourite),
    withXg = verdicts.filter((v) => v.earned);
  return {
    verdicts,
    forecast: forecast.length,
    favouritesWon: forecast.filter((v) => v.result === v.favourite).length,
    favouritesExpected: forecast.reduce((t, v) => t + v.before[v.favourite], 0),
    surprise: lowest(verdicts, "chance"),
    unfair: lowest(verdicts, "deserved"),
    withXg: withXg.length,
    contradictions: withXg.filter((v) => v.contradicts).length,
  };
}
