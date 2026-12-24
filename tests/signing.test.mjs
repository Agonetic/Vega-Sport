// « Recruter » (docs/FAILURE_MODES_TOOLS.md, SG-1 and SG-2).
import test from "node:test";
import assert from "node:assert/strict";
import { frontier, spaced } from "../dashboard/frontend/src/services/signing.js";

test("SG-1 the frontier holds only signings that no cheaper one matches", () => {
  const rows = [[80, 3], [20, 1], [50, 0.5], [60, 2], [20, 0.4], [90, 3], [10, -1]].map(([value, gain]) => ({ value, gain }));
  assert.deepEqual(frontier(rows).map((r) => [r.value, r.gain]), [[20, 1], [60, 2], [80, 3]]);
  assert.deepEqual(frontier([{ value: 5, gain: -2 }]), []);
  assert.deepEqual(frontier([]), []);
});

test("SG-2 the players looked at go down the ranking, each once", () => {
  const rows = Array.from({ length: 50 }, (_, i) => i), out = spaced(rows, 20);
  assert.equal(new Set(out).size, 20);
  assert.deepEqual(out.slice(0, 8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(out.at(-1), 49);
  assert.deepEqual(spaced(rows.slice(0, 6), 20), rows.slice(0, 6));
});

test("SG-8 and SG-9 the limits of price and age; an unknown age is never a young one", async () => {
  const { affordable, AGES } = await import("../dashboard/frontend/src/services/signing.js");
  const rows = [{ id: "old", value: 1, age: 34 }, { id: "young", value: 40, age: 21 }, { id: "dear", value: 90, age: 24 }, { id: "unknown", value: 5, age: null }, { id: "edge", value: 60, age: 30 }];
  const ids = (limits) => affordable(rows, limits).map((r) => r.id);
  assert.deepEqual(ids({ budget: 60, age: 30 }), ["young", "edge"]);
  assert.deepEqual(ids({ budget: 60, age: 20 }), []);
  assert.deepEqual(ids({ budget: 200, age: AGES.most }), ["old", "young", "dear", "unknown", "edge"]);
  assert.ok(AGES.start === 30 && AGES.least < AGES.start && AGES.start < AGES.most);
});
