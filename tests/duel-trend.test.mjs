// The season rows run newest first. Rolling rates must respect unequal playing
// time and actual zeroes. A missing metric or short window must leave a gap
// on the same appearance, never shift neighbouring dates or fabricate a zero.
import test from "node:test";
import assert from "node:assert/strict";
import { duelTrend } from "../dashboard/frontend/src/services/duel-trend.js";

const game = (i, stats) => ({
  matchId: "m" + i,
  date: "2026-03-" + String(i).padStart(2, "0"),
  minutes: 45,
  npxg: 0,
  xa: 0,
  ...stats,
});

test("rolls by appearance in chronological order, weighted by minutes", () => {
  const games = Object.freeze(
    [
      game(6, { minutes: 90, npxg: 2 }),
      game(5, { xa: 1 }),
      game(4),
      game(3),
      game(2),
      game(1, { npxg: 1 }),
    ].map(Object.freeze),
  );
  const keys = Object.freeze(["npxg", "xa"]);
  assert.deepEqual(duelTrend(games.slice(0, 4), keys), []);
  const [first, last] = duelTrend(games, keys);
  assert.deepEqual(first, {
    matchId: "m5",
    date: "2026-03-05",
    minutes: 225,
    parts: { npxg: 0.4, xa: 0.4 },
    value: 0.8,
  });
  assert.deepEqual(last, {
    matchId: "m6",
    date: "2026-03-06",
    minutes: 270,
    parts: { npxg: 2 / 3, xa: 1 / 3 },
    value: 1,
  });
});

test("one missing observation invalidates exactly five overlapping windows", () => {
  for (const xa of [undefined, null, NaN, Infinity, "0"]) {
    const games = Array.from({ length: 11 }, (_, i) =>
      game(11 - i, i === 5 ? { xa } : {}),
    );
    const trend = duelTrend(games, ["npxg", "xa"]);
    assert.deepEqual(
      trend.map((p) => p.value),
      [0, null, null, null, null, null, 0],
    );
    assert.deepEqual(trend[1], {
      matchId: "m6",
      date: "2026-03-06",
      minutes: 225,
      parts: { npxg: null, xa: null },
      value: null,
    });
  }
});

test("a single rate needs five appearances and at least 180 known minutes", () => {
  const point = (minutes) =>
    duelTrend(
      [
        game(5, { minutes, saves: 2 }),
        ...[4, 3, 2, 1].map((i) => game(i, { minutes: 30, saves: 0 })),
      ],
      ["saves"],
    )[0];
  assert.equal(point(59).value, null);
  assert.equal(point(60).value, 1);
  assert.deepEqual(point(60).parts, { saves: 1 });
  assert.equal(point(NaN).value, null);
  assert.equal(point(Infinity).value, null);
});
