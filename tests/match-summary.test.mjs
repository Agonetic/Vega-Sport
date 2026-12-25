// Failure modes for a shared shot selection:
// - Period changes must keep shot ids stable despite duplicate or absent feed ids.
// - Missing coordinates and xG are independent. Never give an own goal xG,
//   count a shootout as match play or infer scores from a partial goal feed.
// - Extra time, stoppage time and localized half filters must keep event order.
// Failure modes for the team xG beside the curve (the source publishes a team xG and an xG per
// shot that rarely add up: 592 of 680 team sides read on 23 December 2026 were over 0.02 apart):
// - The curve's totals contradict the other pages and nothing on the chart says so.
// - A rounding difference, up to 0.02 and floating point included, is reported as a contradiction.
// - The team figure of the whole match is printed beside one half's curve.
// - One side's team xG is unknown, or the source flags the statistics: half a pair, or a doubtful one.
// - No shot has an xG: a gap is measured against an empty curve.
// - The gap is measured on the source's shots while the curve draws Agonetic's xG.
import test from "node:test";
import assert from "node:assert/strict";
import {
  chanceMinute,
  creationComparison,
  comparableShots,
  sharedActivity,
  chanceOrigins,
  goalChanges,
  replayShots,
  replayWithoutMinute,
  reviewShots,
  shotWindow,
  teamXgBeside,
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

// The Agonetic model must not combine values with the other xG series, lose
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
/** The same shots without the source's figure: Agonetic's stands in for it (docs/FAILURE_MODES_MATCH_XG.md, XG-2). */
const vegaOnly = (match) => ({ ...match, shots: match.shots.map((s) => ({ ...s, xg: null })) });
test("Match replay uses the full joint distribution of the recorded Agonetic attempts", () => {
  const review = reviewShots(vegaOnly(scored));
  const view = shotWindow(review, "all", "vega");
  assert.equal(review.xgModel, "vega");
  assert.deepEqual(view.timeline.total, { home: 0.6, away: 0.2 });
  assert.deepEqual(shotWindow(review, "SecondHalf", "vega").timeline.total, {
    home: 0,
    away: 0.2,
  });
  // The source's figures, when it has them all, are the ones replayed.
  const source = reviewShots(scored);
  assert.deepEqual(shotWindow(source, "all").timeline.total, {
    home: 0.8,
    away: 0.35,
  });
  assert.deepEqual(replayShots(source, counts).total, { home: 0.8, away: 0.35 });
  assert.equal(source.rows[0].shotXg, 0.5);
  assert.equal(view.rows[0].shotXg, 0.6);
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
      shots: scored.shots.map((s, i) => (i === 1 ? { ...s, xg: null, vegaXg: bad } : s)),
    });
    assert.equal(review.xgModel, null);
    assert.equal(replayShots(review, counts), null);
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

// Failure modes: both feeds face right, a missing team is not zero activity,
// and unrelated coordinate systems must not be silently treated as acting_ltr.
test("compare teams on a single pitch, conserving both activity totals", () => {
  const grid = { length: 16, width: 12, frame: "acting_ltr" };
  const teams = [
    {
      side: "away",
      cells: [
        [15, 11, 7],
        [0, 0, 1],
      ],
    },
    {
      side: "home",
      cells: [
        [0, 0, 10],
        [1, 1, 2],
      ],
    },
  ];
  const cells = sharedActivity({ grid, teams });
  assert.equal(cells.length, 48);
  assert.deepEqual(cells[40], { home: 12, away: 7 });
  assert.deepEqual(cells[7], { home: 0, away: 1 });
  assert.equal(
    cells.reduce((sum, c) => sum + c.home + c.away, 0),
    20,
  );
  assert.equal(sharedActivity({ grid, teams: teams.slice(1) }), null);
  assert.equal(
    sharedActivity({ grid: { ...grid, frame: "unknown" }, teams }),
    null,
  );
  assert.equal(
    sharedActivity({ grid, teams: [teams[0], { side: "home", cells: [] }] }),
    null,
  );
});
// Failure modes: missing xG is not zero, and including the raw value in
// the Agonetic series or a shootout in either series would change the comparison.
test("situation totals follow exactly the selected xG model and half", () => {
  const review = reviewShots({
    ...match,
    shots: [
      { ...match.shots[0], situation: "RegularPlay", vegaXg: 0.2 },
      {
        ...match.shots[0],
        situation: "RegularPlay",
        minute: 10,
        period: "first_half",
        vegaXg: 0.4,
      },
      {
        ...match.shots[0],
        situation: "RegularPlay",
        minute: 12,
        period: "first_half",
        vegaXg: 0.1,
      },
    ],
  });
  const stood = reviewShots(vegaOnly({ ...match, shots: [...review.sources.values()] }));
  const all = chanceOrigins(shotWindow(stood, "all", "vega"));
  assert.equal(all.length, 1);
  assert.equal(all[0].away, 0.7);
  assert.equal(all[0].home, null);
  assert.equal(
    chanceOrigins(shotWindow(review, "FirstHalf", "xg"))[0].away,
    0.38,
  );
  assert.deepEqual(
    chanceOrigins({ timeline: { events: [] }, rows: review.rows }),
    [],
  );
});

// A provider can tag blocked shots as on target. Half totals can disagree
// with individual events. Do not overwrite published counts with a partial feed.
test("only replace shot counts from a reconciled feed, excluding blocked attempts and own goals", () => {
  const shots = [
    { teamId: "a", minute: 1, isGoal: true, period: "first_half" },
    {
      teamId: "b",
      minute: 2,
      isBlocked: true,
      isOnTarget: true,
      period: "first_half",
    },
    { teamId: "a", minute: 7, isOwnGoal: true, period: "first_half" },
    { teamId: "b", minute: 67, isOnTarget: true, period: "second_half" },
  ];
  const review = reviewShots({ ...match, shots });
  const first = shotWindow(review, "FirstHalf");
  const totals = { home: 1, away: 2 };
  assert.deepEqual(comparableShots(review, first, totals), {
    total_shots: { home: 1, away: 1 },
    ShotsOnTarget: { home: 1, away: 0 },
  });
  assert.equal(comparableShots(review, first, { home: 1, away: 4 }), null);
  assert.equal(comparableShots(review, first, null), null);
  assert.equal(
    comparableShots(
      { ...review, match: { ...match, coverage: { shots: false } } },
      first,
      totals,
    ),
    null,
  );
  const incomplete = reviewShots({
    ...match,
    shots: [{ teamId: "a", minute: 10 }],
  });
  assert.equal(
    comparableShots(incomplete, shotWindow(incomplete, "all"), {
      home: 1,
      away: 0,
    }).ShotsOnTarget,
    null,
  );
});

// A minute groups only that team's attempts at the same match clock. Do
// not infer a common possession, combine added-time minutes or count own goals.
test("isolate one club's shots at a minute and use the same shot model as the pitch", () => {
  const base = {
    teamId: "a",
    minute: 45,
    minuteAdded: 2,
    period: "first_half",
    vegaXg: 0.1,
    xg: 0.3,
  };
  const review = reviewShots({
    ...match,
    shots: [
      base,
      { ...base, vegaXg: 0.2 },
      { ...base, teamId: "b" },
      { ...base, minuteAdded: 1, vegaXg: 0.3 },
      { ...base, isOwnGoal: true },
    ],
  });
  const shot = review.rows.find(
    (r) => r.minuteAdded === 2 && r.side === "home",
  );
  const stood = reviewShots(vegaOnly({ ...match, shots: [...review.sources.values()] }));
  const group = chanceMinute(shotWindow(stood, "all", "vega"), stood.rows.find((r) => r.id === shot.id));
  assert.equal(group.count, 2);
  assert.equal(group.share, 50);
  assert.equal(group.xg.toFixed(2), "0.30");
  assert.equal(
    chanceMinute(shotWindow(review, "all", "xg"), shot).xg.toFixed(2),
    "0.60",
  );
  assert.equal(chanceMinute(shotWindow(review, "all"), review.rows[0]), null);
  assert.equal(
    chanceMinute(shotWindow(review, "all"), review.rows.at(-1)),
    null,
  );
});
// A comparison about more xG with fewer shots needs complete counts, a
// visible gap, and opposite directions. A missing side has no per-shot mean.
test("only describe a reversed shot advantage when the full data supports it", () => {
  const replay = {
    counts: { home: 17, away: 11 },
    total: { home: 1.382, away: 2.359 },
  };
  assert.deepEqual(creationComparison(replay), {
    side: "away",
    gap: 0.98,
    fewer: 6,
  });
  assert.equal(creationComparison(null), null);
  assert.equal(
    creationComparison({ ...replay, total: { home: 2.36, away: 1.38 } }),
    null,
  );
  assert.equal(
    creationComparison({ ...replay, total: { home: 1.3801, away: 1.382 } }),
    null,
  );
  assert.equal(
    creationComparison({ ...replay, counts: { home: 4, away: 4 } }),
    null,
  );
});

// Exclude the clock, not the whole situation. Remove shots from either
// team in that minute, with full-coverage and exact added-time safeguards.
test("replay one selected minute without confusing it with the score forecast", () => {
  const shot = {
    teamId: "a",
    minute: 45,
    minuteAdded: 2,
    period: "first_half",
    vegaXg: 0.2,
  };
  const review = reviewShots({
    ...match,
    shots: [
      shot,
      { ...shot, isGoal: true },
      { ...shot, teamId: "b", isGoal: true },
      { ...shot, teamId: "b", minuteAdded: 3, vegaXg: 0.35 },
    ],
  });
  const counts = { home: 2, away: 2 };
  const full = replayShots(review, counts);
  assert.ok(full);
  const without = replayWithoutMinute(review, counts, review.rows[0]);
  assert.deepEqual(without.counts, { home: 0, away: 1 });
  assert.equal(without.away, 0.35);
  assert.equal(without.draw, 0.65);
  assert.equal(without.home, 0);
  assert.equal(
    replayWithoutMinute(review, { home: 3, away: 2 }, review.rows[0]),
    null,
  );
  assert.equal(replayWithoutMinute(review, counts, undefined), null);
  assert.equal(
    replayWithoutMinute(review, counts, { ...review.rows[0], minute: null }),
    null,
  );
  assert.equal(
    replayWithoutMinute(review, counts, { ...review.rows[0], id: "missing" }),
    null,
  );
  assert.deepEqual(replayShots(review, counts), full);
});

test("The team xG stands beside a curve whose shots do not add up to it", () => {
  // Chelsea FC 0-2 Aston Villa FC, 21 December 2026: 1.628 and 1.75 by shot, 1.30 and 1.61 by team.
  const shot = (id, teamId, minute, xg, vegaXg) => ({
    id,
    teamId,
    minute,
    period: minute > 45 ? "second_half" : "first_half",
    xg,
    vegaXg,
  });
  const played = (home, away, shots, rest) => ({
    home: { id: "a", score: 0, xg: home },
    away: { id: "b", score: 0, xg: away },
    shots,
    ...rest,
  });
  const shots = [
    shot("1", "a", 30, 0.206, 0.4),
    shot("2", "a", 87, 0.622, 0.722),
    shot("3", "a", 91, 0.8, 0.9),
    shot("4", "b", 36, 0.835, 0.27),
    shot("5", "b", 62, 0.915, 0.775),
  ];
  const beside = (m, period = "all", model = "xg") =>
    teamXgBeside(m, shotWindow(reviewShots(m), period, model), period);
  const real = played(1.3, 1.61, shots);
  assert.deepEqual(beside(real), { home: 1.3, away: 1.61 });
  assert.equal(beside(real, "FirstHalf"), null);
  assert.equal(beside(real, "SecondHalf"), null);
  // One side apart is enough: the pair is read together.
  assert.deepEqual(beside(played(1.628, 1.61, shots)), {
    home: 1.628,
    away: 1.61,
  });
  // 1.628 - 1.608 is 0.02 plus a floating-point remainder.
  assert.equal(beside(played(1.608, 1.77, shots)), null);
  assert.equal(beside(played(1.628, 1.75, shots)), null);
  assert.equal(beside(played(null, 1.61, shots)), null);
  assert.equal(beside(played(1.3, undefined, shots)), null);
  assert.equal(
    beside(
      played(1.3, 1.61, shots, {
        coverage: { teamStatsReliable: false },
      }),
    ),
    null,
  );
  assert.equal(
    beside(
      played(
        1.3,
        1.61,
        shots.map((s) => ({ ...s, xg: null, vegaXg: null })),
      ),
    ),
    null,
  );
  // The source's shots add up here: Agonetic's are not on screen beside them (XG-2).
  const same = played(1.628, 1.75, shots);
  assert.equal(beside(same, "all", "vega"), null);
  assert.deepEqual(beside(vegaOnly(same), "all", "vega"), { home: 1.628, away: 1.75 });
});
