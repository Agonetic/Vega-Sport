// The same average can hide opposite roles. Check minute weighting, tied
// medians, zero attempts, incomplete feeds, swapped players, unknown venues
// and opponents, and accidental pooling of peers from different selections.
import assert from "node:assert/strict";
import test from "node:test";
import {
  impactGames,
  impactComparison,
  impactPeers,
  matchContext,
} from "../dashboard/frontend/src/services/duel-impact.js";

const game = {
  minutes: 90,
  shots: 2,
  xg: 0.4,
  npxg: 0.4,
  xa: 0.2,
  starter: true,
};
const close = (val, want) =>
  assert.ok(
    Number.isFinite(val) && Math.abs(val - want) < 1e-8,
    val + " != " + want,
  );
test("threat uses covered minutes, median uses appearances, strict hits exclude ties", () => {
  const data = impactGames(
    [
      [
        game,
        { ...game, minutes: 60, npxg: 1, xa: 0 },
        { ...game, minutes: 59 },
        { ...game, xa: null },
        { ...game, statsReliable: false },
      ],
      [game],
    ],
    "threat",
  );
  const { sides, effects } = impactComparison(data, "threat", "all", [
    1.5,
    null,
  ]);
  assert.equal(sides[0].minutes, 150);
  close(sides[0].rate, 0.96);
  close(sides[0].typical, 1.05);
  assert.equal(sides[0].over, 0);
  assert.equal(sides[1].over, null);
  close(effects[0], 0.44);
  close(effects[1], -0.08);
});
test("volume and yield partition the per-90 difference without a residual", () => {
  const a = {
    ...game,
    shots: 4,
    xg: 1.2,
    passesAttempted: 60,
    passesAccurate: 46,
    dribblesAttempted: 7,
    dribbles: 3,
    duelsWon: 5,
    duelsLost: 4,
  };
  const b = {
    ...game,
    minutes: 75,
    passesAttempted: 36,
    passesAccurate: 34,
    dribblesAttempted: 3,
    dribbles: 2,
    duelsWon: 1,
    duelsLost: 4,
  };
  for (const key of ["shots", "creation", "passing", "carrying", "duels"]) {
    const run = (left, right) =>
      impactComparison(impactGames([[left], [right]], key), key, "all", []);
    const { effects, sides } = run(a, b);
    close(effects[0] + effects[1], sides[0].rate - sides[1].rate);
    const swap = run(b, a);
    effects.forEach((v, i) => close(swap.effects[i], -v));
    if (key === "shots") close(sides[0].axes[1], 0.3);
    if (key === "creation") close(sides[0].axes[1], 1 / 3);
    if (key === "duels") close(sides[0].axes[1], 500 / 9);
  }
});
test("zero activity has a known output but no estimable yield", () => {
  const data = impactGames(
    [
      [
        { ...game, shots: 0, xg: 0 },
        { ...game, shots: 0 },
        { ...game, shots: null },
      ],
      [game],
    ],
    "shots",
  );
  const { sides, effects } = impactComparison(data, "shots", "all", []);
  assert.equal(sides[0].points.length, 1);
  assert.equal(sides[0].rate, 0);
  assert.equal(sides[0].axes[1], null);
  assert.equal(effects, null);
  assert.equal(
    impactGames(
      [[{ ...game, dribblesAttempted: 1, dribbles: 2 }]],
      "carrying",
    )[0].length,
    0,
  );
});
test("common opponents are based on IDs after eligibility cuts, venue never guessed", () => {
  const m = { home: { id: "A" }, away: { id: "B", name: "BFC" } };
  const team = (teamId) => matchContext({ teamId }, m);
  assert.equal(team("A").opponentName, "BFC");
  assert.equal(team("B").home, false);
  assert.equal(team("C").home, undefined);
  const a = { ...game, ...team("A") };
  const data = impactGames(
    [
      [a, { ...game, ...team("B") }, game],
      [a, { ...game, ...team("B"), minutes: 9 }, game],
    ],
    "shots",
  );
  const run = (context) => impactComparison(data, "shots", context, []).sides;
  assert.deepEqual(
    run("common").map((s) => s.points.length),
    [1, 1],
  );
  assert.deepEqual(
    run("home").map((s) => s.points.length),
    [1, 1],
  );
  assert.equal(run("away")[1].rate, null);
});
test("peer reference uses complete player seasons in the same position, independent of shot coverage", () => {
  const p = (id, xg, count = 2) => ({
    id,
    name: id,
    role: { group: "O" },
    minutes: 180,
    matches: 2,
    stats: {
      xg: { sum: xg, minutes: 180, count },
      shots: { sum: 8, minutes: 180, count: 2 },
    },
  });
  const players = [p("a", 2), p("b", 4), p("c", 12, 1), p("d", 0)];
  delete players[3].stats.shots;
  const cohort = (minPeers, profiles = players) => ({
    minPeers,
    groups: new Map([["O", { profiles }]]),
  });
  const run = (a, b) => impactPeers(players.slice(0, 2), [a, b], "shots");
  const c = cohort(2);
  assert.equal(run(c, c).peers.length, 2);
  assert.deepEqual(run(c, c).medians, [1, 1]);
  assert.deepEqual(run(c, cohort(4)).medians, [1, null]);
  assert.equal(run(c, cohort(2, players.slice(1))).peers.length, 0);
});

// A shared opponent is not a shared fixture. Only pair identical IDs with
// covered minutes on both sides. A higher rate is not a claim about time
// spent together on the pitch.
test("paired fixture record separates wins, losses and ties and rejects unmatched rows", () => {
  const a = { ...game, matchId: "m_1", opponentId: "b" };
  const b = { ...game, matchId: "m_2", opponentId: "b" };
  const c = { ...game, matchId: "m_3" };
  const d = { ...game, matchId: "m_4" };
  const data = impactGames(
    [
      [a, b, c, d, game],
      [
        { ...a, minutes: 60 },
        { ...b, npxg: 0.1 },
        c,
        { ...d, minutes: 30 },
        game,
      ],
    ],
    "threat",
  );
  const { sides } = impactComparison(data, "threat", "paired", []);
  assert.deepEqual(
    sides.map((s) => s.points.length),
    [3, 3],
  );
  assert.deepEqual(
    sides.map((s) => s.higher),
    [1, 1],
  );
  assert.equal(
    impactComparison(data, "threat", "common", []).sides[0].higher,
    undefined,
  );
});
