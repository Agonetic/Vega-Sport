// Match measures are taken from the same appearance feed as the season strip.
const strips = {
  G: ["saves", "goalsConceded", "xgotFaced", "goalsPrevented"],
  D: ["interceptions", "duelsWon", "recoveries", "passesFinalThird"],
  M: ["passesFinalThird", "chancesCreated", "recoveries", "xa"],
  O: ["goals", "xg", "assists", "xa"],
};
export const stripFor = (group) => strips[group] || strips.O;

export function matchReference(rows, target, mode) {
  const earlier = rows
    .filter(
      (r) =>
        r.matchId !== target.matchId &&
        r.date &&
        r.date < target.date &&
        r.minutes > 0 &&
        typeof target.starter === "boolean" &&
        r.starter === target.starter &&
        (mode !== "position" ||
          (target.positionId != null && target.positionId === r.positionId)),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const sample = mode === "last" ? earlier.slice(0, 5) : earlier;
  const minutes = sample.reduce((s, r) => s + r.minutes, 0);
  return {
    count: sample.length,
    minutes,
    expected(key) {
      if (
        sample.length < 3 ||
        !(target.minutes > 0) ||
        !sample.every((r) => Number.isFinite(r[key]))
      )
        return null;
      return (
        (sample.reduce((s, r) => s + r[key], 0) * target.minutes) / minutes
      );
    },
  };
}

const norm = (n) =>
  (n || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f.]/g, "")
    .toLowerCase()
    .trim();
const alias = (n) => n[0] + "|" + n.split(" ").at(-1);
// Event identities have a side and a display name only. An initial can match
// a full forename only if there is a single unambiguous name in this side.
function playerEvents(actions, side, name) {
  if (!side || !name || !Array.isArray(actions)) return [];
  const own = actions.filter((a) => a.side === side && a.name);
  const candidates = [
    ...new Set(
      own
        .map((a) => norm(a.name))
        .filter((n) => alias(n) === alias(norm(name))),
    ),
  ];
  if (candidates.length !== 1) return [];
  const [n] = candidates;
  if (
    n !== norm(name) &&
    n.split(" ")[0].length !== 1 &&
    norm(name).split(" ")[0].length !== 1
  )
    return [];
  return own.filter((a) => norm(a.name) === n);
}

export function passOrigins(actions, side, name) {
  // Like the Match Centre, use attacking coordinates and keep incomplete passes.
  const cell = (v) => Math.min(2, Math.floor((v * 3) / 100));
  return playerEvents(actions, side, name)
    .filter(
      (a) =>
        a.kind === "pass" &&
        [a.x, a.y, a.ex, a.ey].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 100,
        ),
    )
    .map((a) => ({ ...a, zone: cell(a.x) + 3 * cell(100 - a.y) }));
}

export function followActions(actions, side, name, kind) {
  const out = [];
  for (const a of playerEvents(actions, side, name)) {
    if (
      a.kind !== kind ||
      !a.ok ||
      !Number.isSafeInteger(a.chain) ||
      actions[a.seq] !== a ||
      !Number.isFinite(a.at)
    )
      continue;
    const tail = [];
    for (let i = a.seq + 1; i < actions.length; i++) {
      const e = actions[i];
      if (
        e.chain !== a.chain ||
        e.period !== a.period ||
        e.restart ||
        e.seq !== i
      )
        break;
      if (e.side === side) tail.push(e);
      if (e.kind === "shot") break;
    }
    out.push({
      action: a,
      next: tail[0],
      tail,
      shot: tail.find((e) => e.kind === "shot"),
      box: tail.some((e) =>
        [[e.x, e.y], ...(e.complete ? [[e.ex, e.ey]] : [])].some(
          ([x, y]) =>
            x >= 100 * (1 - 16.5 / 105) &&
            Math.abs(y - 50) <= (100 * 20.16) / 68,
        ),
      ),
    });
  }
  return out;
}
