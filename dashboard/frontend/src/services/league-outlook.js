import { standingsFromFixtures } from "./competition-standings.js";
import { leagueReview } from "./league-review.js";

const finite = Number.isFinite;
const rate = (total, played) =>
  played > 0 && finite(total) ? total / played : null;
const sum = (log, key) => log.reduce((total, game) => total + game[key], 0);

// The last N league games differ by club, especially after postponements.
// Use the standings service's IDs for both the score table and the xG sample.
function recentRows(matches, venue, last) {
  const full = leagueReview(matches, [], venue);
  const byId = new Map(full.map((team) => [team.id, team]));
  const { rows } = standingsFromFixtures(matches, {
    venue,
    last,
    keepLog: true,
  });
  return rows.map((row, i) => {
    const { log, upcoming } = byId.get(row.id);
    const ids = new Set(row.log?.map((game) => game.id));
    return {
      ...row,
      position: i + 1,
      log: log.filter((game) => ids.has(game.id)),
      upcoming,
    };
  });
}

// Discard only floating-point accumulation noise when comparing equal records.
const rankKey = (n) => Math.round(n * 1e9);

export function outlookRows(matches, official = [], venue = "all", last = 0) {
  const current =
    last > 0
      ? recentRows(matches, venue, last)
      : leagueReview(matches, official, venue);
  const rows = current.map((row, i) => {
    const { played, points, log } = row;
    const complete = played > 0 && log.length === played;
    const covered = complete && log.every((game) => finite(game.xpts));
    // When the fixture feed lags the table, do not divide partial game
    // totals by the published number of matches.
    const totals = complete ? row : official[i];
    const xpts = covered ? sum(log, "xpts") : null;
    return {
      ...row,
      xpts,
      gap: xpts != null && finite(points) ? points - xpts : null,
      xg: covered ? sum(log, "xg") / played : null,
      xga: covered ? sum(log, "xga") / played : null,
      surprises: covered
        ? log.filter((m) => (m.gf - m.ga) * (m.xg - m.xga) < 0).length
        : null,
      ppg: rate(points, played),
      gf: rate(totals?.goalsFor, played),
      ga: rate(totals?.goalsAgainst, played),
      winRate: rate(totals?.wins, played),
    };
  });
  const scores = rows
    .filter((r) => finite(r.xpts))
    .map((r) => rankKey(r.xpts))
    .sort((a, b) => b - a);
  return rows.map((row) => ({
    ...row,
    xrank: finite(row.xpts) ? scores.indexOf(rankKey(row.xpts)) + 1 : null,
  }));
}

// Difficulty is relative to the other opponents in this league. Use one
// basis for the entire table, even when a season projection is incomplete.
export function scheduleDifficulty(
  rows,
  projectionTeams = [],
  mode = "overall",
) {
  const projected = new Map(
    projectionTeams.map((t) => [t.id, t.projectedPoints]),
  );
  const useModel = rows.every((team) => finite(projected.get(team.id)));
  function strength(team) {
    if (mode === "attack") return finite(team.xga) ? -team.xga : null;
    if (mode === "defence") return team.xg;
    return useModel ? projected.get(team.id) : rate(team.xpts, team.played);
  }
  const scores = rows
    .map(strength)
    .filter(finite)
    .map(rankKey)
    .sort((a, b) => a - b);
  return new Map(
    rows.map((team) => {
      const value = strength(team);
      if (!finite(value) || scores.length < 2) return [team.id, null];
      const score = rankKey(value);
      // Assign tied opponents their shared midpoint. A fully tied league is 3/5.
      const rank = (scores.indexOf(score) + scores.lastIndexOf(score)) / 2;
      return [team.id, 1 + Math.round((4 * rank) / (scores.length - 1))];
    }),
  );
}
