// The calculations of the « Analyse » views: what a season's chances were worth, what the
// forecast is made of, and what one result changes. They read published data only and run in
// the browser. Failure modes: tests/analysis-models.test.mjs.
import { ELO_HOME, rates, scoreGrid } from "../../../shared/inplay.js";

const finite = Number.isFinite;
const share = (p) => finite(p) && p >= 0 && p <= 1;
const add = (list, value = (x) => x) =>
  list.reduce((total, item) => total + value(item), 0);

/** P(points = k) over matches of known chances, or null when one of them has none. */
export function replayPoints(matches) {
  let spread = [1];
  for (const { win, draw, loss } of matches) {
    if (![win, draw, loss].every(share)) return null;
    const next = Array(spread.length + 3).fill(0);
    spread.forEach((p, k) => {
      next[k + 3] += p * win;
      next[k + 1] += p * draw;
      next[k] += p * loss;
    });
    spread = next;
  }
  return spread;
}

/** The chance of reaching `value`, itself included. */
export const atLeast = (spread, value) => add(spread.slice(Math.max(0, value)));

/** P(goals = k) from each shot's chance of going in. */
export function goalsDistribution(shots) {
  let spread = [1];
  for (const p of shots) {
    if (!share(p)) return null;
    const next = Array(spread.length + 1).fill(0);
    spread.forEach((q, k) => {
      next[k] += q * (1 - p);
      next[k + 1] += q * p;
    });
    spread = next;
  }
  return spread;
}

/** The least-squares line through [{x, y}] and the standard error of its slope. */
export function trend(points) {
  const list = points.filter((p) => finite(p.x) && finite(p.y)),
    n = list.length;
  if (n < 3) return null;
  const mx = add(list, (p) => p.x) / n,
    my = add(list, (p) => p.y) / n,
    spread = add(list, (p) => (p.x - mx) ** 2);
  if (!(spread > 0)) return null;
  const slope = add(list, (p) => (p.x - mx) * (p.y - my)) / spread,
    intercept = my - slope * mx,
    left = add(list, (p) => (p.y - intercept - slope * p.x) ** 2);
  return { slope, intercept, error: Math.sqrt(left / (n - 2) / spread), n };
}

/** Below this many fixtures the constants are not read. */
const MIN_FIXTURES = 20;
/**
 * The forecast's constants, which the API does not publish, read back from the goals it
 * publishes for a league's coming fixtures: log(goals) against the Elo gap. An estimate that
 * follows each new fit of the model. `elos`: Map(team id → Elo).
 */
export function fitRates(matches, elos) {
  const home = [],
    away = [];
  for (const m of matches || []) {
    const h = elos?.get(m.home?.id),
      a = elos?.get(m.away?.id);
    if (!finite(h) || !finite(a)) continue;
    if (!(m.rates?.home > 0) || !(m.rates?.away > 0)) continue;
    const x = (h + ELO_HOME - a) / 400;
    home.push({ x, y: Math.log(m.rates.home) });
    away.push({ x, y: Math.log(m.rates.away) });
  }
  if (home.length < MIN_FIXTURES) return null;
  const h = trend(home),
    a = trend(away);
  if (!h || !a || !(h.slope > 0) || !(a.slope < 0)) return null;
  return {
    home_base: h.intercept,
    home_slope: h.slope,
    away_base: a.intercept,
    away_slope: -a.slope,
    matches: home.length,
  };
}

/** The forecast's low-score correction, as /api/forecasts/live serves it. */
export const RHO = -0.03;

/** Both sides' goals once the home side is worth `elo` points more. */
export const shiftRates = ([home, away], elo, model) => [
  home * Math.exp((model.home_slope * elo) / 400),
  away * Math.exp((-model.away_slope * elo) / 400),
];

/** The three chances from both sides' expected goals. */
export function outcomeOf([home, away], rho = 0) {
  const out = { home: 0, draw: 0, away: 0 };
  scoreGrid(home, away, rho, 10).forEach((row, i) =>
    row.forEach((p, j) => {
      out[i > j ? "home" : i === j ? "draw" : "away"] += p;
    }),
  );
  return out;
}

const SIDES = ["home", "draw", "away"];
/**
 * What builds a forecast, one cause at a time: two equal teams on neutral ground, then the
 * gap in level, the venue, the recent form, and what the published forecast adds beyond them.
 */
export function forecastSteps({ model, rho = 0, elo, form, published }) {
  if (!model || !finite(elo?.home) || !finite(elo?.away)) return null;
  if (!SIDES.every((side) => finite(published?.[side]))) return null;
  const at = (home, away, neutral) =>
    outcomeOf(rates(model, home, away, neutral), rho);
  const stages = [
    ["even", at(0, 0, true)],
    ["level", at(elo.home, elo.away, true)],
    ["venue", at(elo.home, elo.away, false)],
  ];
  if (finite(form?.home) || finite(form?.away))
    stages.push([
      "form",
      at(elo.home + (form.home || 0), elo.away + (form.away || 0), false),
    ]);
  stages.push(["rest", published]);
  return stages.map(([key, now], i) => ({
    key,
    ...Object.fromEntries(SIDES.map((side) => [side, now[side]])),
    gain: Object.fromEntries(
      SIDES.map((side) => [side, i ? now[side] - stages[i - 1][1][side] : 0]),
    ),
  }));
}

/** A small seeded generator: the same page gives the same figures. */
export function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The replays below draw some two million numbers a league: they read the same draws as
// `generator`, by blocks (its state is a counter), and meet Math.exp only when it can decide.
const BLOCK = 2048,
  STRIDE = 0x6d2b79f5;
class Draws {
  list = new Float64Array(BLOCK);
  at = 0;
  constructor(seed) {
    this.state = (seed + STRIDE) | 0;
    this.fill();
  }
  fill() {
    const { list, state } = this;
    for (let i = 0; i < BLOCK; i++) {
      const s = (state + Math.imul(i, STRIDE)) | 0,
        t = Math.imul(s ^ (s >>> 15), 1 | s),
        u = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      list[i] = ((u ^ (u >>> 14)) >>> 0) / 4294967296;
    }
  }
  /** Moves the list on so that its draw `at` comes first. */
  from(at) {
    this.state = (this.state + Math.imul(at, STRIDE)) | 0;
    this.fill();
    return (this.at = 0);
  }
}

/** A club's level still unknown at the start of a season, in Elo points. With it the replays
 * stay within 2.5 points of the published title odds (five leagues, 22 December 2026); the
 * pages move them onto the published ones (anchored). */
const LEVEL_SPREAD = 90;
/** Goals per 400 Elo points, in the logarithm: the slope over all leagues. One league's own
 * slope (fitRates) moves too much with its clubs to spread a season. */
const LEVEL_SLOPE = 0.655;
const RUNS = 4000;

/** What a club still plays for: {key, share, reaches(place)}, the most open goal of the league. */
export function stakeOf(places, zones = []) {
  if (!places?.length) return null;
  const goals = [];
  if (zones.includes("ko"))
    goals.push(
      ["direct", (place) => zones[place] === "ko"],
      ["playoff", (place) => Boolean(zones[place])],
    );
  else
    goals.push(
      ["title", (place) => place === 0],
      zones.includes("promotion")
        ? ["promotion", (place) => zones[place] === "promotion"]
        : ["top4", (place) => place < 4],
    );
  if (zones.includes("relegation"))
    goals.push(["survival", (place) => zones[place] !== "relegation"]);
  const open = goals
    .map(([key, reaches]) => {
      const share = add(places.filter((_, place) => reaches(place)));
      return { key, reaches, share, open: share * (1 - share) };
    })
    .sort((a, b) => b.open - a.open)[0];
  return open.open > 0.0099
    ? { key: open.key, share: open.share, reaches: open.reaches }
    : null;
}

const LEAGUE_PHASE_ROUND = /^(?:league stage - round )?[0-9]+$/i,
  LEAGUE_PHASE_MATCHES = 8;

/** A European season's league phase: no qualifying round, no knock-out tie. A coming match has
 * no round name yet: each club's first eight count. */
export function leaguePhaseMatches(matches) {
  const played = new Map();
  return [...matches]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .filter((m) => {
      if (
        m.round &&
        (m.round.playoff || !LEAGUE_PHASE_ROUND.test(m.round.name))
      )
        return false;
      const sides = [m.home.id, m.away.id];
      if (sides.some((id) => played.get(id) >= LEAGUE_PHASE_MATCHES))
        return false;
      for (const id of sides) played.set(id, (played.get(id) || 0) + 1);
      return true;
    });
}

/** The table today and the matches to come with their published goal rates, or null when one of
 * them has none. */
function seasonStart(matches, official = []) {
  const index = new Map(),
    points = [],
    margin = [],
    scored = [],
    played = [],
    left = [];
  const at = (team) => {
    if (!index.has(team.id)) {
      index.set(team.id, points.length);
      for (const list of [points, margin, scored, played, left]) list.push(0);
    }
    return index.get(team.id);
  };
  const coming = [];
  for (const m of matches) {
    if (!m.home?.id || !m.away?.id) return null;
    const h = at(m.home),
      a = at(m.away);
    if (m.status === "finished") {
      const gh = m.home.score,
        ga = m.away.score;
      if (!finite(gh) || !finite(ga)) continue;
      points[h] += gh > ga ? 3 : gh === ga ? 1 : 0;
      points[a] += ga > gh ? 3 : gh === ga ? 1 : 0;
      margin[h] += gh - ga;
      margin[a] += ga - gh;
      scored[h] += gh;
      scored[a] += ga;
      played[h]++;
      played[a]++;
      continue;
    }
    if (["canceled", "abandoned"].includes(m.status)) continue;
    if (!(m.rates?.home > 0) || !(m.rates?.away > 0)) return null;
    left[h]++;
    left[a]++;
    coming.push({ match: m, h, a, home: m.rates.home, away: m.rates.away });
  }
  // The official table knows the points a commission took away.
  for (const row of official)
    if (index.has(row.id) && finite(row.points))
      points[index.get(row.id)] = row.points;
  return { index, points, margin, scored, played, left, coming };
}

/** exp(-x) at every sixteenth up to 16. Between two of them, exp(-x) is under their straight
 * line by less than 0.05 %. */
const FINE = 16,
  CURVE = Float64Array.from({ length: 16 * FINE + 1 }, (_, i) =>
    Math.exp(-i / FINE),
  );
/** A side's place in the table in one number: its points, then its margin, then its goals. */
const POINT = 2 ** 24,
  MARGIN = 2 ** 12;
const worth = (own, other) =>
  (own > other ? 3 : own === other ? 1 : 0) * POINT +
  (own - other) * MARGIN +
  own;
const WORTH = Float64Array.from({ length: 256 }, (_, i) =>
  worth(i >> 4, i & 15),
);

/** One goal of difference, the closest result of each kind: [home side, away side]. */
const RESULTS = [
  [worth(1, 0), worth(0, 1)],
  [worth(1, 1), worth(1, 1)],
  [worth(0, 1), worth(1, 0)],
];
/** Replays between two moments a calculation can be left: under a millisecond on a computer. */
const STEP = 16;

/** What the replays of a season read and write. After each one (replay): `goals`, of each match
 * its home side's then its away side's, and each club's `rank` (the higher the better) and `tie`.
 * `drawMatches` fills the goals; a club's level takes the draws from `first` on, among three. */
function seasonReplay(
  { points, margin, scored, played, left, coming },
  { seed, first, drawMatches },
) {
  const n = points.length,
    sides = 2 * coming.length;
  return {
    first,
    drawMatches,
    draws: new Draws(seed),
    table: Float64Array.from(
      points,
      (value, i) => value * POINT + margin[i] * MARGIN + scored[i],
    ),
    unsure: Float64Array.from(left, (rest, i) =>
      Math.sqrt(rest / Math.max(1, rest + played[i])),
    ),
    club: Int32Array.from(coming.flatMap(({ h, a }) => [h, a])),
    rate: Float64Array.from(coming.flatMap(({ home, away }) => [home, away])),
    level: new Float64Array(n),
    lift: new Float64Array(n),
    drop: new Float64Array(n),
    rank: new Float64Array(n),
    tie: new Float64Array(n),
    goals: new Int32Array(sides),
  };
}

/** Each club's level (normal law) and its `tie`, for one replay. */
function drawLevels({ first, draws, unsure, level, lift, drop, tie }) {
  const { list } = draws;
  let { at } = draws;
  for (let i = 0; i < level.length; i++) {
    if (at > BLOCK - 3) at = draws.from(at);
    level[i] =
      Math.sqrt(-2 * Math.log(1 - list[at + first])) *
      Math.cos(2 * Math.PI * list[at + first + 1]) *
      LEVEL_SPREAD *
      unsure[i] *
      (LEVEL_SLOPE / 400);
    tie[i] = list[at + ((first + 2) % 3)];
    at += 3;
    lift[i] = Math.exp(level[i]);
    drop[i] = 1 / lift[i];
  }
  draws.at = at;
}

/** Poisson goals: how many draws, multiplied together, stay above exp(-rate). */
function drawGoals(draws, rate) {
  const floor = Math.exp(-rate);
  for (let k = 0, p = 1; ; k++) {
    if (draws.at === BLOCK) draws.from(BLOCK);
    p *= draws.list[draws.at++];
    if (!(p > floor)) return k;
  }
}

/** The same for every side, the first four draws at once (a loop would guess its end wrong most
 * of the time) and exp(-rate) between two bounds. A draw between them is left to drawGoals. */
function drawByProducts({ draws, club, rate, level, lift, drop, goals }) {
  const { list } = draws,
    sides = club.length;
  let { at } = draws;
  for (let m = 0; m < sides; m++) {
    const me = club[m],
      it = club[m ^ 1],
      x = rate[m] * FINE * lift[me] * drop[it],
      i = x | 0;
    if (at > BLOCK - 4) at = draws.from(at);
    if (x < 16 * FINE) {
      const line = CURVE[i] - (x - i) * (CURVE[i] - CURVE[i + 1]),
        above = line * (1 + 1e-9),
        below = line * (1 - 5e-4),
        a = list[at],
        b = a * list[at + 1],
        c = b * list[at + 2],
        d = c * list[at + 3],
        k = +(a > above) + +(b > above) + +(c > above) + +(d > above);
      if (
        k < 4 &&
        k === +(a > below) + +(b > below) + +(c > below) + +(d > below)
      ) {
        goals[m] = k;
        at += k + 1;
        continue;
      }
    }
    draws.at = at;
    goals[m] = drawGoals(draws, rate[m] * Math.exp(level[me] - level[it]));
    at = draws.at;
  }
  draws.at = at;
}

function countPoints({ club, goals, rank }) {
  for (let m = 0; m < club.length; m += 2) {
    const h = goals[m],
      a = goals[m + 1],
      small = (h | a) < 16;
    rank[club[m]] += small ? WORTH[(h << 4) | a] : worth(h, a);
    rank[club[m + 1]] += small ? WORTH[(a << 4) | h] : worth(a, h);
  }
}

function replay(season) {
  season.rank.set(season.table);
  drawLevels(season);
  season.drawMatches(season);
  countPoints(season);
}

/** A club's place in the table just replayed: 0 is first. */
function placeOf(at, rank, tie) {
  const mine = rank[at];
  let above = 0,
    equal = 0;
  for (let i = 0; i < rank.length; i++) {
    above += +(rank[i] > mine);
    equal += +(rank[i] === mine);
  }
  if (equal > 1)
    for (let i = 0; i < rank.length; i++)
      if (rank[i] === mine && tie[i] > tie[at]) above++;
  return above;
}

/** Gives a match its three results in turn and counts those that take each club where it wants. */
function forceResults({ goals, rank, tie }, { h, a, order, clubs }) {
  const home = rank[h],
    away = rank[a],
    without = home - worth(goals[2 * order], goals[2 * order + 1]),
    withoutAway = away - worth(goals[2 * order + 1], goals[2 * order]);
  for (let r = 0; r < 3; r++) {
    rank[h] = without + RESULTS[r][0];
    rank[a] = withoutAway + RESULTS[r][1];
    for (const { at, reached, hits } of clubs)
      hits[r] += reached[placeOf(at, rank, tie)];
  }
  rank[h] = home;
  rank[a] = away;
}

/**
 * What coming matches change in the final table. The rest of the season is played `runs`
 * times; each time every target is given its three results in turn, everything else kept, so
 * the differences come from that match alone. `reaches(place, club)`: the place counts (0 is
 * first). `clubs`: the two sides of each target unless given.
 * Returns Map(match → Map(club → {now, win, draw, loss})), the results read from the club's
 * side (from the home side's for a club that does not play), or null when the season cannot
 * be replayed. In steps: whoever runs them may let the page answer between two (inSlices).
 */
export function* leagueStakesSteps(
  matches,
  { targets, clubs, reaches, official = [], runs = RUNS, seed = 17 },
) {
  const wanted = new Set(targets);
  const start = seasonStart(matches, official);
  if (!start) return null;
  const { index, points, coming } = start;
  const asked = coming
    .map((game, order) => ({ ...game, order }))
    .filter((game) => wanted.has(game.match.id))
    .map((game) => ({
      ...game,
      clubs: (clubs || [game.match.home.id, game.match.away.id])
        .filter((id) => index.has(id))
        .map((id) => ({
          id,
          at: index.get(id),
          reached: Uint8Array.from(points, (_, place) => +reaches(place, id)),
          hits: [0, 0, 0],
        })),
    }))
    .filter((game) => game.clubs.length);
  if (!asked.length) return null;
  const season = seasonReplay(start, {
    seed,
    first: 0,
    drawMatches: drawByProducts,
  });
  for (let run = 0; run < runs; run++) {
    if (run % STEP === 0) yield;
    replay(season);
    for (const game of asked) forceResults(season, game);
  }
  return new Map(
    asked.map(({ match, home, away, clubs: watched }) => {
      const odds = outcomeOf([home, away]);
      return [
        match.id,
        new Map(
          watched.map(({ id, hits }) => {
            const [h, d, a] = hits.map((count) => count / runs);
            const visiting = id === match.away.id;
            return [
              id,
              {
                now: odds.home * h + odds.draw * d + odds.away * a,
                win: visiting ? a : h,
                draw: d,
                loss: visiting ? h : a,
              },
            ];
          }),
        ),
      ];
    }),
  );
}

/** The steps of a calculation all at once, then its value. */
function atOnce(steps) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

export const leagueStakes = (matches, options) =>
  atOnce(leagueStakesSteps(matches, options));

/** Poisson goals from one draw: the same draw never gives fewer goals to a higher rate. */
function goalsAt(u, rate) {
  let k = 0,
    p = Math.exp(-rate),
    sum = p;
  while (u > sum && k < 15) {
    k++;
    p *= rate / k;
    sum += p;
  }
  return k;
}

/** The same for every side, on the bounds of exp(-rate) as drawByProducts. */
function drawByRate({ draws, club, rate, level, lift, drop, goals }) {
  const { list } = draws,
    sides = club.length;
  let { at } = draws;
  for (let m = 0; m < sides; m++) {
    const me = club[m],
      it = club[m ^ 1],
      expected = rate[m] * lift[me] * drop[it],
      x = expected * FINE,
      i = x | 0;
    if (at === BLOCK) at = draws.from(at);
    const u = list[at++];
    if (x < 16 * FINE) {
      const line = CURVE[i] - (x - i) * (CURVE[i] - CURVE[i + 1]),
        above = u / (line * (1 + 1e-9)),
        below = u / (line * (1 - 5e-4)),
        b = 1 + expected,
        c = b + (expected * expected) / 2,
        d = c + (expected * expected * expected) / 6,
        k = +(above > 1) + +(above > b) + +(above > c) + +(above > d);
      if (
        k < 4 &&
        k === +(below > 1) + +(below > b) + +(below > c) + +(below > d)
      ) {
        goals[m] = k;
        continue;
      }
    }
    const gap = Math.exp(level[club[m & ~1]] - level[club[m | 1]]);
    goals[m] = goalsAt(u, m & 1 ? rate[m] / gap : rate[m] * gap);
  }
  draws.at = at;
}

/**
 * A club's final place and points, the rest of the season played `runs` times from the published
 * goal rates. `shift`: what its level gains, in xG difference per match. Null with nothing left
 * to play or a match without forecast.
 */
export function outlook(
  matches,
  { club, shift = 0, official = [], runs = 2500, seed = 21 },
) {
  const start = matches && seasonStart(matches, official),
    me = start?.index.get(club);
  if (!start?.coming.length || me === undefined) return null;
  const places = start.points.map(() => 0);
  const coming = start.coming.map((game) => {
    const own = game.h === me ? shift / 2 : game.a === me ? -shift / 2 : 0;
    return {
      ...game,
      home: Math.max(0.12, game.home + own),
      away: Math.max(0.12, game.away - own),
    };
  });
  const season = seasonReplay(
      { ...start, coming },
      { seed, first: 1, drawMatches: drawByRate },
    ),
    { rank, tie, goals } = season,
    mine = [...season.club.keys()].filter((m) => season.club[m] === me);
  let total = runs * start.points[me];
  for (let run = 0; run < runs; run++) {
    replay(season);
    places[placeOf(me, rank, tie)]++;
    for (const m of mine)
      total += goals[m] > goals[m ^ 1] ? 3 : +(goals[m] === goals[m ^ 1]);
  }
  return { places: places.map((count) => count / runs), points: total / runs };
}

/** The same for one match: Map(club → {now, win, draw, loss}). */
export const seasonStakes = (matches, { match, ...options }) =>
  leagueStakes(matches, { ...options, targets: [match] })?.get(match) ?? null;

/** Simulated odds moved so that « now » is the published chance the page already shows. */
export function anchored(odds, published) {
  if (!finite(published)) return odds;
  const move = (p) => Math.max(0, Math.min(1, p + published - odds.now));
  return {
    now: published,
    win: move(odds.win),
    draw: move(odds.draw),
    loss: move(odds.loss),
  };
}
