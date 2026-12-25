// The model order is not the current rank: never borrow another club's
// totals, or read a truncated vector of places. A stale prediction must stay
// readable, beside the points it starts from.
import test from "node:test";
import assert from "node:assert/strict";
import { forecastTable } from "../dashboard/frontend/src/services/league-review.js";

const teams = Array.from({ length: 8 }, (_, i) => ({
  id: "t_" + i,
  name: "Team " + i,
  points: 0,
  played: 1,
  projectedPoints: 35 - i,
  places: [0.2, 0.12, 0.14, 0.12, 0.1, 0.1, 0.05, 0.17],
}));
const official = [...teams]
  .reverse()
  .map(({ id, name, played, points }, i) => ({
    id,
    name,
    played,
    points,
    position: i + 1,
  }));
const fixtures = [
  {
    id: "m_a",
    home_team: teams[0],
    away_team: teams[1],
    status: "finished",
    date: "2026-01-01",
    score_home: 2,
    score_away: 0,
    xg_home: 1.55,
    xg_away: 0.44,
  },
];

test("the projection is joined to the table by id, its own totals beside the published ones", () => {
  const byId = (id, table) => forecastTable(teams, fixtures, table).find((t) => t.id === id);
  // The published table agrees with the projection's totals: nothing to say.
  assert.deepEqual([byId("t_0", official).modelPoints, byId("t_0", official).modelPlayed], [null, 1]);
  assert.deepEqual(byId("t_0", official).places, teams[0].places);
  // The table has moved on for one club only: that club's row says what the projection starts from.
  const moved = official.map((t) => (t.id === "t_0" ? { ...t, played: 2, points: 3 } : t));
  assert.deepEqual([byId("t_0", moved).modelPoints, byId("t_1", moved).modelPoints], [0, null]);
  // Results alone, without a published table, never make a projection look out of date.
  assert.equal(byId("t_0", []).modelPoints, null);
});
test("reject malformed distributions, apart from true zero", () => {
  const input = teams.map((t, i) => ({
    ...t,
    places: [
      [1],
      null,
      [-1, 2, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, null, 0, 0, 0, 0, 0, 1],
      [0, 0, 0, 0, 1, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 0, 0],
    ][i],
  }));
  const rows = forecastTable(input, [], []);
  assert.ok(rows.slice(0, 5).every((r) => r.places === null));
  assert.deepEqual(rows.slice(5).map((r) => r.places), input.slice(5).map((t) => t.places));
  assert.equal(rows[0].id, "t_0");
});
