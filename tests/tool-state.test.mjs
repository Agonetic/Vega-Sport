// docs/FAILURE_MODES_TOOLS.md § 7.
import assert from "node:assert/strict";
import test from "node:test";
import {
  readState,
  writeState,
} from "../dashboard/frontend/src/services/tool-state.js";

const SHAPE = { equipe: "", minute: [60, 0, 90], ecart: [0, -3, 3] };

test("LK-1 the address gives the instrument its club and its moment", () => {
  assert.deepEqual(
    readState(SHAPE, new URLSearchParams("equipe=t_1cpjqO&minute=75&ecart=-1")),
    { equipe: "t_1cpjqO", minute: 75, ecart: -1 },
  );
});

test("LK-3 a broken address gives the defaults", () => {
  const start = { equipe: "", minute: 60, ecart: 0 };
  assert.deepEqual(readState(SHAPE, new URLSearchParams("")), start);
  assert.deepEqual(readState(SHAPE, null), start);
  assert.deepEqual(
    readState(SHAPE, new URLSearchParams("minute=abc&ecart=12&equipe=")),
    start,
  );
  assert.equal(readState(SHAPE, new URLSearchParams("minute=")).minute, 60);
});

test("LK-2 only what was chosen is written, the site's parameters stay", () => {
  const written = writeState(
    SHAPE,
    { equipe: "t_x", minute: 60, ecart: 2 },
    "?season=2026%2F2027&outil=banc&minute=80",
  );
  assert.equal(written, "?season=2026%2F2027&outil=banc&equipe=t_x&ecart=2");
  assert.equal(
    writeState(SHAPE, readState(SHAPE, null), "?equipe=t_x"),
    "",
  );
  // There and back.
  assert.deepEqual(readState(SHAPE, new URLSearchParams(written)), {
    equipe: "t_x",
    minute: 60,
    ecart: 2,
  });
});
