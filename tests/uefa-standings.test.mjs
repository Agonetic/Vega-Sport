import test from "node:test";
import assert from "node:assert/strict";
import {
  hasUefaStandings,
  uefaSeasonYear,
} from "../dashboard/frontend/src/services/uefa-standings.js";

test("supports the three European competitions and validates season identity", () => {
  assert.equal(uefaSeasonYear("2025/2026"), 2026);
  assert.equal(uefaSeasonYear("2025/2027"), null);
  assert.equal(uefaSeasonYear("2020/2021"), null);
  assert.ok(hasUefaStandings("l_38d9HA", "2025/2026"));
  assert.ok(hasUefaStandings("l_2WZ2tt", "2021/2022"));
  assert.equal(hasUefaStandings("l_4WFCIZ", "2025/2026"), false);
});
