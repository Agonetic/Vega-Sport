// « Pépites » (docs/FAILURE_MODES_TOOLS.md, FD-1 to FD-4), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import { funnel, PROFILES, rate } from "../dashboard/frontend/src/services/finds.js";
import { LEVELS } from "../dashboard/frontend/src/services/true-level.js";

const player = (id, minutes, per90) => ({ id, name: id, role: { group: "O" }, minutes, stats: Object.fromEntries(Object.entries(per90).map(([k, v]) => [k, { sum: (v * minutes) / 90, count: Math.ceil(minutes / 90), minutes }])) });

test("FD-1 a substitute's great half-hour does not beat a proven season", () => {
  const keys = ["shots"], hot = player("hot", 60, { shots: 9 }), proven = player("proven", 2400, { shots: 4 });
  const [first, second] = rate([hot, proven], keys, "O");
  assert.equal(first.player.id, "proven");
  assert.ok(first.chance > 0.8 && second.chance < first.chance);
  assert.ok(second.raw > first.raw);
});

test("FD-2 the funnel narrows with the minutes, around the role's average", () => {
  const few = funnel("shots", "O", 180), many = funnel("shots", "O", 2700);
  assert.ok(few.high - few.low > many.high - many.low);
  assert.ok(few.low >= 0 && few.average === LEVELS.shots.O[0] && many.low < few.average && many.high > few.average);
});

test("FD-3 a profile joins its measures on one scale", () => {
  const both = player("both", 1800, { shots: 4, touchesBox: 8 }), one = player("one", 1800, { shots: 6, touchesBox: 1 });
  const [first] = rate([one, both], ["shots", "touchesBox"], "O");
  assert.equal(first.player.id, "both");
  for (const [, keys] of Object.entries(PROFILES.O)) for (const key of keys) assert.ok(LEVELS[key], key);
});

test("FD-4 a player without the measure is left out of it", () => {
  const list = rate([player("none", 900, { shots: 3 }), player("ok", 900, { tackles: 2 })], ["tackles"], "O");
  assert.deepEqual(list.map((r) => r.player.id), ["ok"]);
});

test("FD-2 the cone of a whole profile narrows too, and is tighter than that of one measure", async () => {
  const { cone } = await import("../dashboard/frontend/src/services/finds.js");
  assert.ok(cone(["shots", "touchesBox", "xg"], "O", 300) > cone(["shots", "touchesBox", "xg"], "O", 2000));
  assert.ok(cone(["shots", "shots"], "O", 900) < cone(["shots"], "O", 900));
  assert.ok(Number.isFinite(cone(["passAccuracy", "duelRate"], "M", 900)));
});
