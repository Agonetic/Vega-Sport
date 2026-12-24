import { EUROPE_STATS } from "../../../shared/europe-pool.js";

const axes = Object.entries({
  shotsIn: EUROPE_STATS.shotsIn,
  totalShots: EUROPE_STATS.shots,
  sot: EUROPE_STATS.sot,
  xgot: EUROPE_STATS.xgot,
  possession: EUROPE_STATS.possession,
  bigChances: EUROPE_STATS.bigChances,
  passes: EUROPE_STATS.passes,
  touchesBox: EUROPE_STATS.touchesBox,
  corners: EUROPE_STATS.corners,
  open: EUROPE_STATS.xgOpen,
  set: EUROPE_STATS.xgSet,
});

// A covered axis needs the exact same sample as the selected standings row.
// A missing value for one side does not invalidate the other side's metric.
function mean(games, key, side) {
  if (!games.length) return null;
  let sum = 0;
  for (const game of games) {
    if (!game) return null;
    const stat = game.stats.get(key);
    const value = stat?.[game[side]];
    if (
      stat?.reliable === false ||
      !Number.isFinite(value) ||
      value < 0 ||
      (key === EUROPE_STATS.possession && value > 100)
    )
      return null;
    sum += value;
  }
  return sum / games.length;
}

export function addAxes(rows, matches) {
  const summaries = new Map();
  for (const match of matches ?? []) {
    if (
      match.status !== "finished" ||
      match.coverage?.teamStatsReliable === false ||
      !match.home?.id ||
      !match.away?.id ||
      match.home.id === match.away.id ||
      !Array.isArray(match.stats)
    )
      continue;
    summaries.set(match.id, {
      home: match.home.id,
      away: match.away.id,
      stats: new Map(match.stats.map((stat) => [stat.key, stat])),
    });
  }
  return rows.map((row) => {
    const games =
      row.log.length !== row.played
        ? []
        : row.log.map((game) => {
            const match = summaries.get(game.id);
            if (!match) return null;
            const own = match.home === row.id ? "home" : "away";
            const other = own === "home" ? "away" : "home";
            if (match[own] !== row.id || match[other] !== game.opponent.id)
              return null;
            return { own, other, stats: match.stats };
          });
    const result = { ...row };
    for (const [axis, key] of axes) {
      result[axis] = mean(games, key, "own");
      result[axis + "Against"] = mean(games, key, "other");
    }
    return result;
  });
}
