// docs/FAILURE_MODES_TOOLS.md § 8.
import assert from "node:assert/strict";
import test from "node:test";
import { sameScale } from "../dashboard/frontend/src/services/nations.js";

const at = (date, elo) => ({ date, elo });

test("WK-1 the curve starts after the change of scale", () => {
  const now = [at("2021-09-01", 2024), at("2021-09-04", 2010), at("2026-11-15", 2069)];
  assert.deepEqual(sameScale([at("1930-07-13", 1512), at("2021-06-28", 1667), ...now]), now);
  // Down as well as up, and only the last break counts.
  assert.deepEqual(sameScale([at("1", 1500), at("2", 1700), at("3", 1500), ...now]), now);
});

test("WK-2 one scale is left whole", () => {
  const old = [at("1998-06-10", 1600), at("1998-07-12", 1637)];
  assert.deepEqual(sameScale(old), old);
  assert.deepEqual(sameScale([]), []);
  assert.deepEqual(sameScale(undefined), []);
  // A real run of results climbs far without any jump.
  const climb = Array.from({ length: 20 }, (_, i) => at(String(i), 1500 + 30 * i));
  assert.deepEqual(sameScale(climb), climb);
});
