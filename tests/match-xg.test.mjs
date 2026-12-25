// One xG per match (docs/FAILURE_MODES_MATCH_XG.md), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import * as summary from "../dashboard/frontend/src/services/match-summary.js";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const shot = (teamId, minute, xg, vegaXg, more = {}) => ({ id: `${teamId}${minute}`, teamId, playerId: "p", playerName: "P", minute, period: minute > 45 ? "SecondHalf" : "FirstHalf", type: "Miss", isGoal: false, isOnTarget: false, situation: "RegularPlay", x: 95, y: 34, xg, vegaXg, ...more });
const SHOTS = [shot("a", 10, 0.5, 0.2), shot("a", 60, 0.4, 0.3, { isGoal: true, type: "Goal", isOnTarget: true }), shot("b", 20, 0.1, 0.4), shot("b", 70, 0.1, 0.4), shot("b", 80, 0.1, 0.1)];
const match = (shots = SHOTS, more = {}) => ({ id: "m", home: { id: "a", name: "A", score: 1, xg: 0.62 }, away: { id: "b", name: "B", score: 0, xg: 0.31 }, shots, coverage: { shots: true, teamStatsReliable: true }, ...more });
const same = (key) => key;
const read = (m) => summary.reviewShots(m, same, same);

test("XG-2 the source's figure for every shot, or Agonetic's for every shot", () => {
  const full = read(match());
  assert.equal(full.xgModel, "xg");
  assert.deepEqual(full.rows.map((r) => r.shotXg).sort(), [0.1, 0.1, 0.1, 0.4, 0.5]);
  const holed = read(match(SHOTS.map((s, i) => (i === 2 ? { ...s, xg: null } : s))));
  assert.equal(holed.xgModel, "vega");
  assert.deepEqual(holed.rows.map((r) => r.shotXg).sort(), [0.1, 0.2, 0.3, 0.4, 0.4]);
  const none = read(match(SHOTS.map((s, i) => ({ ...s, xg: i ? s.xg : null, vegaXg: i === 1 ? null : s.vegaXg }))));
  assert.equal(none.xgModel, null);
  assert.ok(none.rows.every((r) => r.shotXg === null));
});

test("XG-3 the name follows the measure", () => {
  const td = (key) => (key === "match.xgVega" ? "xG Agonetic" : key);
  assert.equal(summary.xgName(read(match()), td), "xG");
  assert.equal(summary.xgName(read(match(SHOTS.map((s) => ({ ...s, xg: null })))), td), "xG Agonetic");
});

test("XG-1 and XG-4 a match's total is the team figure, or the shots' without one", () => {
  const review = read(match()), counts = { home: 2, away: 3 }, replay = summary.replayShots(review, counts);
  assert.deepEqual(summary.matchXg(review, replay), { home: 0.62, away: 0.31 });
  const near = (total, home, away) => { assert.ok(Math.abs(total.home - home) < 1e-9 && Math.abs(total.away - away) < 1e-9, JSON.stringify(total)); };
  for (const more of [{ coverage: { shots: true, teamStatsReliable: false } }, { home: { ...match().home, xg: null } }]) {
    const other = read(match(SHOTS, more));
    near(summary.matchXg(other, summary.replayShots(other, counts)), 0.9, 0.3);
  }
  assert.equal(summary.matchXg(read(match([], { home: { id: "a", score: 0 }, away: { id: "b", score: 0 } })), null), null);
});

test("XG-1 Agonetic's shots never carry the source's total", () => {
  const review = read(match(SHOTS.map((s) => ({ ...s, xg: null }))));
  const total = summary.matchXg(review, summary.replayShots(review, { home: 2, away: 3 }));
  assert.ok(Math.abs(total.home - 0.62) < 1e-9, "the site's figure stays the total");
});

test("XG-6 the headline compares the totals on show", () => {
  const replay = { total: { home: 0.9, away: 1.2 }, counts: { home: 5, away: 9 } };
  assert.equal(summary.creationComparison(replay), null);
  const said = summary.creationComparison(replay, { home: 1.5, away: 1.2 });
  assert.deepEqual([said.side, said.gap.toFixed(2), said.fewer], ["home", "0.30", 4]);
});

test("XG-7 an own goal has no xG and leaves the match whole", () => {
  const review = read(match([...SHOTS, shot("b", 88, null, null, { isOwnGoal: true, isGoal: true, type: "OwnGoal" })], { home: { id: "a", name: "A", score: 2, xg: 0.62 } }));
  assert.equal(review.xgModel, "xg");
  assert.equal(review.rows.find((r) => r.ownGoal).shotXg, null);
});

// The « Menace » view as the « Analyses » tab draws it, on what the address asks.
async function threatXg(address) {
  const quiet = new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : () => null) });
  const modules = async (...files) => Object.fromEntries(await Promise.all(files.map(async (f) => [`../services/${f}.js`, await src(`services/${f}.js`)])));
  const MatchThreat = (await compile("components/MatchThreat.jsx", {
    ...(await modules("analysis-models", "match-lens", "threat-map", "match-xg")),
    "./HomeCommon.jsx": { clubLabel: (name) => name },
    "./UI.jsx": quiet,
    "./analysis-kit.jsx": {
      Analysis: ({ children }) => children,
      Block: ({ id, children }) => (id === "threat-goal" ? children : null),
      Ratio: ({ label, home, away }) => (label === "xG" ? `${home.toFixed(2)} – ${away.toFixed(2)}` : null),
      Findings: () => null, Legend: () => null, Chart: () => null, Face: () => null, fmt: String, percent: String,
    },
  })).default;
  const review = read(match());
  const actions = [{ id: "p", kind: "pass", side: "home", period: 1, at: 60, x: 50, y: 50, ex: 80, ey: 50, complete: true, ok: true, chain: 0, seq: 0, name: "P" }];
  review.rows.forEach((row, i) => actions.push({ id: row.id, kind: "shot", side: row.side, period: row.minute > 45 ? 2 : 1, at: row.minute * 60, x: 90, y: 50, chain: i + 1, seq: i + 1, name: "P" }));
  const data = { actions, markers: [], surface: Array.from({ length: 96 }, (_, i) => (i % 12) / 100), finishes: review.rows.map((row) => { const end = actions.find((a) => a.id === row.id); return { id: row.id, row, end, steps: [end] }; }) };
  const { default: MatchAnalyses } = await compile("components/MatchAnalyses.jsx", {
    // The view asked by the address, which the page reads once shown, and the views it loads apart.
    react: { ...React, useState: (first) => React.useState(first ?? "threat"), lazy: () => MatchThreat },
    ...(await modules("match-lens", "match-summary", "match-turns", "match-tabs", "forecasts", "format")),
    "../services/resources.js": { useResource: () => ({ loading: false, value: null }) },
    "../hooks/FootballContext.jsx": { useFootballData: () => ({}) },
    "../hooks/useMatchSection.js": { __esModule: true, default: () => ({ loading: false, data: null }) },
    "../hooks/useMatchAnalysis.js": { __esModule: true, RESERVED: { threat: "network" }, topics: { threat: "analysis.threat.tab" }, default: () => ({ locked: false, sold: true, reads: {}, available: {}, pending: {} }) },
    "next/navigation": { useSearchParams: () => new URLSearchParams(address) },
    "./MatchPhases.jsx": { __esModule: true, default: () => null, useEventWindows: () => ({ data, loading: false, read: {} }) },
    "./MatchStudio.jsx": { ...quiet, impactPoints: () => [] },
    ...Object.fromEntries(["./UI.jsx", "./Hint.jsx", "./SelectPill.jsx", "./PlanGate.jsx", "./HoverCard.jsx", "./HomeCommon.jsx", "./MatchLens.jsx", "./ShotZones.jsx", "./MatchModels.jsx", "./MatchRewind.jsx", "./MatchPassNetwork.jsx", "./MatchInterpretation.jsx"].map((name) => [name, quiet])),
    "./match-lens-styles.js": { lensStyles: "" },
    "./match-studio-styles.js": { studioStyles: "" },
  });
  return renderToStaticMarkup(React.createElement(MatchAnalyses, { match: review.match, review })).match(/\d\.\d\d – \d\.\d\d/)?.[0];
}

test("XG-1 and XG-5 « Menace » gives the team figure over the whole match, the shots' sum over a part of it", async () => {
  assert.equal(await threatXg(""), "0.62 – 0.31");
  assert.equal(await threatXg("period=second"), "0.40 – 0.20");
});

test("XG-3 the summary's shots and same-minute chances name the measure they give", async () => {
  const [clock, shots, forecasts] = await Promise.all(["match-clock", "match-shots", "forecasts"].map((file) => src(`services/${file}.js`)));
  const text = { "../services/match-summary.js": summary, "../services/match-clock.js": clock, "../services/match-shots.js": shots, "../services/forecasts.js": forecasts, "../services/format.js": { number: (n, digits) => n.toFixed(digits) } };
  const parts = { "./HomeCommon.jsx": { clubLabel: (name) => name, shotMinute: (row) => `${row.minute}′` }, "./UI.jsx": { Media: () => null, Modal: () => null }, "./Icon.jsx": () => null };
  const Shots = await compile("components/MatchSummaryShots.jsx", { ...text, ...parts });
  const { MatchStory } = await compile("components/MatchSummaryTrends.jsx", {
    ...text, ...parts, "./MatchSummaryShots.jsx": Shots, "./Hint.jsx": { Hint: () => null }, "./MatchMomentum.jsx": () => null, "../hooks/useBoxWidth.js": () => [null, 710],
    "./MatchWinProbability.jsx": { __esModule: true, default: () => null, spreadChips: (at) => at }, "../hooks/useMatchSection.js": () => ({ data: null }), "../services/match-momentum.js": { momentumPanels: () => null },
  });
  const names = (xg) => {
    const review = read(match([...SHOTS, shot("a", 10, xg, 0.15, { id: "again" })]));
    const windowed = summary.shotWindow(review, "all", review.xgModel), active = windowed.rows[0], draw = (part, props) => renderToStaticMarkup(React.createElement(part, { match: review.match, review, windowed, active, period: "all", pick: () => {}, ...props }));
    const story = draw(MatchStory, { periods: [], hasVega: review.xgModel === "vega", hasRaw: true, mode: review.xgModel, goalChanges: new Map() });
    const burst = draw(Shots.Moment, { changes: new Map() }).match(/ms-burst.*?· (.*?) ?<span>/)[1];
    return [story.match(/data-shot="again".*?<title>.*? · ([^·]*?)<\/title>/)[1], burst];
  };
  assert.deepEqual(names(null), ["0.150 xG Agonetic", "0.35 xG Agonetic"]);
  assert.deepEqual(names(0.25), ["0.250 xG", "0.75 xG"]);
});
