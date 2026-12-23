// A finished match played again on the sign-in screen (docs/COMPTES_SITE.md, section 13, V1 to V3).
// points[m]: the home, draw and away chances once minute m is played. Pure.
const finite = Number.isFinite;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

const goalsOf = (goals, side) => goals.filter((g) => g.side === side).length;
function playable(replay) {
  const { home, away, goals, points } = replay || {};
  if (
    !home?.id ||
    !away?.id ||
    !Array.isArray(goals) ||
    !(points?.length > 1) ||
    !points.every(
      (p) => p?.length === 3 && p.every((v) => finite(v) && v >= 0 && v <= 1),
    ) ||
    !goals.every((g) => g.minute > 0 && g.minute < points.length)
  )
    return false;
  const lead = Math.sign(goalsOf(goals, "home") - goalsOf(goals, "away"));
  return points.at(-1)[1 - lead] === 1;
}
export const cleanReplays = (body) =>
  Array.isArray(body?.replays) ? body.replays.filter(playable) : [];

/** The match at a minute: its score, both chances of winning, the goals already scored. */
export function sceneAt({ goals, points }, at) {
  const last = points.length - 1,
    minute = clamp(at, 0, last),
    from = Math.floor(minute),
    to = Math.min(last, from + 1);
  // A goal is a step: the minute before it does not lean towards it.
  const step = goals.some((g) => g.minute === to);
  const chance = (i) =>
    step
      ? points[from][i]
      : points[from][i] + (points[to][i] - points[from][i]) * (minute - from);
  const scored = goals.filter((g) => g.minute <= minute);
  return {
    minute,
    over: minute >= last,
    home: chance(0),
    away: chance(2),
    score: [goalsOf(scored, "home"), goalsOf(scored, "away")],
    goals: scored,
  };
}

/** Both sides' lines up to a minute, [[minute, chance]…], with one more point at each goal. */
export function tracks(replay, at) {
  const now = sceneAt(replay, at);
  const line = (i, end) => {
    const out = [];
    for (let m = 0; m <= Math.floor(now.minute); m++) {
      if (m && replay.goals.some((g) => g.minute === m))
        out.push([m, replay.points[m - 1][i]]);
      out.push([m, replay.points[m][i]]);
    }
    if (now.minute % 1) out.push([now.minute, end]);
    return out;
  };
  return { home: line(0, now.home), away: line(2, now.away) };
}
