// The fantasy space (« Mon Fantasy ») and the fantasy part of /compte, on a real React root: answers that come late or
// not at all, and what the keyboard does on the season's curve.
import test from "node:test";
import assert from "node:assert/strict";
import { compile, defaultI18nStub, React, renderToStaticMarkup, src } from "./support/render-component.mjs";
import { lateReads, openPage, says } from "./support/drive-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

const Nothing = () => null, Missing = () => null;
const byDefault = (value) => ({ __esModule: true, default: value });
const icons = new Proxy({}, { get: () => Nothing });
const word = (key, vars) => (vars?.name ? `${key} ${vars.name}` : key);
const i18n = { useI18n: () => ({ lang: "fr", t: word }) };
const link = byDefault(({ children }) => children);
const [leagues, analytics, scoring, squads, format, live] = await Promise.all(
  ["fantasy-leagues", "fantasy-analytics", "fantasy-scoring", "fantasy-squads", "format", "live-client"].map((name) => src(`services/${name}.js`)),
);

// ── The mini-leagues ─────────────────────────────────────────────────────────

const league = (id, name) => ({ id, name, kind: "classic", scope: "private", rank: 1 });
const [A, B] = [league("11", "Bureau"), league("22", "Famille")];
const standings = (...teams) => ({ ok: true, rows: teams.map(([teamId, teamName], i) => ({ teamId, teamName, rank: i + 1 })) });
const RIVALS = standings(["901", "Les Bleus"], ["902", "Les Verts"]);
const team = (providerId, teamId, extra) => ({
  providerId,
  teamId,
  teamName: `Équipe ${teamId}`,
  gameweek: 14,
  leagues: [],
  players: [{ externalId: "1", name: "Bukayo Saka", position: "M", clubName: "Arsenal" }],
  ...extra,
});

async function leaguePane(tables, rivals) {
  const { default: Pane } = await compile("components/fantasy/FantasyLeaguePane.jsx", {
    "next/link": link,
    "lucide-react": icons,
    "../../services/fantasy-client.js": { fetchFantasyStandings: tables.read, fetchFantasyRival: rivals.read },
    "../../services/fantasy-analytics.js": analytics,
    "../../services/format.js": format,
    "../UI.jsx": { Media: Nothing },
  });
  return Pane;
}
const paneProps = (squad) => ({ provider: leagues.FANTASY_BY_ID.fpl, squad, rowsById: new Map(), season: "2026/2027", href: String, t: word });
const leagueButton = (name) => (element) => element.props.className === "fantasy-mini-league" && says(name)(element);
const rivalRow = (name) => (element) => element.type === "tr" && element.props.onClick && says(name)(element);
const drawer = (element) => element.type === "aside";

test("a mini-league's table that comes late does not take away the table of the league opened since", async (t) => {
  const tables = lateReads(), page = openPage(t);
  const pane = await page.mount(await leaguePane(tables, lateReads()), paneProps(team("fpl", "7", { leagues: [A, B] })));
  assert.deepEqual(tables.asked.map(({ params }) => params.leagueId), ["11"], "the first league opens by itself");
  await pane.fire(leagueButton("Famille"));
  await tables.answer(1, standings(["902", "Les Verts"]));
  await tables.answer(0, standings(["901", "Les Bleus"]));
  assert.match(pane.html(), /Les Verts/);
  assert.doesNotMatch(pane.html(), /Les Bleus/);
});

test("a rival's drawer closed while it loads stays closed", async (t) => {
  const tables = lateReads(), rivals = lateReads(), page = openPage(t);
  const pane = await page.mount(await leaguePane(tables, rivals), paneProps(team("fpl", "7", { leagues: [A] })));
  await tables.answer(0, RIVALS);
  await pane.fire(rivalRow("Les Bleus"));
  assert.ok(pane.has(drawer));
  await pane.fire((element) => element.props["aria-label"] === "ui.close");
  assert.equal(pane.has(drawer), false);
  await rivals.answer(0, { ok: true, teamName: "Les Bleus", players: [] });
  assert.equal(pane.has(drawer), false, "the answer does not open it again");
});

test("of two rivals opened in a row, the drawer shows the second, whichever answers last", async (t) => {
  const tables = lateReads(), rivals = lateReads(), page = openPage(t);
  const pane = await page.mount(await leaguePane(tables, rivals), paneProps(team("fpl", "7", { leagues: [A] })));
  await tables.answer(0, RIVALS);
  await pane.fire(rivalRow("Les Bleus"));
  await pane.fire(rivalRow("Les Verts"));
  await rivals.answer(1, { ok: true, teamName: "Les Verts", players: [] });
  await rivals.answer(0, { ok: true, teamName: "Les Bleus", players: [] });
  assert.match(pane.find(drawer).props["aria-label"], /Les Verts/);
});

test("a table or a rival that cannot be read says so", async (t) => {
  const tables = lateReads(), rivals = lateReads(), page = openPage(t);
  const pane = await page.mount(await leaguePane(tables, rivals), paneProps(team("fpl", "7", { leagues: [A, B] })));
  await tables.answer(0, { ok: false, rows: [] });
  assert.match(pane.html(), /fantasyClub\.rank\.tableUnavailable/);
  await pane.fire(leagueButton("Famille"));
  await tables.answer(1, RIVALS);
  await pane.fire(rivalRow("Les Bleus"));
  await rivals.answer(0, { ok: false, players: [] });
  assert.match(pane.html(), /fantasyClub\.rival\.unavailable/);
});

// ── The season's curve ───────────────────────────────────────────────────────

test("the arrow keys go along the season's curve, one round at a press", async (t) => {
  const { default: Pane } = await compile("components/fantasy/FantasyHistoryPane.jsx", {
    "lucide-react": icons,
    "../../services/format.js": format,
  });
  const summary = analytics.summarizeFantasyHistory({
    rounds: [5, 6, 7].map((gameweek) => ({ gameweek, points: 50, totalPoints: 50 * gameweek, overallRank: 1000 * gameweek, benchPoints: 4, transfersCost: 0 })),
    chips: [],
  });
  const pane = await openPage(t).mount(Pane, { summary, isPulselive: true, t: word });
  const isBar = (element) => element.props.className === "fc-chart__hit";
  // The browser's part: the bar that has the focus receives the key.
  let focused = 0;
  const focus = async (i) => {
    focused = i;
    await pane.fire((element) => element === pane.all(isBar)[i], "onFocus");
  };
  const press = async (key) => {
    let moved = null;
    const bars = pane.all(isBar).map((_, i) => ({ focus: () => (moved = i) }));
    const bar = pane.all(isBar)[focused];
    await pane.fire((element) => element === bar, "onKeyDown", {
      key,
      currentTarget: { ownerSVGElement: { querySelectorAll: () => bars } },
    });
    if (moved != null) await focus(moved);
  };
  const shown = () => pane.html().match(/<span class="fc-label">(GW\d+)<\/span>/)?.[1];
  await focus(0);
  const seen = [shown()];
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) {
    await press(key);
    seen.push(shown());
  }
  assert.deepEqual(seen, ["GW5", "GW6", "GW7", "GW7", "GW6", "GW5", "GW5"]);
});

// ── The dashboard ────────────────────────────────────────────────────────────

/** The dashboard with two linked games, on one of its tabs. */
async function dashboard(t, { tab, client, tables = lateReads(), stubs = {} }) {
  const page = openPage(t), LivePane = () => null, PaneOfLeagues = await leaguePane(tables, lateReads());
  const saved = [];
  const { default: Dashboard } = await compile("components/FantasyClubDashboard.jsx", {
    "next/link": link,
    "next/navigation": { useSearchParams: () => new URLSearchParams({ fantasyTab: tab }) },
    "lucide-react": icons,
    "../hooks/FootballContext.jsx": { useFootballData: () => FOOTBALL },
    "../hooks/ResearchContext.jsx": { useResearch: () => RESEARCH },
    "../hooks/useFantasySquads.js": byDefault(() => ({ squads: SQUADS, saveSquad: (id) => saved.push(id) })),
    "../hooks/useCompactRead.js": byDefault(() => NO_READ),
    "../hooks/useLiveScores.js": byDefault(() => NO_READ),
    "../services/resources.js": { useResource: () => NO_READ, json: async () => null },
    "../services/power-ranking.js": { useClubRanking: () => NO_READ },
    "../services/compact-reads.js": { compactGeneration: () => "1" },
    "../services/player-directory.js": { playerAverage: () => null },
    "../services/fantasy-leagues.js": leagues,
    "../services/fantasy-client.js": { fetchFantasyMarket: async () => ({ ok: false }), ...client },
    "../services/fantasy-squads.js": squads,
    "../services/fantasy-scoring.js": scoring,
    "../services/fantasy-analytics.js": analytics,
    "../services/home-country.js": { countryFlag: () => "" },
    "../services/live-client.js": live,
    "../services/format.js": format,
    "../i18n/I18nProvider.jsx": i18n,
    "../i18n/extra-client.js": { useI18nExtra() {} },
    "./UI.jsx": { Empty: Nothing, Grade: Nothing, Media: Nothing, Missing, Skeleton: Nothing },
    "./NationalFlag.jsx": byDefault(Nothing),
    "./PageFeedback.jsx": byDefault(Nothing),
    "./fantasy/FantasyPlannerPane.jsx": byDefault(Nothing),
    "./fantasy/FantasyLivePane.jsx": byDefault(LivePane),
    "./fantasy/FantasyHistoryPane.jsx": byDefault(Nothing),
    "./fantasy/FantasyLeaguePane.jsx": byDefault(PaneOfLeagues),
    "./fantasy/FantasyUpgradeDrawer.jsx": byDefault(Nothing),
    ...stubs,
  });
  const view = await page.mount(Dashboard);
  return {
    page,
    view,
    saved,
    choose: (name) => view.fire((element) => element.props.className === "fantasy-club-pill" && says(name)(element)),
    live: () => view.find((element) => element.type === LivePane)?.props,
    leagues: () => view.find((element) => element.type === PaneOfLeagues),
  };
}
const [FPL, OTHER] = [leagues.FANTASY_BY_ID.fpl, Object.values(leagues.FANTASY_BY_ID).find((p) => p.engine === "pulselive" && p.id !== "fpl")];
const SQUADS = { fpl: team("fpl", "7", { leagues: [A] }), [OTHER.id]: team(OTHER.id, "8", { leagues: [B] }) };
const FOOTBALL = { season: "2026/2027", manifest: {}, data: {}, href: String };
const RESEARCH = { data: { lists: [] } }, NO_READ = {};

test("the live points of the team left behind do not come under the team shown", async (t) => {
  const points = lateReads();
  const board = await dashboard(t, { tab: "live", client: { fetchFantasyLive: points.read } });
  await board.choose(OTHER.shortName);
  assert.deepEqual(points.asked.map(({ params }) => params.teamId), ["7", "8"]);
  await points.answer(1, { ok: true, totalPoints: 88, players: [] });
  await points.answer(0, { ok: true, totalPoints: 77, players: [] });
  assert.equal(board.live().liveData?.totalPoints, 88);
  assert.equal(board.live().loading, false);
});

// A LaLiga matchday on a Sunday evening: one match over, one in its second half, one the next day. The shapes are those of
// /api/fixtures/season?detail=nav, /live/matches/{id}, /api/matches/{id}/events and /api/matches/{id}/players.
const club = (name) => ({ id: `t_${name}`, name, image_url: null });
const season = [
  ["m_over01", "1", "2026-12-13T20:00", "Real Madrid", "Sevilla", 0, 4],
  ["m_over02", "1", "2026-12-13T17:30", "Betis", "Getafe", 3, 0],
  ["m_over03", "1", "2026-12-13T15:15", "Girona", "Elche", 2, 0],
  ["m_done04", "2", "2026-12-20T15:15", "Betis", "Elche", 2, 0],
  ["m_live05", null, "2026-12-20T20:00", "Sevilla", "Real Madrid"],
  ["m_next06", null, "2026-12-21T20:00", "Getafe", "Girona"],
  ["m_next07", null, "2027-01-03T15:15", "Real Madrid", "Betis"],
  ["m_next08", null, "2027-01-03T17:30", "Sevilla", "Girona"],
  ["m_next09", null, "2027-01-03T20:00", "Elche", "Getafe"],
].map(([id, round_name, at, home, away, score_home = null, score_away = null]) => ({
  id, round_name, score_home, score_away, date: at.slice(0, 10), time_utc: `${at}:00Z`, has_playoff: round_name && false,
  status: score_home == null ? "not_started" : "finished", home_team: club(home), away_team: club(away),
}));
const liveEvent = (seq, type, player, more) => ({
  seq, revision: seq, type, minute: 10 * seq, minuteAdded: null, period: "first_half", teamId: null, player, playerName: player,
  relatedPlayer: null, relatedPlayerName: null, cancelled: false, ...more,
});
const IN_PLAY = {
  match: "m_live05", revision: 9, status: "in_play", minute: 68, period: "second_half", score: { home: 0, away: 2 },
  events: [
    liveEvent(1, "penalty_goal", "p_mbappe"),
    liveEvent(2, "goal", "p_vini", { cancelled: true }),
    liveEvent(3, "own_goal", "p_salas"),
    liveEvent(4, "goal", "p_vini", { relatedPlayer: "p_mbappe" }),
    liveEvent(5, "yellow_card", "p_salas"),
    liveEvent(6, "red_card", "p_salas"),
  ],
};
const baseEvent = (event_type, id, more) => ({ event_type, player: { id, name: id }, minute: 30, period: "FirstHalf", is_own_goal: false, is_penalty: false, ...more });
const measured = (id, figures) => ({
  player: { id, name: id }, team_id: "t_Betis",
  stats: [{ key: "top_stats", stats: Object.fromEntries(Object.entries(figures).map(([key, value]) => [key, { key, stat: { type: "integer", value } }])) }],
});
const ANSWERS = {
  "/api/fixtures/season": { matches: season },
  "/api/matches/m_done04/events": {
    match_id: "m_done04",
    events: [baseEvent("goal", "p_isco", { is_penalty: true }), baseEvent("goal", "p_affengruber", { is_own_goal: true }), baseEvent("secondyellow", "p_affengruber")],
  },
  "/api/matches/m_done04/players": [measured("p_isco", { minutes_played: 71, goals: 1, assists: 1 }), measured("p_affengruber", { minutes_played: 80, goals: 0, assists: 0 })],
};

/** The « Live » tab of LaLiga Fantasy at 21:10 that Sunday. `answers`: what each path gives; an Error is thrown. */
async function matchday(t, answers = ANSWERS, readLive = async () => null) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T21:10:00Z") });
  const asked = [], watched = {};
  const player = (name, position, clubName, more) => ({
    externalId: name, name, position, clubName, vegaPlayerId: `p_${name.toLowerCase()}`, vegaTeamId: `t_${clubName}`, ...more,
  });
  const squad = team("laliga_fantasy", "", {
    players: [
      player("Mbappe", "F", "Real Madrid", { isCaptain: true }),
      player("Courtois", "G", "Real Madrid"),
      player("Salas", "D", "Sevilla"),
      player("Isco", "M", "Betis"),
      player("Affengruber", "D", "Elche"),
      player("Stuani", "F", "Girona"),
    ],
  });
  const board = await dashboard(t, {
    tab: "live",
    client: {},
    stubs: {
      "../hooks/useFantasySquads.js": byDefault(() => ({ squads: { laliga_fantasy: squad } })),
      "../hooks/useLiveScores.js": byDefault((ids, enabled, eventIds) => (Object.assign(watched, { ids, eventIds }), LIVE)),
      "../services/live-client.js": { ...live, readLive },
      "../services/resources.js": {
        json: async (url) => {
          const path = url.split("?")[0], answer = answers[path];
          asked.push(path);
          if (answer instanceof Error) throw answer;
          return { data: answer };
        },
        useResource(key, load, enabled) {
          const [state, set] = React.useState({ loading: true }), [turn, again] = React.useState(0);
          React.useEffect(() => {
            if (enabled) load({}).then((value) => set({ value, loading: false }), (error) => set({ error, loading: false }));
          }, [key, enabled, turn]);
          return { ...state, retry: () => again(turn + 1) };
        },
      },
    },
  });
  const settle = () => React.act(() => new Promise(setImmediate));
  await settle();
  return { board, asked, watched, settle };
}
const LIVE = { m_live05: IN_PLAY };
const failed = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const pointsOf = (board) =>
  board.live().liveData.players.map((p) => [p.name, p.fixtureState, p.fixtureScore, p.goals, p.assists, p.cleanSheets, p.yellowCards, p.redCards, p.livePoints]);

test("the « Live » tab of an estimated game follows each club's match of the current matchday, with what its players did", async (t) => {
  const { board, asked, watched } = await matchday(t);
  assert.deepEqual(pointsOf(board), [
    ["Mbappe", "live", "0–2", 1, 1, 0, 0, 0, 9], // 2 for the hour, 4 for the penalty, 3 for the assist
    ["Courtois", "live", "0–2", 0, 0, 1, 0, 0, 6],
    ["Salas", "live", "0–2", 0, 0, 0, 1, 1, -2],
    ["Isco", "finished", "2–0", 1, 1, 1, 0, 0, 11],
    ["Affengruber", "finished", "2–0", 0, 0, 0, 0, 1, -1],
    ["Stuani", "upcoming", "", 0, 0, 0, 0, 0, 0],
  ]);
  assert.deepEqual([board.live().liveData.isLive, board.live().liveData.liveTotal], [true, 32]);
  assert.deepEqual(watched, { ids: ["m_live05"], eventIds: ["m_live05"] }, "only the matches under way of the squad's clubs");
  assert.deepEqual(asked, ["/api/fixtures/season", "/api/matches/m_done04/events", "/api/matches/m_done04/players"]);
});

test("a finished match not in the base yet keeps the live feed's events, and one that cannot be read can be tried again", async (t) => {
  const answers = { ...ANSWERS, "/api/matches/m_done04/events": failed(500) };
  const { board, settle } = await matchday(t, answers, async () => ({ ...IN_PLAY, match: "m_done04", events: [liveEvent(1, "goal", "p_isco")] }));
  const failure = () => board.view.find((element) => element.type === Missing);
  assert.ok(failure()?.props.read.error, "no points made up");
  assert.equal(board.live(), undefined);
  answers["/api/matches/m_done04/events"] = failed(404);
  await React.act(() => failure().props.read.retry());
  await settle();
  assert.deepEqual(pointsOf(board)[3], ["Isco", "finished", "2–0", 1, 0, 1, 0, 0, 8]);
});

test("a team's refresh that fails says so, on that team only, until the next one", async (t) => {
  const answers = lateReads();
  const board = await dashboard(t, { tab: "squad", client: { syncFantasyProvider: answers.read } });
  const refresh = (element) => element.props.className === "fc-btn fc-btn--accent";
  const failure = () => board.view.has((element) => element.props.role === "alert");
  await board.view.fire(refresh);
  await answers.answer(0, { ok: false, code: "UPSTREAM_UNAVAILABLE" });
  assert.ok(failure(), "the visitor is told");
  assert.match(board.view.html(), /account\.fantasy\.syncFailed/);
  await board.choose(OTHER.shortName);
  assert.equal(failure(), false);
  await board.choose(FPL.shortName);
  await board.view.fire(refresh);
  assert.equal(failure(), false, "a new try takes the message away");
  await answers.answer(1, { ok: true, players: [] });
  assert.equal(failure(), false);
  assert.deepEqual(board.saved, ["fpl"]);
});

test("a dropped network is an answer that failed, not an error thrown at the page", async (t) => {
  const { resolveFantasyRoster, syncFantasyProvider } = await src("services/fantasy-client.js");
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  for (const answer of [await syncFantasyProvider({ providerId: "fpl", teamId: "7" }), await resolveFantasyRoster({ providerId: "mpg", text: "Saka" })])
    assert.deepEqual([answer.ok, answer.code], [false, "UPSTREAM_UNAVAILABLE"]);
});

test("the first mini-league of a game opens by itself after a change of game", async (t) => {
  const tables = lateReads();
  const board = await dashboard(t, { tab: "league", client: {}, tables });
  // The pane as the dashboard places it: React keeps it, or starts a new one, from its key.
  const Quiet = (props) => (board.leagues().type(props), null), render = board.page.place();
  const put = () => render(React.createElement(Quiet, { ...board.leagues().props, key: board.leagues().key }));
  await put();
  await tables.answer(0, RIVALS);
  await board.choose(OTHER.shortName);
  await put();
  assert.deepEqual(tables.asked.map(({ params }) => [params.providerId, params.leagueId]), [["fpl", "11"], [OTHER.id, "22"]]);
});

// ── The calendar ─────────────────────────────────────────────────────────────

test("in the calendar, a squad's match under way keeps saying what its players did, poll after poll", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: Date.parse("2026-12-20T21:10:00Z") });
  const match = (id, home, away) => ({
    id, date: "2026-12-20", time_utc: "2026-12-20T20:00:00Z", status: "in_play", round_name: null, league: { id: "l_0ErfuF", name: "LaLiga" },
    home_team: { id: home, name: home }, away_team: { id: away, name: away }, score_home: null, score_away: null,
  });
  const matches = [match("m_live05", "t_0sevil", "t_0madri"), match("m_live06", "t_0getaf", "t_0giron")];
  const player = { externalId: "9", name: "Kylian Mbappé", position: "F", clubName: "Real Madrid", vegaPlayerId: "p_mbappe", vegaTeamId: "t_0madri" };
  const week = { loading: false, value: { matches, complete: true, generation: 1, last: "2026-12-20" } };
  const football = { manifest: { seasons: [] }, season: "2026/2027", filters: { league: "all" }, competitions: [], preferences: {}, href: String };
  const settings = { enabled: true, origin: "https://api.example", http: "h", realtime: "r", key: "k" };
  const { events, ...score } = IN_PLAY, reads = [];
  let revision = 9, badge = null;
  const load = tree({
    "next/link": link,
    "next/navigation": { useSearchParams: () => new URLSearchParams({ day: "2026-12-20" }) },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/FootballContext.jsx": { useFootball: () => football, useFootballData: () => football },
    "hooks/ResearchContext.jsx": { useResearch: () => RESEARCH },
    "services/resources.js": { useResource: () => week },
    "services/live-client.js": {
      ...live,
      peekLiveConfig: () => settings,
      loadLiveConfig: async () => settings,
      readLiveScores: async () => ({ matches: { m_live05: { ...score, revision }, m_live06: { ...score, match: "m_live06" } } }),
      readLive: async (id) => (reads.push(id), { ...IN_PLAY, revision }),
      subscribeLive: () => () => {},
    },
    "components/FantasyBadge.jsx": { FixtureFantasyBadges: (props) => (props.badges && (badge = props), null) },
  });
  const { FixtureFantasyBadges } = tree()("components/FantasyBadge.jsx");
  const said = () => renderToStaticMarkup(React.createElement(FixtureFantasyBadges, badge)).match(/⚽[^<]*/)?.[0];
  const page = await mount(t);
  globalThis.window.localStorage = { getItem: (key) => (key === squads.FANTASY_SQUADS_KEY ? JSON.stringify({ laliga_fantasy: team("laliga_fantasy", "mine", { players: [player] }) }) : null) };
  await page.render(React.createElement(load("components/CalendarPage.jsx").default));
  const seen = [said()];
  for (let poll = 0; poll < 3; poll++) {
    if (poll === 1) revision = 12; // some messages never came
    await page.act(() => t.mock.timers.tick(30_000));
    seen.push(said());
  }
  assert.deepEqual(seen, Array(4).fill("⚽1 🅰1"));
  assert.deepEqual(reads, ["m_live05", "m_live05"], "one read when it opens, one after the messages missed, none for the other match");
});

// ── /compte, « Fantasy » ─────────────────────────────────────────────────────

/** The fantasy part of /compte, with the calls its services receive. */
async function accountPart(t, { season = "2026/2027", links = {}, query = "" } = {}) {
  const page = openPage(t), asked = { cartola: lateReads(), roster: lateReads(), players: [] }, saved = [];
  page.window.location = new URL(`https://site.example/compte${query}`);
  const { default: Section } = await compile("components/account/AccountFantasySection.jsx", {
    "next/link": link,
    "lucide-react": icons,
    "../UI.jsx": { Media: Nothing },
    "../NationalFlag.jsx": byDefault(Nothing),
    "../../i18n/engine.js": { pluralKey: (key) => key },
    "../../i18n/countries.js": { localizeCountry: String },
    "../../i18n/I18nProvider.jsx": i18n,
    "../../services/fantasy-leagues.js": leagues,
    "../../services/fantasy-squads.js": { ...squads, buildBookmarkletCode: () => "" },
    "../../services/fantasy-client.js": { searchCartolaTeams: asked.cartola.read, resolveFantasyRoster: asked.roster.read },
    "../../services/global-search-client.js": { searchIdentities: async (q, of) => (asked.players.push([q, of]), { players: [] }) },
    "../../services/home-country.js": { countryFlag: () => "" },
  });
  const f = { season, preferences: { homeCountry: "" }, href: String };
  const section = await page.mount(Section, { page: { f, fantasy: { links, squads: {}, syncingId: "", saveManualSquad: (id, name, players) => saved.push([id, players.length]) } } });
  const row = section.find((element) => element.props.provider?.id === (Object.keys(links)[0] || "fpl"));
  return { asked, saved, f, section, row: await page.mount(row.type, row.props), mount: page.mount };
}
const typed = (value) => ({ target: { value } });

test("the search of a Cartola team stops turning when its text is erased while it runs", async (t) => {
  const { asked, row } = await accountPart(t, { links: { cartola: "meu-time" } });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const wait = () => React.act(() => t.mock.timers.tick(300));
  await row.fire((element) => element.props.className === "account-help-trigger");
  const field = (element) => element.type === "input" && element.props.type === "search";
  const turning = () => row.has((element) => element.props.className === "account-spin");
  await row.fire(field, "onChange", typed("fla"));
  await wait();
  assert.ok(turning(), "the search runs");
  await row.fire(field, "onChange", typed("f"));
  await asked.cartola.answer(0, { ok: true, teams: [] });
  assert.equal(turning(), false);
});

test("before the site's season is known, the account's fantasy part does not make one up", async (t) => {
  const { asked, f } = await accountPart(t, { season: "", query: "?fantasyImport=mpg&roster=Kylian%20Mbapp%C3%A9" });
  assert.deepEqual(asked.roster.asked.map(({ params }) => [params.text, params.season]), [["Kylian Mbappé", ""]]);
  assert.equal(f.season, "");
});

test("a team sent by the bookmarklet that cannot be read can be sent again, and one without a known player says so", async (t) => {
  const { asked, saved, section } = await accountPart(t, { query: "?fantasyImport=mpg&roster=Kylian%20Mbapp%C3%A9%0AOusmane%20Demb%C3%A9l%C3%A9" });
  const banner = () => section.find((element) => element.props.className === "fc-strip");
  const retry = (element) => element.type === "button" && says("errors.retry")(element);
  const said = () => [banner()?.props.role, renderToStaticMarkup(banner()).match(/account\.fantasy\.\w+/)?.[0], section.has(retry)];
  assert.deepEqual(said(), ["status", "account.fantasy.importBanner", false]);
  // What services/fantasy-client.js gives without a network, and for a 5xx.
  await asked.roster.answer(0, { ok: false, status: 0, code: "UPSTREAM_UNAVAILABLE", message: "" });
  assert.deepEqual(said(), ["alert", "account.fantasy.pasteFailed", true]);
  await section.fire(retry);
  assert.deepEqual(said(), ["status", "account.fantasy.importBanner", false]);
  assert.deepEqual(asked.roster.asked.map(({ params }) => params.text), Array(2).fill("Kylian Mbappé\nOusmane Dembélé"));
  await asked.roster.answer(1, { ok: true, players: [{ name: "Kylian Mbappé", matched: false }, { name: "Ousmane Dembélé", matched: false }] });
  assert.deepEqual([said(), saved], [["alert", "account.fantasy.noPlayersMatched", false], []]);
});

test("the squad builder searches a player in the season of the site, once it is known", async (t) => {
  const { asked, row, mount } = await accountPart(t, { season: "", links: { mpg: "mon-equipe" } });
  await row.fire((element) => element.type === "button" && says("account.fantasy.squadAction")(element));
  const { type, props } = row.find((element) => element.props.onSave);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const builder = await mount(type, props), wait = () => React.act(() => t.mock.timers.tick(300));
  await builder.fire((element) => element.type === "input" && element.props.type === "search", "onChange", typed("mbappe"));
  await wait();
  await builder.render({ ...props, season: "2027/2028" });
  await wait();
  assert.deepEqual(asked.players.filter(([, season]) => season), [["mbappe", "2027/2028"]]);
});
