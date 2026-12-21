// Failure modes: future or substitute leakage, missing metrics imputed as
// zero, mixed positions, ambiguous identities and unrelated later shots.
import test from "node:test";
import assert from "node:assert/strict";
import {
  matchReference,
  followActions,
  passOrigins,
  stripFor,
} from "../dashboard/frontend/src/services/player-match-reading.js";

const row = (n, v = {}) => ({
  matchId: String(n),
  date: "2026-10-0" + n,
  positionId: 85,
  starter: true,
  minutes: 90,
  shots: 4,
  ...v,
});
const target = row(6, { minutes: 45, shots: 1 });
const prior = [
  row(1),
  row(2, { shots: 2, minutes: 45 }),
  row(3),
  row(4, { positionId: 105 }),
  row(5, { starter: false }),
  target,
  row(7),
];
test("same position uses earlier comparable starts and exposure-weighted rates", () => {
  const a = matchReference(prior, target, "position");
  assert.equal(a.count, 3);
  assert.equal(a.minutes, 225);
  assert.equal(a.expected("shots"), 2);
  assert.equal(matchReference(prior, target, "season").count, 4);
  assert.equal(matchReference(prior, target, "last").count, 4);
  assert.equal(
    matchReference(prior, { ...target, starter: false }, "season").expected(
      "shots",
    ),
    null,
  );
  assert.equal(
    matchReference(prior, { ...target, positionId: null }, "position").count,
    0,
  );
});
test("no rate from partial data or small reference", () => {
  assert.equal(matchReference(prior, target, "position").expected("xg"), null);
  assert.equal(
    matchReference(prior.slice(0, 2), target, "position").expected("shots"),
    null,
  );
  assert.equal(
    matchReference(
      [row(1), row(2), row(3, { shots: null })],
      target,
      "position",
    ).expected("shots"),
    null,
  );
});
const action = (seq, name = "L. Yamal", kind = "dribble", chain = 2) => ({
  name,
  kind,
  seq,
  chain,
  side: "home",
  ok: true,
  at: seq * 5,
  period: 1,
  x: 50,
  y: 45,
});
const actions = [
  action(0),
  action(1, "Pedri", "pass"),
  action(2, "Pedri", "shot"),
  action(3),
  action(4, "Other", "shot", 3),
];
test("follow completed dribbles in the same possession for an unambiguous player", () => {
  const result = followActions(actions, "home", "Lamine Yamal", "dribble");
  assert.equal(result.length, 2);
  assert.equal(result[0].shot.name, "Pedri");
  assert.equal(result[0].next.name, "Pedri");
  assert.ok(!result[1].shot);
  assert.equal(
    followActions(actions, "away", "Lamine Yamal", "dribble").length,
    0,
  );
  assert.equal(
    followActions(
      [...actions, action(5, "Louis Yamal", "pass", 4)],
      "home",
      "Lamine Yamal",
      "dribble",
    ).length,
    0,
  );
  assert.equal(
    followActions(
      [{ ...action(0), ok: false }],
      "home",
      "Lamine Yamal",
      "dribble",
    ).length,
    0,
  );
  assert.equal(
    followActions(
      [{ ...action(0), chain: null }],
      "home",
      "Lamine Yamal",
      "dribble",
    ).length,
    0,
  );
});
test("the first four measures depend on the position", () => {
  assert.deepEqual(stripFor("G"), [
    "saves",
    "goalsConceded",
    "xgotFaced",
    "goalsPrevented",
  ]);
  assert.ok(stripFor("D").includes("duelsWon"));
  assert.ok(stripFor("M").includes("passesFinalThird"));
  assert.ok(stripFor("O").includes("xg"));
});

// A failed pass has an attempted destination and a value of its own. Never
// silently discard it, credit a missing valuation as zero or mix two players.
test("pass zones include losses and exclude other actors, missing endpoints and ambiguous names", () => {
  const pass = (seq, x, extra = {}) => ({
    ...action(seq, "L. Yamal", "pass"),
    x,
    y: 50,
    ex: 83,
    ey: 41,
    localValue: 0.03,
    complete: true,
    ...extra,
  });
  const source = [
    pass(0, 0),
    pass(1, 100, { ok: false, complete: false, localValue: -0.02 }),
    pass(2, 83, { name: "Pedri" }),
    pass(3, 60, { ex: null }),
  ];
  const group = passOrigins(source, "home", "Lamine Yamal");
  assert.equal(group.length, 2);
  assert.equal(group[0].zone, 3);
  assert.equal(group[1].zone, 5);
  assert.equal(group[1].localValue, -0.02);
  assert.equal(
    passOrigins(
      [...source, pass(4, 77, { name: "Luis Yamal" })],
      "home",
      "Lamine Yamal",
    ).length,
    0,
  );
});
