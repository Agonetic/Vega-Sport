// A finished match without a single shot (a preliminary round, a small league) kept the Analyses
// tab on « Chargement des analyses… » for ever: its actions are only read when it has shots, and a
// read that is never asked says « loading » for as long as it is not asked.
//
// Failure modes (written before the fix):
//  E1 finished, no shot            → the actions are not asked: nothing to wait for.
//  E2 finished, shots not read yet → not asked either; the page waits on the shots' own state.
//  E3 not finished                 → not asked: nothing to wait for.
//  E4 finished with shots          → asked: waits while the read is on its way.
//  E5 the read fails (404, network) → no longer waits, and has no actions.
//  E6 the read answers empty       → no longer waits, and has no actions.
//  E7 the plan does not open them  → not asked, nothing to wait for; while the plan is read, it waits.
import test from "node:test";
import assert from "node:assert/strict";
import {
  React,
  compile,
  renderToStaticMarkup,
} from "./support/render-component.mjs";

const stub = new Proxy(
  {},
  { get: (_, name) => (name === "__esModule" ? true : () => null) },
);

async function windows(match, rows, answer, access = "open") {
  const asked = [];
  // As hooks/useMatchSection.js: a read that is not enabled stays `loading`, without data.
  const useMatchSection = (_, section, enabled = true) => {
    asked.push(enabled);
    assert.equal(section, "advanced/actions");
    return enabled ? answer : { loading: true, data: null };
  };
  const { useEventWindows } = await compile("components/MatchPhases.jsx", {
    "../services/format.js": stub,
    "../hooks/useMatchSection.js": {
      __esModule: true,
      default: useMatchSection,
    },
    "../hooks/useAccess.js": { useAccess: () => access },
    "../services/match-clock.js": stub,
    "../services/match-xg.js": stub,
    "../services/match-phases.js": {
      matchPhases: (data) => (data?.actions?.length ? data : null),
    },
    "./MatchStudio.jsx": stub,
    "./HomeCommon.jsx": stub,
    "./Hint.jsx": stub,
    "./MatchSummaryShots.jsx": stub,
    "./UI.jsx": stub,
    "./SelectPill.jsx": stub,
  });
  let result;
  renderToStaticMarkup(
    React.createElement(() => {
      result = useEventWindows(match, rows);
      return null;
    }),
  );
  return { ...result, asked: asked.at(-1) };
}

const finished = { id: "m_v0762063", status: "finished" };
const shots = [{ id: "s1", side: "home" }];
const reading = { loading: true, data: null };

test("E1-E3 a match whose actions are not asked has nothing to wait for", async () => {
  for (const [name, match, rows] of [
    ["no shot", finished, []],
    ["shots not read", finished, undefined],
    ["to play", { ...finished, status: "not_started" }, shots],
    ["live", { ...finished, status: "in_play" }, shots],
    ["no match", null, shots],
  ]) {
    const { asked, loading, data } = await windows(match, rows, reading);
    assert.deepEqual(
      { asked, loading, data },
      { asked: false, loading: false, data: null },
      name,
    );
  }
});

test("E4 a match with shots waits while its actions are read", async () => {
  const { asked, loading } = await windows(finished, shots, reading);
  assert.deepEqual({ asked, loading }, { asked: true, loading: true });
});

test("E5-E6 a failed or empty read no longer waits", async () => {
  for (const answer of [
    { loading: false, data: null, error: new Error("HTTP 404") },
    { loading: false, data: { actions: [] } },
  ]) {
    const { asked, loading, data } = await windows(finished, shots, answer);
    assert.deepEqual(
      { asked, loading, data },
      { asked: true, loading: false, data: null },
    );
  }
});

test("E7 without the plan the actions are not asked", async () => {
  const answer = { loading: true, data: null };
  const locked = await windows(finished, [{}], answer, "locked");
  assert.deepEqual([locked.asked, locked.loading, locked.data], [false, false, null]);
  const pending = await windows(finished, [{}], answer, "pending");
  assert.deepEqual([pending.asked, pending.loading], [false, true]);
});
