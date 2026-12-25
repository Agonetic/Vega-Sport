// What a stranger's junk requests cost the read API (security review of 23 November 2026, ported on 10 December
// 2026). No database: the handler is given a reader that records what it is asked.
//
// Failure modes these tests pin, and what is expected:
// - a `generation` that can never be a publication (a leading zero, more than a bigint) was read anyway: the whole read
//   then a 409, or a 503 once the fence's bigint cast failed, and each such value was one more entry of the
//   distribution's cache -> refused (400) before any query on every route that takes one; a canonical value up to
//   9223372036854775807 is read (whether it is the current publication is the base's to say);
// - a canonical `generation` that is not the current publication made /api/clubs/europe (summary and matches included)
//   and /api/fixtures/season plan and run their whole statement before they compared it -> refused on the publication's
//   generation alone (one row of api.publication), before the read's statement, HEAD and revalidations included; pinned
//   to the current publication, that row first, then the read's own statement word for word; without `generation`, the
//   statements as before (stale-generation.test.mjs: the same against the base, with the plans and the answers);
// - the reads that fence `generation` inside their statement (an EXISTS on the publication it materializes first: the
//   clubs, players, the three homes, a player, a club, a league, discipline, presence, a performance) kept it from
//   reading, never from being planned -> that statement is never sent on a stale value, HEAD and revalidations
//   included: refused on the publication's generation, the home's read with its version (backend/AGENTS.md A3: two
//   statements at most on a cold miss); without `generation`, no statement reads the generation; the three homes the
//   same on a day that reads two seasons (home.mjs, seasonAhead: 20 December to 31 July);
// - /api/fixtures?q=… without a league, a season or two clubs searched every fixture of the base under the 8 s timeout
//   -> refused (400) before any query, HEAD and revalidations included; the site's searches (always a season) and the
//   lists without text are read as before; a search by text runs with a 3 s statement timeout (db.mjs,
//   PLANNER_SETTINGS), a list without text as before (one statement, the session's 8 s);
// - the manifest answered the current publication whatever `v` it was sent, each value one more cache entry and one
//   more MANIFEST_SQL -> the distribution drops `v` on that path (edge-logs.test.mjs runs the function); here, what that
//   rests on: the manifest's answer does not depend on `v`;
// - every route of a match took `v`, checked its spelling and used it nowhere, and the club list took any `media`: each
//   value was a whole read of the base under a cache key of its own -> refused (400) before any query; a match has one
//   address a family (heatmaps: one a `frame`), `media=1` is answered as before;
// - a NUL byte in a parameter (PostgreSQL's text holds none) and a date of the year 0 (its calendar has none) passed the
//   validation, failed in the base and were answered 503, as an outage is -> refused (400) before any query;
// - junk parameters reached the function at every request -> a 400 of the API's own validation says the distribution
//   may answer it again ten seconds (s-maxage=10; CloudFront keeps a 400 only when the origin says so), the browser
//   not at all, and nothing longer while the function fails (stale-if-error=0, where transport.mjs would add a day);
// - an error the same request may soon not get, kept -> 409 (a newer publication), 413, 401 (the ops key), 405 and
//   503 are kept by no one; a 404 keeps its minute (s-maxage=60, unchanged); the live "no state yet" 404 is never kept
//   by a browser (max-age=0) and at most 2 s by the distribution (the live/* behaviour's MaxTTL caps what it says).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adapt } from "../../../infra/aws/transport.mjs";
import { createHandler } from "../src/handler.mjs";
import { ApiError, errorResponse } from "../src/http.mjs";
import { createLiveHandler } from "../src/live.mjs";
import { PLANNER_SETTINGS } from "../src/db.mjs";

const KEPT = "public, max-age=0, s-maxage=10, stale-if-error=0";

/** A handler whose reader records each statement with its values and options; `now`: its clock, the day's without it. */
function counting(answer = () => [], now = null) {
  const calls = [];
  const read = async (sql, values = [], options = {}) => {
    calls.push({ sql, values, options });
    return answer(sql, values, options);
  };
  return { calls, handle: createHandler({ read, opsKey: "k".repeat(32), ...(now != null && { clock: () => now }) }) };
}
const get = (handle, path, init) => handle(new Request("https://api.test" + path, init));
const lambdaEvent = (path, query = "", method = "GET") => ({
  version: "2.0", rawPath: path, rawQueryString: query, headers: {}, requestContext: { http: { method } },
});

// Every route that takes `generation`, with what it needs besides: the refusal comes first, whatever follows.
const PINNED = [
  "/api/read/clubs?season=2025/2026",
  "/api/read/players?season=2025/2026",
  "/api/read/home?season=2025/2026",
  "/api/read/home-favourites?season=2025/2026&personalTeams=t_aaaaa1",
  "/api/read/home-local?season=2025/2026&country=FRA",
  "/api/read/player?season=2025/2026&player=p_aaaaa1",
  "/api/read/club?season=2025/2026&team=t_aaaaa1",
  "/api/read/league?season=2025/2026&league=l_3FJFUl&detail=summary",
  "/api/read/discipline?season=2025/2026&player=p_aaaaa1&matches=m_aaaaa1",
  "/api/read/presence?season=2025/2026&player=p_aaaaa1&matches=m_aaaaa1",
  "/api/read/performance?season=2025/2026&appearance=m_aaaaa1:p_aaaaa1",
  "/api/clubs/europe?season=2025/2026",
  "/api/clubs/europe/summary?season=2025/2026",
  "/api/clubs/europe/matches?season=2025/2026&league=l_3FJFUl",
  "/api/fixtures/season?league=l_3FJFUl&season=2025/2026",
];

test("a generation that can never be a publication is refused before any query, on every route that takes one", async () => {
  const { calls, handle } = counting();
  const never = ["007", "0042", "00", "09223372036854775807", "9223372036854775808", "99999999999999999999", "-1", "+1", "1e3", "1.0", " 1", ""];
  for (const path of PINNED)
    for (const generation of never) {
      const response = await get(handle, `${path}&generation=${encodeURIComponent(generation)}`);
      assert.equal(response.status, 400, `${path} generation=${JSON.stringify(generation)}`);
      assert.equal((await response.json()).error.code, "INVALID_PARAMETER", path);
    }
  assert.equal(calls.length, 0, "no statement");
});

test("a canonical generation, the largest bigint included, is read: the base says whether it is the current one", async () => {
  for (const path of PINNED)
    for (const generation of ["0", "7", "1234567890123456789", "9223372036854775807"]) {
      const { calls, handle } = counting();
      const response = await get(handle, `${path}&generation=${generation}`);
      assert.notEqual(response.status, 400, `${path} generation=${generation}`);
      assert.ok(calls.length > 0, `${path} generation=${generation}: read`);
    }
});

// The routes whose statement is planned and run whole before it compares its publication, with the statements a read
// without `generation` sends (a version first for the versioned reads).
const FENCED = [
  ["/api/clubs/europe?season=2025/2026", 1],
  ["/api/clubs/europe/summary?season=2025/2026", 2],
  ["/api/clubs/europe/matches?season=2025/2026&league=l_3FJFUl", 2],
  ["/api/fixtures/season?league=l_3FJFUl&season=2025/2026", 1],
  ["/api/fixtures/season?league=l_3FJFUl&season=2025/2026&detail=nav", 2],
];
// One row that answers every statement of those routes: the publication 7, nothing published in it.
const PUBLISHED = { generation: "7", version: "7", published_at: null, forecast_ver: "", rows: [], editions: [], total_matches: 0 };
/** The api relations a statement names (its functions left out). */
const relations = (sql) => [...new Set(sql.match(/\bapi\.[a-z_]+\b(?!\()/g))].sort();

test("a canonical generation that is not the current one is refused on the publication's generation alone, before the read's statement", async () => {
  for (const [path, unpinned] of FENCED) {
    for (const [what, init] of [["GET", {}], ["HEAD", { method: "HEAD" }], ["If-None-Match", { headers: { "If-None-Match": 'W/"x"' } }]]) {
      for (const generation of ["8", "9223372036854775807"]) {
        const { calls, handle } = counting(() => [PUBLISHED]);
        const response = await get(handle, `${path}&generation=${generation}`, init);
        const where = `${path} ${what} generation=${generation}`;
        assert.equal(response.status, 409, where);
        assert.equal(response.headers.get("cache-control"), "no-store", where);
        if (what !== "HEAD") assert.equal((await response.json()).error.code, "PUBLICATION_CHANGED", where);
        assert.equal(calls.length, 1, `${where}: one statement`);
        // A GET reads the generation alone; a HEAD or a revalidation of the pool's head may read its validator
        // (publication.mjs, readValidator: the publication and its editions), never the read's statement.
        const read = relations(calls[0].sql);
        if (what === "GET") assert.deepEqual(read, ["api.publication"], where);
        else assert.ok(read.every((name) => ["api.editions", "api.publication"].includes(name)), `${where}: ${read}`);
      }
    }
    // The current publication: its generation first, then the read's own statement, the one a read without
    // `generation` sends, word for word.
    const pinned = counting(() => [PUBLISHED]);
    const response = await get(pinned.handle, `${path}&generation=7`);
    assert.equal(response.status, 200, path);
    assert.equal(pinned.calls.length, 2, `${path}: the generation, then the read`);
    assert.deepEqual(relations(pinned.calls[0].sql), ["api.publication"], path);
    const free = counting(() => [PUBLISHED]);
    assert.equal((await get(free.handle, path)).status, 200, path);
    assert.equal(free.calls.length, unpinned, `${path}: no statement more without generation`);
    assert.ok(free.calls.every(({ sql }) => relations(sql).join() !== "api.publication"), `${path}: no generation read without generation`);
    assert.equal(pinned.calls[1].sql, free.calls.at(-1).sql, `${path}: the read's statement`);
    assert.deepEqual(pinned.calls[1].values, free.calls.at(-1).values, `${path}: its values`);
  }
});

// The reads that fence `generation` inside their statement, and that statement: its publication materialized first,
// the fence's EXISTS on it.
const FENCED_INSIDE = [
  "/api/read/clubs?season=2025/2026",
  "/api/read/players?season=2025/2026",
  "/api/read/home?season=2025/2026",
  "/api/read/home-favourites?season=2025/2026&personalTeams=t_aaaaa1",
  "/api/read/home-local?season=2025/2026&country=FRA",
  "/api/read/player?season=2025/2026&player=p_aaaaa1",
  "/api/read/club?season=2025/2026&team=t_aaaaa1",
  "/api/read/club?season=2025/2026&team=t_aaaaa1&played=1",
  "/api/read/league?season=2025/2026&league=l_3FJFUl&detail=summary",
  "/api/read/discipline?season=2025/2026&player=p_aaaaa1&matches=m_aaaaa1",
  "/api/read/presence?season=2025/2026&player=p_aaaaa1&matches=m_aaaaa1",
  "/api/read/performance?season=2025/2026&appearance=m_aaaaa1:p_aaaaa1",
];
const READ = /\bpublication AS MATERIALIZED\b/;
// The generation read (publication.mjs, GENERATION_SQL), alone or in the home's version statement.
const GENERATION_READ = "SELECT generation::text AS generation FROM api.publication";

// The three homes again on a day that reads the season after too, in a base whose editions play in both.
const HOMES = FENCED_INSIDE.filter((path) => path.startsWith("/api/read/home"));
const FEBRUARY = Date.parse("2026-02-11T12:00:00Z");
const BOTH_SEASONS = { ...PUBLISHED, season_id: 2025, competition_season_id: 1, ids: [1], ahead: true, seasons: [[2025, "l_aaaaaa", 1, true], [2026, "l_aaaaaa", 2, true]] };

test("a stale generation never sends the statement of a read that fences it inside: refused on the publication first", async () => {
  for (const [path, row, now] of [...FENCED_INSIDE.map((path) => [path, PUBLISHED, null]), ...HOMES.map((path) => [path, BOTH_SEASONS, FEBRUARY])]) {
    for (const [what, init] of [["GET", {}], ["HEAD", { method: "HEAD" }], ["If-None-Match", { headers: { "If-None-Match": 'W/"x"' } }]]) {
      const { calls, handle } = counting(() => [row], now);
      const response = await get(handle, `${path}&generation=8`, init);
      const where = `${path} ${what}${now ? " two seasons" : ""}`;
      assert.equal(response.status, 409, where);
      assert.equal(response.headers.get("cache-control"), "no-store", where);
      assert.ok(calls.every(({ sql }) => !READ.test(sql)), `${where}: the read's statement was sent`);
      assert.ok(relations(calls.at(-1).sql).includes("api.publication"), `${where}: refused on the publication`);
    }
    // The current one: the read's statement, once; the home's in its two statements (backend/AGENTS.md A3).
    const pinned = counting(() => [row], now);
    await get(pinned.handle, `${path}&generation=7`);
    const sent = pinned.calls.filter(({ sql }) => READ.test(sql));
    assert.equal(sent.length, 1, `${path}: the read`);
    if (now) assert.ok(sent[0].values.some((value) => String(value) === "2025,2026"), `${path}: the read of the two seasons`);
    if (path.startsWith("/api/read/home?")) assert.equal(pinned.calls.length, 2, `${path}: its version (the generation with it), its read`);
    // Without `generation`: the generation is never read, alone or with the home's version.
    const free = counting(() => [row], now);
    await get(free.handle, path);
    assert.ok(free.calls.every(({ sql }) => !sql.includes(GENERATION_READ)), `${path}: no generation read`);
  }
});

const PAGE = [{ version: "7", published_at: null, forecast_ver: "", rows: [] }];

test("a text search of the fixtures needs a league, a season or two clubs: refused before any query", async () => {
  const { calls, handle } = counting(() => PAGE);
  for (const query of ["q=zz", "q=zz&status=played", "q=zz&order=desc&limit=30", "q=zz&from=2025-01-01&to=2025-12-31"])
    for (const init of [{}, { method: "HEAD" }, { headers: { "If-None-Match": 'W/"x"' } }]) {
      const response = await get(handle, `/api/fixtures?${query}`, init);
      assert.equal(response.status, 400, `${query} ${JSON.stringify(init)}`);
    }
  assert.equal(calls.length, 0, "no statement");
  // What the site sends with a search (match-pages.js, calendar-week.js: always a season), and the other scopes.
  for (const query of [
    "season=2025/2026&status=played&order=desc&limit=30&q=lyon",
    "season=2025/2026&status=all&from=2025-09-07&to=2025-09-14&limit=50&leagues=l_3FJFUl,l_4WFCIZ&q=lyon",
    "seasons=2024/2025,2025/2026&q=lyon",
    "league=l_3FJFUl&q=lyon",
    "leagues=l_3FJFUl,l_4WFCIZ&q=lyon",
    "teams=t_aaaaa1,t_aaaaa2&q=lyon",
  ]) {
    calls.length = 0;
    const response = await get(handle, `/api/fixtures?${query}`);
    assert.equal(response.status, 200, query);
    assert.equal(calls.length, 1, query);
  }
  // No text: every list reads as before, with a scope or none.
  for (const query of ["status=played", "from=2025-09-07&to=2025-09-14", "season=2025/2026"])
    assert.equal((await get(handle, `/api/fixtures?${query}`)).status, 200, query);
});

test("a text search of the fixtures runs under the short statement timeout, a list without text does not", async () => {
  assert.equal(PLANNER_SETTINGS.searchTimeout, "statement_timeout = 3000");
  const { calls, handle } = counting(() => PAGE);
  for (const query of ["season=2025/2026&q=lyon", "season=2025/2026", "league=l_3FJFUl&q=Lyon&status=played&order=desc", "teams=t_aaaaa1,t_aaaaa2"])
    assert.equal((await get(handle, `/api/fixtures?${query}`)).status, 200, query);
  assert.deepEqual(calls.map((c) => c.options?.plan ?? []), [["searchTimeout"], ["writtenJoins"], ["searchTimeout"], ["writtenJoins"]]);
});

test("the manifest answers the current publication whatever `v` is (what the distribution's dropping it rests on)", async () => {
  const row = {
    version: "7", published_at: new Date("2026-12-10T00:00:00Z"), model_ver: "1:1",
    editions: [], competitions: [], countries: [], inplay_model: null,
  };
  const { calls, handle } = counting(() => [row]);
  const bodies = new Set();
  for (const query of ["", "?v=7", "?v=20261210", "?v=anything"]) {
    const response = await get(handle, "/api/dashboard/manifest" + query);
    assert.equal(response.status, 200, query);
    bodies.add(await response.text());
  }
  assert.equal(bodies.size, 1, "one answer");
  assert.equal(calls.length, 4);
});

test("a parameter that changes nothing is refused before any query: `v` on a match, `media` other than 1 on the clubs", async () => {
  const { calls, handle } = counting();
  const families = [
    "", "/summary", "/preview", "/highlights", "/lineups", "/lineups/probable", "/events", "/shots", "/stats", "/players", "/players/halves",
    "/players/display", "/momentum", "/territory", "/advanced", "/advanced/players", "/advanced/network", "/advanced/actions", "/heatmaps", "/h2h", "/absences",
  ];
  const clubs = "/api/read/clubs?season=2025/2026&leagues=l_3FJFUl";
  for (const method of ["GET", "HEAD"]) {
    for (const path of [
      ...families.flatMap((family) => ["v=1", "v=", "v=0123456789abcdef"].map((query) => `/api/matches/m_aaaaa1${family}?${query}`)),
      "/api/matches/m_aaaaa1/heatmaps?frame=home_ltr&v=1", ...["0", "2", "", "01", "true"].map((value) => `${clubs}&media=${value}`),
    ])
      assert.equal((await get(handle, path, { method })).status, 400, `${method} ${path}`);
  }
  assert.equal(calls.length, 0, "no statement for any of them");
  // The addresses the site asks are read as before.
  for (const path of [...families.map((family) => `/api/matches/m_aaaaa1${family}`), "/api/matches/m_aaaaa1/heatmaps?frame=home_ltr", clubs, `${clubs}&media=1`]) {
    calls.length = 0;
    await get(handle, path);
    assert.ok(calls.length > 0, path);
  }
});

test("a value no statement can bind is refused before any query: a NUL byte, the year 0", async () => {
  const { calls, handle } = counting();
  const season = "season=2025/2026&leagues=l_3FJFUl";
  for (const path of [
    `/api/fixtures?${season}&q=%00`, `/api/fixtures?${season}&q=paris%00`, "/api/assets?url=%00", "/api/assets?url=https://img.example/%00.png",
    `/api/read/players?${season}&q=%00`, "/api/search?q=%00", "/api/coach-portrait?name=%00", "/api/fixtures?%00=1",
    `/api/fixtures?${season}&from=0000-01-01`, `/api/fixtures?${season}&to=0000-12-31`,
    `/api/read/players?${season}&from=0000-01-01`, `/api/read/players?${season}&to=0000-12-31`,
  ]) {
    const response = await get(handle, path);
    assert.equal(response.status, 400, path);
    assert.equal((await response.json()).error.code, "INVALID_PARAMETER", path);
  }
  assert.equal(calls.length, 0, "no statement for any of them");
  // What a visitor may type or paste is read as before: an accent, an emoji, a tab, the first year of the calendar.
  for (const path of [`/api/fixtures?${season}&q=%C3%89t%C3%A9%09%F0%9F%98%80`, `/api/fixtures?${season}&from=0001-01-01`]) {
    calls.length = 0;
    await get(handle, path);
    assert.ok(calls.length > 0, path);
  }
});

test("a refused parameter may be kept ten seconds by the distribution, never by the browser", async () => {
  const { calls, handle } = counting();
  for (const [path, init] of [
    ["/api/health?junk=1"],
    ["/api/health?junk=1", { method: "HEAD" }],
    ["/api/read/clubs?season=bad"],
    ["/api/fixtures?limit=0"],
  ]) {
    const response = await get(handle, path, init);
    assert.equal(response.status, 400, path);
    for (const name of ["cache-control", "cdn-cache-control", "vercel-cdn-cache-control"])
      assert.equal(response.headers.get(name), KEPT, `${path} ${name}`);
  }
  assert.equal(calls.length, 0);
  // What the distribution is told, through the function's transport: the same, without the twins it removes, and no
  // day of stale-if-error added (the answer names its own).
  const lambda = adapt(handle);
  for (const method of ["GET", "HEAD"]) {
    const out = await lambda(lambdaEvent("/api/health", "junk=1", method));
    assert.equal(out.statusCode, 400);
    assert.equal(out.headers["cache-control"], KEPT);
    assert.equal(out.headers["cdn-cache-control"], undefined);
  }
  // A refusal that depends on time or state says so (ttl 0) and is kept by no one.
  const unkept = errorResponse(new Request("https://api.test/api/x"), new ApiError(400, "Plus tard.", undefined, { ttl: 0 }));
  assert.equal(unkept.status, 400);
  assert.equal(unkept.headers.get("cache-control"), "no-store");
});

test("a newer publication, a season too large, the ops key's refusal, a wrong method and an unavailable base are kept by no one", async () => {
  const noStore = (response, status, what) => {
    assert.equal(response.status, status, what);
    for (const name of ["cache-control", "cdn-cache-control", "vercel-cdn-cache-control"]) assert.equal(response.headers.get(name), "no-store", `${what} ${name}`);
  };
  // 409: a page of an older publication; the same request succeeds once the site has read its manifest again.
  const changed = counting(() => [{ generation: "8", published_at: null }]);
  noStore(await get(changed.handle, "/api/read/clubs?season=2025/2026&generation=7", { headers: { "If-None-Match": 'W/"x"' } }), 409, "409");
  // 413: a season of more than 1 000 fixtures.
  const large = counting(() => [{ version: "7", published_at: null, forecast_ver: "", rows: Array.from({ length: 1001 }, () => ({})) }]);
  noStore(await get(large.handle, "/api/fixtures/season?league=l_3FJFUl&season=2025/2026"), 413, "413");
  // 401: the status page's key, missing or wrong.
  const { handle } = counting();
  noStore(await get(handle, "/api/ops/status"), 401, "401");
  noStore(await get(handle, "/api/ops/status", { headers: { "X-Vega-Ops-Key": "x".repeat(32) } }), 401, "401 wrong key");
  // 405, and 503: no publication, a failing base.
  noStore(await get(handle, "/api/health", { method: "POST" }), 405, "405");
  noStore(await get(handle, "/api/dashboard/manifest"), 503, "503 no publication");
  const failing = createHandler({ read: async () => { throw Object.assign(new Error("boom"), { code: "57014", severity: "ERROR" }); } });
  noStore(await get(failing, "/api/health"), 503, "503 base");
});

const TEMPLATE = readFileSync(new URL("../../../infra/aws/api.yaml", import.meta.url), "utf8");
/** MinTTL, DefaultTTL and MaxTTL of a cache policy of the template. */
const ttls = (name) => {
  const block = new RegExp(`\\n  ${name}:\\n    Type: AWS::CloudFront::CachePolicy\\n((?:    .*\\n)+)`).exec(TEMPLATE);
  assert.ok(block, name);
  return ["MinTTL", "DefaultTTL", "MaxTTL"].map((k) => Number(new RegExp(`\\n        ${k}: (\\d+)\\n`).exec("\n" + block[1])[1]));
};

test("a 404 keeps its minute; the live 'no state yet' 404 is never kept by a browser and 2 s at most by the distribution", async () => {
  const { handle } = counting();
  const unknown = await get(handle, "/api/nothing-here");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get("cache-control"), "public, max-age=0, s-maxage=60, must-revalidate");
  // The live function: the state of a match about to start may appear at any moment (useLiveMatch.js reads it again
  // on the first realtime message).
  const live = createLiveHandler(
    { state: async () => null, events: async () => [], stats: async () => [] },
    { config: { provider: "replay", exposure: "public" } },
  );
  const none = await live(new Request("https://api.test/live/matches/m_aaaaa1"));
  assert.equal(none.status, 404);
  assert.match(none.headers.get("cache-control"), /^public, max-age=0, /, "never kept by a browser");
  // AWS: an error's max-age or s-maxage "cannot be greater than the Maximum TTL value set for the cache behavior";
  // live/* takes LiveCache, MaxTTL 2 (test_api_cache_behaviors.py keeps the behaviour on it).
  assert.deepEqual(ttls("LiveCache"), [0, 2, 2]);
  assert.match(TEMPLATE, /- PathPattern: live\/\*\n(?: {12}.*\n)*? {12}CachePolicyId: !Ref LiveCache\n/);
});
