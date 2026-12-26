// docs/FAILURE_MODES_SITE_SPEED.md, CR-1 to CR-8: the clubs' page brings the first rows of its board in its HTML. On main
// it held a skeleton, and the browser read 570 KB once all the page's code had started: there, all of these fail.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  React,
  defaultI18nContext,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";
import {
  buildEuropePoolFromSummary,
  summarizeEuropeMatches,
} from "../dashboard/shared/europe-pool.js";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const SEASON = "2026/2027";
const KEY = `clubs:first:${SEASON}`;
const LEAGUE = { id: "l_3FJFUl", name: "Ligue 1", country: "FRA" };
const name = (i) => `t_club${String(i).padStart(2, "0")}`;
const CLUBS = Array.from({ length: 30 }, (_, i) => ({
  id: name(i),
  name: `Club ${i}`,
  imageUrl: null,
  country: "FRA",
  leagueId: LEAGUE.id,
  uefaCoefficient: null,
  level: 1500 + i,
  levelRank: null,
}));
const MATCHES = CLUBS.flatMap((_, i) =>
  [1, 2, 3].map((step) => ({
    id: `m_${i}_${step}`,
    leagueId: LEAGUE.id,
    date: `2026-09-${String(step + 9).padStart(2, "0")}`,
    timeUtc: "19:00",
    status: "finished",
    home: { id: name(i), name: `Club ${i}`, imageUrl: null, score: i % 4 },
    away: {
      id: name((i + step) % 30),
      name: `Club ${(i + step) % 30}`,
      imageUrl: null,
      score: step % 3,
    },
    coverage: { teamStatsReliable: true },
    stats: [
      { key: "expected_goals", home: 1 + i / 20, away: step / 3 },
      { key: "total_shots", home: 10 + (i % 7), away: 9 },
    ],
  })),
);
const SUMMARY = summarizeEuropeMatches({
  season: SEASON,
  generation: "7",
  builtAt: "2026-12-24T03:00:00.000Z",
  leagues: [LEAGUE],
  uefa: [],
  clubs: CLUBS,
  levels: {},
  matches: MATCHES,
});
// Three clubs share a level: their place in the league decides.
const RANKING = CLUBS.map((club, i) => ({
  teamId: club.id,
  score: i < 3 ? 90 : 90 - i,
}));

const summaryPath = "/api/clubs/europe/summary?season=2026%2F2027";
const rankingPath =
  "/api/rankings/power?kind=clubs&season=2026%2F2027&limit=200";
const BOOTSTRAP = {
  resources: { manifest: { defaultSeason: SEASON } },
  state: { page: "/clubs", season: SEASON },
};
async function served({ lang = "fr", bootstrap = BOOTSTRAP, ...answers } = {}) {
  const { readFirstClubs } = await src("server/first-clubs.js");
  const read = async (path) => {
    const answer = {
      [summaryPath]: { data: SUMMARY },
      [rankingPath]: { rows: RANKING },
      ...answers,
    }[path];
    return typeof answer === "function" ? answer() : answer;
  };
  return readFirstClubs(lang, read, NOW)(bootstrap);
}

test("CR-1: the page holds the first rows, with the texts of its language", async () => {
  for (const [lang, played] of [
    ["fr", "J"],
    ["de", "Sp"],
  ]) {
    const { resources, state } = await served({ lang });
    const first = resources[KEY];
    assert.equal(first.total, 30);
    assert.equal(first.rows.length, 24);
    assert.equal(first.lang, lang);
    assert.equal(first.texts["club.standings.colPlayed"], played);
    assert.ok(Object.values(first.texts).every(Boolean));
    assert.deepEqual(state, BOOTSTRAP.state);
    // Rows alone, not the 570 KB they come from.
    assert.ok(JSON.stringify(first).length < 12_000);
  }
});

test("CR-2: a read that is late, refused, empty or of another season leaves the page as it was", async () => {
  const start = performance.now();
  const never = () => new Promise(() => {});
  const refused = () => Promise.reject(new Error("HTTP 503"));
  for (const answers of [
    { [summaryPath]: never },
    { [rankingPath]: never },
    { [summaryPath]: refused },
    { [rankingPath]: refused },
    { [summaryPath]: {} },
    { [summaryPath]: { data: { leagues: [], clubs: [] } } },
    { [summaryPath]: { data: "?" } },
    { [rankingPath]: { rows: [] } },
    // Fewer levels than rows: not the first page of the board.
    { [rankingPath]: { rows: RANKING.slice(0, 5) } },
  ])
    assert.equal(await served(answers), BOOTSTRAP);
  assert.ok(performance.now() - start < 2000);
  const other = { resources: { manifest: { defaultSeason: "2027/2028" } } };
  assert.equal(await served({ bootstrap: other }), other);
  assert.equal(await served({ bootstrap: null }), null);
});

/** The real board and its table, given what its reads answer; `state` changes them, `buttons` are those drawn last. */
function board(first) {
  const state = { read: false, details: null, lang: "fr" };
  const pool = buildEuropePoolFromSummary(SUMMARY);
  const football = {
    season: SEASON,
    manifest: { capabilities: { compactReads: { league: true } } },
    data: { competitions: [], matches: [] },
    href: (path, query) => `${path}?${new URLSearchParams(query)}`,
  };
  const Nothing = () => null;
  const module = (value) => ({ __esModule: true, default: value });
  const buttons = [],
    rows = [];
  const stubs = {
    react: {
      ...React,
      createElement: (type, props, ...children) => {
        if (type === "button") buttons.push(props);
        if (type === "tr" && props?.key) rows.push(props);
        return React.createElement(type, props, ...children);
      },
    },
    "next/link": module(({ prefetch, ...props }) =>
      React.createElement("a", props),
    ),
    "hooks/FootballContext.jsx": { useFootballData: () => football },
    "hooks/useCompactRead.js": module(() => ({})),
    "i18n/I18nProvider.jsx": {
      useI18n: () => ({
        ...defaultI18nContext,
        lang: state.lang,
        details: state.details,
        // Before their file has come, these texts are drawn by their key.
        td: state.details ? defaultI18nContext.td : (key) => key,
      }),
    },
    "i18n/details-registry.js": { loadDetails: () => new Promise(() => {}) },
    "services/compact-reads.js": { supportsCompactRead: () => true },
    "services/resource-bootstrap.js": {
      useResourceBootstrap: () => ({ resources: { [KEY]: first } }),
    },
    "services/power-ranking.js": {
      useClubRanking: () =>
        state.read ? { value: RANKING, loading: false } : { loading: true },
    },
    "services/club-scout.js": {
      formatMetric: String,
      useLeagueCohort: () => ({}),
      useEuropePool: () =>
        state.read ? { status: "ready", value: pool } : { status: "loading" },
    },
    "components/ClubDirectoryForm.jsx": module(Nothing),
    "components/ResearchUI.jsx": { BookmarkButton: Nothing },
    "components/Icon.jsx": module(Nothing),
    "components/UI.jsx": {
      Empty: Nothing,
      Media: ({ name }) => React.createElement("img", { alt: name }),
      Skeleton: ({ kind }) => React.createElement("i", null, `wait ${kind}`),
    },
  };
  // The height of a window is not drawn here.
  const rating = tree(stubs)("components/RatingBoard.jsx");
  stubs["components/RatingBoard.jsx"] = {
    ...rating,
    usePageSize: () => ({ head: {}, size: 14 }),
  };
  const { default: Board } = tree(stubs)("components/ClubDirectoryBoard.jsx");
  const props = {
    search: "",
    country: "all",
    competition: "all",
    directory: {},
    params: {},
    resetFilters: Nothing,
  };
  return {
    state,
    stubs,
    buttons,
    rows,
    drawn: (over) => React.createElement(Board, { ...props, ...over }),
    html: (over) =>
      renderToStaticMarkup(React.createElement(Board, { ...props, ...over })),
  };
}
const tableOf = (html) =>
  html.match(/<table class="rb-table">.*?<\/nav>/s)?.[0];
/** The table without what makes a name open its club before the code runs, and without its crests (CR-7). */
const plain = (table) =>
  table.replace(
    / (type="(submit|button)"|form="first-clubs"|name="id"|value="t_[^"]+")|<span class="crest" aria-hidden="true"><\/span>|<img [^>]*>/g,
    "",
  );
/** The rows of a page made just now, for a board drawn with the real clock. */
const young = async () => ({
  ...(await served()).resources[KEY],
  until: Date.now() + 60_000,
});
const asRead = () => ({ read: true, details: defaultI18nContext.details });

test("CR-3: the first rows are the board's own: nothing changes when it is read", async () => {
  const { resources } = await served();
  const page = board(resources[KEY]);
  const before = page.html();
  assert.equal(before.match(/<tr data-selected/g)?.length, 14);
  assert.match(before, /30 clubs/);
  assert.match(before, /1–14 \/ 30/);
  // Each name opens its club without any code.
  assert.match(before, /<form id="first-clubs"[^>]* action="\/clubs"/);
  assert.equal(before.match(/ form="first-clubs"/g).length, 14);
  Object.assign(page.state, asRead());
  const after = page.html();
  assert.equal(plain(tableOf(before)), plain(tableOf(after)));
  assert.doesNotMatch(after, /first-clubs|data-first|type="submit"/);
});

test("CR-4: another board than the first one waits, as before", async () => {
  const { resources } = await served();
  const page = board(resources[KEY]);
  for (const over of [
    { search: "psg" },
    { country: "FRA" },
    { competition: LEAGUE.id },
  ]) {
    const html = page.html(over);
    assert.doesNotMatch(html, /<table/);
    assert.match(html, /wait table/);
  }
  assert.match(page.html(), /<table/);
  // The visitor changed the page's language before the board was read.
  page.state.lang = "de";
  assert.doesNotMatch(page.html(), /<table/);
  // Without rows, today's page.
  assert.doesNotMatch(board(undefined).html(), /<table/);
});

test("CR-5: the script keeps the skeleton for a visitor who opens on something else", async () => {
  const { firstClubsScript } = await src("services/club-board.js");
  const own = ({ search = "", local = {}, session = {}, until = NOW } = {}) => {
    const storage = (values) => ({
      getItem: (key) =>
        key in values
          ? typeof values[key] === "string"
            ? values[key]
            : JSON.stringify(values[key])
          : null,
    });
    const dataset = {};
    vm.runInNewContext(firstClubsScript(SEASON, until), {
      Date: { now: () => NOW },
      location: { search },
      localStorage: storage(local),
      sessionStorage: storage(session),
      document: { documentElement: { dataset } },
    });
    return "ownClubs" in dataset;
  };
  const preferences = (value) => ({ local: { "orion.preferences.v1": value } });
  const saved = (kind) => ({
    local: {
      "statarena.research.v1": { version: 1, lists: [{ entries: [{ kind }] }] },
    },
  });
  const season = (value) => ({
    session: { "statarena:page-seasons:v1": { "/clubs": value } },
  });
  for (const visitor of [
    { search: "?clubsView=opposition" },
    { search: "?focus=all&season=2025%2F2026" },
    preferences({ homeCountry: "FRA" }),
    preferences({ defaultSeason: "2025/2026" }),
    saved("clubs"),
    season("2025/2026"),
    // CR-8: everyone, once the page is too old.
    { until: NOW - 1 },
  ])
    assert.equal(own(visitor), true, JSON.stringify(visitor));
  for (const visitor of [
    {},
    { search: "?utm_source=x" },
    preferences({ homeCountry: "none" }),
    preferences({ homeCountry: "", defaultSeason: "" }),
    preferences("not json"),
    saved("players"),
    season(SEASON),
  ])
    assert.equal(own(visitor), false, JSON.stringify(visitor));
});

test("CR-6: a club chosen before the board is read is the one it shows, wherever the board has it", async (t) => {
  const rows = await young();
  // The page was made before the last matches: the board read since has them in another order.
  const third = rows.rows[2];
  const older = { ...rows, rows: [third, ...rows.rows.filter((row) => row !== third)] };
  const root = await mount(t);
  Object.assign(window, { matchMedia: () => ({ matches: false }) });
  const away = { closest: () => null };
  let stopped = 0;
  for (const [first, at, choose] of [
    [rows, 2, ({ name }) => name.onClick({ preventDefault: () => stopped++ })],
    [older, 0, ({ name }) => name.onClick({ preventDefault: () => stopped++ })],
    // Its row, beside its name.
    [older, 0, ({ row }) => row.onClick({ target: away })],
  ]) {
    const page = board(first);
    const key = String(Math.random());
    const render = () => {
      page.buttons.length = page.rows.length = 0;
      return root.render(React.cloneElement(page.drawn(), { key }));
    };
    const names = () => page.buttons.filter((b) => b.className === "rb-pick");
    const chosen = () => names().findIndex((b) => b["aria-pressed"]);
    await render();
    assert.equal(names()[at].value, third.id);
    await root.act(() => choose({ name: names()[at], row: page.rows[at] }));
    await render();
    assert.equal(chosen(), at);
    Object.assign(page.state, asRead());
    await render();
    await render();
    assert.equal(chosen(), 2);
    assert.equal(names()[2].type, "button");
  }
  // The page stays: the form is only for a page whose code has not come.
  assert.equal(stopped, 2);
});

test("CR-6: a page turned before the board is read waits for its rows", async (t) => {
  const other = board(await young());
  const next = await mount(t);
  await next.render(other.drawn());
  const turn = other.buttons.findLast((b) => b["aria-label"] === "Suivants");
  other.buttons.length = 0;
  await next.act(() => turn.onClick());
  // The rows of the second page are not all there: it waits.
  assert.equal(
    other.buttons.some((b) => b.className === "rb-pick"),
    false,
  );
});

test("CR-7: the rows' crests come with the board, their place is kept", async (t) => {
  // Asked for as the code started, they shared the line with the board's 570 KB: it came 0.7 s later than before.
  const page = board(await young());
  const crests = (html) => [
    html.match(/<span class="crest" aria-hidden="true"><\/span>/g)?.length ?? 0,
    html.match(/<img /g)?.length ?? 0,
  ];
  assert.deepEqual(crests(page.html()), [14, 0]);
  let images = 0;
  page.stubs["components/UI.jsx"].Media = () => (images++, null);
  const root = await mount(t);
  await root.render(page.drawn());
  assert.equal(images, 0);
  Object.assign(page.state, asRead());
  await root.render(page.drawn());
  assert.ok(images >= 14);
});

test("CR-8: rows too old give way to the skeleton, as before", async (t) => {
  const { resources } = await served();
  assert.equal(resources[KEY].until, NOW + 12 * 3600_000);
  const old = { ...resources[KEY], until: Date.now() - 1 };
  const page = board(old);
  // Its HTML is hydrated as it was made, under the skeleton (firstClubsScript).
  assert.match(page.html(), /<table/);
  const root = await mount(t);
  page.buttons.length = 0;
  await root.render(page.drawn());
  assert.equal(page.buttons.some((b) => b.className === "rb-pick"), false);
});
