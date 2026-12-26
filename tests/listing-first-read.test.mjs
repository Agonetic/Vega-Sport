// docs/FAILURE_MODES_SITE_SPEED.md, OP-1 to OP-7: the page of one nation or one league brings what it opens on in its
// HTML. On main the page held a skeleton, and asked for its data once all its code had started (OP-1, OP-5, OP-6, OP-7 fail).
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import {
  compile,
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
    api({ [tablePath()]: table() }),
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
      api({ [tablePath()]: answer }),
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
  let slow = false;
  const answers = {
    "/api/dashboard/manifest": MANIFEST,
    "/api/nations?season=2026%2F2027": { data: { nations: [] } },
    [nationPath]: nation(),
  };
  globalThis.fetch = async (url) => {
    const path = String(url).replace("https://api.test", "");
    if (slow && path === nationPath) return new Promise(() => {});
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
    clock += 19 * 3600_000;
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
