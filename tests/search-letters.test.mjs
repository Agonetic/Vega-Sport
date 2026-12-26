// The letters Unicode does not decompose (ø, ł, ı, đ, ð, ß, æ, œ, þ), typed plainly: names of 2026/2027 as the Read API sends them.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";
import { filterAppearances } from "../dashboard/frontend/src/model.js";
import { filterOnboardingItems } from "../dashboard/frontend/src/services/account-onboarding.js";
import { upcomingFixtures } from "../dashboard/frontend/src/services/fixtures.js";
import { searchIdentities } from "../dashboard/frontend/src/services/global-search-client.js";
import { navSearch } from "../dashboard/frontend/src/services/match-nav.js";

const NAMES = [
  ["FK Bodø / Glimt", ["bodo", "bodö", "Bodø"]],
  ["FC København", ["kobenhavn", "KØBENHAVN"]],
  ["SC Preußen 06 Münster", ["preussen", "preußen"]],
  ["FC Nordsjælland", ["nordsjaelland"]],
  ["US Vandœuvre", ["vandoeuvre"]],
  ["M. Ødegaard", ["odegaard"]],
  ["Łukasz Zjawiński", ["lukasz", "zjawinski"]],
  ["N. Đorđević", ["dordevic"]],
  ["E. Kılınç", ["kilinc"]],
  ["R. Højlund", ["hojlund"]],
  ["A. Guðmundsson", ["gudmundsson"]],
  ["Þórri Mar Þórisson", ["thorisson"]],
];
const EACH = NAMES.flatMap(([name, typed]) => typed.map((q) => [name, q]));

test("every list filtered on the page finds a name typed with plain letters", () => {
  for (const [name, q] of EACH) {
    const label = `${q}: ${name}`;
    const other = { id: "t_other1", name: "Paris Saint-Germain" };
    const items = [{ id: "t_club01", name }, other];
    assert.deepEqual(
      filterOnboardingItems(items, q).map((item) => item.id),
      ["t_club01"],
      label,
    );
    const matches = [
      { id: "m_000001", home: items[0], away: other },
      { id: "m_000002", home: other, away: { name: "OGC Nice" } },
    ];
    assert.deepEqual(
      navSearch([{ matches }], q).map(({ match }) => match.id),
      ["m_000001"],
      label,
    );
    const fixtures = matches.map(({ id, home, away }) => ({
      id,
      status: "not_started",
      date: "2026-11-03",
      home_team: home,
      away_team: away,
      league: { id: "l_000001", name: "Ligue des Champions" },
    }));
    const week = { start: "2026-11-02", end: "2026-11-08" };
    const now = Date.parse("2026-11-02T12:00:00Z");
    assert.deepEqual(
      upcomingFixtures(fixtures, { week, now, query: q }).map(
        ({ fixture }) => fixture.id,
      ),
      ["m_000001"],
      label,
    );
    const rows = [name, "Kylian Mbappé"].map((player) => ({
      name: player,
      team: "Real Madrid",
      league: "La Liga",
    }));
    const scope = { league: "all", season: "all", query: q };
    assert.deepEqual(filterAppearances(rows, scope), [rows[0]], label);
  }
});

test("the header's search sends these letters as typed: an API older than the site compares them", async () => {
  const sent = [];
  const fetcher = async (url) => {
    sent.push(new URL(url, "https://site.test").searchParams.get("q"));
    return Response.json({ players: [], clubs: [] });
  };
  await searchIdentities("Bodø", "2026/2027", { fetcher });
  await searchIdentities("Gümüş Kılınç", "2026/2027", { fetcher });
  assert.deepEqual(sent, ["bodø", "gumus kılınc"]);
});

test("the clubs' page sends the text as typed and shows its answer", async (t) => {
  const Nothing = () => null;
  const module = (value) => ({ __esModule: true, default: value });
  const asked = [];
  let input, title;
  const club = {
    id: "t_0SGPHB",
    name: "FK Bodø / Glimt",
    league: "Champions League",
    country: "NOR",
    count: 42,
    competitionCounts: { l_0bfbkO: 12, l_0uqFK8: 30 },
    power: { rank: 47, score: 82.3 },
  };
  const football = {
    season: "2026/2027",
    manifest: { seasons: [], competitions: [] },
    data: { competitions: [], matches: [], fixtures: [] },
    compactMode: true,
    href: (path) => path,
  };
  const { default: ClubsPage } = tree({
    react: {
      ...React,
      createElement: (type, props, ...children) => {
        if (type === "input") input = props;
        return React.createElement(type, props, ...children);
      },
    },
    "next/link": module(Nothing),
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "hooks/useStaticRender.js": { useHydrated: () => true, useStaticQuery: (query) => query },
    "hooks/FootballContext.jsx": {
      useFootball: () => football,
      useFootballData: () => football,
    },
    "hooks/useFantasySquads.js": module(() => ({})),
    "hooks/usePreselect.js": {
      ...module(() => {}),
      isPreselectCleared: () => false,
    },
    "hooks/useDebouncedValue.js": module((value) => value),
    "hooks/useCompactRead.js": module((kind, params) => {
      asked.push(params.q);
      return {
        value: {
          data: { clubs: [club], facets: {} },
          pagination: { total: 1 },
        },
      };
    }),
    "services/resources.js": { useResource: () => ({}) },
    "services/resource-bootstrap.js": { useResourceBootstrap: () => null },
    "services/power-ranking.js": { useClubRanking: () => ({}) },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "components/Layout.jsx": module(({ children }) => children),
    "components/ResearchUI.jsx": { useHasSaved: () => false },
    "components/RatingBoard.jsx": {
      Panel: (props) => ((title = props.title), null),
      fmt: String,
      useBoard: () => ({ reset() {} }),
      usePageSize: () => ({ head: {}, size: 14 }),
    },
    ...Object.fromEntries(
      [
        "Icon",
        "ClubSkeleton",
        "CompetitionPicker",
        "SeasonSelect",
        "SelectPill",
        "StandingsClubProfile",
        "PageFeedback",
        "ClubDirectoryForm",
      ].map((name) => [
        `components/${name}.jsx`,
        { ...module(Nothing), [name]: Nothing },
      ]),
    ),
  })("views/ClubsPage.jsx");
  const page = await mount(t);
  await page.render(React.createElement(ClubsPage));
  await page.act(() => input.onChange({ target: { value: " Bodø " } }));
  assert.equal(asked.at(-1), "Bodø");
  assert.equal(title, "1 club");
});
