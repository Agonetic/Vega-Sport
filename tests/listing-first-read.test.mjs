// docs/FAILURE_MODES_SITE_SPEED.md, OP-1 to OP-10: the page of one nation or one league brings what it opens on in its
// HTML. On main the page held a skeleton, and asked for its data once all its code had started (OP-1, OP-5, OP-6, OP-7 fail).
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {
  compile,
  defaultI18nContext,
  React,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";
import { openPage } from "./support/drive-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

// As Next's server does before anything else is loaded: its storages are made from it.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { workAsyncStorage } =
  await import("../dashboard/node_modules/next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } =
  await import("../dashboard/node_modules/next/dist/server/app-render/work-unit-async-storage.external.js");
const { unstable_cache } =
  await import("../dashboard/node_modules/next/cache.js");
const { pageReader } =
  await import("../dashboard/frontend/src/server/page-read.js");
const { prepareDirectoryBootstrap } =
  await import("../dashboard/frontend/src/server/directory-bootstrap.js");

const NOW = Date.parse("2026-12-24T12:00:00Z");
const SEASON = "2026/2027";
const NATION = "t_2ysHaw";
const LEAGUE = "l_3FJFUl";
const MANIFEST = {
  defaultSeason: SEASON,
  publicationVersion: "42",
  seasons: [{ id: SEASON }, { id: "2025/2026" }],
  competitions: [
    { id: LEAGUE, name: "Ligue 1", seasons: [SEASON, "2025/2026"] },
    {
      id: "l_0bfbkO",
      name: "Champions League",
      country: "UEFA",
      seasons: [SEASON],
    },
    { id: "l_1XLtP0", name: "World Cup", seasons: ["2026"] },
    { id: "l_1D8Xrl", name: "Serie A", seasons: ["2027", "2026"] },
  ],
};
const nation = (over = {}) => ({
  data: { id: NATION, season: SEASON, matches: [{ id: "m_1" }], ...over },
});
const table = (over = {}) => ({
  season: SEASON,
  source: "SportScore",
  tables: [{ name: "", rows: [{ id: "t_aaaaaa", points: 3 }] }],
  ...over,
});
const nationPath = `/api/nations/${NATION}?season=2026%2F2027`;
const tablePath = (id = LEAGUE) => `/api/standings?competition=${id}`;
const seasonPath = `/api/fixtures/season?league=${LEAGUE}&season=2026%2F2027&detail=nav`;
const forecastPath = `/api/forecasts/season?competition=${LEAGUE}&season=2026%2F2027`;
const TEAMS = [
  { id: "t_aaaaaa", name: "A" },
  { id: "t_bbbbbb", name: "B" },
];
const match = (id, at, over = {}) => ({
  id,
  date: at.slice(0, 10),
  time_utc: at,
  status: "not_started",
  home_team: TEAMS[0],
  away_team: TEAMS[1],
  ...over,
});
const played = (id, at) =>
  match(id, at, {
    status: "finished",
    score_home: 1,
    score_away: 0,
    xg_home: 1.4,
    xg_away: 0.6,
  });
const calendar = (matches) => ({ data: { matches } });
/** What a league's page reads beside its table: a match played, with its xG, and one to come; no forecast (404). */
const SEASON_READS = {
  [seasonPath]: calendar([
    played("m_1", "2026-12-20T20:00:00Z"),
    match("m_2", "2027-01-02T20:00:00Z"),
  ]),
  [forecastPath]: () => null,
};

/** The API: what each address answers (a value, or a function), 404 elsewhere; `asked` lists the addresses. */
function api(answers = {}) {
  const asked = [];
  const read = async (path) => {
    asked.push(path);
    const answer = {
      "/api/dashboard/manifest": MANIFEST,
      "/api/nations?season=2026%2F2027": { data: { nations: [] } },
      "/api/cup-index?kind=supplemental": { competitions: [] },
      ...answers,
    }[path];
    if (answer === undefined) throw new Error("HTTP 404");
    return typeof answer === "function" ? answer() : answer;
  };
  return Object.assign(read, { asked });
}
const page = (kind, read, id) =>
  prepareDirectoryBootstrap(kind, read, NOW, { id });
/** What the page is made of, without the times of its making. */
const made = ({ resources, state, resourceTimes }) => ({
  resources,
  state,
  resourceTimes,
});

test("OP-1: a nation's page holds the nation, a league's page its table, under the keys the page reads", async () => {
  const one = await page("nations", api({ [nationPath]: nation() }), NATION);
  const nationKey = `nation:${NATION}:${SEASON}`;
  assert.deepEqual(one.resources[nationKey], nation().data);
  const league = await page(
    "competitions",
    api({ [tablePath()]: table(), ...SEASON_READS }),
    LEAGUE,
  );
  const tableKey = `sportscore-standings:${LEAGUE}:${SEASON}:42`;
  assert.deepEqual(league.resources[tableKey], table());
  // Never new: the browser asks again at once, and shows nothing older than it did.
  assert.deepEqual(one.resourceTimes, { [nationKey]: 0 });
  assert.deepEqual(league.resourceTimes, { [tableKey]: 0 });

  // The keys of the page itself: under another one, the HTML would hold a skeleton beside its data.
  const { standingsKey } = await src("services/competition-standings.js");
  assert.equal(standingsKey(LEAGUE, SEASON, MANIFEST), tableKey);
  const text = (file) =>
    readFile(
      new URL(`../dashboard/frontend/src/${file}`, import.meta.url),
      "utf8",
    );
  assert.match(
    await text("components/CompetitionStandings.jsx"),
    /useResource\(\s*standingsKey\(competition\.id, season, f\.manifest\)/,
  );
  assert.match(
    await text("services/nations.js"),
    /`nation:\$\{id\}:\$\{season\}`/,
  );
});

test("OP-2: any other answer leaves the page as it was", async () => {
  const fail = (status) => () => Promise.reject(new Error(`HTTP ${status}`));
  const large = Array.from({ length: 9000 }, (_, i) => ({
    id: `m_${i}`,
    competition: "A friendly match of a nation",
  }));
  for (const answer of [
    fail(404),
    fail(503),
    () => null,
    {},
    { data: null },
    nation({ matches: [] }),
    nation({ matches: undefined }),
    nation({ id: "t_486gYN" }),
    nation({ season: "2025/2026" }),
    nation({ matches: large }),
  ]) {
    const before = await page("nations", api(), "");
    const after = await page("nations", api({ [nationPath]: answer }), NATION);
    assert.deepEqual(made(after), made(before));
  }
  for (const answer of [
    fail(404),
    fail(503),
    () => null,
    {},
    table({ tables: [] }),
    table({ tables: [{ name: "", rows: [] }] }),
    // The table of the season before, until the new one has its own.
    table({ season: "2025/2026" }),
  ]) {
    const before = await page("competitions", api(), "");
    const after = await page(
      "competitions",
      api({ ...SEASON_READS, [tablePath()]: answer }),
      LEAGUE,
    );
    assert.deepEqual(made(after), made(before));
  }
});

test("OP-3: a cup's page, and a page without an id, ask for nothing more", async () => {
  for (const [kind, id] of [
    ["competitions", "l_0bfbkO"],
    ["competitions", "l_38d9HA"],
    ["competitions", "l_1XLtP0"],
    ["competitions", "l_zzzzzz"],
    ["competitions", ""],
    ["nations", ""],
  ]) {
    const read = api();
    await page(kind, read, id);
    assert.equal(
      read.asked.some((path) => /standings|\/nations\//.test(path)),
      false,
      `${kind} ${id}`,
    );
  }
  // Another season than the one the page opens on: read at another address, by the browser.
  const old = await page(
    "competitions",
    api({ [tablePath("l_1D8Xrl")]: table({ season: "2027" }) }),
    "l_1D8Xrl",
  );
  assert.equal(
    Object.keys(old.resources).some((key) => key.includes("l_1D8Xrl:2027")),
    false,
  );
});

test("OP-4: a slow answer is not waited for", async () => {
  const start = performance.now();
  const late = await page(
    "nations",
    api({ [nationPath]: () => new Promise(() => {}) }),
    NATION,
  );
  assert.ok(performance.now() - start < 1000);
  assert.deepEqual(made(late), made(await page("nations", api(), "")));
});

test("OP-5: the last answer stands in for a slow one, for a day", async () => {
  const store = new Map();
  let clock = NOW;
  const incrementalCache = {
    generateSimpleCacheKey: async (key) => key,
    get: async (key, { revalidate }) => {
      const entry = store.get(key);
      return (
        entry && {
          value: entry.value,
          isStale: revalidate !== false && clock - entry.at > revalidate * 1000,
        }
      );
    },
    set: async (key, value) => void store.set(key, { value, at: clock }),
  };
  const real = { fetch: globalThis.fetch, now: Date.now, error: console.error };
  let slow = false,
    down = false;
  const answers = {
    "/api/dashboard/manifest": MANIFEST,
    "/api/nations?season=2026%2F2027": { data: { nations: [] } },
    [nationPath]: nation(),
  };
  globalThis.fetch = async (url) => {
    const path = String(url).replace("https://api.test", "");
    if (slow && path === nationPath) return new Promise(() => {});
    if (down && path === nationPath) return new Response("", { status: 503 });
    return Response.json(answers[path]);
  };
  Date.now = () => clock;
  console.error = () => {};
  const read = pageReader({
    origin: "https://api.test",
    headers: () => ({}),
    budgetMs: 500,
    revalidate: 300,
    keep: unstable_cache,
  });
  const make = () =>
    workAsyncStorage.run(
      { incrementalCache, route: "/loc/[lang]/nations/e/[id]" },
      () =>
        workUnitAsyncStorage.run(
          { type: "prerender-legacy", revalidate: 300, tags: null },
          () => page("nations", read, NATION),
        ),
    );
  const held = async () =>
    Boolean((await make()).resources[`nation:${NATION}:${SEASON}`]);
  try {
    // Nothing kept, and slow: no nation, and nothing kept in its place either.
    slow = true;
    assert.equal(await held(), false);
    assert.equal(
      [...store.keys()].some((key) => String(key).includes(NATION)),
      false,
    );
    slow = false;
    assert.equal(await held(), true);
    slow = true;
    clock += 6 * 3600_000;
    assert.equal(await held(), true);
    // Refused, the reader gives its last answer whatever its age: it is not taken past a day either.
    slow = false;
    down = true;
    assert.equal(await held(), true);
    clock += 19 * 3600_000;
    assert.equal(await held(), false);
    slow = true;
    assert.equal(await held(), false);
  } finally {
    globalThis.fetch = real.fetch;
    Date.now = real.now;
    console.error = real.error;
  }
});

test("OP-6: a new publication keeps the table drawn until its own comes", async (t) => {
  const Nothing = () => null;
  const h = React.createElement;
  let version = "42";
  const answers = {
    [`sportscore-standings:${LEAGUE}:${SEASON}:42`]: table(),
  };
  const services = {};
  for (const name of [
    "sportscore-standings",
    "uefa-standings",
    "standings-clubs",
    "standings-zones",
    "competition-standings",
    "competition-selector",
    "format",
  ])
    services[`../services/${name}.js`] = await src(`services/${name}.js`);
  const { default: Standings } = await compile(
    "components/CompetitionStandings.jsx",
    {
      ...services,
      "next/link": { __esModule: true, default: "a" },
      "../hooks/FootballContext.jsx": {
        useFootball: () => ({
          season: SEASON,
          manifest: { ...MANIFEST, publicationVersion: version },
          catalog: [],
          data: { competitions: [] },
          href: String,
        }),
      },
      "../hooks/ResearchContext.jsx": { useResearch: () => null },
      "./UI.jsx": { Empty: Nothing, Media: Nothing, Skeleton: Nothing },
      "./CompetitionSkeleton.jsx": {
        StandingsTableSkeleton: () => h("p", null, "waiting"),
      },
      "./IfOld.jsx": { __esModule: true, default: Nothing },
      "../hooks/useStaticRender.js": { useHydrated: () => true },
      "./PhoneFold.jsx": { PhoneFoldToggle: Nothing, usePhoneFold: Nothing },
      "./NationalFlag.jsx": { __esModule: true, default: Nothing },
      "./Hint.jsx": { Term: Nothing },
      "../services/national-flags.js": { nationalFlagCode: Nothing },
      "../services/league-fates.js": { useLeagueFates: () => ({}) },
      "../services/cup-worker-client.js": { cupWorkerSnapshot: Nothing },
      "../services/cup-catalog.js": { WORLD_CUP_ID: "l_1XLtP0" },
      "../services/catalog-client.js": { associationRanking: Nothing },
      "../services/resources.js": {
        json: Nothing,
        useResource: (key) =>
          key.startsWith("sportscore-") && answers[key]
            ? { value: answers[key], loading: false }
            : { loading: true },
      },
    },
  );
  const props = {
    competition: MANIFEST.competitions[0],
    season: SEASON,
    matches: [],
    served: true,
    renderLeague: (rows) => h("p", null, `${rows[0].points} points`),
  };
  const page = await openPage(t).mount(Standings, props);
  assert.match(page.html(), /3 points/);
  version = "43";
  await page.render({ ...props });
  assert.match(page.html(), /3 points/);
  answers[`sportscore-standings:${LEAGUE}:${SEASON}:43`] = table({
    tables: [{ name: "", rows: [{ id: "t_aaaaaa", points: 6 }] }],
  });
  await page.render({ ...props });
  assert.match(page.html(), /6 points/);
  // Another season is another table: it is waited for.
  await page.render({ ...props, season: "2025/2026" });
  assert.match(page.html(), /waiting/);
});

test("OP-7: the table's crests wait for the page's code, their place is kept", async (t) => {
  let images = 0;
  const image = { __esModule: true, default: () => (images++, null) };
  const { Crest } = tree({
    "components/ApiImage.jsx": image,
    "components/DirectMediaImage.jsx": image,
  })("components/season-board-format.jsx");
  const crest = (props) =>
    React.createElement(Crest, {
      club: { name: "Paris", imageUrl: "https://cdn.pitchapi.dev/a.webp" },
      ...props,
    });
  renderToStaticMarkup(crest());
  assert.equal(images, 1);
  assert.equal(
    renderToStaticMarkup(crest({ afterCode: true })),
    '<span aria-hidden="true" class="crest"></span>',
  );
  assert.equal(images, 1);
  // Drawn by the browser, it does not wait.
  await (await mount(t)).render(crest({ afterCode: true }));
  assert.equal(images, 2);
});

test("OP-8: a page is shown until the end of the next match that changes it, a day at most", async () => {
  const minutes = async (matches) => {
    const read = api({ [tablePath()]: table(), ...SEASON_READS, [seasonPath]: calendar(matches) });
    const { resourceUntil } = await page("competitions", read, LEAGUE);
    return (resourceUntil[`sportscore-standings:${LEAGUE}:${SEASON}:42`] - NOW) / 60_000;
  };
  const old = played("m_1", "2026-12-20T20:00:00Z");
  assert.equal(await minutes([old, match("m_2", "2027-01-02T20:00:00Z")]), 1440);
  assert.equal(await minutes([old, match("m_2", "2026-12-24T15:00:00Z"), match("m_3", "2026-12-24T20:00:00Z")]), 285);
  // In play, then ended and maybe not counted yet.
  assert.equal(await minutes([old, match("m_2", "2026-12-24T11:00:00Z", { status: "in_play" })]), 45);
  assert.equal(await minutes([old, played("m_2", "2026-12-24T09:00:00Z")]), 10);
  // The hour is not known: any time of the day.
  assert.equal(await minutes([old, match("m_2", "2026-12-24", { time_utc: null })]), 10);
  // Postponed, never played: not a match to come for ever.
  assert.equal(await minutes([old, match("m_2", "2026-12-06T20:00:00Z", { status: "postponed" })]), 1440);
  const { resourceUntil } = await page("nations", api({ [nationPath]: nation() }), NATION);
  assert.deepEqual(resourceUntil, { [`nation:${NATION}:${SEASON}`]: NOW + 86_400_000 });
});

test("OP-8: past that time, the browser drops what the page brought: today's skeleton, then the read's answer or its error", async (t) => {
  let shown, bootstrap;
  const { useResource, seedBootstrapResources, cachedResource } = tree({
    "services/resource-bootstrap.js": { useResourceBootstrap: () => bootstrap },
  })("services/resources.js");
  const refused = () => Promise.reject(new Error("HTTP 503"));
  const Reader = ({ name }) => ((shown = useResource(name, refused)), null);
  const screen = await mount(t);
  for (const target of [window, document])
    Object.assign(target, { addEventListener() {}, removeEventListener() {} });
  const open = async (name, until) => {
    bootstrap = {
      resources: { [name]: "of the page" },
      resourceTimes: { [name]: 0 },
      resourceUntil: { [name]: until },
    };
    const reader = React.createElement(Reader, { key: name, name });
    // The page's HTML and its hydration draw it all the same: they are one tree.
    renderToStaticMarkup(reader);
    assert.equal(shown.value, "of the page");
    seedBootstrapResources(bootstrap);
    await screen.render(reader);
    await screen.act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    return shown;
  };
  const old = await open("old", Date.now() - 1);
  assert.deepEqual([old.value, old.error], [undefined, "HTTP 503"]);
  assert.equal(cachedResource("old"), undefined);
  const young = await open("young", Date.now() + 60_000);
  assert.deepEqual([young.value, young.refreshError], ["of the page", "HTTP 503"]);
});

test("OP-8: before the code, the page itself puts its skeleton in the place of what is too old", async () => {
  const load = (until) =>
    tree({
      "services/resource-bootstrap.js": {
        useResourceBootstrap: () => ({ resourceUntil: { table: until } }),
      },
    })("components/IfOld.jsx").default;
  const html = (until) =>
    renderToStaticMarkup(
      React.createElement(load(until), { resource: "table" }, "grey"),
    );
  assert.equal(html(undefined), "");
  const [, script] = html(NOW).match(/<script>(.*)<\/script>/);
  for (const [now, expected, hash = ""] of [
    [NOW - 1, false],
    [NOW + 1, true],
    [NOW - 1, true, "#scatter"],
  ]) {
    let style = "";
    vm.runInNewContext(script, {
      Date: { now: () => now },
      location: { hash },
      document: { head: { insertAdjacentHTML: (_, text) => (style += text) } },
    });
    assert.equal(style.includes(".if-old~*{display:none"), expected);
  }
});

test("OP-9: a league's table opens on the columns it ends on", async () => {
  const columns = async (reads) => {
    const { resources } = await page(
      "competitions",
      api({ [tablePath()]: rows, ...SEASON_READS, ...reads }),
      LEAGUE,
    );
    return resources[`league-columns:${LEAGUE}:${SEASON}`];
  };
  const official = [
    { id: "t_aaaaaa", name: "A", played: 1, wins: 1, draws: 0, losses: 0, goalsFor: 1, goalsAgainst: 0, difference: 1, points: 3, position: 1 },
    { id: "t_bbbbbb", name: "B", played: 1, wins: 0, draws: 0, losses: 1, goalsFor: 0, goalsAgainst: 1, difference: -1, points: 0, position: 2 },
  ];
  const rows = table({ tables: [{ name: "", rows: official }] });
  const forecast = {
    teams: official.map(({ id, points }, i) => ({ id, played: 1, points, projectedPoints: 40, places: i ? [0.2, 0.8] : [0.8, 0.2] })),
  };
  const all = { chart: true, next: true, final: true };
  assert.deepEqual(await columns({ [forecastPath]: forecast }), all);
  assert.deepEqual(await columns({}), { ...all, final: false });
  const { xg_home, xg_away, ...noXg } = played("m_1", "2026-12-20T20:00:00Z");
  assert.deepEqual(await columns({ [seasonPath]: calendar([noXg]) }), { chart: false, next: false, final: false });

  // Not known: the page is made without the table, as before.
  for (const unknown of [
    { [seasonPath]: () => Promise.reject(new Error("HTTP 503")) },
    { [seasonPath]: () => new Promise(() => {}) },
    { [seasonPath]: () => null },
    { [forecastPath]: () => Promise.reject(new Error("HTTP 503")) },
  ])
    assert.equal(await columns(unknown), undefined);

  const { seasonBoard } = await src("services/season-board.js");
  const Nothing = () => null;
  const { default: Board } = tree({
    "next/link": { __esModule: true, default: "a" },
    "i18n/I18nProvider.jsx": { useI18n: () => defaultI18nContext },
    "hooks/useLeagueStats.js": { __esModule: true, default: () => ({}) },
    "components/CompetitionStandings.jsx": { zoneLabel: String },
    "components/UI.jsx": { Media: Nothing, Segments: Nothing },
    "components/SelectPill.jsx": { __esModule: true, default: Nothing },
    "components/SeasonPanel.jsx": { __esModule: true, default: Nothing },
    "components/SeasonScatter.jsx": { __esModule: true, default: Nothing, ScatterAxes: Nothing },
    "components/ToolLink.jsx": { ToolLink: Nothing },
    "components/season-board-format.jsx": {
      ...tree({ "components/UI.jsx": { Media: Nothing } })("components/season-board-format.jsx"),
      FixtureChip: Nothing,
      useMatchText: () => ({ venue: Nothing, day: Nothing }),
    },
  })("components/SeasonBoard.jsx");
  const head = (props) => {
    const html = renderToStaticMarkup(
      React.createElement(Board, { rows: official, competition: { id: LEAGUE }, season: SEASON, matches: [], ...props }),
    );
    return [...html.matchAll(/<th scope="col" class="([^"]+)"/g)].map(([, name]) => name);
  };
  const { matches } = SEASON_READS[seasonPath].data;
  for (const projection of [forecast, null]) {
    const final = Boolean(projection);
    assert.ok(seasonBoard({ matches, official, projection }).every((row) => row.xpts != null));
    assert.deepEqual(head({ awaiting: { chart: true, next: true, final } }), head({ matches, projection }));
  }
});

test("OP-10: a nation's page made last year hydrates as it was made, then says the year of its matches", async (t) => {
  const team = (id, name) => ({ id, name });
  const last = {
    id: "m_1", date: "2026-11-15", status: "finished", homeScore: 2, awayScore: 0, neutral: false,
    home: team(NATION, "France"), away: team("t_aaaaaa", "Italie"), competition: { name: "Nations League" },
  };
  const value = {
    id: NATION, name: "France", season: SEASON, matches: [last], record: { played: 1 }, elo: [], tournaments: [],
  };
  const load = tree({
    "next/link": { __esModule: true, default: ({ children }) => React.createElement("a", null, children) },
    "i18n/I18nProvider.jsx": { useI18n: () => defaultI18nContext },
    "hooks/FootballContext.jsx": { useFootballData: () => ({ season: SEASON, href: (path) => path }) },
    "hooks/ResearchContext.jsx": { useResearch: () => ({}) },
    "hooks/useTabParam.js": { useTabParam: () => ["matches", () => {}] },
    "services/nations.js": { ...tree()("services/nations.js"), useNation: () => ({ value }) },
    "components/TeamHero.jsx": { __esModule: true, default: () => null },
    "components/TopBarDetailActions.jsx": { __esModule: true, default: () => null },
  });
  const { NationProfile } = load("components/NationPages.jsx");
  const { StaticRenderContext } = load("hooks/useStaticRender.js");
  const at = (now, renderedAt) => {
    t.mock.timers.setTime(Date.parse(now));
    return renderToStaticMarkup(
      React.createElement(
        StaticRenderContext.Provider,
        { value: renderedAt && { renderedAt: Date.parse(renderedAt) } },
        React.createElement(NationProfile, { id: NATION }),
      ),
    );
  };
  t.mock.timers.enable({ apis: ["Date"] });
  const made = "2026-12-31T22:30:00Z";
  const html = at(made, made);
  assert.match(html, /Italie/);
  assert.doesNotMatch(html, /<small>2026<\/small>/);
  assert.equal(at("2027-01-02T10:00:00Z", made), html);
  assert.match(at("2027-01-02T10:00:00Z", null), /<small>2026<\/small>/);
  // The hosting's clock is UTC, the site's day is the one of Paris: one year for both.
  assert.match(at("2026-12-31T23:30:00Z", "2026-12-31T23:30:00Z"), /<small>2026<\/small>/);
});
