// The one xG of a match and its name (docs/FAILURE_MODES_MATCH_XG.md). A file of its own: small, and read by views that
// do not need the rest of match-summary.js.

/** The xG of each side over the match, as the calendar, the standings and the players' pages count it. */
export function teamXg(match) {
  const team = { home: match?.home?.xg, away: match?.away?.xg };
  return match?.coverage?.teamStatsReliable !== false &&
    Number.isFinite(team.home) &&
    Number.isFinite(team.away)
    ? team
    : null;
}

/** The match's total: the team figure, or the sum of its shots without one (docs/FAILURE_MODES_MATCH_XG.md). */
export const matchXg = (review, replay) =>
  teamXg(review.match) ?? replay?.total ?? null;

/** What the page calls the figure of its shots: Agonetic's own is named when it stands in for the source's. */
export const xgName = (read, td) =>
  read?.xgModel === "vega" ? td("match.xgVega") : "xG";
