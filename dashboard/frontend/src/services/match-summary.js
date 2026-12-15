import { homeShotReview, onPitch, xgTimeline } from "./home-insights.js";
import { shotPeriod, shotPeriods, SHOOTOUT } from "./match-shots.js";

const probability = (value) =>
  Number.isFinite(value) && value >= 0 && value <= 1;

// Give every attempt a stable key before changing period. Scores follow the
// complete match, but the xG curve starts over for each selected period.
export function reviewShots(match, t, td) {
  const seen = new Set(),
    sources = new Map();
  const attempts = (match.shots || [])
    .flatMap((shot, i) => {
      const period = shotPeriod(shot);
      if (period === SHOOTOUT) return [];
      let id = String(shot.id ?? "");
      if (!id || seen.has(id)) id = "attempt-" + i;
      while (seen.has(id)) id += "-";
      seen.add(id);
      const item = {
        ...shot,
        id,
        period,
        shotType: shot.shotType ?? shot.bodyPart,
      };
      sources.set(id, item);
      return [item];
    })
    .sort(
      (a, b) =>
        (a.minute ?? Infinity) - (b.minute ?? Infinity) ||
        (a.minuteAdded ?? 0) - (b.minuteAdded ?? 0),
    );
  const { rows } = homeShotReview({ ...match, shots: attempts }, t, td);
  const all = rows.map((row) => {
    const shot = sources.get(row.id);
    return {
      ...row,
      period: shot.period,
      situationKey: row.situation ? shot.situation : "Other",
      ownGoal: !!shot.isOwnGoal,
      vegaXg: !shot.isOwnGoal && probability(shot.vegaXg) ? shot.vegaXg : null,
      xgot: !shot.isOwnGoal && Number.isFinite(shot.xgot) ? shot.xgot : null,
      point:
        !shot.isOwnGoal && Number.isFinite(shot.x) && Number.isFinite(shot.y)
          ? onPitch(shot.x, shot.y)
          : null,
    };
  });
  const goals = all.filter((row) => row.goal);
  const halfKnown =
    all.length > 0 &&
    all[0].score != null &&
    goals.every((row) => !!row.period);
  const halfTime = halfKnown
    ? (goals.filter((row) => row.period === "FirstHalf").at(-1)?.score ?? "0–0")
    : null;
  return {
    match,
    rows: all,
    goals,
    halfTime,
    // Never splice two xG models into the same series.
    hasVega:
      match.coverage?.shots !== false &&
      all.length === attempts.length &&
      all.some((row) => !row.ownGoal) &&
      all.every(
        (row) =>
          row.ownGoal || (row.vegaXg != null && Number.isFinite(row.minute)),
      ),
    periods: shotPeriods(attempts),
    sources,
  };
}

export function shotWindow(review, period, model = "xg") {
  const rows = review.rows.filter(
    (row) => period === "all" || row.period === period,
  );
  const vega = model === "vega" && review.hasVega;
  const attempts = rows.map((row) => {
    const shot = review.sources.get(row.id);
    return vega ? { ...shot, xg: row.vegaXg } : shot;
  });
  const timeline = xgTimeline({ ...review.match, shots: attempts });
  const [start, finish] = {
    FirstHalf: [0, 45],
    SecondHalf: [45, 90],
    ExtraTime: [90, 120],
    ExtraFirstHalf: [90, 105],
    ExtraSecondHalf: [105, 120],
  }[period] || [
    0,
    rows.some((row) => row.period?.startsWith("Extra")) ? 120 : 90,
  ];
  const end = Math.max(finish, ...rows.map((row) => row.minute ?? 0));
  return { rows, timeline, start, end, vega };
}

// A probability observation is per minute. Attribute the change only when
// the score, minute and beneficiary unambiguously identify one goal.
export function goalChanges(goals, chart) {
  const changes = new Map();
  if (!chart?.goals?.length) return changes;
  for (const goal of goals) {
    if (!goal.score || !Number.isFinite(goal.minute)) continue;
    const minute = goal.minute;
    const events = chart.goals.filter((e) => e.minute === minute);
    if (events.length !== 1 || chart.reds?.some((e) => e.minute === minute))
      continue;
    const event = events[0];
    const side = goal.ownGoal
      ? goal.side === "home"
        ? "away"
        : "home"
      : goal.side;
    if (
      event.label === goal.score &&
      event.side === side &&
      probability(event.from) &&
      probability(event.to)
    )
      changes.set(goal.id, event);
  }
  return changes;
}

// Convolve independent Bernoulli attempts. Keep full precision and the
// complete score support until the final 5+ display bins.
function distribution(attempts) {
  const mass = [1];
  for (const p of attempts) {
    mass.push(0);
    for (let i = mass.length - 1; i > 0; i--)
      mass[i] = mass[i] * (1 - p) + mass[i - 1] * p;
    mass[0] *= 1 - p;
  }
  return mass;
}

export function replayShots(review, counts, excluded = []) {
  if (
    !review?.hasVega ||
    !counts ||
    review.rows[0]?.score == null ||
    review.rows.some((r) => r.ownGoal)
  )
    return null;
  // Check coverage against all recorded attempts before applying an analyst's
  // filter. Only the remaining goals belong to the filtered scoreline.
  const recorded = { home: 0, away: 0 };
  const attempts = { home: [], away: [] };
  const goals = { home: 0, away: 0 };
  for (const row of review.rows) {
    recorded[row.side]++;
    if (excluded.includes(row.situationKey)) continue;
    attempts[row.side].push(row.vegaXg);
    if (row.goal) goals[row.side]++;
  }
  if (
    recorded.home !== counts.home ||
    recorded.away !== counts.away ||
    (!attempts.home.length && !attempts.away.length)
  )
    return null;
  const total = { home: 0, away: 0 };
  for (const side of ["home", "away"])
    total[side] = attempts[side].reduce((a, b) => a + b, 0);
  const home = distribution(attempts.home),
    away = distribution(attempts.away);
  const { home: actualHome, away: actualAway } = goals;
  if (
    !Number.isInteger(actualHome) ||
    !Number.isInteger(actualAway) ||
    home[actualHome] == null ||
    away[actualAway] == null
  )
    return null;
  const result = {
    home: 0,
    draw: 0,
    away: 0,
    total,
    goals,
    counts: { home: attempts.home.length, away: attempts.away.length },
    actual: {
      score: `${actualHome}–${actualAway}`,
      probability: home[actualHome] * away[actualAway],
    },
    mode: { score: null, probability: 0 },
    matrix: Array.from({ length: 6 }, () => Array(6).fill(0)),
  };
  home.forEach((p, h) =>
    away.forEach((q, a) => {
      const mass = p * q;
      result[h > a ? "home" : h === a ? "draw" : "away"] += mass;
      if (mass > result.mode.probability)
        result.mode = { score: `${h}–${a}`, probability: mass };
      result.matrix[Math.min(5, h)][Math.min(5, a)] += mass;
    }),
  );
  return result;
}
