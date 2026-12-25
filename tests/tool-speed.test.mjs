// Tools that open slowly (docs/FAILURE_MODES_TOOLS.md, SP-1 to SP-9), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compile } from "./support/render-component.mjs";
import * as i18nConfig from "../dashboard/frontend/src/i18n/config.js";
import * as homePrefs from "../dashboard/frontend/src/services/home-bootstrap-preferences.js";
import * as accountSwitch from "../dashboard/frontend/src/services/account-switch.js";
import * as viewPages from "../dashboard/frontend/src/services/view-pages.js";
import { publicPathname } from "../dashboard/frontend/src/services/route-data.js";
import * as findsList from "../dashboard/frontend/src/services/finds-list.js";
import * as stylesList from "../dashboard/frontend/src/services/styles-list.js";
import { EUROPE_FOCUS } from "../dashboard/shared/competition-scope.js";
import { PROFILES, rate } from "../dashboard/frontend/src/services/finds.js";

const root = fileURLToPath(new URL("../", import.meta.url)),
  site = path.join(root, "dashboard/frontend");
const SITE = "https://app.agonetic.com";

async function loadProxy() {
  const answer = (headers, status = 200) => ({ status, headers: new Headers(headers), cookies: { set: () => {} } });
  const { proxy } = await compile("../proxy.js", {
    "next/server": { NextResponse: { next: () => answer({}), redirect: (url, status = 307) => answer({ location: String(url) }, status), rewrite: (url) => answer({ "x-middleware-rewrite": String(url) }) } },
    "./src/i18n/config.js": i18nConfig,
    "./src/services/home-bootstrap-preferences.js": homePrefs,
    "./src/services/account-switch.js": accountSwitch,
    "./src/services/view-pages.js": viewPages,
  });
  return proxy;
}
const request = (address, headers = {}) => {
  const url = new URL(address);
  const all = new Headers({ "x-vercel-ip-country": "FR", ...headers });
  const nextUrl = new URL(url);
  nextUrl.clone = () => new URL(url);
  return { url: url.href, nextUrl, headers: all, cookies: { get: (name) => (name === "vega.lang" ? { value: "fr" } : undefined) } };
};
const served = (proxy, address, headers) => {
  const to = proxy(request(SITE + address, headers)).headers.get("x-middleware-rewrite");
  return to && new URL(to, SITE).pathname;
};

test("SP-1 a tool's address gets the page made for its view", async () => {
  const proxy = await loadProxy();
  for (const [address, page] of [
    ["/joueurs?playersView=finds", "/loc/fr/joueurs/v/finds"],
    ["/joueurs?season=2026%2F2027&focus=europe&playersView=finds&poste=M", "/loc/fr/joueurs/v/finds"],
    ["/joueurs/?playersView=compare", "/loc/fr/joueurs/v/compare"],
    ["/joueurs?playersView=transfer&joueur=p_0pG7uM&vue=affiche", "/loc/fr/joueurs/v/transfer"],
    ["/joueurs?duel=p_0pG7uM,p_217YMB", "/loc/fr/joueurs/v/compare"],
    ["/joueurs?duel=p_0pG7uM", "/loc/fr/joueurs/v/compare"],
    ["/clubs?clubsView=styles", "/loc/fr/clubs/v/styles"],
    ["/matchs?season=2026%2F2027&tab=record", "/loc/fr/matchs/v/record"],
  ])
    assert.equal(served(proxy, address), page, address);
});

test("SP-2 an id comes first; the rest keeps the directory", async () => {
  const proxy = await loadProxy();
  assert.match(served(proxy, "/joueurs?id=p_0pG7uM&playersView=finds"), /\/joueurs\/e\/p_0pG7uM$/);
  assert.match(served(proxy, "/clubs?id=t_1cpjqO&clubsView=styles"), /\/clubs\/e\/t_1cpjqO$/);
  for (const [address, page] of [
    ["/joueurs", "/loc/fr/joueurs"],
    ["/joueurs?playersView=table", "/loc/fr/joueurs"],
    ["/joueurs?playersView=lists", "/loc/fr/joueurs"],
    ["/joueurs?playersView=../finds", "/loc/fr/joueurs"],
    ["/joueurs?playersView=constructor", "/loc/fr/joueurs"],
    ["/joueurs?duel=nobody", "/loc/fr/joueurs"],
    ["/joueurs?clubsView=styles", "/loc/fr/joueurs"],
    ["/joueurs?id=unknown&playersView=finds", "/loc/fr/joueurs"],
    ["/clubs?clubsView=opposition", "/loc/fr/clubs"],
    ["/matchs?tab=results", "/loc/fr/matchs"],
    ["/matchs?cdm=1998-064&tab=record", "/loc/fr/matchs"],
  ])
    assert.equal(served(proxy, address), page, address);
  assert.equal(served(proxy, "/joueurs?playersView=finds", { rsc: "1" }), "/loc/fr/joueurs");
});

test("SP-3 the internal address never shows", async () => {
  const proxy = await loadProxy();
  for (const [internal, publicPath, name, view] of [
    ["/loc/fr/joueurs/v/finds", "/joueurs", "playersView", "finds"],
    ["/loc/en/joueurs/v/compare", "/joueurs", "playersView", "compare"],
    ["/loc/de/clubs/v/styles", "/clubs", "clubsView", "styles"],
    ["/loc/fr/matchs/v/record", "/matchs", "tab", "record"],
  ]) {
    const answer = proxy(request(SITE + internal));
    assert.equal(answer.status, 307, internal);
    const to = new URL(answer.headers.get("location"));
    assert.equal(to.pathname, publicPath);
    assert.equal(to.searchParams.get(name), view);
    assert.equal(publicPathname(internal), publicPath);
  }
  const unknown = new URL(proxy(request(`${SITE}/loc/fr/joueurs/v/nothing`)).headers.get("location"));
  assert.equal(unknown.pathname + unknown.search, "/joueurs");
});

/** club-scout.js with its real code; the reads answer when the test says so. */
function clubScout(readCompactPages) {
  const requireLocal = createRequire(path.join(root, "dashboard/package.json")),
    babel = requireLocal("next/dist/compiled/babel/core"),
    preset = requireLocal("next/dist/compiled/babel/preset-react"),
    commonjs = requireLocal("next/dist/compiled/babel/plugin-transform-modules-commonjs");
  const stubs = {
    react: requireLocal("react"),
    "../hooks/FootballContext.jsx": { useFootball: () => null },
    "../data-url.js": { apiUrl: (p) => p },
    "./public-api-fetch.js": { publicApiFetch: async () => assert.fail("no other read") },
    "./compact-reads.js": {
      compactGeneration: () => "", compactScope: (ids) => ids.join(","), supportsCompactRead: () => true,
      readCompact: async () => assert.fail("no single read"), readCompactPages,
    },
  };
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} };
    cache.set(file, mod);
    const { code } = babel.transformSync(fs.readFileSync(file, "utf8"), { presets: [[preset, { runtime: "classic" }]], plugins: [commonjs], babelrc: false, configFile: false, filename: file });
    const local = (name) => stubs[name] || (name.startsWith(".") ? load(path.resolve(path.dirname(file), name)) : requireLocal(name));
    vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename: file })(local, mod, mod.exports);
    return mod.exports;
  };
  return load(path.join(site, "src/services/club-scout.js"));
}
const LEAGUES = ["l_aaaaa1", "l_aaaaa2", "l_aaaaa3", "l_aaaaa4", "l_aaaaa5"].map((id) => ({ id, name: id }));
const turn = () => new Promise((done) => setTimeout(done, 5));

test("SP-5 the leagues are read together, and come back in the order asked", async () => {
  const waiting = new Map();
  const { referentialLoad } = clubScout((kind, params) => {
    if (kind === "clubs") return Promise.resolve({ pages: [{ clubs: [] }] });
    return new Promise((done) => waiting.set(params.league, () => done({ pages: [{ matches: [] }] })));
  });
  const read = referentialLoad(LEAGUES, { season: "2026/2027", generation: "g", whole: true, played: true }).promise;
  await turn();
  assert.deepEqual([...waiting.keys()].sort(), LEAGUES.map((l) => l.id));
  for (const { id } of [...LEAGUES].reverse()) waiting.get(id)();
  assert.deepEqual((await read).map((c) => c.league.id), LEAGUES.map((l) => l.id));
});

test("SP-5 leagues that fail fail the read, and nothing is left unhandled", async () => {
  const loose = [], note = (error) => loose.push(error);
  process.on("unhandledRejection", note);
  const { referentialLoad } = clubScout(async (kind, params) => {
    if (kind === "clubs") return { pages: [{ clubs: [] }] };
    if (params.league !== "l_aaaaa1") throw new Error(`down ${params.league}`);
    return { pages: [{ matches: [] }] };
  });
  await assert.rejects(referentialLoad(LEAGUES, { season: "2026/2027", generation: "g", whole: true }).promise, /down l_aaaaa2/);
  await turn();
  process.off("unhandledRejection", note);
  assert.deepEqual(loose, []);
});

const STATS = ["xg", "shots", "touchesBox", "xa", "chancesCreated", "passesFinalThird", "dribbles", "wasFouled", "duelsWon", "duelsLost", "recoveries", "tackles", "interceptions", "passesAccurate", "passesAttempted", "touches", "clearances", "goals", "saves"];
// A season as the API gives it, holes included: a measure unknown, known on fewer matches, or zero.
const PLAYERS = Array.from({ length: 60 }, (_, i) => {
  const minutes = i * 47, matches = Math.ceil(minutes / 80);
  return {
    id: `p_${i}`,
    profile: {
      id: `p_${i}`, name: `Player ${i}`, imageUrl: i % 7 ? `https://cdn.example/${i}.webp` : null, role: { group: "O", label: "Attaquant" },
      teams: i % 5 ? ["First", `Club ${i % 9}`] : [], leagues: ["League"], minutes, matches, rows: [], grade: 50,
      stats: Object.fromEntries(STATS.map((key, k) => [key, (i + k) % 11 === 0 ? { sum: null, count: 0, minutes: null } : (i + k) % 13 === 0 ? { sum: 1.5 * k, count: matches - 1, minutes: minutes - 30 } : { sum: ((i * 31 + k * 17) % 97) / 7, count: matches, minutes }])),
    },
  };
});

test("SP-7 the light list ranks, scores and names as the whole one", async () => {
  const { eligible, pack, unpack } = await import("../dashboard/frontend/src/services/finds-list.js");
  const whole = eligible(PLAYERS);
  assert.ok(whole.length < PLAYERS.length && whole.every((p) => p.minutes >= 90));
  for (const role of Object.keys(PROFILES)) {
    const wire = JSON.stringify(pack(PLAYERS, role)), light = unpack(JSON.parse(wire));
    assert.ok(wire.length < JSON.stringify(PLAYERS).length / 2);
    for (const keys of Object.values(PROFILES[role])) {
      const shown = (list) => rate(list, keys, role).map(({ player, ...r }) => ({ ...r, id: player.id, name: player.name, url: player.imageUrl, team: player.teams?.at(-1) }));
      assert.deepEqual(shown(light), shown(whole), `${role} ${keys}`);
      assert.ok(shown(light).length > 5);
    }
  }
});

test("SP-8 an outage is never a list", async () => {
  const { pack, unpack, readFinds } = await import("../dashboard/frontend/src/services/finds-list.js");
  for (const body of [null, undefined, {}, { players: null }, { players: [] }, [], "x"]) assert.throws(() => unpack(body), /./);
  assert.throws(() => pack(null, "O"), /./);
  assert.throws(() => pack([], "O"), /./);
  // The site has nothing: the browser asks the API, for the same list.
  const asked = [];
  const fromApi = await readFinds("2026/2027", "O", {
    site: async (url) => { asked.push(url); throw new Error("HTTP 500"); },
    api: async (url) => { asked.push(url); return { data: { players: PLAYERS } }; },
  });
  assert.equal(asked[0], "/api/finds/2026-2027/O");
  assert.match(asked[1], /^\/api\/read\/players\?.*season=2026%2F2027.*group=O/);
  assert.ok(fromApi.length > 5);
  const fromSite = await readFinds("2026/2027", "O", { site: async () => pack(PLAYERS, "O"), api: async () => assert.fail("no need") });
  assert.deepEqual(fromSite.map((p) => p.id), fromApi.map((p) => p.id));
  // Neither has it: the tool says so.
  await assert.rejects(readFinds("2026/2027", "O", { site: async () => ({ players: null }), api: async () => { throw new Error("HTTP 503"); } }), /503/);
});

test("SP-9 only a season and one of the three roles are read", async () => {
  const { asksFor } = await import("../dashboard/frontend/src/services/finds-list.js");
  assert.deepEqual(asksFor("2026-2027", "O"), { season: "2026/2027", role: "O" });
  for (const [season, role] of [["2026-2027", "G"], ["2026-2027", "constructor"], ["2026/2027", "O"], ["2026-2029", "O"], ["2027-2026", "O"], ["1", "O"], ["", ""], [undefined, undefined], ["2026-2027&x=1", "O"]])
    assert.equal(asksFor(season, role), null, `${season} ${role}`);
});

const AXES = ["possession", "fieldTilt", "directness", "ppda", "crosses", "setShare", "defActions"];
/** Five leagues as club-scout ranks them: rows for the levels, more values than the map reads. */
const COHORTS = LEAGUES.map((league, l) => {
  const clubs = Array.from({ length: 6 }, (_, i) => ({
    id: `t_${l}${i}`, name: `Club ${l}${i}`, imageUrl: i ? `https://cdn.example/${l}${i}.webp` : null, league, country: "X", position: i + 1, record: { matches: 10 },
    values: { ...Object.fromEntries(AXES.map((key, k) => [key, ((l * 13 + i * 7 + k * 5) % 17) / 3 + 1 / 7])), xg: 1.5, ...(l === 1 && i === 2 ? { ppda: null } : {}) },
  }));
  for (const [i, club] of clubs.entries())
    club.rows = clubs.filter((c) => c !== club).flatMap((other, j) => [
      { side: "home", opponent: { id: other.id }, own: { xg: 1 + ((i * 5 + l) % 7) / 5 }, opp: { xg: 0.6 + ((j * 3 + l) % 5) / 6 } },
      { side: "away", opponent: { id: other.id }, own: { xg: 0.7 }, opp: { xg: 1.1 } },
    ]);
  return { league, clubs };
});

test("SP-10 the light map places, matches and rates the clubs as the whole read", async () => {
  const { styleEntries, packStyles, unpackStyles, STYLE_KEYS } = await import("../dashboard/frontend/src/services/styles-list.js");
  const { atlas } = await import("../dashboard/frontend/src/services/style-atlas.js");
  assert.deepEqual(STYLE_KEYS, clubScout(() => {}).STYLE_AXES.map((axis) => axis.key));
  const whole = styleEntries(COHORTS), wire = JSON.stringify(packStyles(COHORTS, LEAGUES)), light = unpackStyles(JSON.parse(wire));
  const shown = (entries) => {
    const map = atlas(entries, AXES);
    return { axes: map.axes, explained: map.explained, clubs: map.clubs.map(({ club, ...rest }) => ({ ...rest, id: club.id, name: club.name, url: club.imageUrl, league: club.league.id, near: map.near(club.id).map((c) => [c.club.id, c.far]) })) };
  };
  assert.deepEqual(shown(light), shown(whole));
  assert.equal(shown(light).clubs.length, 29);
  assert.ok(wire.length < JSON.stringify(COHORTS).length / 4);
});

test("SP-10 a league missing makes no map; the browser then reads the leagues itself", async () => {
  const { packStyles, unpackStyles } = await import("../dashboard/frontend/src/services/styles-list.js");
  assert.throws(() => packStyles(COHORTS.slice(1), LEAGUES), /./);
  assert.throws(() => packStyles(COHORTS.map((c, i) => (i ? c : { ...c, clubs: [] })), LEAGUES), /./);
  assert.throws(() => packStyles(null, LEAGUES), /./);
  for (const body of [null, undefined, {}, { clubs: null }, { clubs: [] }, "x"]) assert.throws(() => unpackStyles(body), /./);
});

test("SP-9 only a season is read for the map", async () => {
  const { seasonAsked } = await import("../dashboard/frontend/src/services/finds-list.js");
  assert.equal(seasonAsked("2026-2027"), "2026/2027");
  for (const season of ["2026/2027", "2026-2028", "2026", "", undefined, "constructor"]) assert.equal(seasonAsked(season), "", `${season}`);
});

test("SP-13 a tool's page is made with the season alone, whatever the directory's rows cost", async () => {
  const { prepareDirectoryBootstrap } = await import("../dashboard/frontend/src/server/directory-bootstrap.js");
  const manifest = { defaultSeason: "2026/2027", publicationVersion: "g", seasons: [{ id: "2026/2027" }], competitions: [], capabilities: { compactReads: { clubs: true, players: true, club: true, player: true, league: true } } };
  for (const kind of ["joueurs", "clubs", "matchs"]) {
    const asked = [];
    const made = await prepareDirectoryBootstrap(kind, async (url) => { asked.push(url); return url === "/api/dashboard/manifest" ? manifest : new Promise(() => {}); }, Date.UTC(2026, 11, 24), { rows: false });
    assert.deepEqual(asked, ["/api/dashboard/manifest"], kind);
    assert.deepEqual(Object.keys(made.resources), ["manifest"]);
    assert.equal(made.state.season, "2026/2027");
  }
});

/** The site's routes over an API that counts what it is asked. */
async function keptLists(t, answer, cohort) {
  const asked = [], { fetch } = globalThis;
  globalThis.fetch = async (url, options = {}) => { asked.push([String(url).replace(/^https:..[^/]+/, ""), new Headers(options.headers)]); return answer(String(url)); };
  t.after(() => { globalThis.fetch = fetch; });
  let now = 1e9;
  const kept = await compile("server/kept-list.js", {
    "next/constants": { PHASE_PRODUCTION_BUILD: "phase-production-build" },
    "../api-origin.js": { API_ORIGIN: "https://api.example" },
    "../../../shared/competition-scope.js": { EUROPE_FOCUS },
    "../services/club-scout.js": { publicationOf: (f) => ({ ...f, whole: true }), readLeagueCohort: async (league, _p, _progress, { fetcher }) => { const r = await fetcher(`/api/read/league?league=${league.id}`); if (!r.ok) throw Object.assign(new Error("down"), { status: r.status }); return cohort(league); } },
    "../services/finds-list.js": findsList,
    "../services/styles-list.js": stylesList,
  });
  const at = (list) => kept.keptAnswer(list, { clock: () => now });
  return { asked, reads: () => asked.filter(([url]) => !url.includes("manifest")).length, wait: (ms) => (now += ms), finds: (season, role) => at({ season, role }), styles: (season) => at({ season }) };
}
const MANIFEST = { defaultSeason: "2026/2027", seasons: [{ id: "2026/2027" }, { id: "2021/2022" }] };
const reply = (body, status = 200) => Response.json(body, { status });

test("SP-14 a season nobody publishes costs no read, and the answer can be kept", async (t) => {
  const site = await keptLists(t, (url) => (url.includes("manifest") ? reply(MANIFEST) : assert.fail(url)), () => null);
  for (const answer of [await site.styles("2098-2099"), await site.finds("2098-2099", "O"), await site.styles("nothing"), await site.finds("2026-2027", "G")]) assert.equal(answer.status, 404);
  assert.equal(site.reads(), 0);
});

test("SP-14 a published season that holds nobody is an answer too, not a failure", async (t) => {
  const site = await keptLists(t, (url) => reply(url.includes("manifest") ? MANIFEST : { data: { players: [] } }), (league) => ({ league, clubs: [] }));
  assert.equal((await site.finds("2021-2022", "O")).status, 404);
  assert.equal((await site.styles("2021-2022")).status, 404);
});

test("SP-14 after a failure the same address waits before it reads again; the others do not", async (t) => {
  let down = true;
  const site = await keptLists(t, (url) => (url.includes("manifest") ? reply(MANIFEST) : down ? reply({}, 503) : reply({ data: { players: PLAYERS } })), () => null);
  await assert.rejects(site.styles("2021-2022"));
  const first = site.reads();
  assert.equal(first, 5);
  for (let i = 0; i < 20; i++) await assert.rejects(site.styles("2021-2022"));
  assert.equal(site.reads(), first);
  await assert.rejects(site.finds("2026-2027", "O"));
  assert.equal(site.reads(), first + 1);
  down = false;
  site.wait(61000);
  assert.equal((await site.finds("2026-2027", "O")).status, 200);
});

test("SP-14 these reads never carry the key that lifts the API's limit", async (t) => {
  process.env.VEGA_API_EDGE_KEY = "k".repeat(40);
  t.after(() => delete process.env.VEGA_API_EDGE_KEY);
  const site = await keptLists(t, (url) => reply(url.includes("manifest") ? MANIFEST : { data: { players: PLAYERS } }), () => null);
  assert.equal((await site.finds("2026-2027", "O")).status, 200);
  assert.ok(site.asked.length >= 2 && site.asked.every(([, headers]) => !headers.has("x-vega-edge-key")));
});

test("SP-8 a build without the API answers, without a list", async (t) => {
  process.env.NEXT_PHASE = "phase-production-build";
  t.after(() => delete process.env.NEXT_PHASE);
  const site = await keptLists(t, () => reply({}, 503), () => null);
  const answer = await site.styles("2026-2027");
  assert.equal(answer.status, 200);
  assert.throws(() => stylesList.unpackStyles("x"));
  const body = await answer.json();
  assert.throws(() => stylesList.unpackStyles(body), /./);
});
