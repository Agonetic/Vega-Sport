// What a club's page writes and draws, with the site's own services behind it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  defaultI18nContext,
  defaultI18nStub,
  React,
  renderToStaticMarkup,
  root,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { translateDetail } from "../dashboard/frontend/src/i18n/details-client.js";

const h = React.createElement;
const stubs = {
  "i18n/I18nProvider.jsx": defaultI18nStub,
  "hooks/FootballContext.jsx": {
    useFootballData: () => ({ href: (path) => path }),
    useFootball: () => ({ href: (path) => path }),
  },
};
const pack = (name) =>
  JSON.parse(
    fs.readFileSync(`${root}/dashboard/frontend/public/i18n/${name}.json`),
  );

/** A cohort of one league: `measured` false, its provider gives scores and nothing else. */
function dossier({ measured = true } = {}) {
  const clubs = ["t_a", "t_b", "t_c"].map((id, i) => ({
    id,
    name: `Club ${id}`,
    values: measured ? { ppm: 1 + i, ppda: 8 + i } : { ppm: 1 + i },
    centiles: measured ? { ppm: 50 * i, ppda: 50 * i } : {},
    ranks: { ppm: 3 - i, ppda: measured ? 3 - i : null },
    phases: measured ? { attack: 50 * i } : {},
    vegaIndex: measured ? 50 * i : null,
    vegaRank: 3 - i,
  }));
  return {
    id: "t_a",
    self: clubs[0],
    clubs,
    stats: measured
      ? { ppm: { median: 2 }, ppda: { median: 9 } }
      : { ppm: { median: 2 } },
  };
}

const match = (day, xpts) => ({
  match: { id: `m_${day}`, date: `2026-08-0${day}`, season: "2026/2027" },
  side: "home",
  opponent: { id: "t_b", name: "Rival" },
  gf: 1,
  ga: 0,
  result: "V",
  points: 3,
  xpts,
  own: { xg: 1 },
  opp: { xg: 1 },
});

test("a match without xPts does not shift the rounds of the points race", () => {
  const { PointsRaceLines, PointsPerMatch } = tree(stubs)(
    "components/PointsRace.jsx",
  );
  const rows = [match(1, 1.2), match(2, null), match(3, 2), match(4, 0.5)];
  const rounds = (component) => [
    ...new Set(
      renderToStaticMarkup(h(component, { rows })).match(/(?<=>)J\d+(?=<)/g),
    ),
  ];
  assert.deepEqual(rounds(PointsRaceLines), ["J1", "J3", "J4"]);
  assert.deepEqual(rounds(PointsPerMatch), ["J1", "J3", "J4"]);
});

test("a club's charts are drawn at the width measured before the page is painted", () => {
  const load = tree({
    ...stubs,
    "hooks/useBoxWidth.js": { __esModule: true, default: () => [null, 390] },
  });
  const rows = [1, 2, 3, 4, 5, 6].map((day) => match(day, 1));
  const width = (component) =>
    renderToStaticMarkup(h(component, { rows })).match(
      /<svg[^>]* viewBox="0 0 (\d+) /,
    )[1];
  assert.equal(width(load("components/ClubScoutUI.jsx").XgTrend), "390");
  assert.equal(width(load("components/PointsRace.jsx").PointsRaceLines), "390");
});
