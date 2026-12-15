import { homeShotReview, onPitch, xgTimeline } from "./home-insights.js";
import { shotPeriod, shotPeriods, SHOOTOUT } from "./match-shots.js";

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
      ownGoal: !!shot.isOwnGoal,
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
    periods: shotPeriods(attempts),
    sources,
  };
}

export function shotWindow(review, period) {
  const rows = review.rows.filter(
    (row) => period === "all" || row.period === period,
  );
  const attempts = rows.map((row) => review.sources.get(row.id));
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
  return { rows, timeline, start, end };
}
