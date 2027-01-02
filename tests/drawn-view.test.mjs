// docs/FAILURE_MODES_SITE_SPEED.md, RD-1: a click on a tab moves the bar first, its view follows. The address, and a
// view that gives way to another, draw both at once: back from another page, a shorter view drawn first lost the place
// the browser returns to (1,100 → 563 px on a club's « Matchs et tendances »).
import test from "node:test";
import assert from "node:assert/strict";
import { requireLocal } from "./support/compile.mjs";
import { compile, defaultI18nStub, nothing, others, React, src } from "./support/render-component.mjs";
import { renderHost, tree } from "./support/render-tree.mjs";

process.env.NODE_ENV = "development";
const { createRoot } = requireLocal("react-dom/client");
const h = React.createElement;

/** The little of a browser that React needs to draw `component` at `address`; gives what each drawing showed. */
async function drawn(address, component, seen, run) {
  const before = [
    "window",
    "document",
    "requestAnimationFrame",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const { window: view, document: doc, element } = renderHost({ minimal: true });
  view.location = new URL(address, "https://site.test");
  view.history = {
    state: null,
    replaceState: (_state, _title, url) => (view.location = new URL(url, view.location)),
  };
  Object.assign(globalThis, {
    window: view,
    document: doc,
    requestAnimationFrame: (f) => setTimeout(f, 0),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const page = createRoot(element("div")),
    shown = [];
  const act = (work) => React.act(async () => void (await work()));
  try {
    // What the bar and the view last drew, at the end of each drawing.
    const note = () => {
      const now = `${seen.bar}: ${seen.view}`;
      if (shown.at(-1) !== now) shown.push(now);
    };
    await act(() =>
      page.render(h(React.Profiler, { id: "p", onRender: note }, component)),
    );
    await run({
      act,
      view,
      shown: () => shown.splice(0),
    });
  } finally {
    await act(() => page.unmount());
    for (const [name, was] of before)
      was
        ? Object.defineProperty(globalThis, name, was)
        : delete globalThis[name];
  }
}

/** A view that says it is the one drawn. */
const says = (seen, name) => (props) => {
  React.useLayoutEffect(() => {
    seen.view = name;
    seen.props = props;
  });
  return null;
};
const bar =
  (seen) =>
  ({ value, onChange }) => {
    React.useLayoutEffect(() => {
      seen.bar = value;
      seen.click = onChange;
    });
    return null;
  };

async function club(seen) {
  const dossier = {
    id: "t_1iaglr",
    season: "2026/2027",
    allRows: [{}],
    coverage: {},
    league: { id: "l_3FJFUl" },
  };
  const ready = { status: "ready", dossier },
    waits = { status: "loading" };
  const { default: ClubScoutProfile } = await compile(
    "components/ClubScoutProfile.jsx",
    others({
      "../hooks/useDrawnView.js": await src("hooks/useDrawnView.js"),
      "../hooks/FootballContext.jsx": { useFootballData: () => ({}) },
      "../services/club-scout.js": {
        clubFirstDossiers: nothing,
        useClubDossier: (id) => (id ? ready : waits),
        useEuropePool: () => waits,
        isWomensClub: () => false,
        useReferential: () => waits,
        useSeasonLeagues: () => [],
        useSeasonCompetitions: () => [],
      },
      "../services/club-neighbours.js": { useClubNeighbours: () => waits },
      "../hooks/useAccess.js": { useAccess: () => "open" },
      "../../../shared/competition-scope.js":
        await import("../dashboard/shared/competition-scope.js"),
      "./ClubScoutUI.jsx": { clubStyles: {} },
      "./RankingDialog.jsx": { RankingProvider: ({ children }) => children },
      "./ResearchUI.jsx": { ResearchTabs: bar(seen) },
      "./ClubScoutTabs.jsx": {
        ClubHero: nothing,
        Overview: says(seen, "overview"),
        Statistics: says(seen, "stats"),
        Matches: says(seen, "matches"),
        Squad: says(seen, "squad"),
      },
    }),
  );
  return h(ClubScoutProfile, { clubId: dossier.id });
}

test("back on a club's tab, its panel is drawn with the bar, never the first tab's in between", async () => {
  const seen = {};
  await drawn(
    "/clubs?id=t_1iaglr&clubView=matches",
    await club(seen),
    seen,
    ({ shown }) =>
      assert.deepEqual(shown(), ["overview: overview", "matches: matches"]),
  );
});

test("the address of the club's former « Stats avancées » opens « Statistiques », which has its charts", async () => {
  const seen = {};
  await drawn(
    "/clubs?id=t_1iaglr&clubView=advanced",
    await club(seen),
    seen,
    ({ shown }) =>
      assert.deepEqual(shown(), ["overview: overview", "stats: stats"]),
  );
});

test("a click on a club's tab moves the bar first; the last of two clicks wins", async () => {
  const seen = {};
  await drawn(
    "/clubs?id=t_1iaglr",
    await club(seen),
    seen,
    async ({ act, view, shown }) => {
      assert.deepEqual(shown(), ["overview: overview"]);
      await act(() => seen.click("stats"));
      assert.deepEqual(shown(), ["stats: overview", "stats: stats"]);
      assert.equal(view.location.search, "?id=t_1iaglr&clubView=stats");
      await act(() => {
        seen.click("matches");
        seen.click("squad");
      });
      assert.deepEqual(shown(), ["squad: stats", "squad: squad"]);
      assert.equal(view.location.search, "?id=t_1iaglr&clubView=squad");
    },
  );
});

async function competition(seen, { initialView, initialSeason, race, fixtures, schedule, embedded = false }) {
  const league = {
    id: "l_1",
    name: "Ligue",
    seasons: ["2026/2027", "2025/2026", "2024-2025"],
    imageUrl: null,
  };
  const { default: CompetitionEdition } = await compile(
    "components/CompetitionEdition.jsx",
    others({
      "../hooks/useDrawnView.js": await src("hooks/useDrawnView.js"),
      "../hooks/FootballContext.jsx": {
        useFootballData: () => ({
          manifest: { seasons: [], defaultSeason: "2026/2027", publicationVersion: seen.publication },
          season: "2026/2027",
        }),
      },
      "../services/format.js": await src("services/format.js"),
      "../services/cup-catalog.js": await src("services/cup-catalog.js"),
      "../services/competition-selector.js": {
        openingSeason: () => "2026/2027",
        FEATURED_EUROPE_IDS: [],
      },
      "../services/league-history.js": {
        withHistorySeasons: () => league.seasons,
        useLeagueHistory: () => ({}),
        isHistorySeason: () => false,
      },
      "../services/compact-reads.js": { compactGeneration: (m) => m.publicationVersion || "" },
      "../services/knockout-bracket.js": { hasDomesticPlayoffs: (matches, rounds, options) => {
        seen.playoffTable = options.standings;
        return false;
      } },
      "../services/resources.js": {
        useResource: (key) => key.startsWith("fixtures:") && fixtures ? fixtures : { value: null, loading: true },
      },
      "../services/league-rounds.js": {
        useLeagueRounds: (id) => id ? { value: race && { latest: 3 } } : { loading: true },
      },
      "../services/forecasts.js": {
        useSeasonProjectionState: () => ({ settled: true, value: null }),
      },
      "../services/competition-artwork.js": { editionArtworkUrl: nothing },
      "./EditionHeader.jsx": {
        __esModule: true,
        default: ({ children }) => children ?? null,
        useEditionPage: nothing,
      },
      "./UI.jsx": {
        Card: ({ children }) => children,
        Segments: bar(seen),
        AsyncState: schedule ? ({ resource, children }) => children(resource.value) : says(seen, "matches"),
      },
      "./MatchdaySchedule.jsx": schedule,
      "./CompetitionHighlights.jsx": ({ onShowMatches }) => {
        React.useLayoutEffect(() => void (seen.show = onShowMatches));
        return null;
      },
      "./CompetitionStandings.jsx": says(seen, "standings"),
      "./CompetitionSkeleton.jsx": {
        CompetitionHighlightsSkeleton: () => {
          React.useLayoutEffect(() => void (seen.loadingHighlights = true), []);
          return null;
        },
      },
      "./LeagueRace.jsx": says(seen, "players"),
    }),
  );
  return h(CompetitionEdition, { competition: league, initialView, initialSeason, embedded });
}

test("a refreshed edition cannot seed playoffs with the previous publication's standings", async () => {
  const seen = { publication: "one" };
  const edition = await competition(seen, { initialView: "standings", fixtures: { value: { matches: [] } } });
  let revisit;
  function Page() {
    const [visit, setVisit] = React.useState(0);
    revisit = () => setVisit(visit + 1);
    return React.cloneElement(edition, { visit });
  }
  await drawn("/competitions/", h(Page), seen, async ({ act }) => {
    const table = { season: "2026/2027", tables: [] };
    await act(() => seen.props.onStandings(table));
    assert.equal(seen.playoffTable, table);
    seen.publication = "two";
    await act(revisit);
    assert.equal(seen.playoffTable, null);
  });
});

test("a schedule shortcut reopens its round even after the same shortcut was used", async () => {
  const seen = {};
  const picker = {};
  const schedule = tree({
    "next/link": { __esModule: true, default: nothing },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/FootballContext.jsx": { useFootballData: () => ({ client: { configured: true } }) },
    "hooks/useLiveScores.js": { __esModule: true, default: () => ({}) },
    "services/resources.js": { useResource: () => ({ loading: false }) },
    "components/MatchLink.jsx": { MatchLink: nothing },
    "components/Icon.jsx": { __esModule: true, default: nothing },
    "components/SelectPill.jsx": { __esModule: true, default: bar(picker) },
  })("components/MatchdaySchedule.jsx");
  const matches = ["2025-11-08", "2025-11-15", "2125-11-22"].map((date, i) => ({
    id: "m_" + i, round_name: String(i + 1), date,
    status: i < 2 ? "finished" : "not_started",
    home_team: { id: "a", name: "Lens" },
    away_team: { id: "b", name: "Lille" },
  }));
  const page = await competition(seen, { initialView: "matches", fixtures: { value: { matches } }, schedule });
  await drawn("/competitions?id=l_1&view=matches", page, seen, async ({ act }) => {
    assert.equal(picker.bar, "regular:2");
    for (const status of ["not_started", "not_started", "finished"]) {
      await act(() => picker.click("regular:1"));
      assert.equal(picker.bar, "regular:1");
      await act(() => seen.show(status));
      assert.equal(picker.bar, status === "finished" ? "regular:2" : "regular:3");
    }
  });
});

test("the past league page never opens a race whose tab is absent", async () => {
  const seen = {};
  const page = await competition(seen, { initialView: "players", initialSeason: "2025/2026", race: true });
  await drawn("/competitions?id=l_1&view=joueurs", page, seen, ({ shown }) => {
    assert.deepEqual(shown(), ["standings: standings"]);
  });
});

test("a dashed edition link opens the requested provider season in either direction", async () => {
  for (const [initialSeason, asked] of [["2025-2026", "2025/2026"], ["2024/2025", "2024-2025"]]) {
    const seen = {};
    const page = await competition(seen, { initialSeason });
    await drawn("/competitions?id=l_1", page, seen, () => assert.equal(seen.props.season, asked));
  }
});

test("a failed embedded fixture read gives the table a retry instead of an endless load", async () => {
  const fixtures = { loading: false, error: "Partition unavailable", retry() {} };
  const seen = {};
  const page = await competition(seen, { fixtures, embedded: true });
  await drawn("/matchs?id=m_1", page, seen, () => {
    assert.equal(seen.props.fixturesLoading, false);
    assert.equal(seen.props.fixturesError, fixtures.error);
    assert.equal(seen.props.onRetry, fixtures.retry);
  });
});

test("back on a competition's tab, or on one it does not have, its view is drawn with the bar", async () => {
  for (const [race, shows] of [
    [true, ["players: players"]],
    // The address still names the tab kept from another league: the table is drawn at once.
    [false, ["players: matches", "standings: standings"]],
  ]) {
    const seen = {};
    await drawn(
      "/competitions?id=l_1&view=joueurs",
      await competition(seen, { initialView: "players", race }),
      seen,
      ({ shown }) => assert.deepEqual(shown(), shows),
    );
  }
});

test("a click on a competition's tab moves the bar first", async () => {
  const seen = {};
  await drawn(
    "/competitions?id=l_1",
    await competition(seen, { race: true }),
    seen,
    async ({ act, shown }) => {
      assert.deepEqual(shown(), ["standings: standings"]);
      await act(() => seen.click("players"));
      assert.deepEqual(shown(), ["players: standings", "players: players"]);
      await act(() => seen.click("matches"));
      assert.equal(seen.loadingHighlights, true, "reserve the highlights column while fixtures load");
    },
  );
});
