import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lensStyles } from "../dashboard/frontend/src/components/match-lens-styles.js";

const analyses = readFileSync(
  new URL(
    "../dashboard/frontend/src/components/MatchAnalyses.jsx",
    import.meta.url,
  ),
  "utf8",
);

// Safari throws past 100 address changes in 10 seconds: one drag of « Intervalle » took the match page down.
test("LK-4 moving the interval of an analysis writes the address once the hand has stopped", () => {
  const ranges = [
    ...analyses.matchAll(/onRange=\{\([^)]*\) =>\s*(\w+)\(/g),
  ].map((m) => m[1]);
  assert.deepEqual(ranges, ["setAsked", "setAsked"]);
  assert.match(analyses, /setTimeout\(\(\) => change\(asked\), 400\)/);
});

test("both handles of the interval show: the upper slider has no box of its own", () => {
  const rule = lensStyles.match(
    /^\.vx-range input\[type=range\]:is\(\*,:focus-visible\) \{([^}]*)\}/m,
  )?.[1];
  assert.match(rule ?? "", /background:transparent/);
  assert.match(rule ?? "", /border:0/);
});
