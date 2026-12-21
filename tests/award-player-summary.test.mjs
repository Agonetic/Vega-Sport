import test from "node:test";
import assert from "node:assert/strict";
import { awardPlayerSummary } from "../dashboard/frontend/src/services/award-player-summary.js";

// A bench listing, old season, duplicate match or different player must not
// change exposure. Missing tracking cannot count as zero or dilute a rate.
const season = "2026/2027",
  id = "p_3mrDnB";
const game = (n, extra = {}) => ({
  playerId: id,
  matchId: "m_" + n,
  season,
  date: "2026-10-0" + n,
  minutes: 90,
  starter: true,
  statsReliable: true,
  goals: 0,
  ...extra,
});
const summarize = (rows) => awardPlayerSummary(rows, id, season);

// Archive snapshots were published overnight. A game on the publication
// date or without a reliable date cannot count toward either player's rates.
test("An archived comparison only uses games prior to the snapshot day", () => {
  const rows = [
    game(1, { goals: 1 }),
    game(2, { goals: 3 }),
    game(3, { goals: 4 }),
    game(4, { date: null }),
    game(5, { date: "" }),
    game(6, { date: "0" }),
  ];
  const data = awardPlayerSummary(rows, id, season, "2026-10-02");
  assert.equal(data.count, 1);
  assert.equal(data.minutes, 90);
  assert.equal(data.metric("goals").rate, 1);
  assert.deepEqual(
    data.recent.map((g) => g.matchId),
    ["m_1"],
  );
  assert.equal(summarize(rows).count, 6);
});

test("Award profile counts only the selected player's unique minutes and sorts the last five by date", () => {
  const data = summarize([
    game(2),
    game(5),
    game(1),
    game(3),
    game(6, { minutes: 15, starter: false }),
    game(4),
    game(4),
    game(7, { minutes: 0 }),
    game(8, { season: "2025/2026" }),
    game(9, { playerId: "other" }),
  ]);
  assert.equal(data.count, 6);
  assert.equal(data.minutes, 465);
  assert.equal(data.starts, 5);
  assert.deepEqual(
    data.recent.map((a) => a.matchId),
    ["m_2", "m_3", "m_4", "m_5", "m_6"],
  );
});
test("Award profile matches the denominator to each metric, preserves zero and distinguishes absent coverage", () => {
  const data = summarize([
    game(1, { xa: 0.5 }),
    game(2, { xa: null }),
    game(3, { minutes: 30, xa: 0 }),
    game(4, { xa: 45, statsReliable: false }),
  ]);
  assert.deepEqual(data.metric("xa"), {
    total: 0.5,
    minutes: 120,
    rate: 0.375,
  });
  assert.deepEqual(data.metric("goals"), { total: 0, minutes: 210, rate: 0 });
  assert.equal(data.metric("saves"), null);
  assert.equal(summarize([]).metric("goals"), null);
});
