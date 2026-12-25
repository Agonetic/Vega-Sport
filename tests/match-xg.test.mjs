// One xG per match (docs/FAILURE_MODES_MATCH_XG.md), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import * as summary from "../dashboard/frontend/src/services/match-summary.js";

const shot = (teamId, minute, xg, vegaXg, more = {}) => ({ id: `${teamId}${minute}`, teamId, playerId: "p", playerName: "P", minute, period: minute > 45 ? "SecondHalf" : "FirstHalf", type: "Miss", isGoal: false, isOnTarget: false, situation: "RegularPlay", x: 95, y: 34, xg, vegaXg, ...more });
const SHOTS = [shot("a", 10, 0.5, 0.2), shot("a", 60, 0.4, 0.3, { isGoal: true, type: "Goal", isOnTarget: true }), shot("b", 20, 0.1, 0.4), shot("b", 70, 0.1, 0.4), shot("b", 80, 0.1, 0.1)];
const match = (shots = SHOTS, more = {}) => ({ id: "m", home: { id: "a", name: "A", score: 1, xg: 0.62 }, away: { id: "b", name: "B", score: 0, xg: 0.31 }, shots, coverage: { shots: true, teamStatsReliable: true }, ...more });
const same = (key) => key;
const read = (m) => summary.reviewShots(m, same, same);

test("XG-2 the source's figure for every shot, or Agonetic's for every shot", () => {
  const full = read(match());
  assert.equal(full.xgModel, "xg");
  assert.deepEqual(full.rows.map((r) => r.shotXg).sort(), [0.1, 0.1, 0.1, 0.4, 0.5]);
  const holed = read(match(SHOTS.map((s, i) => (i === 2 ? { ...s, xg: null } : s))));
  assert.equal(holed.xgModel, "vega");
  assert.deepEqual(holed.rows.map((r) => r.shotXg).sort(), [0.1, 0.2, 0.3, 0.4, 0.4]);
  const none = read(match(SHOTS.map((s, i) => ({ ...s, xg: i ? s.xg : null, vegaXg: i === 1 ? null : s.vegaXg }))));
  assert.equal(none.xgModel, null);
  assert.ok(none.rows.every((r) => r.shotXg === null));
});

test("XG-3 the name follows the measure", () => {
  const td = (key) => (key === "match.xgVega" ? "xG Agonetic" : key);
  assert.equal(summary.xgName(read(match()), td), "xG");
  assert.equal(summary.xgName(read(match(SHOTS.map((s) => ({ ...s, xg: null })))), td), "xG Agonetic");
});

test("XG-1 and XG-4 a match's total is the team figure, or the shots' without one", () => {
  const review = read(match()), counts = { home: 2, away: 3 }, replay = summary.replayShots(review, counts);
  assert.deepEqual(summary.matchXg(review, replay), { home: 0.62, away: 0.31 });
  const near = (total, home, away) => { assert.ok(Math.abs(total.home - home) < 1e-9 && Math.abs(total.away - away) < 1e-9, JSON.stringify(total)); };
  for (const more of [{ coverage: { shots: true, teamStatsReliable: false } }, { home: { ...match().home, xg: null } }]) {
    const other = read(match(SHOTS, more));
    near(summary.matchXg(other, summary.replayShots(other, counts)), 0.9, 0.3);
  }
  assert.equal(summary.matchXg(read(match([], { home: { id: "a", score: 0 }, away: { id: "b", score: 0 } })), null), null);
});

test("XG-1 Agonetic's shots never carry the source's total", () => {
  const review = read(match(SHOTS.map((s) => ({ ...s, xg: null }))));
  const total = summary.matchXg(review, summary.replayShots(review, { home: 2, away: 3 }));
  assert.ok(Math.abs(total.home - 0.62) < 1e-9, "the site's figure stays the total");
});

test("XG-6 the headline compares the totals on show", () => {
  const replay = { total: { home: 0.9, away: 1.2 }, counts: { home: 5, away: 9 } };
  assert.equal(summary.creationComparison(replay), null);
  const said = summary.creationComparison(replay, { home: 1.5, away: 1.2 });
  assert.deepEqual([said.side, said.gap.toFixed(2), said.fewer], ["home", "0.30", 4]);
});

test("XG-7 an own goal has no xG and leaves the match whole", () => {
  const review = read(match([...SHOTS, shot("b", 88, null, null, { isOwnGoal: true, isGoal: true, type: "OwnGoal" })], { home: { id: "a", name: "A", score: 2, xg: 0.62 } }));
  assert.equal(review.xgModel, "xg");
  assert.equal(review.rows.find((r) => r.ownGoal).shotXg, null);
});
