// docs/FAILURE_MODES_SITE_SPEED.md, RD-1: a click on a tab moves the bar first, its view follows. The address, and a
// view that gives way to another, draw both at once: back from another page, a shorter view drawn first lost the place
// the browser returns to (1,100 → 563 px on a club's « Matchs et tendances »).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { compile, React, root, src } from "./support/render-component.mjs";

process.env.NODE_ENV = "development";
const { createRoot } = createRequire(`${root}/dashboard/package.json`)(
  "react-dom/client",
);
const h = React.createElement;

/** The little of a browser that React needs to draw `component` at `address`; gives what each drawing showed. */
async function drawn(address, component, seen, run) {
  const before = [
    "window",
    "document",
    "requestAnimationFrame",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const deaf = { addEventListener() {}, removeEventListener() {} };
  const doc = { ...deaf, nodeType: 9, activeElement: null };
  const element = (name) => ({
    ...deaf,
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    ownerDocument: doc,
    namespaceURI: "http://www.w3.org/1999/xhtml",
    style: {},
    setAttribute() {},
    removeAttribute() {},
    appendChild() {},
    insertBefore() {},
    removeChild() {},
    getRootNode: () => doc,
  });
  doc.createElement = element;
  doc.createTextNode = () => ({ ...element("#text"), nodeType: 3 });
  doc.documentElement = element("html");
  doc.body = element("body");
  const view = {
    ...deaf,
    document: doc,
    HTMLIFrameElement: class {},
    HTMLElement: class {},
    location: new URL(address, "https://site.test"),
    history: {
      state: null,
      replaceState: (_state, _title, url) =>
        (view.location = new URL(url, view.location)),
    },
  };
  doc.defaultView = view;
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

const nothing = () => null;
/** Every import a test does not name: a component that draws nothing, a hook that knows nothing. */
const others = (named) =>
  new Proxy(
    { react: React, ...named },
    {
      has: (all, name) => name in all || !/\/i18n\//.test(name),
      get: (all, name) =>
        all[name] ??
        new Proxy(
          { __esModule: true, default: nothing },
          { get: (own, key) => own[key] ?? nothing },
        ),
    },
  );
/** A view that says it is the one drawn. */
const says = (seen, name) => () => {
  React.useLayoutEffect(() => void (seen.view = name));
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
        useClubStart: nothing,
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

async function competition(seen, { initialView, race }) {
  const league = {
    id: "l_1",
    name: "Ligue",
    seasons: ["2026/2027"],
    imageUrl: null,
  };
  const { default: CompetitionEdition } = await compile(
    "components/CompetitionEdition.jsx",
    others({
      "../hooks/useDrawnView.js": await src("hooks/useDrawnView.js"),
      "../hooks/FootballContext.jsx": {
        useFootballData: () => ({
          manifest: { seasons: [], defaultSeason: "2026/2027" },
          season: "2026/2027",
        }),
      },
      "../services/format.js": await src("services/format.js"),
      "../services/competition-selector.js": {
        openingSeason: () => "2026/2027",
        FEATURED_EUROPE_IDS: [],
      },
      "../services/league-history.js": {
        withHistorySeasons: () => league.seasons,
        useLeagueHistory: () => ({}),
        isHistorySeason: () => false,
      },
      "../services/resources.js": {
        useResource: () => ({ value: null, loading: true }),
      },
      "../services/league-rounds.js": {
        useLeagueRounds: () => ({ value: race && { latest: 3 } }),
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
        AsyncState: says(seen, "matches"),
      },
      "./CompetitionStandings.jsx": says(seen, "standings"),
      "./LeagueRace.jsx": says(seen, "players"),
    }),
  );
  return h(CompetitionEdition, { competition: league, initialView });
}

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
    },
  );
});
