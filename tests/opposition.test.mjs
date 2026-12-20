// Failure modes: mixing up venue and direction, leaking the current fixture or
// later results, losing real zeroes, using missing/flagged stats as zero, and
// comparing a partial live total as though it were a full-match forecast.
import test from "node:test";
import assert from "node:assert/strict";
import { clubSummary } from "../dashboard/frontend/src/services/club-analysis.js";
import { liveStatRows } from "../dashboard/frontend/src/services/match-live.js";
import { oppositionRows } from "../dashboard/frontend/src/services/opposition.js";

const a = { id: "a", name: "A" };
const b = { id: "b", name: "B" };
const other = { id: "c", name: "C" };
const game = (day, home, away, left, right, reliable = true) => ({
  id: "m" + day,
  timeUtc: `2026-09-${day}T16:00:00Z`,
  status: "finished",
  home: { ...home, score: 2 },
  away: { ...away, score: 0 },
  stats: [{ key: "shots_inside_box", home: left, away: right }],
  coverage: { teamStatsReliable: reliable },
});
const before = game(20, a, b, 99, 99);
const data = {
  matches: [
    game(10, a, other, 30, 2),
    game(11, a, other, 0, 3),
    game(12, other, a, 5, 6),
    game(13, a, other, 6, 1),
    game(14, other, b, 4, 8),
    game(15, b, other, 7, 0),
    game(16, other, b, 5, 12),
    game(17, a, other, null, null),
    game(18, a, other, 99, 99, false),
    { ...game(19, a, other, 99, 99), status: "not_started" },
    before,
    game(21, b, a, 99, 99),
  ],
};
const clubs = {
  home: clubSummary(data, a.id, { before }),
  away: clubSummary(data, b.id, { before }),
};

test("opposition uses the last N games, then counts only observed values for each metric", () => {
  const rows = oppositionRows(clubs, { limit: 5 });
  const box = rows.find((row) => row.key === "shots_inside_box");
  assert.deepEqual(
    box.attack.series.map((p) => p.value),
    [0, 6, 6, null, null],
  );
  assert.equal(box.attack.count, 3);
  assert.equal(box.attack.mean, 4);
  assert.equal(box.defence.mean, 3);
  assert.equal(box.matchesAtLevel, 2); // 4 and 5 conceded, including equality
  assert.equal(rows.find((r) => r.key === "goals").attack.count, 5);
  assert.equal(
    rows.some((r) => r.key === "expected_goals"),
    false,
  );
  assert.equal(oppositionRows(clubs).find((r) => r.key === "shots_inside_box").attack.mean, 10.5);
});

test("switching attack reverses both histories and live totals, even with feed teams out of order", () => {
  const feed = {
    stats: [
      { teamId: b.id, shotsInsideBox: 0, xg: 0 },
      { teamId: a.id, shotsInsideBox: 8, xg: 0.9 },
    ],
  };
  const live = { stats: liveStatRows(feed, before), score: { home: 2, away: 1 } };
  const rows = oppositionRows(clubs, { limit: 5, side: "away", live });
  const box = rows.find((row) => row.key === "shots_inside_box");
  assert.deepEqual(
    box.attack.series.map((p) => p.value),
    [8, 7, 12],
  );
  assert.deepEqual(
    box.defence.series.map((p) => p.value),
    [3, 5, 1, null, null],
  );
  assert.equal(box.current, 0);
  assert.equal(rows.find((r) => r.key === "goals").current, 1);
  assert.equal(oppositionRows(clubs, { live }).find((r) => r.key === box.key).current, 8);
  const handedOff = { stats: liveStatRows({ ...feed, families: { stats: "core" } }, before) };
  assert.equal(oppositionRows(clubs, { live: handedOff }).find((r) => r.key === box.key).current, null);
});

test("partial coverage keeps the observed side, withholds sparse comparisons and never invents history", () => {
  const sparse = {
    home: clubSummary(
      { matches: [{ ...game(10, a, other, 2, 1), home: { ...a, score: 0, xg: 1.3 } }] },
      a.id,
    ),
    away: clubs.away,
  };
  const rows = oppositionRows(sparse);
  const xg = rows.find((row) => row.key === "expected_goals");
  assert.equal(xg.attack.mean, 1.3);
  assert.equal(xg.defence.mean, null);
  assert.equal(xg.matchesAtLevel, null);
  assert.equal(rows.find((r) => r.key === "shots_inside_box").matchesAtLevel, null);
  assert.equal(rows.find((r) => r.key === "goals").attack.mean, 0);
  assert.deepEqual(oppositionRows({ home: clubs.home, away: { ...b, forms: [] } }), []);
  assert.deepEqual(oppositionRows({ home: clubs.home, away: clubs.home }), []);
});
