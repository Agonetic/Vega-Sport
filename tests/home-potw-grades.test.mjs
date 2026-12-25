// S078-04: the player of the week's recent grades are written out of 10, like every match grade of the site.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const { number } = await src("services/format.js");
const grades = await src("services/grades.js");
const stub = {
  "next/link": { __esModule: true, default: ({ prefetch, ...props }) => React.createElement("a", props) },
  "./Icon.jsx": { __esModule: true, default: () => null },
  "./UI.jsx": { Media: () => null },
  "./HomeFollowing.jsx": { FollowPlayer: () => null },
  "../services/resources.js": { json: async () => null, useResource: () => ({}) },
  "./Hint.jsx": { Term: ({ children }) => children },
  "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: (path) => path, season: 2026 }) },
  "../services/format.js": { number },
  "./HomeCommon.jsx": { clubLabel: String, Kicker: () => null, lastName: String, matchHref: () => "/match", shortDay: String },
  "../services/home-insights.js": { matchDay: (m) => m.date, shortCompetition: String, weekPeriodLabel: String },
  "../services/grades.js": grades,
  "./HomeGrade.jsx": { GradePill: () => null, countLabel: (t, key, n) => `${key} ${n}`, tally: () => "" },
};

test("the recent grades of the player of the week, under the bars and in the bubble, are out of 10", async () => {
  const listed = [];
  const seen = { ...React, createElement: (type, props, ...children) => (listed.push(props), React.createElement(type, props, ...children)) };
  let bubble = null;
  const { PlayerOfTheWeek } = await compile("components/HomePlayers.jsx", {
    ...stub,
    react: seen,
    "./HoverCard.jsx": { useHoverBubble: () => ({ show: (_, content) => (bubble = content), hide() {}, bubble: null }) },
  });
  const day = (n, grade) => ({ id: `m_${n}:p1`, playerId: "p1", teamId: "a", date: `2026-12-0${n}`, grade, minutes: 90,
    match: { id: `m_${n}`, date: `2026-12-0${n}`, home: { id: "a", name: "A", score: 1 }, away: { id: "b", name: "B", score: 0 } } });
  const recent = [day(1, 62.4), day(2, 84.3)];
  const html = renderToStaticMarkup(React.createElement(PlayerOfTheWeek, { performance: { ...recent[1], name: "Joueur", team: "A" }, match: recent[1].match, recent }));
  const bars = [...html.matchAll(/<b>([^<]*)<\/b><i/g)].map((m) => m[1]);
  assert.deepEqual(bars, ["6,2", "8,4"], "under the bars");

  const bar = listed.find((props) => props?.className === "home-potw-bar" && props["aria-label"].includes("8,4"));
  bar.onFocus({ currentTarget: {} });
  assert.match(renderToStaticMarkup(bubble), /<b>8,4<\/b>/, "in the bubble");
});
