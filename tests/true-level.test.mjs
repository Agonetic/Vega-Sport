// What a figure is worth (docs/FAILURE_MODES_RELIABILITY.md), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import { ahead, CARRY, atLeastNext, belief, exposure, LEVELS, path, place, sampleOf, sampleOfTotals, STATS, toSettle } from "../dashboard/frontend/src/services/true-level.js";

const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const rows = (n, stats, minutes = 90) => Array.from({ length: n }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, minutes, ...(typeof stats === "function" ? stats(i) : stats) }));

test("TL-1 a hot start stays near the role's average", () => {
  const b = belief("goals", "O", sampleOf("goals", rows(2, { goals: 1.5 })));
  near(b.raw, 1.5);
  assert.ok(b.value > LEVELS.goals.O[0] && b.value < 0.4, String(b.value));
});

test("TL-2 with more minutes the belief joins the figure and tightens", () => {
  let last = null;
  for (const n of [2, 10, 40, 400]) {
    const b = belief("shots", "O", sampleOf("shots", rows(n, { shots: 5 })));
    if (last) assert.ok(b.value > last.value && b.high - b.low < last.high - last.low && b.weight > last.weight);
    last = b;
  }
  near(last.value, 5, 0.1);
});

test("TL-3 the range is never empty nor below zero", () => {
  for (const stat of STATS) for (const role of ["D", "M", "O"]) {
    const none = belief(stat, role, { sum: 0, exposure: 0 });
    near(none.value, LEVELS[stat][role][0], 1e-6);
    assert.equal(none.weight, 0);
    assert.ok(none.low >= 0 && none.high > none.low, `${stat}.${role}`);
  }
});

test("TL-4 finishing is not a measure on offer", () => {
  assert.ok(!STATS.some((s) => /finish/i.test(s)));
  for (const stat of STATS) for (const role of ["D", "M", "O"]) assert.ok(LEVELS[stat][role].every((v) => Number.isFinite(v) && v > 0), `${stat}.${role}`);
});

test("TL-5 success rates are weighed by attempts", () => {
  const few = sampleOf("passAccuracy", rows(3, { passesAccurate: 5, passesAttempted: 5 })), many = sampleOf("passAccuracy", rows(30, { passesAccurate: 45, passesAttempted: 50 }));
  assert.equal(few.exposure, 15);
  const [a, b] = [few, many].map((s) => belief("passAccuracy", "M", s));
  near(a.raw, 100);
  assert.ok(a.value < b.value, `${a.value} ${b.value}`);
  assert.ok(b.high <= 100);
});

test("TL-6 being ahead is a chance, symmetrical, and fewer fouls is ahead", () => {
  const unknown = belief("shots", "O", { sum: 0, exposure: 0 });
  near(ahead("shots", unknown, unknown), 0.5);
  const a = belief("shots", "O", sampleOf("shots", rows(20, { shots: 4 }))), b = belief("shots", "O", sampleOf("shots", rows(20, { shots: 2 })));
  assert.ok(ahead("shots", a, b) > 0.95);
  near(ahead("shots", a, b) + ahead("shots", b, a), 1);
  const rough = belief("fouls", "D", sampleOf("fouls", rows(20, { fouls: 3 }))), clean = belief("fouls", "D", sampleOf("fouls", rows(20, { fouls: 0.5 })));
  assert.ok(ahead("fouls", clean, rough) > 0.95);
  assert.ok(place("fouls", "D", clean).value > 0.8);
});

test("TL-7 no belief for a goalkeeper, nor for an unknown role", () => {
  assert.equal(belief("shots", "G", { sum: 1, exposure: 10 }), null);
  assert.equal(belief("shots", undefined, { sum: 1, exposure: 10 }), null);
});

test("TL-8 a match without the statistic counts for nothing", () => {
  const s = sampleOf("touches", [...rows(4, { touches: 50 }), { minutes: 90, touches: null }, { minutes: 0, touches: 0 }]);
  assert.deepEqual([s.sum, s.exposure, s.matches], [200, 4, 4]);
  // The feed leaves xA empty when there is none: a match with other figures is a zero.
  assert.equal(sampleOf("xa", [{ minutes: 90, touches: 40, xa: null }]).exposure, 1);
  assert.equal(exposure("shots", { minutes: 45 }), 0.5);
});

test("TL-9 the next matches come from the belief", () => {
  const b = belief("goals", "O", sampleOf("goals", rows(10, { goals: 1 })));
  const spread = atLeastNext(b, 10);
  near(spread[0], 1, 1e-9);
  for (let i = 1; i < spread.length; i++) assert.ok(spread[i] <= spread[i - 1] + 1e-12);
  const mean = spread.slice(1).reduce((x, y) => x + y, 0);
  near(mean, 10 * b.value, 0.15);
  assert.ok(mean < 9);
  // The path: one belief per match, the last one being today's.
  const steps = path("goals", "O", rows(10, { goals: 1 }));
  assert.equal(steps.length, 10);
  near(steps.at(-1).value, b.value);
});

test("TL-10 totals and matches give the same belief", () => {
  const list = rows(12, (i) => ({ shots: i % 4, touches: 40, passesAccurate: 30, passesAttempted: 40, duelsWon: 3, duelsLost: 2 }), 80);
  const total = (key) => ({ sum: list.reduce((t, r) => t + r[key], 0), count: 12, minutes: 960 });
  const stats = Object.fromEntries(["shots", "passesAccurate", "passesAttempted", "duelsWon", "duelsLost"].map((k) => [k, total(k)]));
  for (const key of ["shots", "passAccuracy", "duelRate"]) {
    const a = belief(key, "M", sampleOf(key, list)), b = belief(key, "M", sampleOfTotals(key, stats));
    near(a.value, b.value);
    near(a.sd, b.sd);
  }
  assert.equal(sampleOfTotals("tackles", stats).exposure, 0);
});

test("TL-11 the matches needed to settle a comparison", () => {
  const at = (v, n) => belief("shots", "O", sampleOf("shots", rows(n, { shots: v })));
  assert.equal(toSettle("shots", "O", "O", at(4, 30), at(1, 30)), 0);
  const some = toSettle("shots", "O", "O", at(3.4, 8), at(2.2, 8));
  assert.ok(some > 0 && some <= 38, String(some));
  assert.equal(toSettle("shots", "O", "O", at(2.51, 20), at(2.5, 20)), Infinity);
});

test("TL-12 last season counts, at a discount, and never in the figure on show", () => {
  const now = rows(5, { goals: 1 }), before = rows(34, { goals: 0.9 });
  const alone = belief("goals", "O", sampleOf("goals", now)), both = belief("goals", "O", sampleOf("goals", now), sampleOf("goals", before));
  near(both.raw, 1);
  assert.ok(both.value > alone.value && both.weight > alone.weight && both.sd < alone.sd);
  const merged = belief("goals", "O", { sum: 5 + CARRY * 34 * 0.9, exposure: 5 + CARRY * 34 });
  near(both.value, merged.value);
  near(belief("goals", "O", sampleOf("goals", now), { sum: 0, exposure: 0 }).value, alone.value);
  near(path("goals", "O", now, sampleOf("goals", before)).at(-1).value, both.value);
});
