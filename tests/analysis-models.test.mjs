// The calculations behind the « Analyse » views (gallery 02, 04, 05, 10, 15 and 16).
// Failure modes, written before the code:
//  1. Replayed season: the distribution must sum to 1, reach 3 points per match and never
//     count 2 points for one match. One match without chances makes the replay unknown.
//  2. « At least N points » includes N. Off by one, a deserved season looks lucky.
//  3. Goals from shots: a shot's chance outside 0..1 is refused, and no shot gives 0 goal.
//  4. Trend: too few matches or a single opponent level has no slope, and the range is wider
//     than the slope itself when the grades are noise.
//  5. The model read back from published rates must return the constants that made them. Too
//     few fixtures, a missing Elo or a fixture without rates must not bend it.
//  6. An Elo shift helps one side and hurts the other. The sign is the home side's.
//  7. The forecast's steps start from two equal teams, end exactly on the published chances
//     and add up, whatever the published rates contain beyond Elo, venue and form.
//  8. Stakes: a win can never lower a club's odds of the title, a match between two others
//     leaves the points of a third club alone, played matches are not replayed, and the same
//     seed gives the same answer (a figure must not change when the page is reopened).
//  9. A points deduction in the official table is kept in the simulated season.
// 11. What a club plays for: the goal still open, not the title of a club 20 points behind. A
//     relegation place is read as staying up, so that a win always raises the figure. A
//     league without promotion or relegation rules offers neither.
// 13. The page already shows the published odds. The simulated ones are moved onto them, stay
//     between 0 and 1, and keep win ≥ draw ≥ loss.
// 12. Several matches read in one simulation give each the same answer as on its own.
// 10. A league with nothing left to play, or a fixture without rates, has no stakes.
// 14. The replays are the plain ones (support/plain-replays.mjs) made cheaper: a figure that moves, by one replay in
//     thousands, is a mistake. Checked where a shortcut could slip: rates above 16 goals, more than fifteen goals in a
//     match, clubs level on points, margin and goals, points taken away, a club that does not play, one match left.
// 15. Their cost. A calculation of Math.exp for each goal of each replay froze a phone for five seconds on a Sunday of
//     fourteen leagues: they are counted, since a time would depend on the machine.
// 16. In steps, a calculation gives the same figures as at once, also when another one advances between two steps.
// 17. The seasons above are chosen: a shortcut can slip where nobody looked. Seasons of any shape (a cup's few matches, two
//     legs, matches in play, called off, half points, a table without points, any seed) against the plain replays.
// 18. A bound a hair off moves one goal in ten thousand, which no place shows: enough replays for one goal to be seen.
// 19. The draws themselves: the plain replays read the same generator, and would follow it if it changed.
import test from "node:test";
import assert from "node:assert/strict";
import { rates, scoreGrid } from "../dashboard/shared/inplay.js";
import {
  anchored,
  atLeast,
  fitRates,
  forecastSteps,
  generator,
  goalsDistribution,
  outcomeOf,
  replayPoints,
  leagueStakes,
  leagueStakesSteps,
  leaguePhaseMatches,
  outlook,
  stakeOf,
  shiftRates,
  trend,
} from "../dashboard/frontend/src/services/analysis-models.js";
import { plainOutlook, plainStakes } from "./support/plain-replays.mjs";

/** The stakes of one match: Map(club → {now, win, draw, loss}). */
const seasonStakes = (matches, { match, ...options }) =>
  leagueStakes(matches, { ...options, targets: [match] })?.get(match) ?? null;
const near = (a, b, by = 1e-9) =>
  assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const total = (list) => list.reduce((a, b) => a + b, 0);
const MODEL = {
  home_base: 0.26,
  home_slope: 0.66,
  away_base: 0.33,
  away_slope: 0.64,
};

test("a replayed season spreads the points its matches deserved", () => {
  const one = replayPoints([{ win: 0.5, draw: 0.3, loss: 0.2 }]);
  assert.deepEqual(one, [0.2, 0.3, 0, 0.5]);
  const three = replayPoints(Array(3).fill({ win: 0.5, draw: 0.3, loss: 0.2 }));
  assert.equal(three.length, 10);
  near(total(three), 1);
  near(three[9], 0.125);
  near(three[8], 0);
  near(total(three.map((p, k) => p * k)), 3 * 1.8);
  assert.deepEqual(replayPoints([]), [1]);
  assert.equal(
    replayPoints([{ win: 0.5, draw: 0.3, loss: 0.2 }, { win: null }]),
    null,
  );
});

test("at least N points includes N", () => {
  const one = [0.2, 0.3, 0, 0.5];
  near(atLeast(one, 0), 1);
  near(atLeast(one, 1), 0.8);
  near(atLeast(one, 3), 0.5);
  near(atLeast(one, 4), 0);
});

test("the goals a set of shots gives", () => {
  assert.deepEqual(goalsDistribution([]), [1]);
  const two = goalsDistribution([0.5, 0.1]);
  near(two[0], 0.45);
  near(two[1], 0.5);
  near(two[2], 0.05);
  assert.equal(goalsDistribution([0.5, 1.2]), null);
  assert.equal(goalsDistribution([0.5, null]), null);
});

test("a trend needs matches and different opponents, and says how unsure it is", () => {
  assert.equal(
    trend([
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]),
    null,
  );
  assert.equal(trend([1, 2, 3, 4].map((y) => ({ x: 1700, y }))), null);
  const exact = trend([1, 2, 3, 4].map((x) => ({ x, y: 2 * x + 1 })));
  near(exact.slope, 2);
  near(exact.intercept, 1);
  near(exact.error, 0, 1e-6);
  const noise = trend(
    [5, 7, 5, 7, 5, 7, 5, 7].map((y, i) => ({ x: Math.floor(i / 2), y })),
  );
  assert.ok(Math.abs(noise.slope) < 1.96 * noise.error);
});

test("the published rates give back the model that made them", () => {
  const elos = new Map(
    Array.from({ length: 12 }, (_, i) => ["t_" + i, 1500 + 40 * i]),
  );
  const fixtures = [];
  for (const [h, eh] of elos)
    for (const [a, ea] of elos)
      if (h !== a) {
        const [home, away] = rates(MODEL, eh, ea);
        fixtures.push({
          home: { id: h },
          away: { id: a },
          rates: { home, away },
        });
      }
  const read = fitRates(
    [
      ...fixtures,
      {
        home: { id: "t_0" },
        away: { id: "t_unknown" },
        rates: { home: 9, away: 9 },
      },
      { home: { id: "t_0" }, away: { id: "t_1" } },
      { home: { id: "t_0" }, away: { id: "t_1" }, rates: { home: 0, away: 1 } },
    ],
    elos,
  );
  for (const key of Object.keys(MODEL)) near(read[key], MODEL[key], 1e-9);
  assert.equal(read.matches, fixtures.length);
  assert.equal(fitRates(fixtures.slice(0, 8), elos), null);
  assert.equal(fitRates(fixtures, new Map()), null);
});

test("an Elo shift moves the two sides in opposite directions", () => {
  const [h, a] = shiftRates([1.5, 1.2], 40, MODEL);
  near(h, 1.5 * Math.exp(0.66 * 0.1));
  near(a, 1.2 * Math.exp(-0.64 * 0.1));
  const base = outcomeOf([1.5, 1.2], -0.03),
    better = outcomeOf([h, a], -0.03);
  near(base.home + base.draw + base.away, 1);
  assert.ok(better.home > base.home && better.away < base.away);
  const cells = scoreGrid(1.5, 1.2, -0.03, 10);
  near(base.draw, total(cells.map((row, i) => row[i])));
});

test("the forecast's steps end on the published chances", () => {
  const published = { home: 0.1666, draw: 0.2194, away: 0.614 };
  const steps = forecastSteps({
    model: MODEL,
    rho: -0.03,
    elo: { home: 1640, away: 2008 },
    form: { home: -3.3, away: 32.8 },
    published,
  });
  assert.deepEqual(
    steps.map((s) => s.key),
    ["even", "level", "venue", "form", "rest"],
  );
  near(steps[0].home, steps[0].away);
  assert.ok(steps[1].home < steps[0].home, "the weaker side loses chances");
  assert.ok(steps[2].home > steps[1].home, "playing at home helps");
  assert.ok(steps[3].home < steps[2].home, "the visitors are in better form");
  for (const side of ["home", "draw", "away"]) {
    near(steps.at(-1)[side], published[side]);
    near(
      steps[0][side] + total(steps.slice(1).map((s) => s.gain[side])),
      published[side],
    );
  }
  const plain = forecastSteps({
    model: MODEL,
    rho: -0.03,
    elo: { home: 1640, away: 2008 },
    published,
  });
  assert.deepEqual(
    plain.map((s) => s.key),
    ["even", "level", "venue", "rest"],
  );
  assert.equal(
    forecastSteps({ model: null, elo: { home: 1, away: 2 }, published }),
    null,
  );
  assert.equal(
    forecastSteps({ model: MODEL, elo: { home: 1640 }, published }),
    null,
  );
});

// a leads b by one point with c far behind. b receives a, then each plays c.
const side = (id) => ({ id: "t_" + id, name: id });
const done = (id, h, a, sh, sa) => ({
  id,
  date: "2026-10-01",
  status: "finished",
  home: { ...side(h), score: sh },
  away: { ...side(a), score: sa },
});
const next = (id, h, a, home = 1.4, away = 1.2) => ({
  id,
  date: "2027-01-0" + id.at(-1),
  status: "not_started",
  home: side(h),
  away: side(a),
  rates: { home, away },
});
const league = [
  done("m_1", "a", "c", 2, 0),
  done("m_2", "b", "c", 1, 1),
  next("n_1", "b", "a"),
  next("n_2", "a", "c"),
  next("n_3", "c", "b"),
];
const title = (place) => place === 0;

test("a win never lowers the odds, and a figure does not change on reopening", () => {
  const run = () =>
    seasonStakes(league, {
      match: "n_1",
      clubs: ["t_a", "t_b"],
      reaches: title,
    });
  const odds = run();
  assert.deepEqual(odds, run());
  for (const club of ["t_a", "t_b"]) {
    const { win, draw, loss, now } = odds.get(club);
    assert.ok(win >= draw && draw >= loss, `${club}: ${win} ${draw} ${loss}`);
    assert.ok(now >= loss && now <= win);
  }
  assert.ok(odds.get("t_b").win - odds.get("t_b").loss > 0.2);
});

test("a match between two others moves a third club less than its own match", () => {
  const own = seasonStakes(league, {
    match: "n_2",
    clubs: ["t_a"],
    reaches: title,
  }).get("t_a");
  const other = seasonStakes(league, {
    match: "n_3",
    clubs: ["t_a"],
    reaches: title,
  }).get("t_a");
  assert.ok(own.win - own.loss > 0);
  // For a club that does not play, « win » is the home side's win.
  assert.ok(other.win >= other.loss, "b losing at c helps a");
});

test("played matches are fixed and a deduction is kept", () => {
  const last = [
    done("m_1", "a", "c", 2, 0),
    done("m_2", "b", "c", 1, 1),
    next("n_4", "c", "a", 0.01, 0.01),
  ];
  const official = [
    { id: "t_a", points: 3 },
    { id: "t_b", points: 1 },
    { id: "t_c", points: 1 },
  ];
  // a has 3 points and c 1: a point at c is enough, a defeat gives c the title.
  const odds = seasonStakes(last, {
    match: "n_4",
    clubs: ["t_a"],
    reaches: title,
    official,
  }).get("t_a");
  near(odds.draw, 1);
  near(odds.loss, 0);
  const docked = official.map((r) =>
    r.id === "t_a" ? { ...r, points: -3 } : r,
  );
  near(
    seasonStakes(last, {
      match: "n_4",
      clubs: ["t_a"],
      reaches: title,
      official: docked,
    }).get("t_a").draw,
    0,
  );
});

test("nothing left to play, or a fixture without rates, has no stakes", () => {
  const played = league.filter((m) => m.status === "finished");
  assert.equal(
    seasonStakes(played, { match: "n_1", clubs: ["t_a"], reaches: title }),
    null,
  );
  assert.equal(
    seasonStakes(played, { match: "m_1", clubs: ["t_a"], reaches: title }),
    null,
  );
  const holes = league.map((m) =>
    m.id === "n_3" ? { ...m, rates: undefined } : m,
  );
  assert.equal(
    seasonStakes(holes, { match: "n_1", clubs: ["t_a"], reaches: title }),
    null,
  );
});

test("a club plays for the goal that is still open", () => {
  const zones = [null, null, null, null, null, "relegation"];
  const goal = (places) => stakeOf(places, zones);
  assert.equal(goal([0.6, 0.4, 0, 0, 0, 0]).key, "title");
  assert.equal(goal([0, 0.05, 0.2, 0.25, 0.3, 0.2]).key, "top4");
  const down = goal([0, 0, 0, 0.05, 0.4, 0.55]);
  assert.equal(down.key, "survival");
  near(down.share, 0.45);
  assert.equal(down.reaches(5), false);
  assert.equal(down.reaches(4), true);
  assert.equal(
    stakeOf([0.5, 0.5, 0, 0], ["promotion", "promotion", null, null]).key,
    "title",
  );
  assert.equal(
    stakeOf([0.05, 0.4, 0.55, 0], ["promotion", "promotion", null, null]).key,
    "promotion",
  );
  assert.equal(stakeOf([0, 0, 0, 0.5, 0.5], Array(5).fill(null)).key, "top4");
  assert.equal(stakeOf(null, zones), null);
  assert.equal(
    stakeOf([1, 0, 0, 0, 0, 0], zones),
    null,
    "nothing is open any more",
  );
});

// Porto, 0.4 % for the top 4 of the Champions League's 36-club table: « <1 % » after a win and
// after a defeat. What is played there is the first eight, or the first twenty-four.
test("a European league phase has its own goals, and a lost cause is none", () => {
  const zones = Array.from({ length: 36 }, (_, i) =>
    i < 8 ? "ko" : i < 24 ? "ko-po" : null,
  );
  const places = (spread) =>
    Array.from({ length: 36 }, (_, i) => spread[i] || 0);
  const high = stakeOf(places({ 0: 0.02, 5: 0.5, 12: 0.48 }), zones);
  assert.equal(high.key, "direct");
  near(high.share, 0.52);
  const low = stakeOf(places({ 3: 0.004, 20: 0.6, 30: 0.396 }), zones);
  assert.equal(low.key, "playoff");
  near(low.share, 0.604);
  assert.equal(low.reaches(23), true);
  assert.equal(low.reaches(24), false);
  assert.equal(
    stakeOf([0.004, 0, 0, 0, 0.996], Array(5).fill(null)),
    null,
    "under one chance in a hundred",
  );
});

// The competition's fixtures also hold the summer's qualifying rounds, whose winners were counted
// above clubs of the league phase (0.19 off for Lille's place in the first twenty-four), and a
// coming match has no round name until it is played.
test("a league phase leaves its qualifying rounds and its knock-out ties out", () => {
  const tie = (id, date, h, a, round, status = "finished") => ({
    id,
    date,
    status,
    round: round && { name: round, playoff: round === "Final" },
    home: { id: h },
    away: { id: a },
  });
  const phase = Array.from({ length: 8 }, (_, i) =>
    tie(
      `p${i}`,
      `2026-1${i < 4 ? 0 : 1}-0${i + 1}`,
      "a",
      "b",
      i < 6 ? String(i + 1) : null,
      i < 6 ? "finished" : "not_started",
    ),
  );
  const all = [
    tie("q", "2026-07-08", "a", "z", "Qualifying"),
    ...phase,
    tie("k", "2027-02-20", "a", "b", null, "not_started"),
    tie("f", "2027-05-30", "a", "b", "Final", "not_started"),
  ];
  assert.deepEqual(
    leaguePhaseMatches(all).map((m) => m.id),
    phase.map((m) => m.id),
  );
  assert.deepEqual(
    leaguePhaseMatches([
      tie("r", "2026-10-01", "a", "b", "League Stage - Round 1"),
    ]).map((m) => m.id),
    ["r"],
  );
});

test("several matches in one simulation keep each match's own answer", () => {
  const together = leagueStakes(league, {
    targets: ["n_1", "n_2"],
    reaches: title,
  });
  assert.deepEqual([...together.keys()], ["n_1", "n_2"]);
  assert.deepEqual(
    [...together.get("n_1").keys()],
    ["t_b", "t_a"],
    "its two clubs by default",
  );
  const alone = seasonStakes(league, {
    match: "n_2",
    clubs: ["t_a"],
    reaches: title,
  }).get("t_a");
  for (const key of ["win", "draw", "loss"])
    near(together.get("n_2").get("t_a")[key], alone[key], 0.02);
  assert.equal(leagueStakes(league, { targets: [], reaches: title }), null);
});

test("each club can play for its own goal", () => {
  const odds = leagueStakes(league, {
    targets: ["n_2"],
    reaches: (place, club) => (club === "t_c" ? place < 2 : place === 0),
  }).get("n_2");
  assert.ok(odds.get("t_a").win > odds.get("t_a").loss);
  assert.ok(odds.get("t_c").win > odds.get("t_c").loss);
});

test("simulated odds are moved onto the published ones", () => {
  const moved = anchored({ now: 0.5, win: 0.6, draw: 0.45, loss: 0.4 }, 0.48);
  near(moved.now, 0.48);
  near(moved.win, 0.58);
  near(moved.loss, 0.38);
  const edge = anchored({ now: 0.02, win: 0.05, draw: 0.01, loss: 0 }, 0.01);
  assert.equal(edge.loss, 0);
  assert.ok(edge.win >= edge.draw && edge.draw >= edge.loss);
  const same = { now: 0.5, win: 0.6, draw: 0.45, loss: 0.4 };
  assert.deepEqual(anchored(same, null), same);
});

// A club in the Conference League showed « analysis.stakes.title.playoff » as a heading: the
// text is chosen by the goal's key, so each goal needs its own.
test("every goal a club can play for has its texts", async () => {
  const { default: texts } = await import(
    "../dashboard/frontend/public/i18n/details/fr.json",
    { with: { type: "json" } }
  );
  const spread = (size, from) =>
    Array.from({ length: size }, (_, i) =>
      i === from || i === from + 1 ? 0.5 : 0,
    );
  const phase = Array.from({ length: 36 }, (_, i) =>
    i < 8 ? "ko" : i < 24 ? "ko-po" : null,
  );
  const goals = [
    stakeOf(spread(20, 0), []),
    stakeOf(spread(20, 3), []),
    stakeOf(spread(20, 1), [null, "promotion", null]),
    stakeOf(spread(4, 2), [null, null, null, "relegation"]),
    stakeOf(spread(36, 7), phase),
    stakeOf(spread(36, 23), phase),
  ].map((goal) => goal.key);
  assert.equal(new Set(goals).size, 6, goals.join());
  for (const key of goals)
    for (const name of [`analysis.goal.${key}`, `analysis.stakes.title.${key}`])
      assert.ok(texts[name], name);
});

/** A season of `n` clubs, everyone twice, `share` of it played. `rate`: a coming match's goals for each side. */
function seasonOf({
  n = 6,
  share = 0.5,
  seed = 1,
  rate = (u) => 0.6 + 2 * u,
  score = (u) => Math.floor(4 * u),
}) {
  const random = generator(seed),
    pairs = [];
  for (let h = 0; h < n; h++)
    for (let a = 0; a < n; a++) if (h !== a) pairs.push({ h, a, at: random() });
  pairs.sort((x, y) => x.at - y.at);
  return pairs.map(({ h, a }, i) =>
    i < Math.round(share * pairs.length)
      ? done(`m_${i}`, h, a, score(random()), score(random()))
      : {
          ...next(`n_${i}`, h, a, rate(random()), rate(random())),
          date: "2027-01-01",
        },
  );
}
const comingOf = (matches) => matches.filter((m) => m.rates).map((m) => m.id);
const SEASONS = {
  "an ordinary league": seasonOf({ n: 10 }),
  "a season that starts": seasonOf({ n: 8, share: 0, seed: 2 }),
  "one match left": seasonOf({ n: 6, share: 29 / 30, seed: 3 }),
  "a table where everyone is level": seasonOf({
    n: 6,
    share: 0.8,
    seed: 4,
    score: () => 1,
    rate: () => 0.05,
  }),
  "more than fifteen goals in a match": seasonOf({
    n: 4,
    seed: 5,
    rate: (u) => 9 + 6 * u,
  }),
  "rates over sixteen goals": seasonOf({
    n: 4,
    seed: 6,
    rate: (u) => 12 + 12 * u,
  }),
};

for (const [name, matches] of Object.entries(SEASONS))
  test(`the replays give the plain ones' figures, digit for digit: ${name}`, () => {
    const targets = comingOf(matches).slice(0, 5),
      half = new Set(matches.flatMap((m) => [m.home.id, m.away.id])).size / 2;
    const asked = {
      "its two clubs": { targets, reaches: (place) => place < half },
      "a club that does not play": {
        targets,
        clubs: ["t_0", "t_1"],
        reaches: (place) => place === 0,
        seed: 5,
      },
      "points taken away": {
        targets,
        reaches: (place, club) => (club === "t_2" ? place !== 1 : place < 2),
        official: [
          { id: "t_0", points: -9 },
          { id: "t_1", points: 31 },
          { id: "t_unknown", points: 4 },
        ],
      },
    };
    for (const [what, options] of Object.entries(asked))
      assert.deepEqual(
        leagueStakes(matches, { ...options, runs: 700 }),
        plainStakes(matches, { ...options, runs: 700 }),
        what,
      );
    for (const shift of [0, 0.7, -3])
      assert.deepEqual(
        outlook(matches, { club: "t_1", shift, runs: 700 }),
        plainOutlook(matches, { club: "t_1", shift, runs: 700 }),
        `outlook ${shift}`,
      );
  });

/** Any season: some clubs met often, others once, in any order, with what a real one holds besides played and coming matches. */
function anySeason(random) {
  const int = (from, to) => from + Math.floor(random() * (to - from + 1)),
    one = (list) => list[int(0, list.length - 1)],
    n = int(2, 14),
    top = one([0.02, 0.5, 2.5, 2.5, 6, 19, 40]),
    share = one([0, 0.3, 0.6, 0.9]);
  const matches = Array.from({ length: int(1, 5 * n) }, (_, i) => {
    const h = int(0, n - 1),
      a = (h + int(1, n - 1)) % n;
    if (i && random() < share)
      return done(`m_${i}`, h, a, int(0, one([3, 5, 20])), int(0, 4));
    if (i && random() < 0.05)
      return {
        ...done(`x_${i}`, h, a, null, null),
        status: one(["canceled", "abandoned"]),
      };
    return {
      ...next(`n_${i}`, h, a, 1e-4 + top * random(), 1e-4 + top * random()),
      status: one(["not_started", "not_started", "in_play", "suspended"]),
    };
  });
  matches.push(matches.shift());
  const clubs = [
      ...new Set(matches.flatMap((m) => [m.home.id, m.away.id])),
    ].sort(),
    cut = int(0, clubs.length);
  return {
    matches,
    club: one(clubs),
    options: {
      targets: comingOf(matches).filter((_, i) => !i || random() < 0.2),
      reaches: (place, id) => (id === clubs[0] ? place >= cut : place < cut),
      official: clubs
        .filter(() => random() < 0.5)
        .map((id) => ({ id, points: one([null, int(-9, 60), int(0, 9) / 2]) })),
      runs: int(1, 200),
      seed: one([0, -1, 2 ** 31, 2 ** 32 - 1, int(0, 1e9)]),
      ...(random() < 0.3 && { clubs: [one(clubs)] }),
    },
  };
}

test("any season gives the plain replays' figures, digit for digit", () => {
  for (let k = 0; k < 150; k++) {
    const { matches, club, options } = anySeason(generator(k)),
      { official, runs, seed } = options,
      future = { club, shift: (k % 7) - 3, official, runs, seed };
    assert.deepEqual(
      leagueStakes(matches, options),
      plainStakes(matches, options),
      `season ${k}`,
    );
    assert.deepEqual(
      outlook(matches, future),
      plainOutlook(matches, future),
      `season ${k}, outlook`,
    );
  }
});

test("one goal in a hundred thousand would be seen", () => {
  // Two clubs, twenty matches: a goal more or less changes a result, so the points.
  for (const rate of [0.4, 1.3, 3]) {
    const matches = Array.from({ length: 20 }, (_, i) =>
      next(`n_${i}`, i % 2, 1 - (i % 2), rate + i / 50, rate + 0.3),
    );
    assert.deepEqual(
      outlook(matches, { club: "t_1", runs: 20000 }),
      plainOutlook(matches, { club: "t_1", runs: 20000 }),
      `${rate} goals`,
    );
    const asked = { targets: ["n_0"], reaches: title, runs: 20000 };
    assert.deepEqual(leagueStakes(matches, asked), plainStakes(matches, asked));
  }
});

test("the generator's numbers never change", () => {
  const draw = generator(17);
  assert.deepEqual(
    Array.from({ length: 6 }, () => draw() * 2 ** 32),
    [2908338376, 827455176, 2282276500, 710698180, 377034468, 3267708825],
  );
});

test("a replay does not calculate an exponential for each goal", (t) => {
  const matches = SEASONS["an ordinary league"],
    runs = 500,
    goals = 2 * runs * comingOf(matches).length,
    exp = t.mock.method(Math, "exp");
  leagueStakes(matches, { targets: ["n_50"], reaches: title, runs });
  outlook(matches, { club: "t_1", runs });
  // One for each club's level at each replay, and the draws too close to call.
  assert.ok(exp.mock.callCount() > 0);
  assert.ok(
    exp.mock.callCount() < goals,
    `${exp.mock.callCount()} for ${2 * goals} goals`,
  );
});

test("in steps, the figures are the same", () => {
  const options = { targets: ["n_50", "n_51"], reaches: title },
    steps = leagueStakesSteps(SEASONS["an ordinary league"], options);
  let step,
    count = 0;
  while (!(step = steps.next()).done) count++;
  assert.ok(count >= 100, `${count} moments where the page can answer`);
  assert.deepEqual(
    step.value,
    leagueStakes(SEASONS["an ordinary league"], options),
  );
  // Two calculations at once share nothing: each club's page, or a day left for another one.
  const others = { targets: ["n_1"], reaches: title, seed: 3 },
    pair = [
      leagueStakesSteps(SEASONS["an ordinary league"], options),
      leagueStakesSteps(league, others),
    ],
    values = pair.map(() => undefined);
  while (values.includes(undefined))
    pair.forEach((one, i) => {
      const { done, value } = one.next();
      if (done) values[i] ??= value;
    });
  assert.deepEqual(values, [step.value, leagueStakes(league, others)]);
  assert.deepEqual(
    leagueStakesSteps(league, { targets: [], reaches: title }).next(),
    { done: true, value: null },
  );
});
