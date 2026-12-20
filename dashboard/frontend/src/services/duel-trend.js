const WINDOW = 5;
const MIN_MINUTES = 180;

// aggregateSeason supplies newest-first appearances. Each chart point is
// dated by its window's most recent game, even when the value is missing.
export function duelTrend(rows, keys) {
  const points = [];
  for (let i = rows.length - WINDOW; i >= 0; i--) {
    const games = rows.slice(i, i + WINDOW);
    const { date, matchId } = games[0];
    const minutes = games.every(
      (g) => Number.isFinite(g.minutes) && g.minutes > 0,
    )
      ? games.reduce((sum, g) => sum + g.minutes, 0)
      : null;
    const complete =
      minutes >= MIN_MINUTES &&
      keys.length > 0 &&
      games.every((g) => keys.every((key) => Number.isFinite(g[key])));
    const parts = Object.fromEntries(
      keys.map((key) => [
        key,
        complete
          ? (90 * games.reduce((sum, g) => sum + g[key], 0)) / minutes
          : null,
      ]),
    );
    const value = complete
      ? Object.values(parts).reduce((sum, part) => sum + part, 0)
      : null;
    points.push({ value, minutes, date, matchId, parts });
  }
  return points;
}
