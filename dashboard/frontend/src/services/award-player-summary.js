// Season totals are distinct from award points. Every per-90 uses only
// the minutes for which that particular metric was actually observed.
export function awardPlayerSummary(appearances, playerId, season, before) {
  const games = new Map();
  for (const a of appearances) {
    if (
      a.playerId !== playerId ||
      a.season !== season ||
      (before && (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || a.date >= before)) ||
      !a.matchId ||
      !Number.isFinite(a.minutes) ||
      a.minutes <= 0
    )
      continue;
    games.set(a.matchId, a);
  }
  const played = [...games.values()];
  return {
    count: played.length,
    minutes: played.reduce((n, a) => n + a.minutes, 0),
    starts: played.every((a) => typeof a.starter === "boolean")
      ? played.filter((a) => a.starter).length
      : null,
    recent: played
      .filter((a) => a.date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-5),
    metric(key) {
      let minutes = 0,
        total = 0;
      for (const game of played) {
        if (game.statsReliable === false || !Number.isFinite(game[key]))
          continue;
        minutes += game.minutes;
        total += game[key];
      }
      return minutes ? { total, minutes, rate: (90 * total) / minutes } : null;
    },
  };
}
