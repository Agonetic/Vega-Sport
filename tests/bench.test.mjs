// « Banc de touche » (docs/FAILURE_MODES_TOOLS.md, BT-1 to BT-6), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import { ctmcOutcome } from "../dashboard/shared/inplay.js";
import { bench, opening, PLANS, WORTH } from "../dashboard/frontend/src/services/bench.js";

const model = { version: "inplay-v3", profile: [0.135, 0.141, 0.156, 0.183, 0.16, 0.165, 0.06], down: 0.545, up: 1.605, ahead: 1, behind: 1 };
const near = (a, b, by = 1e-9, what = "") => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const make = (more = {}) => bench({ rates: [1.5, 1.2], model, tempo: { close: [0.7, 0.7], open: [1.4, 1.4] }, worth: "league", ...more });

test("BT-1 the usual game all along is the live model", () => {
  for (const reds of [[0, 0], [1, 0], [0, 2]]) {
    const b = make({ reds });
    for (const minute of [0, 33, 60, 89, 90]) for (const diff of [-2, 0, 1]) {
      const live = ctmcOutcome(1.5, 1.2, minute, Math.max(diff, 0), Math.max(-diff, 0), ...reds, model);
      b.kept("usual", minute, diff).chances.forEach((p, i) => near(p, live[i], 1e-9, `${minute} ${diff}`));
    }
  }
});

test("BT-2 following the plan is worth at least any single plan", () => {
  for (const worth of ["league", "cup"]) {
    const b = make({ worth });
    for (let minute = 0; minute < 96; minute += 7) for (let diff = -3; diff <= 3; diff++)
      for (const plan of PLANS) assert.ok(b.best(minute, diff).value >= b.kept(plan, minute, diff).value - 1e-12, `${worth} ${minute} ${diff} ${plan}`);
  }
});

test("BT-2 behind late in the game one opens up, ahead one closes", () => {
  const b = make();
  assert.equal(b.plan(85, -1), "open");
  assert.equal(b.plan(85, 1), "close");
  assert.ok(opening(b, -1) < 85);
});

test("BT-3 a plan that changes nothing is never advised", () => {
  const b = make({ tempo: { close: [1, 1], open: [1, 1] } });
  for (let minute = 0; minute < 96; minute += 5) for (let diff = -3; diff <= 3; diff++) assert.equal(b.plan(minute, diff), "usual");
  assert.equal(opening(b, -1), null);
  // Conceding far more than one scores is not worth it when level.
  assert.notEqual(make({ tempo: { close: [0.7, 0.7], open: [1.05, 2.5] } }).plan(60, 0), "open");
});

test("BT-4 a draw is worth a third in a league, half in a tie", () => {
  assert.deepEqual(WORTH, { league: [3, 1, 0], cup: [1, 0.5, 0] });
  const chances = make().kept("usual", 70, 0).chances;
  near(make().kept("usual", 70, 0).value, 3 * chances[0] + chances[1], 1e-12);
  near(make({ worth: "cup" }).kept("usual", 70, 0).value, chances[0] + chances[1] / 2, 1e-12);
});

test("BT-6 the chances add up to one, for every plan", () => {
  const b = make({ reds: [1, 1] });
  for (const minute of [0, 45, 90, 97]) for (let diff = -8; diff <= 8; diff++) {
    near(b.best(minute, diff).chances.reduce((x, y) => x + y, 0), 1);
    for (const plan of PLANS) near(b.kept(plan, minute, diff).chances.reduce((x, y) => x + y, 0), 1);
  }
});
