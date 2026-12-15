// Failure modes for a shared shot selection:
// - Period changes must keep shot ids stable despite duplicate or absent feed ids.
// - Missing coordinates and xG are independent. Never give an own goal xG,
//   count a shootout as match play or infer scores from a partial goal feed.
// - Extra time, stoppage time and localized half filters must keep event order.
import test from "node:test";
import assert from "node:assert/strict";
import {
  goalChanges,
  replayShots,
  reviewShots,
  shotWindow,
} from "../dashboard/frontend/src/services/match-summary.js";
const match = {
  home: { id: "a", score: 1 },
  away: { id: "b", score: 1 },
  shots: [
    {
      teamId: "b",
      minute: 46,
      id: "7",
      period: "second_half",
      xg: 0.19,
      isGoal: true,
      xgot: 0.71,
    },
    {
      teamId: "b",
      minute: 45,
      minuteAdded: 2,
      id: "7",
      period: "FirstHalf",
      isOwnGoal: true,
      xg: 0.6,
    },
    { teamId: "a", minute: 15, period: "FirstHalf", x: 94, y: 34 },
    { teamId: "a", minute: 115, period: "ExtraTime", xg: 0.07, x: 88, y: 19 },
    { teamId: "b", minute: 120, period: "Penalties", isGoal: true, xg: 0.8 },
  ],
};
test("Match summary keeps chronological match scores across filters and excludes the shootout", () => {
  const review = reviewShots(match);
  const full = shotWindow(review, "all");
  assert.deepEqual(
    full.rows.map((x) => x.minute),
    [15, 45, 46, 115],
  );
  assert.equal(review.halfTime, "1–0");
  assert.deepEqual(
    review.goals.map((x) => x.score),
    ["1–0", "1–1"],
  );
  assert.deepEqual(full.timeline.total, { home: 0.07, away: 0.19 });
  assert.equal(full.rows[1].xg, null);
  assert.equal(full.rows[1].minuteAdded, 2);
  assert.equal(new Set(full.rows.map((x) => x.id)).size, 4);
  const second = shotWindow(review, "SecondHalf");
  assert.equal(second.rows[0].id, full.rows[2].id);
  assert.equal(second.rows[0].xgot, 0.71);
  assert.equal(second.rows[0].score, "1–1");
  assert.equal(second.rows[0].point, null);
  assert.deepEqual(second.timeline.total, { home: 0, away: 0.19 });
  assert.deepEqual(full.rows[0].point, [94, 34]);
  assert.equal(full.rows[0].xg, null);
  assert.equal(shotWindow(review, "ExtraTime").rows.length, 1);
});
test("A partial record never fabricates a score, a half-time result or a shot location", () => {
  const partial = reviewShots({ ...match, shots: match.shots.slice(0, 1) });
  assert.equal(partial.goals[0].score, null);
  assert.equal(partial.halfTime, null);
  assert.equal(partial.goals[0].point, null);
  const noPeriods = reviewShots({
    ...match,
    shots: match.shots.slice(0, 2).map((s) => ({ ...s, period: null })),
  });
  assert.equal(noPeriods.halfTime, null);
  assert.equal(
    shotWindow(reviewShots({ home: match.home, away: match.away }), "all").rows
      .length,
    0,
  );
});

// The Vega model must not combine values with the other xG series, lose
// legitimate zeros or present a partial feed as a complete score distribution.
// A minute with two goals or a dismissal has no attributable per-goal swing.
const scored = {
  home: { id: "a", score: 1 },
  away: { id: "b", score: 0 },
  shots: [
    {
      teamId: "a",
      minute: 8,
      period: "FirstHalf",
      isGoal: true,
      xg: 0.5,
      vegaXg: 0.6,
    },
    { teamId: "b", minute: 60, period: "SecondHalf", xg: 0.35, vegaXg: 0.2 },
    { teamId: "a", minute: 71, period: "SecondHalf", xg: 0.3, vegaXg: 0 },
    { teamId: "b", minute: 120, period: "Penalties", isGoal: true, vegaXg: 1 },
  ],
};
const counts = { home: 2, away: 1 };
test("Match replay uses the full joint distribution of the recorded Vega attempts", () => {
  const review = reviewShots(scored);
  const view = shotWindow(review, "all", "vega");
  assert.equal(review.hasVega, true);
  assert.deepEqual(view.timeline.total, { home: 0.6, away: 0.2 });
  assert.deepEqual(shotWindow(review, "SecondHalf", "vega").timeline.total, {
    home: 0,
    away: 0.2,
  });
  assert.deepEqual(shotWindow(review, "all").timeline.total, {
    home: 0.8,
    away: 0.35,
  });
  assert.equal(view.rows[0].xg, 0.5);
  assert.equal(view.rows[0].vegaXg, 0.6);
  const replay = replayShots(review, counts);
  assert.deepEqual(replay.total, { home: 0.6, away: 0.2 });
  const near = (a, b) => assert(Math.abs(a - b) < 1e-10);
  near(replay.home, 0.48);
  near(replay.draw, 0.44);
  near(replay.away, 0.08);
  near(replay.home + replay.draw + replay.away, 1);
  near(replay.actual.probability, 0.48);
  assert.equal(replay.actual.score, "1–0");
  assert.equal(replay.mode.score, "1–0");
  near(replay.mode.probability, 0.48);
  near(replay.matrix[1][0], 0.48);
  near(replay.matrix[0][1], 0.08);
  near(
    replay.matrix.flat().reduce((a, b) => a + b, 0),
    1,
  );
  assert.equal(replayShots(review, { home: 1, away: 1 }), null);
  assert.equal(replayShots(review, null), null);
});
test("A replay needs complete modeled chances and a reconciled score, with no own goals", () => {
  for (const bad of [null, undefined, NaN, -0.01, 1.01]) {
    const review = reviewShots({
      ...scored,
      shots: scored.shots.map((s, i) => (i === 1 ? { ...s, vegaXg: bad } : s)),
    });
    assert.equal(review.hasVega, false);
    assert.equal(replayShots(review, counts), null);
    assert.deepEqual(shotWindow(review, "all", "vega").timeline.total, {
      home: 0.8,
      away: 0.35,
    });
  }
  assert.equal(replayShots(reviewShots(match), counts), null);
  assert.equal(
    replayShots(
      reviewShots({ ...scored, home: { id: "a", score: 2 } }),
      counts,
    ),
    null,
  );
  const own = reviewShots({
    ...scored,
    shots: [
      { teamId: "b", minute: 5, isOwnGoal: true },
      ...scored.shots.slice(1),
    ],
  });
  assert.equal(replayShots(own, { home: 1, away: 1 }), null);
  const certain = reviewShots({
    ...scored,
    shots: [{ teamId: "a", minute: 3, isGoal: true, vegaXg: 1 }],
  });
  assert.equal(replayShots(certain, { home: 1, away: 0 }).home, 1);
  const many = reviewShots({
    ...scored,
    home: { id: "a", score: 11 },
    shots: Array.from({ length: 11 }, (_, i) => ({
      teamId: "a",
      minute: i + 1,
      isGoal: true,
      vegaXg: 1,
    })),
  });
  const tail = replayShots(many, { home: 11, away: 0 });
  assert.equal(tail.actual.probability, 1);
  assert.equal(tail.matrix.length, 6);
  assert.equal(tail.matrix[5][0], 1);
});
test("Win probability changes match the score, minute and beneficiary without merging simultaneous events", () => {
  const { goals } = reviewShots(scored);
  const event = { side: "home", minute: 8, label: "1–0", from: 0.41, to: 0.63 };
  const change = goalChanges(goals, { goals: [event] }).get(goals[0].id);
  assert.equal(change.from, 0.41);
  assert.equal(change.to, 0.63);
  assert.equal(goalChanges(goals, null).size, 0);
  for (const other of [
    { minute: 9 },
    { side: "away" },
    { label: "0–1" },
    { from: null },
    { to: NaN },
  ]) {
    assert.equal(
      goalChanges(goals, { goals: [{ ...event, ...other }] }).size,
      0,
    );
  }
  assert.equal(
    goalChanges(goals, { goals: [event, { ...event, label: "2–0" }] }).size,
    0,
  );
  assert.equal(
    goalChanges(goals, { goals: [event], reds: [{ minute: 8 }] }).size,
    0,
  );
  assert.equal(
    goalChanges([{ ...goals[0], side: "away", ownGoal: true }], {
      goals: [event],
    }).size,
    1,
  );
});
