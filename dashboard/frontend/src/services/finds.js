// Who is really good with few minutes? Each player's belief (true-level.js) on a profile of
// several measures. Failure modes: docs/FAILURE_MODES_TOOLS.md § 5.
import { belief, FEWER, LEVELS, sampleOfTotals } from "./true-level.js";

/** What is looked for, by role: the measures that make it. */
export const PROFILES = {
  O: {
    scorer: ["xg", "shots", "touchesBox"],
    creator: ["xa", "chancesCreated", "passesFinalThird"],
    dribbler: ["dribbles", "wasFouled", "duelRate"],
    presser: ["recoveries", "tackles", "interceptions"],
  },
  M: {
    creator: ["xa", "chancesCreated", "passesFinalThird"],
    recoverer: ["recoveries", "tackles", "interceptions"],
    keeper: ["passAccuracy", "touches", "duelRate"],
    runner: ["shots", "touchesBox", "dribbles"],
  },
  D: {
    stopper: ["clearances", "interceptions", "duelRate"],
    builder: ["passAccuracy", "passesFinalThird", "touches"],
    attacker: ["xa", "chancesCreated", "touchesBox"],
    tackler: ["tackles", "recoveries", "interceptions"],
  },
};
const BEST = 1.2816, // the best tenth of a normal law
  RANGE = 1.96;
const normal = (z) => 1 / (1 + Math.exp(-1.7009 * z)); // to 0.0095, enough to rank

/**
 * The players by their chance of being among the best tenth of their role on `keys`:
 * [{ player, minutes, raw, value, chance, parts }]. `raw` and `value`: the figure on show and
 * the belief, in spreads between players, averaged over the measures.
 */
export function rate(players, keys, role) {
  return players
    .flatMap((player) => {
      const parts = keys.flatMap((key) => {
        const sample = sampleOfTotals(key, player.stats);
        if (!sample.exposure) return [];
        const [average, spread] = LEVELS[key][role],
          b = belief(key, role, sample),
          side = FEWER.has(key) ? -1 : 1;
        return [
          {
            key,
            raw: (side * (b.raw - average)) / spread,
            value: (side * (b.value - average)) / spread,
            sd: b.sd / spread,
            shown: b.raw,
            believed: b.value,
          },
        ];
      });
      if (parts.length < keys.length) return [];
      const of = (key) => parts.reduce((t, p) => t + p[key], 0) / parts.length;
      return [
        {
          player,
          minutes: player.minutes,
          raw: of("raw"),
          value: of("value"),
          chance: normal((of("value") - BEST) / Math.max(0.05, of("sd"))),
          parts,
        },
      ];
    })
    .sort((a, b) => b.chance - a.chance);
}

/** Where an average player's figure falls after so many minutes, 19 times out of 20. */
export function funnel(key, role, minutes) {
  const [average, , noise] = LEVELS[key][role],
    half = RANGE * noise * Math.sqrt(90 / minutes);
  return {
    average,
    low: Math.max(0, average - half),
    high: average + half,
  };
}

/** Attempts in 90 minutes, for the success rates. */
const TRIES = { passAccuracy: 45, duelRate: 9 };
/** The same for a whole profile, in spreads between players on each side of the average. */
export const cone = (keys, role, minutes) =>
  (RANGE / keys.length) *
  Math.sqrt(
    keys.reduce((t, key) => {
      const [, spread, noise] = LEVELS[key][role];
      return t + ((noise / spread) ** 2 * 90) / minutes / (TRIES[key] || 1);
    }, 0),
  );
