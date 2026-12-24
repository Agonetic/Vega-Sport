// Event windows are optional. Neither a shared minute nor a
// common player name can establish that two sources describe the same shot.
const periods = {
  FirstHalf: 1,
  SecondHalf: 2,
  ExtraFirstHalf: 3,
  ExtraSecondHalf: 4,
};
const finite = Number.isFinite;
const coordinate = (n) => finite(n) && n >= 0 && n <= 100;
const actions = new Set([
  "pass",
  "offside",
  "dribble",
  "recovery",
  "tackle",
  "intercept",
  "save",
  "claim",
  "clearance",
  "loss",
  "corner",
  "shot",
]);
function valid(step) {
  return (
    step &&
    actions.has(step.kind) &&
    ["home", "away"].includes(step.side) &&
    coordinate(step.x) &&
    coordinate(step.y) &&
    Number.isInteger(step.period) &&
    step.period >= 1 &&
    step.period <= 4 &&
    Number.isInteger(step.at) &&
    step.at >= 0 &&
    typeof step.name === "string" &&
    ((step.ex == null && step.ey == null) ||
      (coordinate(step.ex) && coordinate(step.ey)))
  );
}

// Build windows only after validating the timeline. A rebound shares the start
// of its chain, but the first shot must never include a later action.
export function matchPhases(pack, rows) {
  const actions = pack?.actions;
  if (
    !rows?.length ||
    !Array.isArray(actions) ||
    !actions.every(
      (a, i) =>
        valid(a) &&
        a.seq === i &&
        Number.isSafeInteger(a.chain) &&
        (!i ||
          (a.chain >= actions[i - 1].chain &&
            (a.period > actions[i - 1].period ||
              (a.period === actions[i - 1].period &&
                a.at >= actions[i - 1].at)))),
    )
  )
    return null;
  let start = 0;
  const windows = [],
    defence = [];
  for (const step of actions) {
    if (step.chain !== actions[start].chain) start = step.seq;
    if (step.kind === "shot")
      windows.push({ id: step.id, steps: actions.slice(start, step.seq + 1) });
    if (step.ok && ["tackle", "intercept", "recovery"].includes(step.kind))
      defence.push(step);
  }
  if (windows.length !== rows.length) return null;
  const known = new Map(rows.map((row) => [String(row.id), row]));
  if (known.size !== rows.length) return null;
  const seen = new Set(),
    finishes = [];
  let conflict = false;
  for (const window of windows) {
    const row = known.get(window?.id),
      steps = window?.steps;
    if (
      !row ||
      (row.ownGoal && (!row.goal || !row.score)) ||
      seen.has(window.id) ||
      !Array.isArray(steps) ||
      !steps.length
    )
      return null;
    const end = steps.at(-1);
    if (
      !valid(end) ||
      end.kind !== "shot" ||
      end.id !== window.id ||
      row.side !== end.side ||
      !!row.goal !== end.goal
    )
      return null;
    const differentHalf =
      !!periods[row.period] && periods[row.period] !== end.period;
    if (differentHalf) conflict = true;
    const events = [];
    for (const step of steps) {
      if (!valid(step) || step.period !== end.period) return null;
      const previous = events.at(-1);
      if (previous && (step.at < previous.at || step.at - previous.at > 15))
        return null;
      const shot = step.kind === "shot" ? known.get(step.id) : null;
      if (
        step.kind === "shot" &&
        (!shot || shot.side !== step.side || !!shot.goal !== step.goal)
      )
        return null;
      events.push({ ...step, shot });
    }
    finishes.push({ id: window.id, row, steps: events, end, differentHalf });
    seen.add(window.id);
  }
  const surface =
    Array.isArray(pack.surface) &&
    pack.surface.length === 96 &&
    pack.surface.every((v) => finite(v) && v >= 0 && v <= 1)
      ? pack.surface
      : null;
  return {
    finishes,
    defence,
    conflict,
    actions,
    surface,
    prior: pack.prior,
    markers: Array.isArray(pack.markers) ? pack.markers : [],
  };
}
