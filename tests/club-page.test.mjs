// What a club's page writes and draws, with the site's own services behind it.
import { centile, median } from "../dashboard/shared/europe-pool.js";
import { explain } from "../dashboard/frontend/src/services/glossary.js";
import { groupedStats } from "../dashboard/frontend/src/services/match-data.js";
import { liveStatRows } from "../dashboard/frontend/src/services/match-live.js";
import { styleGroups } from "../dashboard/frontend/src/services/match-tabs.js";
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

test("a club without detailed statistics has no rank, a measured zero keeps its own", () => {
  const { PhaseBars } = tree(stubs)("components/ClubScoutUI.jsx");
  const said = (club) =>
    renderToStaticMarkup(
      h(PhaseBars, {
        dossier: club,
        phases: [{ key: "attack", label: "Attaque" }],
      }),
    );
  assert.match(said(dossier({ measured: false })), /non classé/);
  assert.match(said(dossier()), /3e sur 3/);
});

function clubEnglish() {
  const texts = pack("details/en");
  const glossary = pack("glossary/en");
  const load = tree({
    ...stubs,
    "i18n/I18nProvider.jsx": {
      useI18n: () => ({
        ...defaultI18nContext,
        lang: "en",
        locale: "en-GB",
        td: (key, vars) => translateDetail(texts, key, vars),
      }),
    },
    "i18n/glossary-client.js": { useGlossary: () => glossary },
  });
  return { load, texts, glossary };
}

test("the « i » of a club's figures is announced in the language of the page", () => {
  const { load, texts } = clubEnglish();
  const { MetricTable, PhaseBars, StyleSpectrum } = load(
    "components/ClubScoutUI.jsx",
  );
  const said = (component, props) =>
    [
      ...renderToStaticMarkup(
        h(component, { dossier: dossier(), ...props }),
      ).matchAll(
        /class="hint" role="button" tabindex="0" aria-label="([^"]*)"/gi,
      ),
    ].map(([, label]) => label);
  const starts = (labels, names) =>
    assert.deepEqual(
      labels.map((label) => label.split(" : ")[0]),
      names,
    );
  // The heads of the columns, then each indicator: with a note of its own, or the glossary's.
  const table = said(MetricTable, { keys: ["ppda", "touchesBox"] });
  starts(table.slice(-2), [
    texts["club.metric.ppda"],
    texts["club.metric.touchesBox"],
  ]);
  starts(said(PhaseBars, { phases: [{ key: "attack", label: "Attaque" }] }), [
    texts["club.phase.attack"],
  ]);
  starts(said(StyleSpectrum, { axes: [{ key: "ppda", low: "", high: "" }] }), [
    texts["club.metric.ppda"],
  ]);
});

test("club columns explain the median and half credit for ties with lower numbers preferred", () => {
  const { load } = clubEnglish();
  const { MetricTable } = load("components/ClubScoutUI.jsx");
  const data = dossier();
  data.clubs.push(
    ...[3, 4].map((i) => ({
      id: "club_" + i,
      name: "Club " + i,
      values: {},
      centiles: {},
      ranks: {},
    })),
  );
  const values = [0, 0, 0, 0, 2];
  data.self.values.ppda = 0;
  data.stats.ppda.median = median(values);
  data.self.centiles.ppda = centile(values, 0, -1);
  data.self.ranks.ppda = 1;
  const html = renderToStaticMarkup(
    h(MetricTable, { dossier: data, keys: ["ppda"] }),
  );
  assert.match(html, />60</);
  assert.match(html, /middle.*two/i);
  assert.match(html, /clubs.*ties.*half/i);
});

test("defence for a club measures what it concedes, while a player makes tackles", () => {
  const { load, glossary } = clubEnglish();
  const { PhaseBars } = load("components/ClubScoutUI.jsx");
  const defence = renderToStaticMarkup(
    h(PhaseBars, {
      dossier: dossier(),
      phases: [{ key: "defence", label: "Défense" }],
    }),
  );
  assert.match(defence, /xG.*big chances.*box.*shots.*conceded/i);
  assert.match(explain("Défense", glossary), /tackles/);
});

test("a phase is an average of available indicator percentiles", () => {
  const { texts, glossary } = clubEnglish();
  assert.match(texts["club.perf.phasesHeading"], /average.*percentile/i);
  assert.match(explain("Profil tactique", glossary), /mean.*available/i);
});

test("formation totals include goals for and against, including own goals", () => {
  const { load } = clubEnglish();
  const data = dossier();
  data.detailed = false;
  data.formations = [
    {
      formation: "4-3-3",
      matches: 1,
      wins: 1,
      draws: 0,
      losses: 0,
      goalsFor: 2,
      goalsAgainst: 1,
    },
  ];
  const htmlStyle = renderToStaticMarkup(
    h(load("components/ClubScoutTabs.jsx").Style, { dossier: data }),
  );
  assert.match(htmlStyle, /2–1/);
  assert.match(htmlStyle, /goals (?:scored|for).*conceded.*own goals/i);
});
const teams = { home: { id: "h", name: "A" }, away: { id: "a", name: "B" } };
function statMarkup(load, stat) {
  const { StatRow } = load("components/StatRows.jsx");
  return renderToStaticMarkup(h(StatRow, { match: teams, stat }));
}

test("throw-ins restart play while a player's touches count contacts", () => {
  const { load, glossary } = clubEnglish();
  const [group] = groupedStats([{ key: "player_throws", home: 13, away: 8 }]);
  const html = statMarkup(load, group.rows[0]);
  assert.match(html, />13</);
  assert.match(html, /touchline/i);
  assert.match(explain("Touches", glossary), /on the ball/i);
});

test("match box shots are counts in both feeds, the club metric remains a share", () => {
  const { load, glossary } = clubEnglish();
  const [group] = groupedStats([{ key: "shots_inside_box", home: 6, away: 3 }]);
  const [live] = liveStatRows(
    {
      stats: [
        { teamId: "h", shotsInsideBox: 6 },
        { teamId: "a", shotsInsideBox: 3 },
      ],
    },
    teams,
  );
  for (const stat of [group.rows[0], live]) {
    const html = statMarkup(load, stat);
    assert.match(html, />6</);
    assert.match(html, /number of shots.*penalty area/i);
  }
  assert.match(explain("Tirs dans la surface", glossary), /share of shots/i);
});

test("match field tilt reports the supplied territory split without assuming the club formula", () => {
  const { glossary, texts } = clubEnglish();
  const [group] = styleGroups(
    [
      { team: teams.home, territory: { field_tilt: 63 } },
      { team: teams.away, territory: { field_tilt: 37 } },
    ],
    teams,
  );
  const [row] = group.rows;
  assert.deepEqual([row.home, row.away, row.unit], [63, 37, " %"]);
  assert.match(explain(row.label), /territoriale/);
  assert.match(explain(row.label, glossary), /territorial/i);
  assert.doesNotMatch(explain(row.label, glossary), /half|third/i);
  assert.match(texts["club.metricInfo.fieldTilt"], /half/i);
});

test("a cup club's Elo hint compares its result with expectations", () => {
  const { glossary } = clubEnglish();
  assert.match(explain("Elo", glossary), /better.*expected.*worse/i);
  assert.match(explain("Elo"), /attendu/);
});

test("team tracking refers to the period or the tracked match, leaving player rates per 90", () => {
  const { load, glossary } = clubEnglish();
  const { StatRow } = load("components/StatRows.jsx");
  const { MetricTable } = load("components/ClubScoutUI.jsx");
  for (const [metric, key, label, value] of [
    ["sprints", "number_of_sprints", "Sprints", 48],
    ["distance", "distance_covered", "Distance parcourue", 57000],
    ["running", "running", "Distance en course", 13000],
    ["sprinting", "sprinting", "Distance en sprint", 500],
  ]) {
    const row = renderToStaticMarkup(
      h(StatRow, {
        match: { home: { name: "A" }, away: { name: "B" } },
        stat: {
          key: "physical_metrics_" + key,
          label,
          home: value,
          away: value,
        },
      }),
    );
    assert.match(row, /total.*selected period/i);
    const table = renderToStaticMarkup(
      h(MetricTable, { dossier: dossier(), keys: [metric] }),
    );
    assert.match(table, /average.*tracked match/i);
    assert.match(explain(label, glossary), /90/);
  }
});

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

test("too few results to show a change: the club prepares no season replays", (t) => {
  const scenarios = t.mock.fn();
  const { default: Evolution } = tree({
    ...stubs,
    "services/analysis-models.js": { outlookScenarios: scenarios },
    "services/forecasts.js": {
      useSeasonProjection: () => ({
        teams: [{ id: "t_a", places: [0.5, 0.5] }],
      }),
    },
    "hooks/useLeagueSeason.js": {
      __esModule: true,
      default: () => ({ matches: [] }),
    },
  })("components/ClubEvolution.jsx");
  const html = renderToStaticMarkup(h(Evolution, { dossier: dossier() }));
  assert.doesNotMatch(html, /id="evo-next"/);
  assert.equal(scenarios.mock.callCount(), 0);
});

test("club style labels use measured centiles, including zero", () => {
  const { styleTags } = tree(stubs)("components/ClubScoutUI.jsx");
  const tags = (value) =>
    styleTags(
      {
        centiles: {
          possession: value,
          ppda: value,
          directness: value,
          finishing: value,
        },
      },
      String,
    );
  for (const value of [null, undefined, NaN, -Infinity, Infinity])
    assert.deepEqual(tags(value), []);
  assert.deepEqual(tags(0), [
    "club.tag.withoutBall",
    "club.tag.shortBuildup",
    "club.tag.underperformingXg",
  ]);
  assert.deepEqual(tags(80), [
    "club.tag.dominantPossession",
    "club.tag.directPlay",
    "club.tag.overperformingXg",
  ]);
});

test("club coefficients refer to the club ranking", () => {
  const glossary = pack("glossary/en");
  const ClubRanking = tree({
    ...stubs,
    "services/resources.js": { useResource: () => ({}) },
    "components/UI.jsx": {
      Card: ({ children }) => children,
      AsyncState: ({ children }) =>
        children([
          {
            edition: { edition: "2025", period: "2021-25" },
            row: { points: 67.1, position: 21 },
          },
        ]),
    },
    "i18n/glossary-client.js": { useGlossary: () => glossary },
  })("components/ClubRanking.jsx").default;
  const html = renderToStaticMarkup(h(ClubRanking, { clubId: "c" }));
  assert.match(html, />21</);
  assert.match(html, /club ranking/i);
  assert.doesNotMatch(html, /qualifying places/i);
});

test("a player’s peak speed retains its own unit", () => {
  const glossary = pack("glossary/en");
  assert.doesNotMatch(
    explain("Indicateurs physiques", glossary),
    /same position/i,
  );
  assert.match(
    explain("Indicateurs physiques", glossary),
    /distance.*sprints.*90.*median.*speed/i,
  );
});
