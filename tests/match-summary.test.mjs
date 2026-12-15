// Failure modes for a shared shot selection:
// - Period changes must keep shot ids stable despite duplicate or absent feed ids.
// - Missing coordinates and xG are independent. Never give an own goal xG,
//   count a shootout as match play or infer scores from a partial goal feed.
// - Extra time, stoppage time and localized half filters must keep event order.
import test from "node:test";
import assert from "node:assert/strict";
import {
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
