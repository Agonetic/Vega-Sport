// The players' ranking shows 50 rows at a time. Its search field read those rows alone: « Vinicius », 782nd, found
// nobody. A name is now looked up in the whole ranking.
import test from "node:test";
import assert from "node:assert/strict";
import { elements, openPage } from "./support/drive-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { defaultI18nStub, React, renderToStaticMarkup, stub } from "./support/render-component.mjs";

const SEASON = "2026/2027";
const row = (rank, playerId, name, positionKey = "winger") => ({
  rank, positionRank: rank, playerId, name, team: "Club", teamId: "t_aaaaaa", positionKey, score: 80 - rank / 40, own: 1, club: 1, minutes: 900,
});
const WHOLE = [
  row(1, "p_first0", "Bruno Fernandes"),
  row(782, "p_vinici", "Vinícius Júnior"),
  row(4000, "p_other0", "Vinicius", "goalkeeper"),
];

/** The public API: `ranked` is what each player's own read says, `listed` what the list holds at each rank. */
function api({ found, ranked = WHOLE, listed = WHOLE, universe = "men" }) {
  const reads = [];
  const json = async (url) => {
    reads.push(url);
    const { pathname, searchParams: q } = new URL(url, "https://api.example");
    if (pathname === "/api/rankings/level/player") {
      const hit = ranked.find((r) => r.playerId === q.get("player"));
      if (!hit) throw new Error("HTTP 404");
      return { player: { id: hit.playerId, rank: hit.rank, universe } };
    }
    assert.equal(pathname, "/api/rankings/level");
    assert.equal(q.get("limit"), "1");
    return { rows: listed.filter((r) => r.rank === Number(q.get("page"))) };
  };
  const load = tree({
    "services/resources.js": { json, useResource: () => ({}) },
    "services/again.js": { again: (read) => read() },
    "services/resource-bootstrap.js": {},
    "services/bootstrap-manifest.js": {},
    "services/club-resources.js": {},
    "services/global-search-client.js": {
      searchIdentities: async () => ({ players: found.map((id) => ({ id })), clubs: [] }),
    },
  });
  return { reads, ...load("services/ranking-search.js") };
}

test("a name is found wherever the player ranks, the best rank first", async () => {
  const { readRankingSearch } = api({ found: ["p_other0", "p_vinici"] });
  const rows = await readRankingSearch(SEASON, "vinicius");
  assert.deepEqual(rows.map((r) => [r.rank, r.name, r.role, r.roleRank]), [
    [782, "Vinícius Júnior", "winger", 782],
    [4000, "Vinicius", "goalkeeper", 4000],
  ]);
});

test("a player out of the ranking, or of the other one, gets no row", async () => {
  assert.deepEqual(await api({ found: ["p_nobody"] }).readRankingSearch(SEASON, "x y"), []);
  assert.deepEqual(await api({ found: ["p_vinici"], universe: "women" }).readRankingSearch(SEASON, "vini"), []);
});

test("a row never goes to another player when the ranking moved between two reads", async () => {
  const moved = [row(782, "p_first0", "Bruno Fernandes")];
  assert.deepEqual(await api({ found: ["p_vinici"], listed: moved }).readRankingSearch(SEASON, "vini"), []);
});

/** The table, with the ranks 1 to 3 loaded and the search's answer given by the test. */
async function table(t, search, role = "") {
  const page = openPage(t);
  const shown = [row(1, "p_first0", "Bruno Fernandes"), row(2, "p_second", "Lamine Yamal")].map((r) => ({ ...r, role: r.positionKey, roleRank: r.positionRank }));
  const board = (rows) => ({ visible: rows, size: 13, selected: null, rowProps: () => ({}), pickProps: () => ({}), reset() {} });
  const load = tree({
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "i18n/details-client.js": {},
    "next/navigation": { useSearchParams: () => new URLSearchParams("tab=players") },
    "next/link": ({ children }) => children,
    "hooks/useStaticRender.js": { useStaticQuery: (params) => params },
    "hooks/useCrestColours.js": () => null,
    "hooks/useDebouncedValue.js": (value) => value,
    "hooks/useEntryState.js": { useEntryState: (_, initial) => React.useState(initial) },
    "hooks/FootballContext.jsx": { useFootballData: () => ({ season: SEASON, href: () => "#" }) },
    "services/ballon-dor.js": { usePlayerPower: () => null },
    "services/nations.js": {},
    "services/resources.js": { useResource: (key, _, on) => (!on ? {} : key.startsWith("power-ranking:search:") ? search : { value: { total: 24721, rows: shown } }) },
    "services/resource-bootstrap.js": {},
    "services/bootstrap-manifest.js": {},
    "services/club-resources.js": {},
    "services/preference-effects.js": {},
    "components/Layout.jsx": ({ children }) => children,
    "components/UI.jsx": stub({ Empty: () => "EMPTY", Skeleton: () => "SKELETON" }),
    "components/HomeCommon.jsx": { clubLabel: (name) => name },
    "components/RatingBoard.jsx": stub({
      Panel: ({ tools, children }) => [tools, children],
      PageButtons: () => null,
      Delta: () => null,
      fmt: String,
      useBoard: board,
      useBoardLabels: () => ({}),
      usePageSize: () => ({ head: null, size: 13 }),
    }),
    ...Object.fromEntries(["Icon", "SelectPill", "SeasonSelect", "SettingsPicker", "PowerPlayerAnalysis", "PowerRankingUI", "Hint"].map((name) =>
      ["components/" + name + ".jsx", stub()])),
  });
  const { default: Ranking } = load("views/PowerRankingPage.jsx");
  const screen = await page.mount(Ranking);
  const PowerTable = screen.find((e) => e.props.players).type;
  const list = await page.mount(PowerTable, { season: SEASON, players: true, role });
  const type = async (value) => {
    await React.act(() => elements(list.find((e) => e.props.tools).props.tools, (e) => e.type === "input")[0].props.onChange({ target: { value } }));
    await list.render({ season: SEASON, players: true, role });
    return renderToStaticMarkup(list.find((e) => e.props?.className === "rb"));
  };
  return type;
}

const FOUND = WHOLE.slice(1).map((r) => ({ ...r, role: r.positionKey, roleRank: r.positionRank }));

test("the table shows the player found outside the rows it loaded", async (t) => {
  const type = await table(t, { value: FOUND });
  const html = await type("vinicius");
  assert.match(html, /Vinícius Júnior/);
  assert.match(html, />782</);
  assert.doesNotMatch(html, /EMPTY|Bruno/);
});

test("a position chosen also holds for the players found", async (t) => {
  const type = await table(t, { value: FOUND }, "goalkeeper");
  assert.doesNotMatch(await type("vinicius"), /Vinícius Júnior/);
});

for (const [what, search, said] of [
  ["« nobody » is not said while the search runs", { loading: true }, /SKELETON/],
  ["a failed search offers to try again", { error: new Error("down"), retry() {} }, /<button>Réessayer/],
  ["« nobody » is said once the whole ranking has been searched", { value: [] }, /EMPTY/],
])
  test(what, async (t) => {
    const html = await (await table(t, search))("zzzz");
    assert.match(html, said);
    assert.equal(/EMPTY/.test(html), String(said) === "/EMPTY/");
  });
