import { isNumber } from "./format.js";

// The live column uses the keys from liveStatRows, which also handles feed
// ownership and the live-to-core handoff. No extrapolation to full time.
const metrics = [
  {
    key: "expected_goals",
    label: "player.metricShort.xg",
    field: "xg",
    digits: 2,
  },
  {
    key: "expected_goals_open_play",
    label: "club.adv.mirror.xgOpen",
    digits: 2,
  },
  { key: "expected_goals_set_play", label: "club.adv.mirror.xgSet", digits: 2 },
  { key: "shots_inside_box", label: "club.metric.boxShots" },
  {
    key: "ShotsOnTarget",
    label: "club.adv.mirror.sot",
    field: "shotsOnTarget",
    liveKey: "shotsOnTarget",
  },
  { key: "big_chance", label: "club.adv.mirror.bigChances" },
  { key: "corners", label: "club.adv.mirror.corners" },
  { key: "goals", field: "score" },
];

const other = (side) => (side === "home" ? "away" : "home");
const observed = (v) => (isNumber(v) && v >= 0 ? v : null);

function sample(forms, metric, conceded) {
  const series = forms.map(({ match, side }) => {
    const source = conceded ? other(side) : side;
    const value =
      metric.key === "goals"
        ? match[source].score
        : match.coverage?.teamStatsReliable === false
          ? null
          : (match.stats?.find((r) => r.key === metric.key)?.[source] ??
            (metric.field ? match[source][metric.field] : null));
    return { match, opponent: match[other(side)], value: observed(value) };
  });
  const known = series.filter((p) => p.value !== null);
  const count = known.length;
  const mean = count
    ? known.reduce((sum, p) => sum + p.value, 0) / count
    : null;
  return { series, count, mean };
}

/**
 * Both clubs supply finished, newest-first forms. For a fixture, clubSummary
 * applies the kickoff cutoff before we take the window. Keep gaps in place so
 * missing data never silently brings older games into one metric's sample.
 */
export function oppositionRows(
  { home, away },
  { side = "home", limit = 10, live } = {},
) {
  if (!home?.forms?.length || !away?.forms?.length || home.id === away.id)
    return [];
  const clubs = { home, away };
  const attackGames = clubs[side].forms.slice(0, limit).reverse();
  const defenceGames = clubs[other(side)].forms.slice(0, limit).reverse();
  return metrics.flatMap((metric) => {
    const attack = sample(attackGames, metric, false);
    const defence = sample(defenceGames, metric, true);
    if (!attack.count && !defence.count) return [];
    const current = observed(
      metric.key === "goals"
        ? live?.score?.[side]
        : live?.stats?.find((r) => r.key === (metric.liveKey || metric.key))?.[
            side
          ],
    );
    // Descriptive frequency, not a probability. Avoid a trivial zero threshold
    // and don't draw a pattern from a single game or pair of games.
    const matchesAtLevel =
      attack.count >= 3 && defence.count >= 3 && attack.mean > 0
        ? defence.series.filter(
            (p) => p.value !== null && p.value >= attack.mean,
          ).length
        : null;
    return [{ ...metric, attack, defence, matchesAtLevel, current }];
  });
}
