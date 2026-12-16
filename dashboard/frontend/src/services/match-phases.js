// Event windows are optional, local-only data. Neither a shared minute nor a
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

export function previewFile(rows) {
  if (process.env.NEXT_PUBLIC_MATCH_EVENT_PREVIEW !== "1" || !rows?.length)
    return null;
  if (
    typeof window === "undefined" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
  )
    return null;
  const ids = rows.map((r) => String(r.id));
  if (ids.some((id) => !/^\d+$/.test(id))) return null;
  return "/data/local-sequences/" + ids.sort()[0] + ".json";
}

export function matchPhases(pack, rows) {
  if (
    !Array.isArray(pack?.shots) ||
    !rows?.length ||
    pack.shots.length !== rows.length
  )
    return null;
  const known = new Map(rows.map((row) => [String(row.id), row]));
  if (known.size !== rows.length) return null;
  const seen = new Set(),
    finishes = [];
  let conflict = false;
  for (const window of pack.shots) {
    const row = known.get(window?.id),
      steps = window?.steps;
    if (
      !row ||
      row.ownGoal ||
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
  const defence =
    Array.isArray(pack.defence) &&
    pack.defence.every(
      (s) => valid(s) && ["tackle", "intercept", "recovery"].includes(s.kind),
    )
      ? pack.defence
      : [];
  const actions = pack.actions;
  const shots = actions?.filter?.((a) => a?.kind === "shot") ?? [];
  if (
    !Array.isArray(actions) ||
    !actions.length ||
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
    ) ||
    shots.length !== finishes.length ||
    shots.some(
      (a, i) =>
        a.id !== finishes[i].id ||
        a.side !== finishes[i].end.side ||
        a.at !== finishes[i].end.at ||
        a.period !== finishes[i].end.period ||
        a.goal !== finishes[i].end.goal ||
        a.chain !== finishes[i].end.chain,
    )
  )
    return { finishes, defence, conflict };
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
