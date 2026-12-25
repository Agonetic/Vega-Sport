// A player's page says « — » for a figure nobody has, never a number of its own (full reading of the code, 25 Dec 2026):
//  - the average of the recent matches, when none of them lasted the 20 minutes an average asks for, was « 5,0 »;
//  - the assists of the strip that follows the scroll, when no match of the player carries them, were « 0 ».
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";
import { aggregateSeason } from "../dashboard/frontend/src/services/season-player.js";
import { buildCohorts } from "../dashboard/frontend/src/services/scouting.js";

/** A module of which only `own` matters: its other parts give nothing. */
const partly = (own) => new Proxy(own, { get: (known, name) => known[name] ?? (name === "__esModule" ? true : () => null) });
const SERVICES = ["fixtures", "format", "glossary", "grades", "player-match-reading", "previous-season", "scouting", "season-player"];
const services = Object.fromEntries(await Promise.all(SERVICES.map(async (name) => [`../services/${name}.js`, await src(`services/${name}.js`)])));
const shown = { Term: ({ children }) => children, Hint: () => null };
const football = { useFootball: () => ({ href: () => "#", manifest: null }) };
const h = React.createElement;

/** `file` with what it reads, its other parts drawn as nothing; `parts` stands for the ones a test looks at. */
const page = (file, parts = {}) => {
  const known = { ...services, "./Hint.jsx": shown, "../hooks/FootballContext.jsx": football, "./PhoneFold.jsx": { useCardFold: () => ({ wrap: (children) => children }) }, ...parts };
  return compile(file, new Proxy(known, {
    has: (own, name) => name in own || (name !== "react" && !name.startsWith("../i18n/")),
    get: (own, name) => own[name] ?? partly({}),
  }));
};
const row = (matchId, minutes, z, more = {}) => ({
  id: `${matchId}:p_a`, playerId: "p_a", name: "A", matchId, date: `2026-12-0${matchId.at(-1)}`, league: "Ligue 1", season: "2026/2027",
  positionId: 104, minutes, grade: 100 / (1 + 10 ** (-z / 4)), gradeZ: z, ...more,
});
const SHORT = [row("m1", 12, 3), row("m2", 9, 2)]; // extreme matches: graded, too short for an average
const LONG = [row("m1", 90, 3), row("m2", 9, 2)];

test("the grades of a player who never played 20 minutes have no average", async () => {
  const charts = [];
  const draw = (props) => (charts.push(props), null);
  const { default: Overview, PlayerGames } = await page("components/PlayerScoutOverview.jsx", {
    // The « role » view, the one that holds the recent matches, is a click away.
    react: { ...React, useState: (initial) => React.useState(initial === "performance" ? "role" : initial) },
    "./FormBars.jsx": partly({ default: draw }),
    "./PlayerScoutCharts.jsx": partly({ LineChart: draw }),
    "./PlayerScoutRail.jsx": partly({ usePlayerFixtures: () => [] }),
  });
  const read = (rows) => {
    charts.length = 0;
    const profile = aggregateSeason(rows, "p_a");
    const overview = renderToStaticMarkup(h(Overview, { profile, cohorts: buildCohorts([profile], 1), ready: true, season: "2026/2027", matches: [] }));
    const games = renderToStaticMarkup(h(PlayerGames, { profile, matches: [], onChoose() {} }));
    return { html: overview + games, bars: charts[0].average, line: charts[1].reference };
  };
  const long = read(LONG);
  assert.match(long.html, /2 derniers matchs · moy\. 8,5/);
  assert.match(long.html, /2 matchs notés · pointillés/);
  assert.equal(long.line.label, "Moyenne 8,5");

  const short = read(SHORT);
  assert.match(short.html, /2 derniers matchs · moy\. —/);
  assert.equal(short.bars, null);
  assert.ok(!short.line, "no line of an average");
  assert.doesNotMatch(short.html, /pointillés/);
});

test("the strip that follows the scroll shows unknown assists as unknown", async () => {
  const { PlayerScoutStrip } = await page("components/PlayerScoutRail.jsx", {
    // Mounted once the page has scrolled.
    react: { ...React, useState: (initial) => React.useState(initial === false ? true : initial) },
  });
  const strip = (rows) =>
    renderToStaticMarkup(h(PlayerScoutStrip, { railRef: { current: null }, identity: { name: "A" }, profile: aggregateSeason(rows, "p_a") }));
  assert.match(strip([row("m1", 90, 1, { goals: 3, assists: 0 })]), /<dd>3 · 0<\/dd>/);
  assert.match(strip([row("m1", 90, 1, { goals: 3 })]), /<dd>3 · —<\/dd>/);
});
