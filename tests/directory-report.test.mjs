// Risks: a partial xG feed must not make an uncovered goal look like finishing
// overperformance. A player with several competitions must be ranked against
// the right position group using that same league's own numbers.
import test from "node:test";
import assert from "node:assert/strict";
import {
  pairedFinishing,
  reportLeague,
  positionReport,
} from "../dashboard/frontend/src/services/directory-report.js";

test("the two marks and gap share observed matches and minutes in all three modes", () => {
  const profile = {
    matches: 4,
    minutes: 310,
    stats: {
      goals: { sum: 5, count: 4 },
      finishing: { sum: -1, goals: 0, xg: 1, count: 2, minutes: 120 },
    },
  };
  for (const [mode, expected] of [
    ["total", 1],
    ["perMatch", 0.5],
    ["per90", 0.75],
  ]) {
    assert.deepEqual(pairedFinishing(profile, mode), {
      goals: 0,
      xg: expected,
      gap: -expected,
      count: 2,
    });
  }
  profile.stats.finishing.minutes = 0;
  assert.equal(pairedFinishing(profile, "per90"), null);
  profile.stats.finishing.xg = null;
  assert.equal(pairedFinishing(profile, "total"), null);
  assert.equal(pairedFinishing({ stats: {} }, "total"), null);
});

test("prioritize a domestic league over a cup and respect a competition-only selection", () => {
  assert.equal(reportLeague(["l_0bfbkO", "l_0ErfuF"]), "l_0ErfuF");
  assert.equal(reportLeague(["l_0bfbkO"]), "l_0bfbkO");
  assert.equal(reportLeague([]), null);
});

test("rank the league profile by position per 90, preserving small groups and missing stats", () => {
  const pool = Array.from({ length: 34 }, (_, i) => ({
    id: "p_" + i,
    role: { group: i === 32 ? "M" : "O" },
    minutes: i === 33 ? 269 : 270,
    matches: 3,
    stats: { goals: { sum: i, minutes: 270, count: 3 } },
    ratios: {},
  }));
  const r = positionReport(pool, "p_31");
  assert.equal(r.count, 32);
  assert.ok(r.metrics.find((m) => m.key === "goals").percentile > 95);
  assert.equal(r.metrics.find((m) => m.key === "xg").percentile, null);
  assert.equal(
    positionReport(pool, "p_32").metrics.every((m) => m.percentile === null),
    true,
  );
  assert.equal(
    positionReport(pool, "p_33").metrics.every((m) => m.percentile === null),
    true,
  );
  assert.equal(positionReport(pool, "p_gone"), null);
});
