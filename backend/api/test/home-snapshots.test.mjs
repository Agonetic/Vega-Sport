// The homes kept ready (agg.home_snapshots, migration 270; docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md, sections B and
// C; HR-C8, the season's change, is in home-calendar-year.test.mjs): a kept home is the live answer byte for byte, served while it is current, and it never
// replaces, delays nor breaks the live read of any other home.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { API_ORIGIN } from "../../../dashboard/frontend/src/api-origin.js";
import { createHandler } from "../src/handler.mjs";
import { createHomeReadRoute, homeScopeKey } from "../src/routes/home.mjs";
import { createHomeSnapshotRoute, homeSnapshotScopes } from "../src/routes/home-snapshots.mjs";
import { parseReadScope } from "../src/publication.mjs";
import { context, get, skip } from "./context.mjs";

const KEY = "clé de test";
const LIVE = "/*vega:v2:home*/";
const MINUTE = 60_000;
const BACKEND = fileURLToPath(new URL("../..", import.meta.url));

async function asOwner(run) {
  const client = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}
/** What the worker does of the API's answers (backend/vega/home_snapshots.py, write), as the calculator's role. */
function keep(...answers) {
  const script = `
import json, sys
sys.path[:0] = [sys.argv[1]]
from vega import home_snapshots
from vega.store import connect_local
db = connect_local(sys.argv[2])
db.autocommit = True
db.execute("SET ROLE vega_calc")
print(json.dumps([home_snapshots.write(db, answer) for answer in json.load(sys.stdin)]))
`;
  const done = spawnSync("python3", ["-c", script, BACKEND, process.env.VEGA_V2_API_NODE_TEST_DSN], { encoding: "utf8", input: JSON.stringify(answers) });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout);
}
const clear = () => asOwner((client) => client.query("TRUNCATE agg.home_snapshots"));
const publish = (season) =>
  asOwner((client) => client.query("UPDATE agg.editions SET finished_count=finished_count+1 WHERE competition_season_id=(SELECT min(competition_season_id) FROM api.editions WHERE season=$1)", [season]));
const timedOut = () => Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });

/** A handler with the status page's key, its statements and log lines kept. `fails`: the live read runs into its limit. */
function counted({ now = () => context.now, fails = () => false } = {}) {
  const statements = [],
    lines = [];
  const handle = createHandler({
    read: async (sql, ...rest) => {
      statements.push(sql);
      if (sql.includes(LIVE) && fails()) throw timedOut();
      return context.reader.read(sql, ...rest);
    },
    clock: now, opsKey: KEY, mediaBase: "https://media.test/", log: (line) => lines.push(JSON.parse(line)),
  });
  return async (path, headers = {}, method = "GET") => {
    statements.length = lines.length = 0;
    const response = await handle(new Request("https://api.test" + path, { headers, method }));
    return {
      status: response.status, etag: response.headers.get("etag"), cache: response.headers.get("cache-control"), source: response.headers.get("x-vega-home"),
      text: await response.text(), live: statements.some((sql) => sql.includes(LIVE)), statements: [...statements], line: lines.at(-1),
    };
  };
}
const ops = async (ask, n) => {
  const answer = await ask(`/api/ops/home-snapshots/${n}`, { "x-vega-ops-key": KEY });
  assert.equal(answer.status, 200, answer.text);
  return JSON.parse(answer.text);
};
const pathOf = ({ scope, archive }) => `/api/read/home?season=${scope.season}&leagues=${scope.leagueIds?.join(",") ?? "all"}${archive ? "&archive=1" : ""}`;
const scopesNow = async () => homeSnapshotScopes((await get("/api/dashboard/manifest")).body);
async function muted(run) {
  const { error } = console,
    said = [];
  console.error = (...words) => said.push(words.join(" "));
  try {
    return [await run(), said];
  } finally {
    console.error = error;
  }
}

test("HR-B1 the four homes the site opens on, under the key its own requests give", () => {
  const seasons = ["2027/2028", "2026/2027", "2025/2026", "2024/2025"].map((id) => ({ id, chunks: [] }));
  const scopes = homeSnapshotScopes({ defaultSeason: "2026/2027", seasons, competitions: [{ id: "l_Coupe1", name: "Coupe de France", country: "FRA" }] });
  assert.deepEqual(scopes.map((s) => [s.scope.season, s.scope.leagueIds?.length ?? "all", s.archive]), [["2026/2027", "all", false], ["2026/2027", 11, false], ["2025/2026", "all", true], ["2025/2026", 11, true]]);
  for (const filters of scopes) {
    // The site names the competitions in its own order (home-bootstrap.js).
    const leagues = filters.scope.leagueIds ? [...filters.scope.leagueIds].reverse().join(",") : "all";
    const asked = parseReadScope(new URLSearchParams({ season: filters.scope.season, leagues }));
    assert.equal(homeScopeKey({ scope: asked, archive: filters.archive }), homeScopeKey(filters));
  }
  assert.equal(new Set(scopes.map(homeScopeKey)).size, 4);
  assert.deepEqual(homeSnapshotScopes({ defaultSeason: null, seasons: [] }), []);
  assert.equal(homeSnapshotScopes({ defaultSeason: "2026/2027", seasons: seasons.slice(1, 2) }).length, 2);
});

test("HR-B2 behind the status page's key alone, never cached, and nothing is read without it", { skip }, async () => {
  const ask = counted();
  for (const headers of [{}, { "x-vega-ops-key": "autre" }]) {
    const refused = await ask("/api/ops/home-snapshots/0", headers);
    assert.deepEqual([refused.status, refused.statements.length], [401, 0]);
  }
  assert.equal((await context.handle(new Request("https://api.test/api/ops/home-snapshots/0", { headers: { "x-vega-ops-key": KEY } }))).status, 404, "no key configured, no route");
  for (const path of ["/api/ops/home-snapshots/4", "/api/ops/home-snapshots", "/api/ops/home-snapshots/0/1"]) assert.equal((await ask(path, { "x-vega-ops-key": KEY })).status, 404, path);
  assert.match((await ask("/api/ops/home-snapshots/0", { "x-vega-ops-key": KEY })).cache, /no-store/);
});

test("HR-B3 HR-B4 a kept home is the live one byte for byte, in two statements, one on a 304", { skip }, async () => {
  await clear();
  const ask = counted(),
    scopes = await scopesNow(),
    live = [];
  assert.ok(scopes.length >= 2);
  for (const filters of scopes) live.push(await ask(pathOf(filters)));
  const unchanged = await ask(pathOf(scopes[0]), { "if-none-match": live[0].etag });
  assert.ok(live.every((r) => r.status === 200 && r.live && r.source === null && r.line.kept === undefined));
  const answers = [];
  for (const n of scopes.keys()) answers.push(await ops(ask, n));
  assert.deepEqual(keep(...answers), scopes.map(() => true));
  for (const [n, filters] of scopes.entries()) {
    const kept = await ask(pathOf(filters));
    assert.deepEqual([kept.text, kept.etag, kept.cache], [live[n].text, live[n].etag, live[n].cache]);
    assert.deepEqual([kept.live, kept.statements.length, kept.source, kept.line.kept], [false, 2, "kept", "kept"]);
    const again = await ask(pathOf(filters), { "if-none-match": kept.etag });
    assert.deepEqual([again.status, again.statements.length, again.etag], [304, 1, kept.etag]);
    if (n === 0) assert.equal(again.cache, unchanged.cache);
    const head = await ask(pathOf(filters), {}, "HEAD");
    assert.deepEqual([head.status, head.etag, head.live], [200, kept.etag, false]);
    const media = await ask(`${pathOf(filters)}&media=1`);
    assert.deepEqual([media.status, media.live, media.source], [200, false, "kept"]);
    const { version } = JSON.parse(kept.text).meta;
    assert.equal((await ask(`${pathOf(filters)}&v=${version}`)).live, false, "the version a page names is the kept one");
    assert.equal((await ops(ask, n)).body, undefined, "still current: only its date is given");
  }
  // Any other home, and one that names a publication: live, as before.
  assert.ok((await ask("/api/read/home?season=2025/2026&leagues=l_3FJFUl")).live);
  assert.ok((await ask(`${pathOf(scopes[0])}&generation=${JSON.parse(live[0].text).meta.generation}`)).live);
  assert.ok((await ask(`${pathOf(scopes[0])}&archive=1`)).live, "the same scope as an archive is another home");
});

test("HR-C1 HR-C2 two publications in a row: the home of now each time, whatever order the worker writes in", { skip }, async () => {
  await clear();
  let now = context.now;
  const ask = counted({ now: () => now }),
    [filters] = await scopesNow(),
    path = pathOf(filters);
  const first = await ops(ask, 0);
  keep(first);
  assert.equal((await ask(path)).source, "kept");
  await publish(filters.scope.season);
  now += 1000;
  const second = await ops(ask, 0);
  assert.notEqual(second.version, first.version);
  assert.ok(second.body);
  // The second publication, before the worker has written the first one's home.
  await publish(filters.scope.season);
  now += 1000;
  keep(second);
  const moved = await ask(path);
  assert.deepEqual([moved.status, moved.live, moved.source], [200, true, null], "a home one publication old is not served");
  const third = await ops(ask, 0);
  // The answers cross: the newest stays, by the API's clock.
  assert.deepEqual(keep(third, second, first), [true, false, false]);
  const settled = await ask(path);
  assert.deepEqual([settled.source, settled.etag, settled.text], ["kept", moved.etag, moved.text]);
  // A late « still current » of the first version touches nothing.
  keep({ ...first, body: undefined, at: new Date(now + MINUTE).toISOString() });
  assert.equal((await ask(path)).source, "kept");
});

test("HR-C3 the worker stopped: read live as before, once the home changes or two hours after its last reading", { skip }, async () => {
  await clear();
  let now = context.now;
  const ask = counted({ now: () => now }),
    [filters] = await scopesNow(),
    path = pathOf(filters);
  assert.ok((await ask(path)).live, "no home kept yet");
  keep(await ops(ask, 0));
  assert.equal((await ask(path)).source, "kept");
  now += 61 * MINUTE;
  // Still the same version, unless a kick-off came between: the worker reads the body again once an hour.
  const renewed = await ops(ask, 0);
  assert.ok(renewed.body, "an hour old: read again even unchanged");
  await asOwner((client) => client.query("UPDATE agg.home_snapshots SET version=$1", [renewed.version]));
  assert.equal((await ask(path)).source, "kept");
  now += 60 * MINUTE;
  const { version } = await ops(ask, 0);
  await asOwner((client) => client.query("UPDATE agg.home_snapshots SET version=$1", [version]));
  assert.ok((await ask(path)).live, "two hours without a reading: live");
});

test("HR-C4 another release of the read API reads its own rows only", { skip }, async () => {
  await clear();
  const ask = counted(),
    [filters] = await scopesNow();
  keep({ ...(await ops(ask, 0)), form: "0".repeat(64) });
  assert.ok((await ask(pathOf(filters))).live);
  assert.ok((await ops(ask, 0)).body, "the worker is given this release's home");
});

test("HR-C5 a live read that fails: the last home kept, found current less than 30 minutes ago, and it is said", { skip }, async () => {
  await clear();
  let now = context.now,
    down = false;
  const ask = counted({ now: () => now, fails: () => down }),
    [filters] = await scopesNow(),
    path = pathOf(filters);
  keep(await ops(ask, 0));
  const before = await ask(path);
  await publish(filters.scope.season);
  const current = await ask(path);
  assert.ok(current.live);
  down = true;
  now += 29 * MINUTE;
  const [late, said] = await muted(() => ask(path));
  assert.deepEqual([late.status, late.etag, late.source, late.line.kept, late.line.status], [200, before.etag, "late", "late", 200]);
  // Found current 29 minutes ago: no copy of it is served past the thirtieth minute, whatever fails next (C5).
  assert.equal(late.cache, "public, max-age=0, s-maxage=30, stale-while-revalidate=30, stale-if-error=30");
  // The page and its « now » are those of the kept home.
  assert.deepEqual(JSON.parse(late.text).data, JSON.parse(before.text).data);
  assert.deepEqual(said, ["read failed 57014 /api/read/home (the last home kept is served)"]);
  const [unchanged] = await muted(() => ask(path, { "if-none-match": before.etag }));
  assert.deepEqual([unchanged.status, unchanged.source, unchanged.cache], [304, "late", late.cache]);
  // Never for the version a page names, a publication, or a home that is not kept.
  const { version, generation } = JSON.parse(current.text).meta;
  for (const other of [`${path}&v=${version}`, `${path}&generation=${generation}`, "/api/read/home?season=2025/2026&leagues=l_3FJFUl"]) {
    // Half an hour on, another version may be the current one: refused as such.
    const [refused] = await muted(() => ask(other));
    assert.ok([409, 503].includes(refused.status), `${other}: ${refused.status}`);
  }
  now += 40_000;
  assert.equal((await muted(() => ask(path)))[0].cache, "public, max-age=0, s-maxage=20, stale-while-revalidate=0, stale-if-error=0", "twenty seconds left");
  now += 80_000;
  const [{ status, line }] = await muted(() => ask(path));
  assert.deepEqual([status, line.status, line.kept], [503, 503, undefined], "past half an hour, the error");
});

test("HR-C10 a live read that fails never takes the place of a newer home the distribution holds", { skip }, async () => {
  await clear();
  let now = context.now,
    down = false;
  const ask = counted({ now: () => now, fails: () => down }),
    [filters] = await scopesNow(),
    path = pathOf(filters);
  // 14:00, the home kept; 14:20, a goal: the distribution holds the home read live.
  keep(await ops(ask, 0));
  const kept = await ask(path);
  await publish(filters.scope.season);
  now += 20 * MINUTE;
  const goal = await ask(path);
  assert.ok(goal.live && goal.etag !== kept.etag);
  // 14:26, another change, and its read fails: the error, which makes the distribution serve the copy it holds (stale-if-error).
  await publish(filters.scope.season);
  now += 6 * MINUTE;
  down = true;
  for (const method of ["GET", "HEAD"]) {
    const [refused, said] = await muted(() => ask(path, { "if-none-match": goal.etag }, method));
    assert.deepEqual([refused.status, refused.source, refused.etag], method === "GET" ? [503, null, null] : [200, null, refused.etag], method);
    if (method === "GET") {
      assert.match(refused.cache, /no-store/);
      assert.equal(said.length, 1);
    }
  }
  // Nobody holds anything, or the kept home is what is held: it is served.
  assert.equal((await muted(() => ask(path)))[0].source, "late");
  assert.equal((await muted(() => ask(path, { "if-none-match": `"autre", ${kept.etag}` })))[0].status, 304);
  // Within the owner's grace too (C7).
  down = false;
  const route = createHomeReadRoute(context.reader.read, () => now, { graceMs: 30 * MINUTE }), url = new URL("https://api.test" + path);
  const graced = (tag) => route(new Request(url, tag && { headers: { "if-none-match": tag } }), url.pathname, url.searchParams);
  const settled = await ask(path);
  assert.deepEqual([(await graced()).headers.get("etag"), (await graced(settled.etag)).status, (await graced(goal.etag)).headers.get("etag")], [kept.etag, 304, settled.etag]);
});

test("HR-C6 the kept home unreadable: the live one, and never an error of its own", { skip }, async () => {
  await clear();
  const ask = counted(),
    [filters] = await scopesNow();
  const answer = await ops(ask, 0);
  keep({ ...answer, body: "{" });
  const [home, said] = await muted(() => ask(pathOf(filters)));
  assert.deepEqual([home.status, home.live, home.source], [200, true, null]);
  assert.deepEqual(said, ["kept home unreadable SyntaxError"]);
});

test("HR-C7 the owner's setting: an older home within the grace, under its own version; none by default", { skip }, async () => {
  await clear();
  let now = context.now;
  const ask = counted({ now: () => now }),
    [filters] = await scopesNow(),
    path = pathOf(filters);
  keep(await ops(ask, 0));
  const before = await ask(path);
  await publish(filters.scope.season);
  now += MINUTE;
  assert.ok((await ask(path)).live, "by default, a home that changed is read live at once");
  const graced = async (more = "") => {
    const statements = [];
    const route = createHomeReadRoute((sql, ...rest) => (statements.push(sql), context.reader.read(sql, ...rest)), () => now, { graceMs: 10 * MINUTE });
    const url = new URL("https://api.test" + path + more);
    const response = await route(new Request(url), url.pathname, url.searchParams);
    return { response, live: statements.some((sql) => sql.includes(LIVE)) };
  };
  const within = await graced();
  assert.deepEqual([within.response.headers.get("etag"), within.live], [before.etag, false]);
  assert.deepEqual((await within.response.json()).data, JSON.parse(before.text).data);
  const { version } = JSON.parse((await ask(path)).text).meta;
  assert.equal((await graced(`&v=${version}`)).live, true, "the version a page names is never answered by another");
  now += 10 * MINUTE;
  assert.equal((await graced()).live, true, "past the grace, live");
});

test("HR-C9 a home past the largest answer is refused, not kept; its renewal failing keeps the one held", { skip }, async () => {
  await clear();
  const url = "https://api.test/api/ops/home-snapshots/0",
    ask = (route) => route(new Request(url, { headers: { "x-vega-ops-key": KEY } }), "/api/ops/home-snapshots/0", new URLSearchParams());
  let now = context.now;
  const route = (change) =>
    createHomeSnapshotRoute(async (sql, ...rest) => (sql.includes(LIVE) ? change(await context.reader.read(sql, ...rest)) : context.reader.read(sql, ...rest)), { key: KEY, clock: () => now });
  await assert.rejects(ask(route(([row]) => [{ ...row, source_retrieved_at: "x".repeat(1024 * 1024) }])), { status: 413 });
  const answer = await (await ask(route((rows) => rows))).json();
  assert.ok(Buffer.byteLength(answer.body) < 200_000);
  keep(answer);
  now += 61 * MINUTE;
  const { version } = await (await ask(route((rows) => rows))).json();
  await asOwner((client) => client.query("UPDATE agg.home_snapshots SET version=$1", [version]));
  const [held, said] = await muted(async () => (await ask(route(() => { throw timedOut(); }))).json());
  assert.deepEqual([held.version, held.body], [version, undefined]);
  assert.deepEqual(said, ["read failed 57014 /api/ops/home-snapshots/0"]);
});

test("HR-D4 the worker asks the read API where the site does", () => {
  const stack = readFileSync(new URL("../../../infra/aws/worker.yaml", import.meta.url), "utf8");
  assert.deepEqual(stack.match(/V2_READ_API_ORIGIN, Value: '([^']*)'/g), [`V2_READ_API_ORIGIN, Value: '${API_ORIGIN}'`]);
});

test("HR-B5 the rights: the read API reads the view alone, the calculator writes, the collection nothing", { skip }, () =>
  asOwner(async (client) => {
    const { rows } = await client.query(`SELECT r.role, has_table_privilege(r.role,'agg.home_snapshots','SELECT') AS t, has_table_privilege(r.role,'agg.home_snapshots','INSERT,UPDATE,DELETE,TRUNCATE') AS w,
      has_table_privilege(r.role,'api.home_snapshots','SELECT') AS v, has_table_privilege(r.role,'api.home_snapshots','INSERT,UPDATE,DELETE') AS vw
      FROM unnest(ARRAY['vega_read','vega_calc','vega_collect']) AS r(role)`);
    assert.deepEqual(rows, [
      { role: "vega_read", t: false, w: false, v: true, vw: false },
      { role: "vega_calc", t: true, w: true, v: rows[1].v, vw: rows[1].vw },
      { role: "vega_collect", t: rows[2].t, w: false, v: rows[2].v, vw: false },
    ]);
  }));
