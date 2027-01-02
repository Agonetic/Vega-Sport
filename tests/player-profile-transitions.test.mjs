import test from "node:test";
import assert from "node:assert/strict";
import { React, defaultI18nStub } from "./support/render-component.mjs";
import { tree, mount } from "./support/render-tree.mjs";
import { EMPTY_ADVANCED } from "../dashboard/frontend/src/services/advanced-filters.js";
import { playerCompetitionHref } from "../dashboard/frontend/src/services/player-competition-navigation.js";
import { playerCohort } from "../dashboard/frontend/src/services/player-cohort.js";
import { aggregateSeason } from "../dashboard/frontend/src/services/season-player.js";

const season = "2026/2027",
  leagueId = "l_3FJFUl",
  id = "p_000001";
const none = () => null,
  through = ({ children }) => children;
const capture = (fn) => (props) => {
  fn(props);
  return null;
};

// Mount the page with its actual profile, including tab resolution, visibility,
// publication identity and the two-way signal to ask for comparisons.
async function visit(t, view, { keeper = false, locked = false } = {}) {
  const { render, act } = await mount(t);
  // React hoists the profile's stylesheet to the document head.
  document.head = document.createElement("head");
  document.querySelector = () => null;
  document.querySelectorAll = () => [];
  const appearances = Array.from({ length: 6 }, (_, index) => ({
    id: "a" + index,
    season,
    matchId: "m" + index,
    playerId: id,
    date: "2026-10-0" + (index + 1),
    teamId: "t_000001",
    team: "Club",
    leagueId,
    league: "League",
    name: "One",
    positionId: keeper ? 11 : 33,
    minutes: 90,
    tackles: index ? 1 : 50,
    saves: 2,
  }));
  const matches = appearances.map((row) => ({
    id: row.matchId,
    date: row.date,
    status: "finished",
    leagueId,
    season,
  }));
  const params =
    view === "stats"
      ? new URL(
          playerCompetitionHref(new URLSearchParams(), id, leagueId),
          "https://example.test",
        ).searchParams
      : new URLSearchParams({ id, playerView: view });
  const f = {
    season,
    compactMode: true,
    focus: "all",
    href: (page) => page,
    data: { appearances, matches, teams: [], fixtures: [] },
    filters: {
      league: "all",
      leagues: [],
      match: "all",
      basis: "perMatch",
      query: "",
      minutes: 0,
      advanced: EMPTY_ADVANCED,
    },
    manifest: {
      storage: "aws-relational",
      publicationVersion: "11",
      seasons: [{ id: season, chunks: [{ leagueId }] }],
      capabilities: {
        compactReads: { player: true, players: true },
        wholeSelection: true,
        playerCohortFilters: true,
        playerProfiles: true,
        actorSummary: true,
        roleGroups: true,
      },
    },
  };
  const first = {
    key: playerCohort(f, f.filters, {
      id,
      subject: aggregateSeason(appearances, id),
      overview: true,
      hints: {},
    }).key,
  };
  const state = { f, params, first, act, reads: [], retry: 0 };
  const value = {
    matches: [{ ...matches[0], shots: [{ playerId: id, xg: 0.3 }] }],
  };
  state.answer = { value };
  const load = tree({
    "next/navigation": { useSearchParams: () => params },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "i18n/tools.js": { useTools: () => ({ tl: (key) => key }) },
    "hooks/FootballContext.jsx": {
      useFootball: () => f,
      useFootballData: () => f,
      useFootballFilters: () => f,
      FootballContext: React.createContext(),
      FootballDataContext: React.createContext(),
      FootballFilterContext: React.createContext(),
    },
    "hooks/usePreselect.js": none,
    "hooks/useStaticRender.js": {
      useHydrated: () => true,
      useStaticQuery: (query) => query,
    },
    "hooks/useEntryState.js": {
      useEntryState: (_, value) => React.useState(value),
    },
    "hooks/useFantasySquads.js": none,
    "hooks/useCrestColours.js": () => ({}),
    "hooks/useAccess.js": { useAccess: () => (locked ? "locked" : "open") },
    "hooks/useVisibleIntent.js": (_, enabled) => [null, enabled],
    "hooks/useCompactRead.js": (_, query, { enabled }) => {
      if (enabled) state.reads.push(query);
      return { loading: true };
    },
    "hooks/useActorRead.js": (_, kind, query, { enabled }) => {
      assert.equal(query.include, "shots");
      state.request = enabled && query;
      return enabled ? state.answer : {};
    },
    "services/club-scout.js": {
      useEuropeLevels: () => ({ status: "ready" }),
      isWomensClub: () => false,
      levelPeerClubs: none,
    },
    "services/resource-bootstrap.js": {
      useResourceBootstrap: () => ({
        resources: { ["player-first:" + season + ":" + id]: first },
        resourceUntil: {},
      }),
    },
    "services/resources.js": {
      useResource: () => ({}),
      primeResource: none,
      cachedResource: none,
    },
    "services/ballon-dor.js": { usePlayerPower: none },
    "services/part-code.js": {
      codeOf: (fn) => fn,
      part: (fn) => React.lazy(fn),
    },
    "components/Apart.jsx": through,
    "components/Layout.jsx": through,
    "components/PlayerWorkspace.jsx": none,
    "components/PlayersSkeleton.jsx": none,
    "components/ResearchUI.jsx": {
      ResearchComparisonTray: none,
      ResearchTabs: capture(({ value }) => (state.tab = value)),
    },
    "components/PageFeedback.jsx": none,
    "components/PlanGate.jsx": {
      __esModule: true,
      default: through,
      LockMark: none,
      PlanCount: none,
    },
    "components/RankingDialog.jsx": { RankingProvider: through },
    "components/PlayerRanking.jsx": { PlayerRankingDialog: none },
    "components/MessiGoats.jsx": none,
    "components/TopBarDetailActions.jsx": none,
    "components/PlayerProfileFilters.jsx": none,
    "components/BackLink.jsx": none,
    "components/PlayerHonours.jsx": { usePlayerHonours: none },
    "components/PlayerScoutRail.jsx": {
      __esModule: true,
      default: none,
      PlayerScoutStrip: none,
      PlayerScoutExtras: through,
      usePlayerScoutData: () => ({}),
    },
    "components/PlayerScoutOverview.jsx": {
      __esModule: true,
      default: capture((props) => (state.overview = props)),
      PlayerScoutStats: none,
    },
    "components/PlayerPresenceCard.jsx": none,
    "components/SettingsPicker.jsx": none,
    "components/PlayerScouting.jsx": {
      default: capture((props) => (state.scouting = props)),
    },
    "components/SeasonShots.jsx": none,
    "components/UI.jsx": {
      Skeleton: none,
      Missing: capture(({ read }) => (state.failure = read)),
      Segments: none,
    },
  });
  const Page = load("views/PlayersPage.jsx").default;
  const Profile = load("components/PlayerSeasonProfile.jsx").default;
  state.show = () => render(React.createElement(Page, { Profile }));
  state.fail = () => {
    state.answer = {
      error: "503",
      retry: () => {
        state.retry++;
        state.answer = { value };
      },
    };
  };
  await state.show();
  return state;
}

test("a goalkeeper has the pitch tab too, without a read of shots he never took", async (t) => {
  const page = await visit(t, "scouting", { keeper: true, locked: true });
  assert.equal(page.tab, "scouting");
  assert.equal(page.scouting.profile.role.group, "G");
  assert.equal(page.scouting.pending, false);
  assert.equal(page.request, false);
});

test("the old link to the advanced statistics opens the statistics and reads the players they compare", async (t) => {
  const page = await visit(t, "advanced");
  assert.equal(page.tab, "stats");
  assert.ok(page.reads.some(({ group, whole }) => group && whole));
});

test("date filters cannot inherit the initial season ranks while comparison data is pending", async (t) => {
  const page = await visit(t, "overview");
  assert.equal(page.overview.first, page.first);
  for (const dates of [{ from: "2026-10-02" }, { to: "2026-10-05" }]) {
    page.f.filters = {
      ...page.f.filters,
      advanced: { ...EMPTY_ADVANCED, ...dates },
    };
    await page.show();
    assert.equal(page.overview.profile.minutes, 450);
    assert.equal(page.overview.first, null);
    assert.ok(
      page.reads.some(({ from, to }) =>
        dates.from ? dates.from === from : dates.to === to,
      ),
    );
  }
});

test("a competition history link keeps the selected season on the pitch tab", async (t) => {
  const page = await visit(t, "stats");
  assert.equal(page.params.get("performanceSeason"), "all");
  assert.equal(page.request, false);
  page.params.set("playerView", "scouting");
  await page.show();
  assert.equal(page.tab, "scouting");
  assert.equal(page.request?.season, season);
  assert.equal(page.scouting.matches[0].shots[0].xg, 0.3);
  page.params.set("performanceSeason", "2024/2025");
  await page.show();
  assert.equal(page.request?.season, season);
});

test("Scouting offers a retry on an initial shot failure and keeps a successful previous read", async (t) => {
  const page = await visit(t, "scouting");
  assert.equal(page.scouting.matches.length, 1);
  page.answer = { ...page.answer, refreshError: "503" };
  await page.show();
  assert.equal(page.scouting.matches.length, 1);
  assert.equal(page.failure, undefined);
  page.fail();
  page.scouting = null;
  await page.show();
  assert.equal(page.failure?.error, "503");
  assert.equal(page.scouting, null);
  page.failure.retry();
  await page.show();
  assert.equal(page.retry, 1);
  assert.equal(page.scouting.matches.length, 1);
});
