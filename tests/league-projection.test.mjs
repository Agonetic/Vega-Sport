// The model order is not the current rank. Never borrow another club's
// history, or sum a truncated vector as if its tail meant the final two.
// Points corrections belong to the official table. A stale prediction
// must stay readable without attributing newer xPts to that model run.
import test from "node:test";
import assert from "node:assert/strict";
import {
  forecastTable,
  sortForecast,
} from "../dashboard/frontend/src/services/league-review.js";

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

test("join current rank and observed xPts by id, keeping model totals, bottom two and bottom three distinct", () => {
  const [leader] = forecastTable(teams, fixtures, official);
  assert.equal(leader.position, 8);
  assert.equal(leader.points, 0);
  assert.equal(leader.log.length, 1);
  assert.ok(leader.xpts > 1.5);
  assert.equal(leader.title, 0.2);
  assert.ok(Math.abs(leader.top4 - 0.58) < 1e-10);
  assert.ok(Math.abs(leader.bottom2 - 0.22) < 1e-10);
  assert.ok(Math.abs(leader.bottom3 - 0.32) < 1e-10);
});
test("an out-of-date forecast or missing schedule cannot fabricate current form or xPts", () => {
  const [leader] = forecastTable(teams, fixtures, []);
  assert.equal(leader.position, null);
  assert.equal(leader.xpts, null);
  assert.deepEqual(leader.log, []);
  assert.deepEqual(forecastTable(teams, [], [])[0].upcoming, []);
});
test("reject malformed distributions and keep unavailable values last, apart from true zero", () => {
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
  assert.ok(
    rows
      .slice(0, 5)
      .every((r) => !r.places && r.title === null && r.bottom2 === null),
  );
  assert.equal(rows[5].title, 0);
  assert.equal(sortForecast(rows, "bottom2")[0].id, "t_6");
  assert.equal(sortForecast(rows, "title")[0].id, "t_7");
  assert.equal(sortForecast(rows, "top4")[1].id, "t_5");
  assert.equal(sortForecast(rows, "projectedPoints")[0].id, "t_0");
  assert.equal(rows[0].id, "t_0");
});
