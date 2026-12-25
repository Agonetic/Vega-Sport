// The simulator of a coming match keeps the starter chosen and the changes made while the page is open; the probable
// line-ups are read again meanwhile. A starter who left them: nobody is chosen and his change no longer counts, the
// page stays (it fell on its error screen).
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const services = async (...files) => Object.fromEntries(await Promise.all(files.map(async (file) => [`../services/${file}.js`, await src(`services/${file}.js`)])));
const player = (id) => ({ player_id: id, name: id, position_id: 6, pitch_x: 0.5, pitch_y: 0.5 });

/** The simulator once `chosen` was picked and replaced by « sub », the line-ups now starting with `home`. */
async function simulator(home, chosen) {
  const { default: PreviewAnalysis } = await compile("components/PreviewAnalysis.jsx", {
    ...(await services("analysis-models", "club-analysis", "lineup-swaps", "match-tabs", "standings-zones")),
    react: { ...React, useState: (first) => React.useState(first ? new Map([[chosen, { player: { id: "sub", name: "sub" }, elo: -40 }]]) : chosen) },
    "../services/forecasts.js": { useSeasonProjection: () => null },
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ season: "2026/2027" }) },
    "../hooks/useForecastModel.js": () => ({ model: { home_slope: 0.6, away_slope: 0.6 }, elos: null, loading: false }),
    "../hooks/useLeagueSeason.js": () => ({}),
    "../hooks/useLineupRates.js": () => ({ value: { model: {}, players: new Map() } }),
    "../hooks/useAccess.js": { useAccess: () => "open" },
    "../hooks/useMatchSection.js": (_, section) => ({ loading: false, data: section === "lineups/probable" ? { home: { starters: home.map(player) }, away: { starters: [player("a1")] } } : null }),
    "./HomeCommon.jsx": { clubLabel: (name) => name }, "./Icon.jsx": () => null, "./PlanGate.jsx": { PlanLock: () => null },
    "./UI.jsx": { Missing: () => null, Skeleton: () => null },
    "./analysis-kit.jsx": {
      Analysis: ({ children }) => children, Block: ({ id, title, children }) => React.createElement("section", { id, title }, children),
      Crest: () => null, Face: () => null, Findings: () => null, Scores: () => null, Three: () => null, fmt: String, percent: (n) => n.toFixed(3), signed: (n) => n.toFixed(1), toneOf: () => undefined, scale: () => () => 0, ticks: () => [],
    },
  });
  const html = renderToStaticMarkup(React.createElement(PreviewAnalysis, {
    match: { id: "m_1", home: { id: "h", name: "Home" }, away: { id: "a", name: "Away" } },
    answer: { forecast: { home: 0.5, draw: 0.25, away: 0.25, homeGoals: 1.6, awayGoals: 1.1 } }, clubs: {}, absents: { home: {}, away: {} },
  }));
  return { title: html.match(/id="preview-now" title="(.*?)"/)[1], home: html.match(/data-odds="home"><strong>(.*?)</)[1], pressed: html.match(/data-player="(\w+)"[^>]*aria-pressed="true"/)?.[1], changed: html.match(/data-player="(\w+)" data-changed/)?.[1] };
}

test("the simulator holds when the chosen starter leaves the line-up", async () => {
  const chosen = await simulator(["h1", "h2"], "h1");
  assert.deepEqual([chosen.title, chosen.pressed, chosen.changed], ["Sans h1", "h1", "h1"]);
  const left = await simulator(["h3", "h2"], "h1");
  assert.deepEqual([left.title, left.pressed, left.changed], ["Pronostic", undefined, undefined]);
  assert.ok(Number(left.home) > Number(chosen.home), "the forecast is the published one again");
});
