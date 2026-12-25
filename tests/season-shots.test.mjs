import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  React,
  compile,
  defaultI18nContext,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";
import {
  shotOutcome,
  shotPosition,
  strikeQuality,
  shotSituation,
  matchedShotGames,
} from "../dashboard/frontend/src/services/season-shots.js";
test("outcomes require observed evidence", () => {
  assert.equal(shotOutcome({ isGoal: true }), "But");
  assert.equal(shotOutcome({ isOnTarget: true }), "Cadré sans but");
  assert.equal(shotOutcome({ type: "MissedShots" }), "Non cadré");
  assert.equal(shotOutcome({ isBlocked: true }), "Bloqué");
  assert.equal(shotOutcome({ isOnTarget: false }), "Résultat inconnu");
  assert.equal(shotOutcome({ type: "miss" }), "Non cadré");
  assert.equal(shotOutcome({ type: "post" }), "Poteau");
  assert.equal(shotOutcome({ type: "saved", isBlocked: true }), "Bloqué");
});
// Both source spellings occur. Unclassified shots must never inflate open play.
test("situation retains penalties, restarts and unknown shots", () => {
  assert.equal(shotSituation("Penalty"), "penalty");
  assert.equal(shotSituation("regular_play"), "regularPlay");
  assert.equal(shotSituation("FromCorner"), "corner");
  assert.equal(shotSituation(null), "other");
  assert.equal(shotSituation("unrecognised"), "other");
});
// Equal counts across a season can hide missed/extra events on opposite dates.
// Compare the two xG series only on games with all values and equal shot counts.
test("paired totals retain genuine zeros and ignore own goals and missing data", () => {
  const rows = [
    { matchId: "a", shots: 1, xg: 0.3 },
    { matchId: "b", shots: 0, xg: 0 },
    { matchId: "c", shots: 1, xg: 0.1 },
    { matchId: "d", shots: 1, xg: 0.1 },
    { matchId: "e", shots: 1, xg: null },
    { matchId: "f", shots: 1, xg: 0.1 },
  ];
  const shots = [
    { matchId: "a", xg: 0.19 },
    { matchId: "a", xg: 0.22, isOwnGoal: true },
    { matchId: "d", xg: null },
    { matchId: "e", xg: 0.4 },
    { matchId: "f", xg: 0.4 },
    { matchId: "f", xg: 0.1 },
  ];
  const games = matchedShotGames(rows, shots);
  assert.deepEqual(
    games.map((g) => [g.matchId, g.xg, g.mapXg]),
    [
      ["a", 0.3, 0.19],
      ["b", 0, 0],
    ],
  );
});
test("distance uses only an identified attack direction and pitch", () => {
  assert.equal(shotPosition({ x: 94, y: 34 }).distance, null);
  assert.equal(
    shotPosition({ x: 94, y: 34, coordinateFrame: "acting_ltr" }).distance,
    11,
  );
  assert.equal(
    shotPosition({ x: 94, y: 34, coordinateFrame: "acting_ltr" }).approximate,
    true,
  );
  assert.equal(
    shotPosition({
      x: 94,
      y: 34,
      coordinateFrame: "acting_ltr",
      pitchLengthM: 105,
      pitchWidthM: 68,
    }).approximate,
    false,
  );
  assert.equal(
    shotPosition({ x: 106, y: 34, coordinateFrame: "acting_ltr" }),
    null,
  );
});

test("what the strikes add to the chances: xGOT minus xG over the shots fully known", () => {
  const quality = strikeQuality([
    { xg: 0.1, xgot: 0.6, isGoal: true, isOnTarget: true },
    { xg: 0.3, xgot: 0.05, isOnTarget: true },
    { xg: 0.2, xgot: null, isOnTarget: false },
    { xg: 0.1, isBlocked: true },
    // Blocked, yet marked on target by the source with an xGOT of 0: worth 0, not counted as on target.
    { xg: 0.05, xgot: 0, isOnTarget: true, isBlocked: true },
    // Left out: on target without an xGOT, an own goal, a shot without xG.
    { xg: 0.4, xgot: null, isOnTarget: true },
    { xg: 0.2, xgot: 0.9, isGoal: true, isOwnGoal: true },
    { xgot: 0.3, isOnTarget: true },
  ]);
  assert.equal(Math.round(quality.value * 100) / 100, -0.1);
  assert.deepEqual([quality.shots, quality.onTarget], [5, 2]);
  assert.equal(strikeQuality([]), null);
  assert.equal(
    strikeQuality([{ xg: 0.4, xgot: null, isOnTarget: true }]),
    null,
  );
  assert.equal(strikeQuality(null), null);
});

test("the tabs of a player's shot map are in the visitor's language", async () => {
  const { translateDetailFrom } = await src("i18n/details-registry.js");
  const de = JSON.parse(readFileSync(new URL("../dashboard/frontend/public/i18n/details/de.json", import.meta.url), "utf8"));
  const { default: SeasonShots } = await compile("components/SeasonShots.jsx", {
    "next/link": () => null,
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: () => "#" }) },
    "../services/format.js": await src("services/format.js"),
    "../services/match-clock.js": await src("services/match-clock.js"),
    "../services/season-shots.js": await src("services/season-shots.js"),
    "./UI.jsx": { Segments: ({ items }) => items.map(([, label]) => label).join(" | ") },
    "./Icon.jsx": () => null,
    "../i18n/I18nProvider.jsx": { useI18n: () => ({ ...defaultI18nContext, lang: "de", locale: "de-DE", td: (key, vars) => translateDetailFrom(de, key, vars) }) },
  });
  const shot = { id: "s1", matchId: "m1", x: 94, y: 51, xg: 0.2, isGoal: true, coordinateFrame: "acting_ltr" };
  const html = renderToStaticMarkup(React.createElement(SeasonShots, { shots: [shot], rows: [{ matchId: "m1", shots: 1, xg: 0.2, date: "2026-12-01" }] }));
  assert.match(html, new RegExp(`Situationen \\| ${de["player.x.xgGap"]}`));
});
