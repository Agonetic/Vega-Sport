// Has a club really changed during the season, or is it chance? The method and what can go
// wrong: docs/FAILURE_MODES_CLUB_EVOLUTION.md.
import { generator } from "./analysis-models.js";

/** The fewest matches on each side of a split, and in a season worth reading. */
export const MIN_SIDE = 4;
const MIN_MATCHES = 10,
  MIN_CLUBS = 6,
  PENALTY = 3,
  RUNS = 4000;

/**
 * What became of such changes: five leagues, 2023/2024 to 2025/2026, 2,298 cases. `kept`: the
 * share of a change still there over the next eight matches, with its 95 % range. `up`, `down`:
 * the changes of at least 1 xG per match, before, after, then over those eight matches.
 * docs/audits/2026-12-24/preuves/evolution/README.md.
 */
export const HISTORY = {
  kept: [-0.014, -0.071, 0.042],
  up: { cases: 245, path: [-0.63, 0.6, -0.05], range: [-0.17, 0.09] },
  down: { cases: 203, path: [0.52, -0.75, -0.03], range: [-0.18, 0.14] },
};

const finite = Number.isFinite;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const spread = (list, m = mean(list)) =>
  Math.sqrt(list.reduce((t, v) => t + (v - m) ** 2, 0) / (list.length - 1));
const rated = (row) => finite(row.own?.xg) && finite(row.opp?.xg);

function solve(A, y) {
  const n = y.length,
    M = A.map((row, i) => [...row, y[i]]);
  for (let c = 0; c < n; c++) {
    let top = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[top][c])) top = r;
    [M[c], M[top]] = [M[top], M[c]];
    for (let r = 0; r < n; r++) {
      const f = r === c ? 0 : M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Each club's level against an average club of its league, in xG difference per match, and
 * the home advantage: a ridge regression on the league's matches. */
export function leagueLevels(clubs) {
  const index = new Map(clubs.map((club, i) => [club.id, i])),
    n = clubs.length,
    A = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0)),
    y = new Array(n + 1).fill(0);
  for (const club of clubs)
    for (const row of club.rows) {
      const away = index.get(row.opponent?.id);
      if (row.side !== "home" || away === undefined || !rated(row)) continue;
      const terms = [
        [index.get(club.id), 1],
        [away, -1],
        [n, 1],
      ];
      for (const [i, u] of terms) {
        y[i] += u * (row.own.xg - row.opp.xg);
        for (const [j, v] of terms) A[i][j] += u * v;
      }
    }
  for (let i = 0; i < n; i++) A[i][i] += PENALTY;
  A[n][n] ||= 1;
  const found = solve(A, y),
    centre = mean(found.slice(0, n));
  return {
    home: found[n],
    level: new Map(clubs.map((club, i) => [club.id, found[i] - centre])),
  };
}

const sources = (stats) => {
  const penalty = finite(stats.npxg) ? stats.xg - stats.npxg : 0,
    set = stats.xgSet || 0;
  return [stats.xg - penalty - set, set, penalty];
};

function rate(row, { level, home }) {
  const venue = row.side === "home",
    [open, set, penalty] = sources(row.own),
    [openAgainst, setAgainst, penaltyAgainst] = sources(row.opp),
    context = (venue ? -home : home) + (level.get(row.opponent.id) || 0);
  return {
    ...row,
    id: row.match.id,
    date: row.match.date,
    coach: row.match[row.side]?.coach || "",
    home: venue,
    xgf: row.own.xg,
    xga: row.opp.xg,
    level: row.own.xg - row.opp.xg + context,
    parts: {
      attOpen: open,
      attSet: set,
      defOpen: -openAgainst,
      defSet: -setAgainst,
      penalties: penalty - penaltyAgainst,
      context,
    },
  };
}

/** How sharp each split of a series is, from MIN_SIDE matches on. */
function sharpness(values) {
  const n = values.length,
    total = values.reduce((a, b) => a + b, 0),
    sd = spread(values, total / n) || 1,
    out = [];
  let left = 0;
  for (let k = 1; k <= n - MIN_SIDE; k++) {
    left += values[k - 1];
    if (k >= MIN_SIDE)
      out.push(
        ((total - left) / (n - k) - left / k) /
          Math.sqrt(1 / k + 1 / (n - k)) /
          sd,
      );
  }
  return out;
}
const highest = (list) => list.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

/**
 * The sharpest split of a series, and how often the same values in another order hold one as
 * sharp. `best`: the matches before it; `chance(k)`: for the split after k matches; `draws`: the
 * sharpest split of each shuffle, in order; `at(k)`: this split's own; `needs(k)`: the gap this
 * split would need to fall under 5 %.
 */
export function splitTest(values, { runs = RUNS, seed = 11 } = {}) {
  const own = sharpness(values).map(Math.abs),
    random = generator(seed),
    order = [...values],
    draws = new Float64Array(runs);
  for (let i = 0; i < runs; i++) {
    shuffle(order, random);
    draws[i] = highest(sharpness(order));
  }
  draws.sort();
  const at = (k) => own[k - MIN_SIDE];
  return {
    best: own.indexOf(Math.max(...own)) + MIN_SIDE,
    draws,
    at,
    needs: (k) =>
      draws[Math.floor(runs * 0.95)] *
      spread(values) *
      Math.sqrt(1 / k + 1 / (values.length - k)),
    clamp: (k) => Math.max(MIN_SIDE, Math.min(values.length - MIN_SIDE, k)),
    chance(k) {
      const from = at(k) - 1e-9;
      let low = 0,
        high = runs;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (draws[middle] < from) low = middle + 1;
        else high = middle;
      }
      return (runs - low + 1) / (runs + 1);
    },
  };
}

const plain = (name) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Who was on the bench, spell by spell. The feed writes one name with and without accents. */
export function coachSpells(rows) {
  const spells = [];
  rows.forEach(({ coach }, i) => {
    const last = spells.at(-1);
    if (last && (!coach || plain(last.name) === plain(coach))) {
      last.to = i;
      if (/[^\x20-\x7e]/.test(coach)) last.name = coach;
    } else spells.push({ name: coach, from: i, to: i });
  });
  return spells;
}

/** The coach in post when he came during the season, or null: one back from a ban is not new. */
export function newCoach(spells) {
  const now = spells.at(-1);
  return spells.length > 1 &&
    now.name &&
    spells.slice(0, -1).every((s) => plain(s.name) !== plain(now.name))
    ? now
    : null;
}

/** A club's league season, match by match, and its test. Null when it cannot be judged. */
export function clubEvolution(clubs, id, levels) {
  const club = clubs?.find((c) => c.id === id);
  if (!club || clubs.length < MIN_CLUBS) return null;
  const read = club.rows.filter(rated);
  if (read.length < MIN_MATCHES) return null;
  const known = levels || leagueLevels(clubs),
    rows = read.map((row) => rate(row, known)),
    test = splitTest(rows.map((m) => m.level)),
    spells = coachSpells(rows),
    coach = newCoach(spells);
  return {
    rows,
    test,
    spells,
    coach: coach && {
      ...coach,
      usable: test.clamp(coach.from) === coach.from,
    },
  };
}

/** The level before and after a split, their standard errors and the points per match. */
export function sides(rows, k) {
  const parts = [rows.slice(0, k), rows.slice(k)],
    [before, after] = parts.map((list) => mean(list.map((m) => m.level)));
  const noise = Math.sqrt(
    rows.reduce((t, m, i) => t + (m.level - (i < k ? before : after)) ** 2, 0) /
      (rows.length - 2),
  );
  return {
    before,
    after,
    mean: mean(rows.map((m) => m.level)),
    errors: parts.map((list) => noise / Math.sqrt(list.length)),
    points: parts.map((list) => mean(list.map((m) => m.points))),
  };
}

/** Where the gap comes from: the parts add up to it. */
export const gapParts = (rows, k) =>
  Object.fromEntries(
    Object.keys(rows[0].parts).map((key) => {
      const of = (list) => mean(list.map((m) => m.parts[key]));
      return [key, of(rows.slice(k)) - of(rows.slice(0, k))];
    }),
  );

/**
 * What moved in the play, the sharpest first. `metrics`: the club page's own indicators, by key.
 * `clear`: past the gap that the largest of them all reaches by chance one time in twenty.
 */
export function moved(rows, k, metrics, { runs = 1000, seed = 5 } = {}) {
  const n = rows.length,
    error = Math.sqrt(1 / k + 1 / (n - k));
  const list = Object.entries(metrics).flatMap(([key, metric]) => {
    const values = rows.map((row) => metric.get([row])),
      known = values.filter(finite),
      before = metric.get(rows.slice(0, k)),
      after = metric.get(rows.slice(k));
    if (known.length < 0.75 * n || !finite(before) || !finite(after)) return [];
    const m = mean(known),
      sd = spread(known, m) || 1;
    return [
      {
        key,
        before,
        after,
        scores: values.map((v) => (finite(v) ? (v - m) / sd : 0)),
      },
    ];
  });
  const gap = (scores, order) => {
    let left = 0,
      right = 0;
    for (let i = 0; i < n; i++)
      if (i < k) left += scores[order[i]];
      else right += scores[order[i]];
    return (right / (n - k) - left / k) / error;
  };
  const order = rows.map((_, i) => i),
    own = list.map(({ scores }) => gap(scores, order)),
    random = generator(seed),
    draws = [];
  for (let i = 0; i < runs; i++) {
    shuffle(order, random);
    draws.push(highest(list.map(({ scores }) => gap(scores, order))));
  }
  const need = draws.sort((a, b) => a - b)[Math.floor(runs * 0.95)] || Infinity;
  return {
    need,
    list: list
      .map(({ scores, ...rest }, i) => ({
        ...rest,
        z: own[i],
        clear: Math.abs(own[i]) >= need,
      }))
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z)),
  };
}

/** Each player's share of the minutes before and after, the largest rise first. */
export function presence(rows, k, appearances, club) {
  const at = new Map(rows.map((m, i) => [m.id, i])),
    players = new Map();
  for (const a of appearances || []) {
    const i = at.get(a.matchId);
    if (i === undefined || (club && a.teamId && a.teamId !== club)) continue;
    if (!players.has(a.playerId))
      players.set(a.playerId, {
        id: a.playerId,
        name: a.name,
        imageUrl: a.imageUrl,
        minutes: [0, 0],
      });
    players.get(a.playerId).minutes[i < k ? 0 : 1] += Math.min(
      90,
      Math.max(0, a.minutes || 0),
    );
  }
  return [...players.values()]
    .map(({ minutes, ...player }) => {
      const before = minutes[0] / k / 90,
        after = minutes[1] / (rows.length - k) / 90;
      return { ...player, before, after, change: after - before };
    })
    .filter((p) => p.before + p.after > 0)
    .sort((a, b) => b.change - a.change);
}

/** A scenario's places set on the published ones: they move as the replays do. */
export function onPublished(scenario, base, published) {
  const moved = scenario.map((p, i) =>
      base[i] > 0.0005 ? (p * published[i]) / base[i] : p,
    ),
    total = moved.reduce((a, b) => a + b, 0) || 1;
  return moved.map((p) => p / total);
}
