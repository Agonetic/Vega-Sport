// « Quand attaquer ? » (docs/FAILURE_MODES_TOOLS.md, BT-1 to BT-8).
import test from "node:test";
import assert from "node:assert/strict";
import { CTMC_MAX_DIFF, STOPPAGE_MIX, ctmcOutcome, ctmcReader } from "../dashboard/shared/inplay.js";
import { bench, dismissals, nextPlan, PLANS, spells } from "../dashboard/frontend/src/services/bench.js";

const model = { version: "inplay-v3", profile: [0.135, 0.141, 0.156, 0.183, 0.16, 0.165, 0.06], down: 0.545, up: 1.605, ahead: 1, behind: 1 };
const near = (a, b, by = 1e-9, what = "") => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const make = (more = {}) => bench({ rates: [1.5, 1.2], model, tempo: { close: [0.7, 0.7], open: [1.4, 1.4] }, worth: "league", ...more });
const same = { close: [1, 1], open: [1, 1] };

test("BT-1 when no choice changes anything, holding any of them is the live model", () => {
  for (const reds of [[0, 0], [1, 0], [0, 2]]) {
    const b = make({ reds, tempo: same });
    for (const minute of [0, 33, 60, 89, 90]) for (const diff of [-2, 0, 1]) {
      const live = ctmcOutcome(1.5, 1.2, minute, Math.max(diff, 0), Math.max(-diff, 0), ...reds, model);
      for (const plan of PLANS) b.hold(plan, minute, diff).chances.forEach((p, i) => near(p, live[i], 1e-9, `${plan} ${minute} ${diff}`));
    }
  }
});

test("the transitions for a minute share its goal profile", () => {
  let reads = 0;
  const profile = model.profile.slice();
  for (const [i, share] of model.profile.entries())
    Object.defineProperty(profile, i, { get() { reads++; return share; } });
  const game = make({ model: { ...model, profile } });
  for (const plan of PLANS) game.hold(plan, 0, 0);
  assert.ok(reads > 0 && reads <= game.last + 1, `${reads} profile reads for ${game.last + 1} minutes`);
});

test("BT-1/5 the live model is matched at every minute, including stoppage and score limits", () => {
  const rates = [1.73, 1.14], reds = [3, 1], game = make({ rates, reds, tempo: same, worth: "cup" });
  const read = ctmcReader(...rates, model);
  for (let minute = 0; minute <= game.last + 1; minute++) {
    // The live reader already knows the game continued. The bench includes a possible whistle right now.
    const left = STOPPAGE_MIX.filter(([added]) => minute <= 90 + added);
    const now = left.find(([added]) => minute === 90 + added);
    const over = now ? now[1] / left.reduce((t, [, w]) => t + w, 0) : 0;
    for (let diff = -CTMC_MAX_DIFF - 1; diff <= CTMC_MAX_DIFF + 1; diff++) {
      const expected = read(minute, Math.max(diff, 0), Math.max(-diff, 0), ...reds, Math.max(0, minute - 90));
      for (const actual of [game.best(minute, diff), game.hold("open", minute, diff)]) {
        actual.chances.forEach((p, i) => {
          const stopped = Number(i === 1 - Math.sign(diff));
          near(p, over * stopped + (1 - over) * expected[i], 1e-9, `${minute} ${diff}`);
        });
        assert.equal(actual.value, actual.chances[0] + actual.chances[1] / 2);
      }
    }
  }
});

test("BT-1 a choice always right is held for the whole game, at its own pace", () => {
  // More goals for, none against: attacking is right at every score, so holding it is the live model at that pace.
  const game = make({ tempo: { close: [0.5, 2], open: [1.6, 0.5] } }), read = ctmcReader(1.5 * 1.6, 1.2 * 0.5, model);
  for (const minute of [0, 40, 75, 89]) for (const diff of [-2, -1, 0]) {
    const live = read(minute, 0, -diff, 0, 0, 0);
    game.hold("open", minute, diff).chances.forEach((p, i) => near(p, live[i], 1e-9, `${minute} ${diff}`));
    assert.equal(game.advice(minute, diff), "open");
  }
});

test("BT-2 changing choice at any minute is worth at least any choice held", () => {
  for (const worth of ["league", "cup"]) {
    const b = make({ worth });
    for (let minute = 0; minute < 96; minute += 7) for (let diff = -3; diff <= 3; diff++)
      for (const plan of PLANS) assert.ok(b.best(minute, diff).value >= b.hold(plan, minute, diff).value - 1e-12, `${worth} ${minute} ${diff} ${plan}`);
  }
  const redCards = make({ reds: [1, 1] });
  for (const minute of [0, 45, 90, 97]) for (let diff = -8; diff <= 8; diff++) {
    near(redCards.best(minute, diff).chances.reduce((x, y) => x + y, 0), 1);
    for (const plan of PLANS) near(redCards.hold(plan, minute, diff).chances.reduce((x, y) => x + y, 0), 1);
  }
});

test("BT-2 behind late in the game one attacks, ahead one defends", () => {
  const b = make();
  assert.equal(b.advice(85, -1), "open");
  assert.equal(b.advice(85, 1), "close");
  assert.equal(b.advice(84, -1), "open", "and not for the last minutes alone");
});

test("BT-3 a choice that changes nothing is never advised", () => {
  const b = make({ tempo: same });
  for (let minute = 0; minute < 96; minute += 5) for (let diff = -3; diff <= 3; diff++) assert.equal(b.advice(minute, diff), "usual");
  assert.equal(nextPlan(b.advice, 0, -1), null);
  // Conceding far more than one scores is not worth it when level.
  assert.notEqual(make({ tempo: { close: [0.7, 0.7], open: [1.05, 2.5] } }).advice(60, 0), "open");
});

test("BT-3 a tiny advantage keeps the usual game, equal improvements prefer defending", () => {
  const tied = (x) => make({ tempo: { close: [x, x], open: [x, x] } });
  const small = tied(1 + 1e-8), clear = tied(1.4);
  assert.ok(small.hold("open", small.last, -1).value > small.hold("usual", small.last, -1).value);
  assert.equal(small.advice(small.last, -1), "usual");
  assert.equal(clear.advice(clear.last, -1), "close");
});

test("minutes and scores out of range are read at the nearest one", () => {
  const game = make();
  assert.deepEqual(game.best(-1, -999), game.best(0, -CTMC_MAX_DIFF));
  assert.deepEqual(game.hold("open", 999, 0), { chances: [0, 1, 0], value: 1 });
});

test("a later read uses the original inputs, and a reader cannot change a figure", () => {
  const profile = model.profile.slice(), tempo = { close: [0.7, 0.7], open: [1.4, 1.4] };
  const game = make({ model: { ...model, profile }, tempo }), control = make();
  const later = game.hold("open", 72, 0);
  profile.fill(0);
  tempo.open.fill(0);
  later.chances.fill(0);
  for (const diff of [0, -2, 1]) for (const minute of [72, 71, 96, 12, 88, 0])
    assert.deepEqual(game.hold("open", minute, diff), control.hold("open", minute, diff));
});

test("BT-4 a draw is worth a third in a league, half in a tie", () => {
  for (const [worth, draw, win] of [["league", 1, 3], ["cup", 0.5, 1]]) {
    const { chances, value } = make({ worth }).hold("usual", 70, 0);
    near(value, win * chances[0] + draw * chances[1], 1e-12);
  }
});

// Two even sides, with the page's own assumptions: level, one defends first and attacks later.
const even = make({ rates: [1.42, 1.41], tempo: { close: [1 / 1.3, 1 / 1.5], open: [1.3, 1.5] } });

test("BT-7 the change of advice is the first minute whose choice is another, within the ninety", () => {
  const b = even;
  let seen = 0;
  for (let diff = -3; diff <= 3; diff++) for (let minute = 0; minute <= 90; minute += 3) {
    const next = nextPlan(b.advice, minute, diff), now = b.advice(minute, diff);
    const end = next?.minute ?? 90;
    for (let m = minute; m < end; m++) assert.equal(b.advice(m, diff), now, `${minute} ${diff} ${m}`);
    if (!next) continue;
    seen++;
    assert.ok(next.minute < 90 && next.plan !== now);
    assert.equal(b.advice(next.minute, diff), next.plan);
  }
  assert.ok(seen > 0);
});

test("BT-8 the board, the sentence and the three bars give the same advice", () => {
  for (let diff = -2; diff <= 2; diff++) {
    const row = spells(even.advice, diff, 95);
    assert.deepEqual([row[0].from, row.at(-1).to], [0, 95]);
    for (const [i, { plan, from, to }] of row.entries()) {
      assert.equal(from, i ? row[i - 1].to : 0);
      assert.notEqual(plan, row[i - 1]?.plan);
      for (let m = from; m < to; m++) {
        const worth = PLANS.map((p) => even.hold(p, m, diff).value);
        near(worth[PLANS.indexOf(plan)], Math.max(...worth), 1e-9, `${diff} ${m}`);
      }
    }
  }
  assert.ok(spells(even.advice, 0).length > 1, "level, the advice changes during the match");
});

test("the board marks each dismissal at its minute", () => {
  assert.deepEqual(dismissals([{ kind: "goal", minute: 3 }, { kind: "red", minute: 39 }, { kind: "red", minute: 90, added: 3 }]), [39, 93]);
  assert.deepEqual(dismissals(undefined), []);
});
