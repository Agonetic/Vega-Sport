import test from "node:test";
import assert from "node:assert/strict";
import { React, renderToStaticMarkup, resolveI18nStub } from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as models from "../dashboard/frontend/src/services/analysis-models.js";
import * as numbers from "../dashboard/frontend/src/services/format.js";

const key = (value) => value;
const curves = new Map([
  [
    "p",
    [
      { age: 21, score: 56, season: "2024/2025" },
      { age: 22, score: 63, season: "2025/2026" },
    ],
  ],
]);
const PlayerAnalysis = tree({
  "i18n/I18nProvider.jsx": { useI18n: () => ({ t: key, td: key, lang: "fr", locale: "fr-FR" }) },
  "i18n/tools.js": { useTools: () => ({ tl: key }) },
  "i18n/details-client.js": resolveI18nStub("../i18n/details-client.js"),
  "hooks/FootballContext.jsx": { useFootballData: () => ({ season: "2025/2026", data: {} }) },
  "hooks/useAgeCurves.js": () => curves,
  "hooks/useBoxWidth.js": () => [null, 640],
  "services/power-ranking.js": { useWholeRanking: () => ({}) },
  "services/analysis-models.js": models,
  "services/format.js": numbers,
  "components/UI.jsx": { Skeleton: ({ label }) => label, Empty: ({ children }) => children },
  "components/ToolLink.jsx": {},
  "components/PlanGate.jsx": () => null,
  "components/HomeCommon.jsx": {},
  "components/SeasonTip.jsx": ({ children }) => children,
  "components/SelectPill.jsx": () => null,
  "components/analysis-boards.jsx": {},
  "components/analysis-styles.js": { analysisStyles: "" },
})("components/PlayerAnalysis.jsx").default;
const render = (props) =>
  renderToStaticMarkup(
    React.createElement(PlayerAnalysis, {
      view: "analysis",
      id: "p",
      name: "Player",
      power: null,
      shots: [],
      profile: { rows: [] },
      ...props,
    }),
  );

test("a keeper's incidental shot never links to a hidden finishing chart", () => {
  const html = render({ profile: { rows: [], role: { group: "G" } }, shots: [{ xg: 0.1 }] });
  assert.doesNotMatch(html, /analysis.player.findGoals|player-finishing/);
  assert.match(html, /analysis.player.few/);
});

test("an unranked forward waits for shots, then gets either the chart or an empty state", () => {
  const pending = render({ shotsPending: true });
  assert.match(pending, /id="player-finishing".*ui.loading/);
  assert.doesNotMatch(pending, /analysis.player.few|analysis.player.findGoals/);
  const known = render({ shots: [{ xg: 0.1 }] });
  assert.match(known, /analysis.player.findGoals.*id="player-finishing"/);
  assert.match(
    render({
      shots: [
        { situation: "penalty", xg: 0.7 },
        { period: "Penalties", isGoal: true, xg: 0.8 },
        { isOwnGoal: true, xg: 0.1 },
      ],
    }),
    /analysis.player.few/,
  );
});

test("the finishing sample flags unclassified attempts, including a possible penalty", () => {
  const attempt = { period: "FirstHalf", isGoal: true, xg: 0.76 };
  const note = /analysis\.player\.unclassifiedShots/;
  for (const situation of [null, "unknown"]) {
    const html = render({ shots: [{ ...attempt, situation }] });
    assert.match(html, /analysis\.player\.finishingText/);
    assert.match(html, note);
  }
  const dated = render({ shots: [
    { ...attempt, situation: "regular_play" },
    { ...attempt, situation: "penalty" },
    { ...attempt, isOwnGoal: true },
    { ...attempt, period: "Penalties" },
  ] });
  assert.match(dated, /analysis\.player\.finishingText/);
  assert.doesNotMatch(dated, note);
  assert.doesNotMatch(render({ shots: [{ ...attempt, situation: "penalty" }] }), /player-finishing/);
});

test("the age curve keeps its fractional tick values", () => {
  const html = render({ power: { score: 63, rank: 1 } });
  const labels = [...html.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, text]) => text.replace(/\s/g, ""));
  assert.ok(labels.includes("57,5"), labels.join(" "));
});
