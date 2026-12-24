import test from "node:test";
import assert from "node:assert/strict";
import { outlookRows } from "../dashboard/frontend/src/services/league-outlook.js";
import { addAxes } from "../dashboard/frontend/src/services/league-axes.js";

// Failure cases: partial or stale summaries can bias a club's average, a
// home/away swap can assign its opponent's shots, and a missing value on one
// side must not erase a covered metric on the other or become an invented zero.
const team = (id) => ({ id, name: "Team " + id });
const fixture = (n, h, a) => ({
  id: "m" + n,
  date: "2026-08-0" + n,
  status: "finished",
  home_team: team(h),
  away_team: team(a),
  score_home: 1,
  score_away: 0,
  xg_home: 1.5,
  xg_away: 0.5,
});
const games = [fixture(1, "a", "b"), fixture(2, "c", "a")];
const rows = outlookRows(games);
const values = {
  shots_inside_box: [9, 0],
  total_shots: [14, 6],
  ShotsOnTarget: [5, 2],
  expected_goals_on_target: [1.5, 0.5],
  BallPossesion: [60, 40],
  big_chance: [3, 0],
  passes: [612, 400],
  touches_opp_box: [37, 25],
  corners: [6, 3],
  expected_goals_open_play: [1.25, 0.25],
  expected_goals_set_play: [0.25, 0.125],
};
const summaries = games.map((g) => ({
  id: g.id,
  status: g.status,
  home: { ...g.home_team, score: g.score_home },
  away: { ...g.away_team, score: g.score_away },
  coverage: { teamStatsReliable: true },
  stats: Object.entries(values).map(([key, [home, away]]) => ({
    key,
    home,
    away,
  })),
}));
const find = (data, id = "a") => data.find((row) => row.id === id);
test("map the league feed by id, taking each side only within its selected window", () => {
  const snapshot = structuredClone(rows);
  const [one, two] = summaries;
  const data = addAxes(rows, [two, { ...one, id: "another" }, one, one]);
  assert.deepEqual(rows, snapshot);
  assert.deepEqual(
    data.map((r) => r.id),
    rows.map((r) => r.id),
  );
  const a = find(data);
  assert.equal(a.xg, 1);
  assert.equal(a.shotsIn, 4.5);
  assert.equal(a.totalShotsAgainst, 10);
  const selected = outlookRows(games, [], "all", 1);
  const b = find(addAxes(selected, summaries));
  const expected = {
    shotsIn: 0,
    totalShots: 6,
    sot: 2,
    xgot: 0.5,
    possession: 40,
    bigChances: 0,
    passes: 400,
    touchesBox: 25,
    corners: 3,
    open: 0.25,
    set: 0.125,
  };
  for (const [k, v] of Object.entries(expected)) {
    assert.equal(b[k], v, k);
    assert.equal(find(data, "c")[k + "Against"], v, k);
    assert.equal(find(data, "c")[k], b[k + "Against"], k);
  }
  assert.equal(b.shotsInAgainst, 9);
});
test("reject missing, unfinished, untrusted or mismatched summaries and incomplete rows", () => {
  const [one, two] = summaries;
  for (const change of [
    { id: "unknown" },
    { status: "in_play" },
    { coverage: { teamStatsReliable: false } },
    { home: team("x") },
    { away: team("x") },
    { stats: [] },
    { stats: null },
  ]) {
    const data = addAxes(rows, [one, { ...two, ...change }]);
    assert.equal(find(data).shotsIn, null);
    assert.equal(find(data).totalShotsAgainst, null);
    assert.equal(find(data, "b").totalShots, 6);
  }
  const [stale, idle] = addAxes(
    [
      { ...find(rows), played: 3 },
      { id: "x", played: 0, log: [] },
    ],
    summaries,
  );
  assert.equal(stale.sot, null);
  assert.equal(idle.sot, null);
  assert.equal(find(addAxes(rows, [])).passes, null);
});
test("missing and implausible values affect only the incomplete metric and side", () => {
  for (const value of [null, undefined, NaN, Infinity, -1, "9"]) {
    const data = structuredClone(summaries);
    data[0].stats.find((s) => s.key === "shots_inside_box").home = value;
    data[0].stats.find((s) => s.key === "corners").reliable = false;
    data[0].stats.find((s) => s.key === "BallPossesion").home = 125;
    const a = find(addAxes(rows, data));
    assert.equal(a.shotsIn, null);
    assert.equal(a.shotsInAgainst, 4.5);
    assert.equal(a.possession, null);
    assert.equal(a.corners, null);
    assert.equal(a.totalShots, 10);
  }
});
