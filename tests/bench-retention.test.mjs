import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import v8 from "node:v8";
import vm from "node:vm";
import * as solver from "../dashboard/frontend/src/services/bench.js";
import * as format from "../dashboard/frontend/src/services/format.js";
import { openPage } from "./support/drive-component.mjs";
import { React } from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";

test("adjusting the bench lets go of past models while keeping those for each dismissal", async (t) => {
  v8.setFlagsFromString("--expose-gc");
  const collect = vm.runInNewContext("gc");
  const games = [];
  const { default: Bench } = tree({
    react: {
      ...React,
      useDeferredValue(value) {
        // Next can inline a separate factory back into the render. Even a getter
        // made in a helper can then keep the previous render alive.
        assert.notEqual(
          typeof value,
          "function",
          "defer only the model inputs",
        );
        return React.useDeferredValue(value);
      },
    },
    "i18n/tools.js": { useTools: () => ({ tl: (key) => key }) },
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ allCompetitions: [] }),
    },
    "components/HomeCommon.jsx": { clubLabel: String },
    "components/ToolView.jsx": () => null,
    "components/UI.jsx": { Segments: () => null },
    "components/analysis-kit.jsx": {
      ...format,
      Block: "section",
      Findings: "aside",
      Legend: "span",
    },
    "services/bench.js": {
      ...solver,
      bench(options) {
        const game = solver.bench(options);
        games.push(new WeakRef(game));
        return game;
      },
    },
  })("components/tools/Bench.jsx");
  const match = { home: { name: "North" }, away: { name: "South" } };
  const live = {
    status: "finished",
    rates: { home: 1.55, away: 1.25 },
    events: [
      { kind: "red", side: "home", minute: 22 },
      { kind: "red", side: "away", minute: 55 },
    ],
    inplay: {
      profile: [0.135, 0.141, 0.156, 0.183, 0.16, 0.165, 0.06],
      down: 0.545,
      up: 1.605,
    },
  };
  // Drive the controls inside the tool frame, with real React state and deferred renders.
  const { type, props } = Bench({ match, live }).props.children;
  const page = await openPage(t).mount(type, props);
  const move = (name, value) =>
    page.fire((el) => el.props.label === "bench." + name, "onChange", value);
  const outputs = () =>
    page.all((el) => el.type === "output").map((el) => el.props.children);
  const initial = outputs();
  assert.equal(games.length, 3);
  for (let i = 0; i < 10; i++) {
    await move("risk", i % 2 ? 50 : 100);
    if (!i) assert.notDeepEqual(outputs(), initial);
  }
  assert.deepEqual(outputs(), initial);
  assert.equal(games.length, 33);

  await setImmediate();
  collect();
  // React can keep both sides of the last deferred update. It should not keep the whole drag.
  const held = games.filter((ref) => ref.deref()).length;
  assert.ok(held <= 9, `${held} of ${games.length} models are still held`);
  for (const minute of [21, 22, 54, 55, 60]) await move("minute", minute);
  assert.equal(games.length, 33, "each dismissal state is reused");
  assert.deepEqual(outputs(), initial);
});
