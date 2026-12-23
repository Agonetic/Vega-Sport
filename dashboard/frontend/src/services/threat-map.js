// Where a match's danger was made, by whom and when, from the actions match-lens.js reads.
// Threat: how much a pass raises the chance of scoring soon. Failure modes:
// tests/analysis-pages.test.mjs.
const setPiece = (e) => e.kind === "corner" || Boolean(e.restart);
const round = (n, parts) => Math.min(parts - 1, Math.max(0, Math.floor(n)));

/** One side's completed passes (`side` null: both), open play alone unless `setPieces`. */
export const threatMoves = (actions, side, { setPieces = false } = {}) =>
  actions.filter(
    (e) =>
      e.moved &&
      Number.isFinite(e.xt) &&
      (!side || e.side === side) &&
      (setPieces || !setPiece(e)),
  );
export const threatTotal = (moves) => moves.reduce((t, e) => t + e.xt, 0);

/** The match cut into windows of `width` minutes: [{from, to, home, away}]. */
export function threatBins(lens, { width = 3, setPieces = false } = {}) {
  const count = Math.ceil(lens.length / width);
  const bins = Array.from({ length: count }, (_, i) => ({
    from: i * width,
    to: Math.min(lens.length, (i + 1) * width),
    home: 0,
    away: 0,
  }));
  for (const e of threatMoves(lens.actions, null, { setPieces }))
    bins[round(e.minute / width, count)][e.side] += e.xt;
  return bins;
}

/** Each player's threat created and received, the most involved first. */
export function threatLedger(moves) {
  const rows = new Map();
  const at = (name) => {
    if (!rows.has(name))
      rows.set(name, { name, creates: 0, receives: 0, passes: 0 });
    return rows.get(name);
  };
  for (const e of moves) {
    if (e.name) {
      const row = at(e.name);
      row.creates += e.xt;
      row.passes++;
    }
    if (e.to) at(e.to).receives += e.xt;
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.creates + b.receives - a.creates - a.receives ||
      a.name.localeCompare(b.name),
  );
}

/** Who finds whom: [{from, to, passes, threat}], the most dangerous first. */
export function threatLinks(moves) {
  const links = new Map();
  for (const e of moves) {
    if (!e.name || !e.to) continue;
    const key = e.name + "|" + e.to;
    const link = links.get(key) ?? {
      from: e.name,
      to: e.to,
      passes: 0,
      threat: 0,
    };
    link.passes++;
    link.threat += e.xt;
    links.set(key, link);
  }
  return [...links.values()].sort((a, b) => b.threat - a.threat);
}

/** Passes that start and end in the same areas, drawn as one path: the 26 heaviest. */
export function threatRoutes(moves, limit = 26) {
  const routes = new Map();
  for (const e of moves) {
    if (e.xt <= 0.002) continue;
    const key = [
      round(e.x * 0.07, 7),
      round(e.y * 0.05, 5),
      round(e.ex * 0.07, 7),
      round(e.ey * 0.05, 5),
    ].join();
    const r = routes.get(key) ?? {
      key,
      passes: 0,
      threat: 0,
      x: 0,
      y: 0,
      ex: 0,
      ey: 0,
    };
    r.passes++;
    r.threat += e.xt;
    for (const axis of ["x", "y", "ex", "ey"]) r[axis] += e[axis];
    routes.set(key, r);
  }
  return [...routes.values()]
    .map((r) => ({
      ...r,
      x: r.x / r.passes,
      y: r.y / r.passes,
      ex: r.ex / r.passes,
      ey: r.ey / r.passes,
    }))
    .sort((a, b) => b.threat - a.threat)
    .slice(0, limit);
}

/** Threat by the area where the pass arrives: `rows` × `columns` cells, attack to the right. */
export function threatZones(moves, columns = 12, rows = 8) {
  const cells = Array(columns * rows).fill(0);
  for (const e of moves)
    cells[
      round(((100 - e.ey) / 100) * rows, rows) * columns +
        round((e.ex / 100) * columns, columns)
    ] += e.xt;
  return cells;
}
