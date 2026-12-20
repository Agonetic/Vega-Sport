// A partial feed can cover different games for the same count/minutes.
// Keep real zero outcomes, reject empty denominators and missing observations.
// Ratios are per attempt or touch, unaffected by the comparison display basis.
import test from "node:test";
import assert from "node:assert/strict";
import { technicalRates } from "../dashboard/frontend/src/services/duel-technical.js";

const stat = (sum, count = 3, minutes = 215) => ({ sum, count, minutes });
const profile = {
  matches: 3,
  minutes: 215,
  stats: {
    shots: stat(20),
    xg: stat(3),
    shotsOnTarget: stat(5),
    xgot: stat(2),
    goals: stat(0),
    passesAttempted: stat(200),
    xa: stat(1),
    dribbles: stat(6),
    touches: stat(250),
  },
  ratios: {
    passAccuracy: { numerator: 150, denominator: 200, count: 3, minutes: 215 },
    duelRate: { numerator: 8, denominator: 12, count: 3, minutes: 215 },
  },
};

test("technical rates use totals and keep the sample behind each result", () => {
  const r = technicalRates(profile);
  assert.deepEqual(r.xgPerShot, { value: 0.15, numerator: 3, denominator: 20 });
  assert.equal(r.shotAccuracy.value, 25);
  assert.equal(r.xgotPerTarget.value, 0.4);
  assert.equal(r.conversion.value, 0);
  assert.equal(r.xaPer100.value, 0.5);
  assert.equal(r.dribblesPer100.value, 2.4);
  assert.equal(r.passAccuracy.value, 75);
  assert.equal(r.duelRate.denominator, 12);
});

test("matching partial counts are insufficient without aligned events", () => {
  const r = technicalRates({
    ...profile,
    stats: {
      ...profile.stats,
      xg: stat(1, 2, 170),
      shots: stat(10, 2, 170),
      xa: stat(1, 3, 170),
    },
  });
  assert.equal(r.xgPerShot, null);
  assert.equal(r.conversion, null);
  assert.equal(r.xaPer100, null);
  assert.equal(r.xgotPerTarget.value, 0.4);
});

test("no attempts, invalid data and absent metrics never become real rates", () => {
  const r = technicalRates({
    ...profile,
    stats: {
      shotsOnTarget: stat(0),
      xgot: stat(0),
      xg: stat(null),
      shots: stat(10),
      dribbles: stat(Infinity),
      touches: stat(1),
    },
    ratios: {
      passAccuracy: { numerator: 0, denominator: 0, count: 3, minutes: 215 },
      duelRate: { numerator: 1, denominator: 2, count: 1, minutes: 80 },
    },
  });
  assert.equal(r.shotAccuracy.value, 0);
  for (const [key, value] of Object.entries(r))
    if (key !== "shotAccuracy") assert.equal(value, null, key);
});

// A zero-attempt substitute appearance is ignored by the API's paired
// ratio accumulator but the complete raw counts still describe the season.
test("zero-attempt appearances preserve complete season rates", () => {
  const partial = { count: 2, minutes: 200 };
  const ratios = {
    passAccuracy: { ...profile.ratios.passAccuracy, ...partial },
    duelRate: { ...profile.ratios.duelRate, ...partial },
  };
  const stats = {
    ...profile.stats,
    passesAccurate: stat(150),
    duelsWon: stat(8),
    duelsLost: stat(4),
  };
  const r = technicalRates({ ...profile, stats, ratios });
  assert.equal(r.passAccuracy?.value, 75);
  assert.equal(r.duelRate?.denominator, 12);
  const missing = technicalRates({
    ...profile,
    ratios,
    stats: { ...stats, duelsLost: stat(4, 2, 200) },
  });
  assert.equal(missing.duelRate, null);
});
