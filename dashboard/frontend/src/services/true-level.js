// What a player's figure is worth once the luck of a few matches is set aside. Method, limits
// and failure modes: docs/FAILURE_MODES_RELIABILITY.md.

/**
 * By measure and role (defenders, midfielders, forwards): the average, the spread between
 * players and the noise of one unit of play (90 minutes, or one attempt for a success rate).
 * Five leagues, 2025/2026: docs/audits/2026-12-24/preuves/fiabilite/README.md.
 */
export const LEVELS = {
  goals: {
    D: [0.04334, 0.01388, 0.2264],
    M: [0.09106, 0.03287, 0.3621],
    O: [0.2905, 0.1088, 0.6147],
  },
  assists: {
    D: [0.04966, 0.02884, 0.2464],
    M: [0.1002, 0.022, 0.3833],
    O: [0.1417, 0.03672, 0.4238],
  },
  xg: {
    D: [0.05011, 0.02245, 0.1336],
    M: [0.09296, 0.05636, 0.1857],
    O: [0.2913, 0.1202, 0.3836],
  },
  xa: {
    D: [0.04403, 0.03542, 0.1065],
    M: [0.09276, 0.04925, 0.16],
    O: [0.118, 0.05822, 0.184],
  },
  shots: {
    D: [0.5712, 0.2572, 0.8458],
    M: [1.087, 0.4766, 1.213],
    O: [2.301, 0.6389, 1.786],
  },
  shotsOnTarget: {
    D: [0.1633, 0.08362, 0.4418],
    M: [0.3266, 0.1648, 0.6582],
    O: [0.871, 0.2738, 1.079],
  },
  touchesBox: {
    D: [1.174, 0.6319, 1.442],
    M: [1.784, 1.05, 1.794],
    O: [4.506, 1.412, 2.94],
  },
  chancesCreated: {
    D: [0.5004, 0.3798, 0.8224],
    M: [1.068, 0.5094, 1.207],
    O: [1.286, 0.5009, 1.307],
  },
  passesFinalThird: {
    D: [7.761, 3.641, 4.772],
    M: [9.15, 5.468, 5.163],
    O: [7.417, 5.702, 4.225],
  },
  dribbles: {
    D: [0.3698, 0.3152, 0.7219],
    M: [0.6922, 0.3907, 0.978],
    O: [1.106, 0.664, 1.313],
  },
  touches: {
    D: [67.55, 10.99, 17.34],
    M: [61.19, 13.07, 15.47],
    O: [46.03, 12.51, 12.18],
  },
  duelsWon: {
    D: [4.619, 0.9191, 2.696],
    M: [4.79, 1.198, 2.655],
    O: [5.069, 1.368, 2.926],
  },
  tackles: {
    D: [1.704, 0.47, 1.562],
    M: [1.963, 0.5398, 1.636],
    O: [1.155, 0.5169, 1.333],
  },
  interceptions: {
    D: [1.091, 0.2629, 1.161],
    M: [0.9176, 0.3129, 1.062],
    O: [0.3948, 0.209, 0.6792],
  },
  recoveries: {
    D: [3.764, 0.7508, 2.16],
    M: [4.51, 0.857, 2.391],
    O: [3.323, 1.002, 2.143],
  },
  clearances: {
    D: [4.368, 1.598, 2.814],
    M: [1.621, 0.6991, 1.638],
    O: [0.8103, 0.3732, 1.142],
  },
  fouls: {
    D: [1.056, 0.2985, 1.171],
    M: [1.282, 0.4041, 1.271],
    O: [1.313, 0.4675, 1.376],
  },
  wasFouled: {
    D: [0.771, 0.3814, 0.977],
    M: [1.173, 0.5578, 1.178],
    O: [1.461, 0.5986, 1.342],
  },
  passAccuracy: {
    D: [85.48, 4.791, 45.07],
    M: [83.4, 5.008, 43.8],
    O: [76.74, 6.579, 45.16],
  },
  duelRate: {
    D: [56.33, 4.193, 50.45],
    M: [50.4, 5.069, 50.17],
    O: [42.71, 4.839, 50.01],
  },
};
export const STATS = Object.keys(LEVELS);
/** Success rates: what is won, out of what is tried. */
const RATES = {
  passAccuracy: ["passesAccurate", (row) => row.passesAttempted],
  duelRate: ["duelsWon", (row) => row.duelsWon + row.duelsLost],
};
/** The totals a success rate is read from. */
export const SOURCES = {
  passAccuracy: ["passesAccurate", "passesAttempted"],
  duelRate: ["duelsWon", "duelsLost"],
};
/** What a minute of last season counts for beside one of this season. */
export const CARRY = 0.6;
/** Fewer is better. */
export const FEWER = new Set(["fouls"]);
/** Whole events, whose next ones can be counted. */
export const COUNTS = new Set(
  STATS.filter((key) => !RATES[key] && key !== "xg" && key !== "xa"),
);

const finite = Number.isFinite;
/** The feed leaves these empty instead of writing none. */
const SILENT = new Set(["xa", "xg", "assists", "goals"]);
const known = (key, row) =>
  finite(row[key]) || (SILENT.has(key) && finite(row.touches));

/** The play behind one match's figure: 90 minutes are 1, or the attempts of a success rate. */
export function exposure(key, row) {
  if (RATES[key]) {
    const tried = RATES[key][1](row);
    return finite(tried) && tried > 0 ? tried : 0;
  }
  return finite(row.minutes) && row.minutes > 0 ? row.minutes / 90 : 0;
}

/** A player's total and the play behind it, over the matches that know the measure. */
export function sampleOf(key, rows) {
  const source = RATES[key]?.[0] ?? key,
    sample = { sum: 0, exposure: 0, matches: 0 };
  for (const row of rows) {
    const play = exposure(key, row);
    if (!play || !(RATES[key] ? finite(row[source]) : known(key, row)))
      continue;
    sample.sum += row[source] || 0;
    sample.exposure += play;
    sample.matches++;
  }
  return sample;
}

/** erf, to 1.5e-7 (Abramowitz and Stegun 7.1.26). */
function normal(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z / Math.SQRT2)),
    e =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
        t +
        0.254829592) *
        t *
        Math.exp((-z * z) / 2);
  return z >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}
const RANGE = 1.2816; // 80 % of a normal law

/**
 * What to believe of a figure: { raw, value, sd, low, high, weight, needed }. `weight`: the share
 * the player's own figure carries; `needed`: the play that gives it half, in minutes or
 * attempts. `before`: last season's sample, if any. Null for a goalkeeper.
 */
export function belief(key, role, { sum, exposure: seen }, before) {
  const level = LEVELS[key]?.[role];
  if (!level) return null;
  const scale = RATES[key] ? 100 : 1,
    [average, spread, noise] = level,
    needed = (noise / spread) ** 2,
    play = seen + CARRY * (before?.exposure || 0),
    total = sum + CARRY * (before?.sum || 0),
    weight = play / (play + needed),
    raw = seen ? (scale * sum) / seen : null,
    value =
      average + weight * ((play ? (scale * total) / play : average) - average),
    sd = spread * Math.sqrt(1 - weight),
    top = RATES[key] ? 100 : Infinity;
  return {
    raw,
    value,
    sd,
    low: Math.max(0, value - RANGE * sd),
    high: Math.min(top, value + RANGE * sd),
    weight,
    needed: RATES[key] ? needed : 90 * needed,
  };
}

/** The belief after each match, in order. */
export function path(key, role, rows, before) {
  const steps = [],
    seen = [];
  for (const row of [...rows].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)),
  )) {
    if (!sampleOf(key, [row]).matches) continue;
    seen.push(row);
    const sample = sampleOf(key, seen);
    steps.push({
      row,
      play: sample.exposure,
      ...belief(key, role, sample, before),
    });
  }
  return steps;
}

/** Where a belief stands among the players of the role, from 0 to 1, with its range. */
export function place(key, role, b) {
  const [average, spread] = LEVELS[key][role],
    side = FEWER.has(key) ? -1 : 1,
    at = (v) => normal((side * (v - average)) / spread);
  const ends = [at(b.value - RANGE * b.sd), at(b.value + RANGE * b.sd)].sort(
    (x, y) => x - y,
  );
  return { value: at(b.value), low: ends[0], high: ends[1] };
}

/** The chance that the first player's real level is ahead of the second's. */
export const ahead = (key, a, b) => {
  const gap = (a.value - b.value) / Math.hypot(a.sd, b.sd);
  return normal(FEWER.has(key) ? -gap : gap);
};

/** The chance of at least n events, n from 0 up, over so many full matches to come: the belief
 * and its range, then the luck of the matches themselves. */
export function atLeastNext({ value, sd }, matches) {
  const mean = value * matches,
    shape = (value / sd) ** 2,
    miss = shape / (shape + mean),
    out = [1];
  let p = miss ** shape,
    left = 1 - p;
  for (let n = 1; n < 400 && (left > 1e-4 || n < 4); n++) {
    out.push(Math.max(0, left));
    p *= ((shape + n - 1) / n) * (1 - miss);
    left -= p;
  }
  return out;
}

/** The same from a season's totals, as the player lists hold them: { sum, minutes } by measure. */
export function sampleOfTotals(key, stats) {
  const rate = RATES[key],
    total = stats?.[rate?.[0] ?? key];
  if (!finite(total?.sum) || !(total.minutes > 0))
    return { sum: 0, exposure: 0, matches: 0 };
  const tried =
    rate &&
    exposure(
      key,
      Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v?.sum])),
    );
  return {
    sum: total.sum,
    exposure: rate ? tried : total.minutes / 90,
    matches: total.count || 0,
  };
}

const SEASON = 38;
/** The full matches both still have to play before one is ahead nine times in ten, their levels
 * staying as believed: 0 when it is settled, Infinity beyond a season. */
export function toSettle(key, roleA, roleB, a, b) {
  const gap = Math.abs(a.value - b.value),
    unit = RATES[key] ? { passAccuracy: 45, duelRate: 9 }[key] : 1;
  const left = (role, { weight }, matches) => {
    const [, spread, noise] = LEVELS[key][role],
      needed = (noise / spread) ** 2,
      play = (weight * needed) / (1 - weight) + matches * unit;
    return spread ** 2 * (needed / (play + needed));
  };
  for (let n = 0; n <= SEASON; n++)
    if (gap >= RANGE * Math.sqrt(left(roleA, a, n) + left(roleB, b, n)))
      return n;
  return Infinity;
}
