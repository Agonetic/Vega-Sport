// The clubs' styles on one map, and what each style is worth. Failure modes:
// docs/FAILURE_MODES_TOOLS.md § 4.
const finite = Number.isFinite;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const dot = (a, b) => a.reduce((t, v, i) => t + v * b[i], 0);
const LEAST = 10,
  PENALTY = 2;

/** The direction that separates the rows the most, once those of `done` are set aside. */
function direction(rows, size, done) {
  const free = rows.map((row) =>
    done.reduce((r, axis) => {
      const k = dot(r, axis);
      return r.map((v, i) => v - k * axis[i]);
    }, row),
  );
  let axis = Array.from({ length: size }, (_, i) => 1 / (i + 1 + done.length));
  for (let step = 0; step < 300; step++) {
    const next = new Array(size).fill(0);
    for (const row of free) {
      const k = dot(row, axis);
      row.forEach((v, i) => (next[i] += k * v));
    }
    const length = Math.hypot(...next) || 1;
    axis = next.map((v) => v / length);
  }
  // The first measure that weighs in points up: the map never turns over.
  const most = Math.max(...axis.map(Math.abs)),
    top = axis.findIndex((v) => Math.abs(v) >= 0.6 * most);
  return axis[top] < 0 ? axis.map((v) => -v) : axis;
}

function solve(A, y) {
  const n = y.length,
    M = A.map((row, i) => [...row, y[i]]);
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) {
      const f = r === c ? 0 : M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * entries: [{ club: { id, league, values }, level }]; keys: the style axes. Returns { clubs: [{
 * club, level, style, x, y, due }], axes: [{ weights, share }], explained, near(id, count) }, or
 * null with too few clubs. `due`: the level that clubs of this style have, estimated without it;
 * `explained`: the share of the levels that styles account for, estimated the same way.
 */
export function atlas(entries, keys) {
  const known = entries.filter(({ club, level }) =>
    [level, ...keys.map((k) => club.values?.[k])].every(finite),
  );
  if (known.length < LEAST) return null;
  const leagues = new Map();
  for (const e of known) {
    const id = e.club.league?.id;
    leagues.set(id, [...(leagues.get(id) || []), e]);
  }
  const scale = new Map(
    [...leagues].map(([id, list]) => [
      id,
      keys.map((k) => {
        const v = list.map((e) => e.club.values[k]),
          m = mean(v);
        return [m, Math.sqrt(mean(v.map((x) => (x - m) ** 2))) || 1];
      }),
    ]),
  );
  const rows = known.map(({ club }) =>
    keys.map((k, i) => {
      const [m, sd] = scale.get(club.league?.id)[i];
      return (club.values[k] - m) / sd;
    }),
  );
  const axes = [];
  for (let i = 0; i < 2; i++) axes.push(direction(rows, keys.length, axes));
  const total = add(rows.map((r) => dot(r, r)));
  // The level of a style: a ridge regression, each club read from the others' (hat matrix).
  const design = rows.map((r) => [1, ...r]),
    n = keys.length + 1,
    A = Array.from({ length: n }, (_, i) =>
      Array.from(
        { length: n },
        (_, j) =>
          add(design.map((r) => r[i] * r[j])) + (i === j && i ? PENALTY : 0),
      ),
    ),
    levels = known.map((e) => e.level),
    fit = solve(
      A,
      Array.from({ length: n }, (_, i) =>
        add(design.map((r, k) => r[i] * levels[k])),
      ),
    );
  const clubs = known.map((e, k) => {
    const own = dot(design[k], solve(A, design[k])),
      gap = (e.level - dot(design[k], fit)) / (1 - own);
    return {
      ...e,
      style: Object.fromEntries(keys.map((key, i) => [key, rows[k][i]])),
      x: dot(rows[k], axes[0]),
      y: dot(rows[k], axes[1]),
      due: e.level - gap,
    };
  });
  const middle = mean(levels);
  return {
    clubs,
    axes: axes.map((axis) => ({
      weights: Object.fromEntries(keys.map((k, i) => [k, axis[i]])),
      share: add(rows.map((r) => dot(r, axis) ** 2)) / total,
    })),
    explained:
      1 -
      add(clubs.map((c) => (c.level - c.due) ** 2)) /
        add(levels.map((v) => (v - middle) ** 2)),
    near(id, count = 4) {
      const me = clubs.find((c) => c.club.id === id);
      if (!me) return [];
      return clubs
        .filter((c) => c !== me)
        .map((c) => ({
          ...c,
          far: Math.hypot(...keys.map((k) => c.style[k] - me.style[k])),
        }))
        .sort((a, b) => a.far - b.far)
        .slice(0, count);
    },
  };
}
function add(list) {
  return list.reduce((a, b) => a + b, 0);
}
