import test from "node:test";
import assert from "node:assert/strict";

import { liveForecast } from "../dashboard/frontend/src/services/forecasts.js";
import { ctmcOutcome, ctmcReader, outcome, remaining, lateShare, timeline } from "../dashboard/shared/inplay.js";

test("CC-415-5: frontend liveForecast routes inplay-v3 through ctmcOutcome while preserving v2 and extra-time", () => {
  const preMatch = { home: 0.45, draw: 0.27, away: 0.28 };
  const rates = { home: 1.6, away: 1.1 };
  const liveData = {
    status: "in_play",
    period: "second_half",
    minute: 68,
    minuteAdded: 0,
    score: { home: 1, away: 0 },
    reds: { home: 0, away: 1 },
  };
  const baseModel = {
    profile: [0.13, 0.14, 0.18, 0.16, 0.16, 0.16, 0.07],
    down: 0.6, up: 1.7, ahead: 0.85, behind: 1.15, rho: -0.03,
  };

  // inplay-v3 -> exact CTMC parity
  const v3 = liveForecast(preMatch, rates, liveData, { ...baseModel, version: "inplay-v3" });
  const [ch, cd, ca] = ctmcOutcome(1.6, 1.1, 68, 1, 0, 0, 1, { ...baseModel, version: "inplay-v3" }, 0);
  assert.equal(v3.isLive, true);
  assert.ok(Math.abs(v3.home - ch) < 1e-9, `v3 home ${v3.home} != ctmc ${ch}`);
  assert.ok(Math.abs(v3.draw - cd) < 1e-9, `v3 draw ${v3.draw} != ctmc ${cd}`);
  assert.ok(Math.abs(v3.away - ca) < 1e-9, `v3 away ${v3.away} != ctmc ${ca}`);

  // inplay-v2 -> preserves legacy outcome() path
  const v2 = liveForecast(preMatch, rates, liveData, { ...baseModel, version: "inplay-v2" });
  const [oh, od, oa] = outcome(1.6, 1.1, remaining(baseModel.profile, 68, 0), 1, 0, 0, 1, baseModel, -0.03, lateShare(baseModel.profile, 68, 0));
  assert.ok(Math.abs(v2.home - oh) < 1e-9);
  assert.ok(Math.abs(v2.draw - od) < 1e-9);
  assert.ok(Math.abs(v2.away - oa) < 1e-9);
  assert.ok(Math.abs(v3.home - v2.home) > 1e-4, "v3 CTMC should differ measurably from v2 Poisson");
});

const V3 = { version: "inplay-v3", profile: [0.13, 0.14, 0.18, 0.16, 0.16, 0.16, 0.07], down: 0.6, up: 1.7, ahead: 0.85, behind: 1.15 };
/** The model, and how many minutes the chain has walked: it reads one share of the profile for each. */
const counted = () => {
  const walked = { minutes: 0 };
  const profile = new Proxy(V3.profile, { get(shares, key) {
    if (/^\d+$/.test(String(key))) walked.minutes++;
    return shares[key];
  } });
  return { model: { ...V3, profile }, walked };
};

test("P2-2b: a curve walks the match once per state of dismissals, not once per minute", () => {
  const events = [{ minute: 10, added: 0, kind: "goal", side: "home" }, { minute: 64, added: 0, kind: "red", side: "away" }];
  const { model, walked } = counted();
  assert.equal(timeline(1.6, 1.1, events, model).length, 91);
  assert.ok(walked.minutes <= 2 * 98, `${walked.minutes} minutes walked`);
});

test("P2-2b: one moment walks only what is left of the match, once", () => {
  const { model, walked } = counted();
  ctmcOutcome(1.6, 1.1, 88, 1, 1, 0, 0, model);
  assert.equal(walked.minutes, 10);
});

test("P2-2b: a reader gives the same chances whatever it was asked before", () => {
  const read = ctmcReader(1.6, 1.1, V3);
  for (const state of [[80, 1, 0, 0, 0], [3, 0, 0, 0, 0], [80, 1, 0, 0, 1], [90, 2, 2, 1, 0, 5], [90, 2, 2, 1, 0], [80, 1, 0, 0, 0]])
    assert.deepEqual(read(...state), ctmcOutcome(1.6, 1.1, ...state.slice(0, 5), V3, state[5]));
});

test("P2-2b: two equal sides have exactly the same chance, so the odd point never moves between them", () => {
  for (let minute = 0; minute < 98; minute++) {
    const [home, , away] = ctmcOutcome(1.37, 1.37, Math.min(90, minute), 1, 1, 1, 1, V3, Math.max(0, minute - 90));
    assert.equal(home, away, `minute ${minute}`);
  }
});
