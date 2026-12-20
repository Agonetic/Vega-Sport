import { median } from "./scouting.js";

export const MIN_GAME_MINUTES = 60;

// Entries are [output, attempts]. Threat is additive and uses the two
// components directly. Expected values are provider estimates, not counts.
const metrics = {
  threat: ["npxg", "xa"],
  shots: ["xg", "shots"],
  creation: ["xa", "passesAttempted"],
  carrying: ["dribbles", "dribblesAttempted"],
  duels: ["duelsWon", "duelsLost"],
  passing: ["passesAccurate", "passesAttempted"],
};
export function matchContext(row, match) {
  const home = match?.home ?? match?.home_team;
  const away = match?.away ?? match?.away_team;
  if (!row.teamId || (row.teamId !== home?.id && row.teamId !== away?.id))
    return {};
  const isHome = row.teamId === home?.id;
  const opponent = isHome ? away : home;
  return {
    home: isHome,
    opponentId: opponent?.id,
    opponentName: opponent?.name,
  };
}

const valid = (n) => Number.isFinite(n) && n >= 0;
function components(key, first, second) {
  if (!valid(first) || !valid(second)) return null;
  if (key === "threat") return [first, second];
  const attempts = key === "duels" ? first + second : second;
  if (!attempts && first > 0) return null;
  if (!["shots", "creation"].includes(key) && first > attempts) return null;
  return [attempts, first];
}
function summarize(key, [a, b], minutes) {
  const per90 = 90 / minutes;
  if (key === "threat")
    return { rate: (a + b) * per90, axes: [a * per90, b * per90] };
  return {
    rate: b * per90,
    axes: [a * per90, a > 0 ? ((key === "shots" ? 1 : 100) * b) / a : null],
  };
}
export function impactGames(logs, key) {
  const [first, second] = metrics[key];
  return logs.map((rows) =>
    rows
      .flatMap((row) => {
        if (
          row.statsReliable === false ||
          !Number.isFinite(row.minutes) ||
          row.minutes < MIN_GAME_MINUTES
        )
          return [];
        const amounts = components(key, row[first], row[second]);
        if (!amounts) return [];
        return [
          { row, amounts, value: summarize(key, amounts, row.minutes).rate },
        ];
      })
      .sort((a, b) => String(a.row.date).localeCompare(String(b.row.date))),
  );
}
function exposure(points, key, benchmark) {
  const minutes = points.reduce((s, p) => s + p.row.minutes, 0);
  const totals = [0, 1].map((i) =>
    points.reduce((s, p) => s + p.amounts[i], 0),
  );
  return {
    minutes,
    points,
    ...(minutes
      ? summarize(key, totals, minutes)
      : { rate: null, axes: [null, null] }),
    typical: median(points.map((p) => p.value)),
    over:
      points.length && Number.isFinite(benchmark)
        ? points.filter((p) => p.value > benchmark).length
        : null,
  };
}
// Symmetric two-factor decomposition. Each factor is varied at the mean
// of the other, so swapping sides only flips signs. A zero denominator
// leaves yield undefined even when realized output is exactly zero.
function effectsOf([a, b], key) {
  if (![...a.axes, ...b.axes].every(Number.isFinite)) return null;
  const [x, y] = a.axes,
    [u, v] = b.axes;
  if (key === "threat") return [x - u, y - v];
  const divisor = key === "shots" ? 2 : 200;
  return [((x - u) * (y + v)) / divisor, ((y - v) * (x + u)) / divisor];
}
export function impactComparison(data, key, context, medians) {
  const byFixture = context === "paired";
  const keys =
    byFixture || context === "common"
      ? data.map(
          (games) =>
            new Map(
              games.map((p) => [
                byFixture ? p.row.matchId : p.row.opponentId,
                p.value,
              ]),
            ),
        )
      : null;
  const sides = data.map((games, i) => {
    const points = games.filter(({ row }) => {
      switch (context) {
        case "home":
          return row.home === true;
        case "away":
          return row.home === false;
        case "starts":
          return row.starter === true;
        case "common":
          return row.opponentId && keys[1 - i].has(row.opponentId);
        case "paired":
          return row.matchId && keys[1 - i].has(row.matchId);
        default:
          return true;
      }
    });
    const side = exposure(points, key, medians[i]);
    if (byFixture)
      side.higher = points.filter(
        (p) => p.value - keys[1 - i].get(p.row.matchId) > 1e-9,
      ).length;
    return side;
  });
  return { sides, effects: effectsOf(sides, key) };
}

function total(profile, key) {
  const stat = profile.stats?.[key];
  return profile.matches > 0 &&
    profile.minutes > 0 &&
    stat?.count === profile.matches &&
    stat.minutes === profile.minutes
    ? stat.sum
    : null;
}

export function impactPeers(players, cohorts, key, sameScope = false) {
  const [first, second] = metrics[key];
  const groups = players.map(
    (p, i) => cohorts[i].groups.get(p.role?.group)?.profiles || [],
  );
  // Separate role references are legitimate. Superimpose a single point
  // cloud only for identical underlying populations and a joint sample.
  const medians = groups.map((group, i) => {
    const rates = group.flatMap((profile) => {
      const output = total(profile, first);
      const other = key === "threat" ? total(profile, second) : 0;
      return valid(output) && valid(other)
        ? [((output + other) * 90) / profile.minutes]
        : [];
    });
    return rates.length >= cohorts[i].minPeers ? median(rates) : null;
  });
  const comparable =
    players[0].role?.group === players[1].role?.group &&
    groups[0].length === groups[1].length &&
    (sameScope || groups[0].every((p, i) => p === groups[1][i]));
  const peers = comparable
    ? groups[0].flatMap((p) => {
        const values = components(key, total(p, first), total(p, second));
        if (!values) return [];
        const {
          axes: [x, y],
          rate,
        } = summarize(key, values, p.minutes);
        return y == null ? [] : [{ id: p.id, name: p.name, x, y, rate }];
      })
    : [];
  return {
    medians,
    peers:
      peers.length >= Math.max(...cohorts.map((c) => c.minPeers)) ? peers : [],
  };
}
