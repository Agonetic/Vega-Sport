// Failure modes: swapping flanks, assigning all of columns 5 and 10 to one
// third, or treating missing matches as empty activity. A corrupt grid must
// never produce plausible shares by renormalizing only the readable cells.
import test from "node:test";
import assert from "node:assert/strict";
import {
  duelZones,
  duelLane,
} from "../dashboard/frontend/src/services/duel-zones.js";

const input = {
  length: 16,
  width: 12,
  requested: 5,
  covered: 3,
  actions: 20,
  cells: [
    [15, 11, 6],
    [0, 3, 5],
    [6, 4, 4],
    [6, 0, 1],
    [11, 8, 2],
    [4, 7, 2],
  ],
};

test("keeps sparse coordinates and actual coverage with right flank at y=0", () => {
  const cells = Object.freeze([...input.cells]);
  assert.deepEqual(duelZones({ ...input, cells }), {
    actions: 20,
    requested: 5,
    covered: 3,
    cells: [
      { x: 0, y: 3, count: 5, share: 25 },
      { x: 4, y: 7, count: 2, share: 10 },
      { x: 6, y: 0, count: 1, share: 5 },
      { x: 6, y: 4, count: 4, share: 20 },
      { x: 11, y: 8, count: 2, share: 10 },
      { x: 15, y: 11, count: 6, share: 30 },
    ],
    sides: [30, 30, 40],
    thirds: [35, 25, 40],
  });
});

test("the two boundary columns contribute exact fractions before rounding", () => {
  const data = duelZones({
    ...input,
    actions: 4,
    cells: [
      [5, 0, 1],
      [10, 0, 3],
    ],
  });
  assert.deepEqual(data.sides, [100, 0, 0]);
  [100 / 12, 200 / 3, 25].forEach((value, i) =>
    assert.ok(Math.abs(value - data.thirds[i]) < 1e-10),
  );
});

test("a uniform pitch splits equally every way and preserves all active cells", () => {
  const cells = Array.from({ length: 192 }, (_, i) => [
    i % 16,
    Math.floor(i / 16),
    1,
  ]);
  const data = duelZones({ ...input, covered: 5, actions: 192, cells });
  assert.equal(data.cells.length, 192);
  for (const share of [...data.thirds, ...data.sides])
    assert.ok(Math.abs(share - 100 / 3) < 1e-10);
});

test("rejects empty or inconsistent presence metadata and action totals", () => {
  assert.equal(duelZones(null), null);
  assert.equal(duelZones(undefined), null);
  for (const invalid of [
    { length: 12 },
    { width: 16 },
    { covered: 0 },
    { covered: 6 },
    { covered: 1.5 },
    { requested: 0 },
    { requested: 201 },
    { requested: "5" },
    { covered: 21, requested: 21 },
    { actions: 0 },
    { actions: 19 },
    { actions: 21 },
    { actions: "20" },
    { cells: null },
    { cells: [] },
  ])
    assert.equal(duelZones({ ...input, ...invalid }), null);
});

test("rejects ambiguous or malformed cells even if the total appears correct", () => {
  for (const cells of [
    [
      [1, 1, 7],
      [1, 1, 13],
    ],
    [[16, 0, 20]],
    [[0, 12, 20]],
    [[0, -1, 20]],
    [[-1, 0, 20]],
    [[1.5, 0, 20]],
    [[0, "0", 20]],
    [[0, 0, "20"]],
    [
      [0, 0, 21],
      [0, 1, -1],
    ],
    [
      [0, 0, 0.5],
      [0, 1, 19.5],
    ],
    [[0, 0, NaN]],
    [[0, 0, 20, 1]],
    [[0, 0]],
    [null],
    [[0, 0, 20], {}],
  ])
    assert.equal(duelZones({ ...input, cells }), null);
});

// A selected flank has its own denominator. With no actions it has no rate.
test("inside a lane only actions in that lane count towards final-third activity", () => {
  const z = duelZones(input);
  assert.equal(duelLane(z, 0).finalThird, 0);
  assert.equal(duelLane(z, 2).finalThird, 100);
  assert.equal(duelLane(z, null).finalThird, 40);
  const thin = duelZones({ ...input, actions: 3, cells: [[10, 0, 3]] });
  assert.equal(duelLane(thin, 1).finalThird, null);
  assert.equal(Math.round(duelLane(thin, 0).finalThird), 33);
});
