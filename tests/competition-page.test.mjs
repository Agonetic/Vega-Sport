// What a competition's page writes, and where its buttons lead.
import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultI18nContext,
  defaultI18nStub,
  React,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as formatters from "../dashboard/frontend/src/i18n/formatters.js";
import { seasonBoard } from "../dashboard/frontend/src/services/season-board.js";

const h = React.createElement;
const stubs = {
  "next/link": {
    __esModule: true,
    default: ({ children }) => h("a", null, children),
  },
  "i18n/I18nProvider.jsx": defaultI18nStub,
  "hooks/FootballContext.jsx": {
    useFootballData: () => ({ href: (path) => path }),
    useFootballFilters: () => ({}),
  },
};

test("the hours of the next matches are the visitor's, and nothing says they are those of Paris", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-20T12:00:00Z"),
  });
  const { default: Highlights } = tree({
    ...stubs,
    "i18n/formatters.js": {
      ...formatters,
      useVisitorTimeZone: () => "America/New_York",
    },
  })("components/CompetitionHighlights.jsx");
  const text = renderToStaticMarkup(
    h(Highlights, {
      competition: { id: "l_3FJFUl" },
      season: "2026/2027",
      matches: [
        {
          id: "m_aaaaaa",
          status: "not_started",
          date: "2026-12-20",
          time_utc: "2026-12-20T20:00:00Z",
          home_team: { id: "t_a", name: "Lens" },
          away_team: { id: "t_b", name: "Lille" },
        },
      ],
    }),
  ).replace(/<[^>]+>/g, " ");
  assert.match(text, /15:00/);
  assert.doesNotMatch(text, /Paris/);
});

test("the countries of the competitions are in the order of the page's language", () => {
  const { CompetitionSwitcher } = tree({
    ...stubs,
    "i18n/I18nProvider.jsx": {
      useI18n: () => ({
        ...defaultI18nContext,
        lang: "en",
        locale: "en-GB",
        t: (key) => key,
      }),
    },
    "components/SettingsPicker.jsx": {
      __esModule: true,
      default: ({ children }) => children(() => {}),
    },
  })("components/CompetitionPicker.jsx");
  const competitions = ["GER", "KSA", "ENG", "AUT", ""].map((country) => ({
    id: `l_${country}`,
    name: `League ${country}`,
    country,
  }));
  const html = renderToStaticMarkup(
    h(CompetitionSwitcher, {
      lists: [{ key: "all", label: "All", competitions, grouped: true }],
      current: competitions[0],
      onPick() {},
    }),
  );
  assert.deepEqual(
    [...html.matchAll(/<h3>([^<]*)/g)].map(([, title]) => title),
    [
      "Austria",
      "competitions.otherLeaguesCups",
      "England",
      "Germany",
      "Saudi Arabia",
    ],
  );
});

test("« Voir le tableau 2024/2025 » writes the season in the page's address", () => {
  const buttons = [],
    asked = [];
  const { default: CupCompetition } = tree({
    ...stubs,
    react: {
      ...React,
      createElement(type, props, ...children) {
        if (type === "button") buttons.push([children.join(""), props]);
        return h(type, props, ...children);
      },
    },
    "services/resources.js": {
      useResource: () => ({ value: { unavailable: true, matches: [] } }),
    },
  })("components/CupCompetition.jsx");
  renderToStaticMarkup(
    h(CupCompetition, {
      competition: {
        id: "open-matchday:AUT_CUP_ofb-cup",
        name: "ÖFB-Cup",
        folder: "AUT_CUP_ofb-cup",
        source: "open-matchday",
        seasons: ["2026/2027", "2024/2025"],
        defaultSeason: "2026/2027",
      },
      initialView: "bracket",
      onSeason: (season) => asked.push(season),
    }),
  );
  const [, props] = buttons.find(([text]) => /2024\/2025/.test(text));
  props.onClick();
  assert.deepEqual(asked, ["2024/2025"]);
});

test("a club can be compared with one that has not played yet", () => {
  const club = (id) => ({ id: `t_${id}`, name: `Club ${id}` });
  const [a, b] = seasonBoard({
    matches: [
      {
        id: "m_aaaaaa",
        date: "2026-08-20",
        status: "finished",
        home_team: club("a"),
        away_team: club("c"),
        score_home: 2,
        score_away: 0,
        xg_home: 1.8,
        xg_away: 0.4,
      },
    ],
    official: [
      { ...club("a"), position: 1, played: 1, points: 3 },
      { ...club("b"), position: 2, played: 0, points: 0 },
      { ...club("c"), position: 3, played: 1, points: 0 },
    ],
  });
  const { default: SeasonPanel } = tree(stubs)("components/SeasonPanel.jsx");
  const panel = (versus) =>
    renderToStaticMarkup(
      h(SeasonPanel, {
        club: a,
        versus,
        all: [a, b],
        zones: [],
        stats: { teams: [], loading: true },
        linkClub: () => "/clubs/",
        close() {},
        compare() {},
        competition: { id: "l_3FJFUl" },
        season: "2026/2027",
      }),
    );
  assert.match(panel(null), /class="sb-path"/);
  const compared = panel(b);
  assert.match(compared, /class="sb-versus"/);
  assert.doesNotMatch(compared, /class="sb-path"/);
});
