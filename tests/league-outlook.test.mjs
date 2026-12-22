import test from "node:test";
import assert from "node:assert/strict";
import { outlookRows } from "../dashboard/frontend/src/services/league-outlook.js";
import { outcomeChances } from "../dashboard/frontend/src/services/match-points.js";

// Failure cases: losing official deductions, counting a postponed game twice,
// taking the league's last N instead of each club's, or turning a missing xG
// into a zero.
const club = (id) => ({ id, name: "Club " + id });
const game = (day, home, away, gf, ga, xg, xga) => ({
  id: "m" + day,
  date: "2026-09-" + String(day).padStart(2, "0"),
  home_team: club(home),
  away_team: club(away),
  score_home: gf,
  score_away: ga,
  xg_home: xg,
  xg_away: xga,
  status: gf === undefined ? "not_started" : "finished",
});
const first = game(1, "a", "b", 2, 0, 0.5, 2);
const second = game(2, "b", "a", 1, 1, 1.5, 0.5);
const fixtures = [
  game(8, "b", "a"),
  game(1, "a", "b"),
  second,
  first,
  game(6, "a", "b"),
  first,
  game(4, "a", "b", 3, null, 2, 1),
  { ...game(5, "a", "b", 3, 0, 1, 0), status: "live" },
];
const official = [
  { ...club("b"), position: 1, points: 1, played: 2 },
  { ...club("a"), position: 2, points: 0, played: 2 },
];

test("keep the official table, validated scores, chronological logs and club perspective", () => {
  const [b, a] = outlookRows(fixtures, official);
  assert.deepEqual([a.id, a.points, a.position, a.ppg], ["a", 0, 2, 0]);
  assert.deepEqual([b.id, b.points, b.position, b.ppg], ["b", 1, 1, 0.5]);
  assert.deepEqual(
    a.log.map((m) => m.id),
    ["m1", "m2"],
  );
  assert.deepEqual(
    a.upcoming.map((m) => m.id),
    ["m6", "m8"],
  );
  assert.deepEqual(
    [a.gf, a.ga, a.winRate, a.xg, a.xga],
    [1.5, 0.5, 0.5, 0.5, 1.75],
  );
  assert.deepEqual(
    [b.gf, b.ga, b.winRate, b.xg, b.xga],
    [0.5, 1.5, 0, 1.75, 0.5],
  );
  assert.deepEqual([b.xrank, a.xrank, b.surprises, a.surprises], [1, 2, 1, 1]);
  assert.equal(
    a.xpts,
    outcomeChances(0.5, 2).xpts + outcomeChances(0.5, 1.5).xpts,
  );
  assert.equal(a.gap, -a.xpts);
});

test("venue precedes the per-club rolling window, preserving upcoming games and recalculating points", () => {
  const matches = Array.from({ length: 11 }, (_, i) =>
    game(i + 1, "a", "b" + i, i ? 1 : 0, 0, 1, 1),
  );
  matches.push(game(12, "c", "a", 2, 0, 3, 0), game(13, "c", "a"));
  matches.reverse();
  for (const n of [5, 10]) {
    const rows = outlookRows(matches, official, "home", n);
    const a = rows.find((t) => t.id === "a");
    assert.deepEqual(
      [a.position, a.played, a.points, a.wins],
      [1, n, 3 * n, n],
    );
    assert.deepEqual([a.goalsFor, a.surprises, a.ppg, a.winRate], [n, 0, 3, 1]);
    assert.equal(a.log[0].id, "m" + (12 - n));
    assert.deepEqual(
      a.upcoming.map((m) => m.id),
      ["m13"],
    );
    assert.equal(
      a.xpts,
      a.log.reduce((total, g) => total + g.xpts, 0),
    );
    const overall = outlookRows(matches, official, "all", n);
    assert.equal(overall.find((t) => t.id === "a").points, 3 * (n - 1));
    assert.equal(overall.find((t) => t.id === "b0").points, 1);
  }
  const away = outlookRows(fixtures, official, "away");
  assert.equal(away.find((t) => t.id === "a").points, 1);
});

test("missing, invalid and unplayed data cannot produce expected ranks, per-game rates or surprises", () => {
  for (const xg of [null, NaN, -1, 101]) {
    const [a] = outlookRows([first, { ...second, xg_home: xg }]);
    assert.equal(a.points, 4);
    assert.equal(a.gf, 1.5);
    for (const key of ["xpts", "xrank", "xg", "xga", "gap", "surprises"])
      assert.equal(a[key], null, key);
  }
  const [partial] = outlookRows([first], official);
  assert.equal(partial.xpts, null);
  assert.equal(partial.xg, null);
  assert.equal(partial.winRate, null);
  assert.equal(partial.gf, null);
  const [idle] = outlookRows([game(3, "a", "b")]);
  for (const key of [
    "xpts",
    "xrank",
    "xg",
    "xga",
    "gap",
    "surprises",
    "gf",
    "ga",
    "ppg",
    "winRate",
  ])
    assert.equal(idle[key], null, key);
  const rows = outlookRows([
    game(1, "a", "b", 1, 0, 0, 0),
    game(2, "c", "d", 0, 1, 0, 3),
  ]);
  const tied = rows.filter((t) => ["a", "b"].includes(t.id));
  assert.deepEqual(
    tied.map((t) => t.xrank),
    [2, 2],
  );
  assert.equal(tied[0].xg, 0);
  assert.equal(tied[0].surprises, 0);
  assert.equal(rows.find((t) => t.id === "c").xrank, 4);
});
