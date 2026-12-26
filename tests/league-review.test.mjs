import test from "node:test";
import assert from "node:assert/strict";
import { outlookRows } from "../dashboard/frontend/src/services/league-outlook.js";

// Official deductions must survive a form or venue lookup. An unplayed
// match, a duplicate or missing xG must never invent expected points.
const club = (id) => ({ id, name: "Club " + id });
function game(id, h, a, goals, against, xg, xa, day) {
  return {
    id,
    home_team: club(h),
    away_team: club(a),
    date: "2026-10-0" + day,
    status: goals == null ? "not_started" : "finished",
    score_home: goals,
    score_away: against,
    xg_home: xg,
    xg_away: xa,
  };
}
const first = game("first", "a", "b", 2, 1, 1.8, 0.2, 1);
const matches = [
  game("future", "a", "c", null, null, null, null, 6),
  game("second", "c", "a", 0, 0, 1.4, 0.4, 2),
  first,
  first,
];
const official = [
  { ...club("a"), position: 1, played: 2, points: 3 },
  { ...club("c"), position: 2, played: 1, points: 1 },
  { ...club("b"), position: 3, played: 1, points: 0 },
];
const find = (split = "all", data = matches, rows = official) =>
  outlookRows(data, rows, split).find((r) => r.id === "a");
test("published points and rank survive deductions and venue splits use the club's perspective", () => {
  const all = find(),
    home = find("home"),
    away = find("away");
  assert.equal(all.points, 3);
  assert.equal(all.position, 1);
  assert.deepEqual(
    all.log.map((r) => [r.id, r.points, r.xg, r.xga]),
    [
      ["first", 3, 1.8, 0.2],
      ["second", 1, 0.4, 1.4],
    ],
  );
  assert.equal(home.points, 3);
  assert.equal(away.points, 1);
  assert.equal(all.xpts, home.xpts + away.xpts);
  assert.ok(home.xpts > 2 && away.xpts < 1);
  assert.deepEqual(
    all.upcoming.map((m) => m.id),
    ["future"],
  );
  assert.equal(all.gap, all.points - all.xpts);
});
test("missing and partial chance data stay unavailable rather than lowering the xPts total", () => {
  const partial = find("all", [first, { ...matches[1], xg_away: null }]);
  assert.equal(partial.xpts, null);
  assert.equal(partial.gap, null);
  assert.equal(partial.log[1].xpts, null);
  assert.equal(find("all", [first]).xpts, null);
  assert.equal(find("all", [first], []).points, 3);
  assert.ok(find("all", [game("zero", "a", "b", 0, 0, 0, 0, 1)], []).xpts === 1);
});
