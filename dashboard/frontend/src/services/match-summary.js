import {
  halfTimeScore,
  homeShotReview,
  onPitch,
  xgTimeline,
} from "./home-insights.js";
import { byClock, clockOf } from "./match-clock.js";
import { shotPeriod, shotPeriods, SHOOTOUT } from "./match-shots.js";
import { teamXg } from "./match-xg.js";
export { matchXg, teamXg, xgName } from "./match-xg.js";

const probability = (value) =>
  Number.isFinite(value) && value >= 0 && value <= 1;

/** Which measure reads the shots: the source's when it has them all, else Agonetic's, else none. Never the two. */
function modelOf(match, attempts) {
  const own = attempts.filter((shot) => !shot.isOwnGoal);
  if (match.coverage?.shots === false || !own.length) return null;
  const whole = (key) =>
    own.every((shot) => probability(shot[key]) && Number.isFinite(shot.minute));
  return whole("xg") ? "xg" : whole("vegaXg") ? "vega" : null;
}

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
    .sort(byClock);
  const { rows } = homeShotReview({ ...match, shots: attempts }, t, td);
  const xgModel = modelOf(match, attempts);
  const field = xgModel === "vega" ? "vegaXg" : "xg";
  const all = rows.map((row) => {
    const shot = sources.get(row.id);
    return {
      ...row,
      period: shot.period,
      situationKey: row.situation ? shot.situation : "Other",
      ownGoal: !!shot.isOwnGoal,
      onTarget:
        shot.isOwnGoal || shot.isBlocked
          ? false
          : shot.isGoal
            ? true
            : (shot.isOnTarget ?? (shot.type === "AttemptSaved" ? true : null)),
      // The figure every sum of the page is made of, the same measure for the whole match (xgModel).
      shotXg: xgModel && !shot.isOwnGoal ? shot[field] : null,
      xgModel,
      xgot: !shot.isOwnGoal && Number.isFinite(shot.xgot) ? shot.xgot : null,
      point:
        !shot.isOwnGoal && Number.isFinite(shot.x) && Number.isFinite(shot.y)
          ? onPitch(shot.x, shot.y)
          : null,
    };
  });
  const goals = all.filter((row) => row.goal);
  return {
    match,
    rows: all,
    goals,
    halfTime: halfTimeScore(all),
    xgModel: all.length === attempts.length ? xgModel : null,
    // With a shot of unknown half, the halves do not add up to the match.
    periods: attempts.every((shot) => shot.period) ? shotPeriods(attempts) : [],
    sources,
  };
}

export function shotWindow(review, period, model = "xg") {
  const rows = review.rows.filter(
    (row) => period === "all" || row.period === period,
  );
  const vega = model === "vega" && review.xgModel === "vega";
  const attempts = rows.map((row) => {
    const shot = review.sources.get(row.id);
    return vega ? { ...shot, xg: row.shotXg } : shot;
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
  return { rows, timeline, start, end, finish, vega };
}

/**
 * The team xG the other pages print, when the curve's shots do not add up to it. The source
 * publishes both, measured apart: over 0.02 the reader needs to see the two (02-fiche-match.md).
 * Null when they agree, on one half (the team figure covers the match), or without both sides.
 */
export function teamXgBeside(match, { timeline }, period) {
  const team = teamXg(match);
  if (period !== "all" || !timeline.events.length || !team) return null;
  const apart = (side) =>
    Math.round(Math.abs(timeline.total[side] - team[side]) * 1000) > 20;
  return apart("home") || apart("away") ? team : null;
}

// A probability observation is per minute. Attribute the change only when the
// score, minute and beneficiary unambiguously identify one goal, or the last
// of one side's goals in the same minute, which then shows their common change.
export function goalChanges(goals, chart) {
  const changes = new Map();
  if (!chart?.goals?.length) return changes;
  for (const goal of goals) {
    if (!goal.score || !Number.isFinite(goal.minute)) continue;
    const minute = clockOf(goal);
    const events = chart.goals.filter((e) => e.minute === minute);
    if (!events.length || chart.reds?.some((e) => e.minute === minute))
      continue;
    const event = events.at(-1);
    const side = goal.ownGoal
      ? goal.side === "home"
        ? "away"
        : "home"
      : goal.side;
    if (
      event.label === goal.score &&
      events.every((e) => e.side === side) &&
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

const sameClock = (row, shot) =>
  row.period === shot.period &&
  row.minute === shot.minute &&
  (row.minuteAdded ?? 0) === (shot.minuteAdded ?? 0);

export function replayShots(
  review,
  counts,
  excluded = [],
  byPossession = false,
) {
  return replayExcept(
    review,
    counts,
    (row) => excluded.includes(row.situationKey),
    byPossession,
  );
}

// Remove the minute on both sides. A full event feed and a reconciled score
// are still required. This is a fixed-shot sensitivity, not a match forecast.
export function replayWithoutMinute(review, counts, shot) {
  if (
    !Number.isFinite(shot?.minute) ||
    !review?.rows?.some((row) => row.id === shot.id && sameClock(row, shot))
  )
    return null;
  return replayExcept(review, counts, (row) => sameClock(row, shot));
}

function replayExcept(review, counts, skip, byPossession = false) {
  if (
    !review?.xgModel ||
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
    if (skip(row)) continue;
    attempts[row.side].push(row.shotXg);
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
  // Rebounds depend on the earlier attempt missing. Retain raw xG and
  // count a maximum of one goal per reconstructed possession in the grid.
  let chances = attempts,
    possessionStats = null;
  if (byPossession) {
    possessionStats = {};
    chances = {};
    for (const side of ["home", "away"]) {
      const blocks = new Map();
      let npxg = 0;
      for (const row of review.rows) {
        if (row.side !== side || skip(row)) continue;
        if (!Number.isInteger(row.chain) || !probability(row.shotXg))
          return null;
        const block = blocks.get(row.chain) ?? { miss: 1, xg: 0, goals: 0 };
        block.miss *= 1 - row.shotXg;
        block.xg += row.shotXg;
        block.goals += Number(!!row.goal);
        if (block.goals > 1) return null;
        if (!/penalty/i.test(row.situationKey)) npxg += row.shotXg;
        blocks.set(row.chain, block);
      }
      const list = [...blocks.values()];
      chances[side] = list.map((b) => 1 - b.miss);
      const adjusted = chances[side].reduce((n, v) => n + v, 0);
      possessionStats[side] = {
        npxg,
        count: list.length,
        adjusted,
        average: list.length ? total[side] / list.length : null,
        peak: total[side]
          ? (100 * Math.max(...list.map((b) => b.xg))) / total[side]
          : null,
      };
    }
  }
  const home = distribution(chances.home),
    away = distribution(chances.away);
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
    ...(possessionStats ? { possessionStats } : {}),
    actual: {
      score: `${actualHome}–${actualAway}`,
      probability: home[actualHome] * away[actualAway],
    },
    mode: { score: null, probability: 0 },
    likely: [],
    matrix: Array.from({ length: 6 }, () => Array(6).fill(0)),
  };
  home.forEach((p, h) =>
    away.forEach((q, a) => {
      const mass = p * q;
      const outcome = h > a ? "home" : h < a ? "away" : "draw";
      result[outcome] += mass;
      // Rank exact scores before grouping the tails into the matrix's 5+ cells.
      const likely = result.likely;
      if (mass > 0 && (likely.length < 5 || mass > likely[4].probability)) {
        likely.push({ score: `${h}–${a}`, probability: mass, outcome });
        likely.sort((a, b) => b.probability - a.probability);
        if (likely.length > 5) likely.pop();
      }
      result.matrix[Math.min(5, h)][Math.min(5, a)] += mass;
    }),
  );
  result.mode = { ...result.likely[0] };
  return result;
}

// Both feeds attack to the right, with y increasing upwards. Rotate the
// visitors into stadium coordinates and combine each 2x2 block once.
export function activityCell(x, y, side) {
  const col = Math.floor(x / 2);
  const row = Math.floor(y / 2);
  return side === "home" ? (5 - row) * 8 + col : row * 8 + 7 - col;
}

export function sharedActivity(heat) {
  const { grid, teams } = heat ?? {};
  if (grid?.frame !== "acting_ltr" || grid.length !== 16 || grid.width !== 12)
    return null;
  const cells = Array.from({ length: 48 }, () => ({ home: 0, away: 0 }));
  for (const side of ["home", "away"]) {
    const source = teams?.find((team) => team.side === side)?.cells;
    if (!source?.length) return null;
    for (const [x, y, n] of source) {
      if (
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        x >= 16 ||
        y < 0 ||
        y >= 12 ||
        !Number.isFinite(n) ||
        n < 0
      )
        return null;
      const idx = activityCell(x, y, side);
      cells[idx][side] += n;
    }
  }
  return cells;
}

// A situation is a partition of the chart, including its period and model.
// Leave a side blank when there is no corresponding attempt.
export function chanceOrigins({ timeline, rows }) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const groups = new Map();
  for (const { id, side, xg } of timeline.events) {
    const row = byId.get(id);
    const key = row.situationKey;
    if (!groups.has(key))
      groups.set(key, { key, label: row.situation, home: null, away: null });
    const group = groups.get(key);
    group[side] = (group[side] ?? 0) + xg;
  }
  return Array.from(groups.values()).sort(
    (a, b) =>
      Number(b.key === "RegularPlay") - Number(a.key === "RegularPlay") ||
      b.home + b.away - (a.home + a.away),
  );
}

// Validate coverage against the match before splitting it into halves. Some
// feeds have consistent match totals but allocate attempts to different halves.
export function comparableShots(review, windowed, totals) {
  if (!totals || review.match.coverage?.shots === false || review.loadingShots)
    return null;
  const total_shots = { home: 0, away: 0 };
  const ShotsOnTarget = { home: 0, away: 0 };
  let targetsKnown = true;
  for (const side of ["home", "away"]) {
    const counted = review.rows.filter((r) => r.side === side && !r.ownGoal);
    if (counted.length !== totals[side]) return null;
    for (const row of windowed.rows) {
      if (row.side !== side || row.ownGoal) continue;
      total_shots[side]++;
      if (row.onTarget == null) targetsKnown = false;
      else if (row.onTarget) ShotsOnTarget[side]++;
    }
  }
  return { total_shots, ShotsOnTarget: targetsKnown ? ShotsOnTarget : null };
}

// The event feed has no possession id. Compare shots sharing the same clock
// and club without inferring a single attack or multiplying their chances.
export function chanceMinute(windowed, shot) {
  if (!shot || shot.ownGoal || !Number.isFinite(shot.minute)) return null;
  const attempts = windowed.rows.filter(
    (r) => r.side === shot.side && !r.ownGoal,
  );
  const moment = attempts.filter((r) => sameClock(r, shot));
  const field = windowed.vega ? "shotXg" : "xg";
  if (
    moment.length < 2 ||
    !attempts.every(
      (row) => Number.isFinite(row[field]) && Number.isFinite(row.minute),
    )
  )
    return null;
  const total = windowed.timeline.total[shot.side];
  if (!(total > 0)) return null;
  const xg = moment.reduce((v, r) => v + r[field], 0);
  return { count: moment.length, xg, share: Math.round((100 * xg) / total) };
}

/** `total`: the totals on show beside it. */
export function creationComparison(replay, total = replay?.total) {
  if (!replay || !total) return null;
  const { counts } = replay;
  const gap = Math.round(total.home * 100) - Math.round(total.away * 100);
  const shots = counts.home - counts.away;
  if (!(shots * gap < 0)) return null;
  return {
    side: gap > 0 ? "home" : "away",
    gap: Math.abs(gap) / 100,
    fewer: Math.abs(shots),
  };
}
