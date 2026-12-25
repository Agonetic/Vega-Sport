// The sitemap's reads of the Read API (dashboard/frontend/src/server/sitemap-reads.js, app/sitemap.js).
//
// Found in production on 15 December 2026, on a sitemap of 1,062 addresses:
//  S1 The finished matches were asked with `status=finished`. The API reads `all`, `played` and `upcoming`
//     (backend/api/src/routes/matches.mjs) and answered 400: none was ever listed, and nothing said so.
//     Played by the API's own order is the oldest first (January for a season read in December): the sitemap
//     asks the last hundred.
//  S2 A read with no answer in 3 s gave an empty list, silently, and the sitemap is kept an hour: the players'
//     two reads slower than that, 662 addresses; every read, the 13 fixed pages.
// What a failed read becomes now:
//  S3 It is tried a second time, with what is left of the run (an answer in 3.5 s, lost until then, comes in).
//  S4 Still without an answer (time, network, 5xx, 429) when a visitor's request makes the sitemap again: the
//     route throws, naming the read, and the sitemap already published stays (Next keeps the last one it
//     generated). The manifest failing so, the other reads are not made.
//  S5 The same while the site is built: there is no sitemap to keep and the build must not fail. Published
//     without the list, with the read named in the log.
//  S6 Refused (400, 404…): not tried again, named, and the rest is published, at any time. The same for an
//     answer that does not hold what it is read for.
//  S7 The whole run has a limit of its own, kept whatever the fetch does with its signal: Next's cached fetch
//     leaves the signal out when it refreshes an answer it already holds.
//  S8 The API's own routes accept every address the sitemap asks (S1's cause, caught before it ships).
//  S9 `next build` still writes the phase S5 is told by.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  BUILD_PHASE,
  READ_ATTEMPTS,
  READ_TIMEOUT_MS,
  RETRY_PAUSE_MS,
  RUN_TIMEOUT_MS,
  describeFailures,
  keepsPublished,
  readSitemap,
  sitemapReads,
} from "../dashboard/frontend/src/server/sitemap-reads.js";
import { createMatchRoute } from "../backend/api/src/routes/matches.mjs";
import { createCupRoute } from "../backend/api/src/routes/cups.mjs";
import { createNationRoute } from "../backend/api/src/routes/nations.mjs";
import { createRankingRoute } from "../backend/api/src/routes/rankings.mjs";

const SEASON = "2026/2027";
const MANIFEST = "/api/dashboard/manifest";
const READS = sitemapReads(SEASON, "supplemental");
const PLAYERS_FIRST = READS.playersFirst.path;

// The API as the sitemap reads it: a complete answer for every address, unless the test says otherwise.
const COMPLETE = {
  [MANIFEST]: { defaultSeason: SEASON, capabilities: {}, competitions: [{ id: "l_3FJFUl", name: "Ligue 1" }] },
  [READS.cupIndex.path]: { meta: {}, competitions: [] },
  [READS.clubs.path]: { rows: [{ id: "t_0tnX1I" }] },
  [READS.playersFirst.path]: { rows: [{ id: "p_2e0FPo" }] },
  [READS.playersSecond.path]: { rows: [{ id: "p_3aBcDe" }] },
  [READS.nations.path]: { data: { nations: [{ id: "t_v0000001" }] } },
  [READS.played.path]: { data: { matches: [{ id: "m_4dn4R5" }] } },
  [READS.upcoming.path]: { data: { matches: [{ id: "m_2MOmPS" }] } },
};
const HANGS = Symbol("no answer");
const status = (code) => ({ status: code, body: { ok: false } });
const after = (ms, body) => ({ after: ms, body });

/** `changed`: an address → its answer (a body, `status(code)`, `after(ms, body)`, HANGS, an Error) or a function of the attempt's number. */
function api(changed = {}) {
  const asked = [];
  const at = [];
  const get = (path, signal) => {
    asked.push(path);
    at.push([path, performance.now()]);
    const turn = asked.filter((p) => p === path).length;
    const given = path in changed ? changed[path] : COMPLETE[path];
    const answer = typeof given === "function" ? given(turn) : given;
    if (answer instanceof Error) return Promise.reject(answer);
    if (answer === HANGS) return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    if (answer === undefined) return Promise.resolve(new Response("{}", { status: 404 }));
    const { status: code = 200, after: ms = 0, body = answer } = answer.status || answer.after ? answer : {};
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response(JSON.stringify(body), { status: code })), ms);
      signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)));
    });
  };
  const moments = (path) => at.filter(([p]) => p === path).map(([, when]) => when);
  return { get, asked, moments, times: (path) => asked.filter((p) => p === path).length };
}
// Real timers: wide enough for a busy machine, where an answer at once took more than 25 ms.
const QUICK = { fallbackSeason: "1999/2000", timeoutMs: 150, retryPauseMs: 0, runTimeoutMs: 900 };
const LATE = "no answer before the run's limit";

test("S1: the played matches are asked as the API reads them, the last hundred, and every list comes in", async () => {
  assert.equal(READS.played.path, "/api/fixtures?season=2026%2F2027&status=played&order=desc&limit=100");
  assert.equal(READS.upcoming.path, "/api/fixtures?season=2026%2F2027&status=upcoming&limit=100");
  const { get, asked } = api();
  const read = await readSitemap(get, QUICK);
  assert.deepEqual(read.failures, []);
  assert.equal(read.keep, false);
  assert.equal(asked[0], MANIFEST, "the manifest first: it gives the season and the cup index to read");
  assert.deepEqual([...asked.slice(1)].sort(), Object.values(READS).map((r) => r.path).sort());
  assert.equal(read.season, SEASON);
  assert.equal(read.cupKind, "supplemental");
  assert.deepEqual(read.cupIndex, { meta: {}, competitions: [] });
  assert.deepEqual(read.clubs, [{ id: "t_0tnX1I" }]);
  assert.deepEqual(read.players, [{ id: "p_2e0FPo" }, { id: "p_3aBcDe" }]);
  assert.deepEqual(read.nations, [{ id: "t_v0000001" }]);
  assert.deepEqual(read.matches, [{ id: "m_4dn4R5" }, { id: "m_2MOmPS" }], "played, then to come");
  // The worker's index where the manifest says it is served.
  const worker = api({ [MANIFEST]: { ...COMPLETE[MANIFEST], capabilities: { cupWorkerIndex: true } }, "/api/cup-index?kind=worker": { meta: {} } });
  const served = await readSitemap(worker.get, QUICK);
  assert.equal(served.cupKind, "worker");
  assert.deepEqual(served.cupIndex, { meta: {} });
  assert.deepEqual(served.failures, []);
});

test("S3: a read without an answer in time is asked a second time, and that answer is the one used", async () => {
  assert.equal(READ_ATTEMPTS, 2);
  const { get, times } = api({ [PLAYERS_FIRST]: (turn) => (turn === 1 ? HANGS : COMPLETE[PLAYERS_FIRST]) });
  const read = await readSitemap(get, QUICK);
  assert.equal(times(PLAYERS_FIRST), 2);
  assert.deepEqual(read.failures, []);
  assert.equal(read.players.length, 2);
  // The second attempt has what is left of the run: an answer slower than the first attempt's limit comes in.
  assert.ok(READ_TIMEOUT_MS < 3500 && 3000 + 3500 < RUN_TIMEOUT_MS, "an answer in 3.5 s, asked twice, fits in a run");
  const slow = api({ [PLAYERS_FIRST]: after(350, COMPLETE[PLAYERS_FIRST]) });
  const waited = await readSitemap(slow.get, QUICK);
  assert.equal(slow.times(PLAYERS_FIRST), 2);
  assert.deepEqual(waited.failures, []);
  assert.equal(waited.players.length, 2);
  // Not at once: Next's cached fetch would hand back the first answer, still being put away.
  assert.ok(RETRY_PAUSE_MS >= 100 && RETRY_PAUSE_MS <= 1000);
  const paused = api({ [READS.clubs.path]: (turn) => (turn === 1 ? status(503) : COMPLETE[READS.clubs.path]) });
  assert.deepEqual((await readSitemap(paused.get, { ...QUICK, retryPauseMs: 60 })).failures, []);
  const [first, second] = paused.moments(READS.clubs.path);
  assert.ok(second - first >= 50, `asked again ${Math.round(second - first)} ms after the first time`);
  // A 5xx, a 429 and a network failure are worth a second try too.
  for (const first of [status(503), status(429), new TypeError("fetch failed")]) {
    const again = api({ [READS.nations.path]: (turn) => (turn === 1 ? first : COMPLETE[READS.nations.path]) });
    const got = await readSitemap(again.get, QUICK);
    assert.equal(again.times(READS.nations.path), 2);
    assert.deepEqual(got.failures, []);
    assert.equal(got.nations.length, 1);
  }
});

test("S4: at a visitor's request, a read still without an answer keeps the sitemap already published", async () => {
  const { get, times } = api({ [PLAYERS_FIRST]: HANGS });
  const read = await readSitemap(get, QUICK);
  assert.equal(times(PLAYERS_FIRST), 2);
  assert.deepEqual(read.failures, [{ path: PLAYERS_FIRST, reason: LATE, refused: false }]);
  assert.equal(read.keep, true);
  for (const [answer, reason] of [
    [status(503), "HTTP 503"],
    [status(429), "HTTP 429"],
    [status(403), "HTTP 403"],
    [new TypeError("fetch failed"), "fetch failed"],
  ]) {
    const failing = api({ [READS.clubs.path]: answer });
    const got = await readSitemap(failing.get, QUICK);
    assert.deepEqual(got.failures, [{ path: READS.clubs.path, reason, refused: false }]);
    assert.equal(got.keep, true, reason);
  }
  // The manifest: nothing else is asked, the sitemap is not going to be published.
  const blind = api({ [MANIFEST]: HANGS });
  const none = await readSitemap(blind.get, QUICK);
  assert.deepEqual(blind.asked, [MANIFEST, MANIFEST]);
  assert.equal(none.keep, true);
  assert.deepEqual(none.failures, [{ path: MANIFEST, reason: LATE, refused: false }]);
});

test("S5: while the site is built, the same failure publishes without the list and never stops the build", async () => {
  const { get } = api({ [PLAYERS_FIRST]: HANGS });
  const read = await readSitemap(get, { ...QUICK, building: true });
  assert.equal(read.keep, false);
  assert.deepEqual(read.failures, [{ path: PLAYERS_FIRST, reason: LATE, refused: false }]);
  assert.deepEqual(read.players, [{ id: "p_3aBcDe" }], "the page that answered");
  assert.equal(read.clubs.length, 1);
  // The manifest: the other reads are made, on the season the date gives.
  const fallback = sitemapReads("1999/2000", "supplemental");
  const blind = api({
    [MANIFEST]: status(503),
    [fallback.clubs.path]: { rows: [{ id: "t_0tnX1I" }] },
    [fallback.cupIndex.path]: { meta: {} },
  });
  const built = await readSitemap(blind.get, { ...QUICK, building: true });
  assert.equal(built.keep, false);
  assert.equal(built.manifest, null);
  assert.equal(built.season, "1999/2000");
  assert.equal(blind.asked.length, 2 + 7, "the manifest twice, then every other read");
  assert.deepEqual(built.clubs, [{ id: "t_0tnX1I" }]);
  assert.equal(keepsPublished(built.failures, true), false);
  assert.equal(keepsPublished(built.failures, false), true);
});

test("S6: a refused read is not asked again, is named, and the rest is published at any time", async () => {
  for (const code of [400, 404, 422]) {
    const { get, times } = api({ [READS.played.path]: status(code) });
    const read = await readSitemap(get, QUICK);
    assert.equal(times(READS.played.path), 1, `HTTP ${code}: the same request would be refused again`);
    assert.deepEqual(read.failures, [{ path: READS.played.path, reason: `HTTP ${code}`, refused: true }]);
    assert.equal(read.keep, false);
    assert.deepEqual(read.matches, [{ id: "m_2MOmPS" }]);
    assert.equal(read.players.length, 2);
  }
  // An answer that does not hold what it is read for: a list missing, a manifest without its competitions.
  for (const [path, body] of [
    [READS.clubs.path, { ranking: [] }],
    [READS.nations.path, { data: {} }],
    [READS.cupIndex.path, []],
  ]) {
    const { get, times } = api({ [path]: body });
    const read = await readSitemap(get, QUICK);
    assert.equal(times(path), 1);
    assert.deepEqual(read.failures, [{ path, reason: "an answer without what it is read for", refused: true }]);
    assert.equal(read.keep, false);
  }
  const shapeless = api({ [MANIFEST]: { defaultSeason: SEASON } });
  const unread = await readSitemap(shapeless.get, { ...QUICK, fallbackSeason: SEASON });
  assert.equal(shapeless.times(MANIFEST), 1);
  assert.deepEqual(unread.failures, [{ path: MANIFEST, reason: "an answer without what it is read for", refused: true }]);
  assert.equal(unread.manifest, null);
  assert.equal(unread.keep, false);
  assert.equal(unread.clubs.length, 1, "the other reads are made, on the season the date gives");
  // An empty list is an answer: a season with no match to come.
  const quiet = api({ [READS.upcoming.path]: { data: { matches: [] } } });
  assert.deepEqual((await readSitemap(quiet.get, QUICK)).failures, []);
  // One refused, one without an answer: the published sitemap stays.
  const both = api({ [READS.played.path]: status(400), [READS.clubs.path]: status(503) });
  const mixed = await readSitemap(both.get, QUICK);
  assert.equal(mixed.failures.length, 2);
  assert.equal(mixed.keep, true);
  assert.equal(
    describeFailures(mixed.failures),
    `[sitemap] 2 of its reads failed: ${READS.clubs.path} (HTTP 503); ${READS.played.path} (HTTP 400).`,
  );
});

test("S7: the run ends at its own limit, whatever is still out", async () => {
  assert.ok(READ_TIMEOUT_MS < RUN_TIMEOUT_MS && RUN_TIMEOUT_MS < 10_000);
  const all = Object.fromEntries(Object.values(READS).map((r) => [r.path, HANGS]));
  const { get, asked } = api(all);
  const started = Date.now();
  const read = await readSitemap(get, { fallbackSeason: SEASON, timeoutMs: 5000, retryPauseMs: 0, runTimeoutMs: 100 });
  assert.ok(Date.now() - started < 2500, "ended by the run's limit, long before one attempt's own");
  assert.equal(read.failures.length, 7);
  assert.ok(read.failures.every((f) => f.reason === LATE && f.refused === false));
  assert.equal(asked.length, 1 + 7, "no second attempt once the limit has passed");
  assert.equal(read.keep, true);
  // A fetch that does nothing with its signal, as Next's cached fetch when it refreshes an answer it holds
  // (next/dist/server/lib/patch-fetch.js: the signal is left out): the limits hold all the same.
  const deaf = [];
  const never = (path) => (deaf.push(path), path === MANIFEST ? Promise.resolve(new Response(JSON.stringify(COMPLETE[MANIFEST]))) : new Promise(() => {}));
  const from = Date.now();
  const left = await readSitemap(never, { fallbackSeason: SEASON, timeoutMs: 100, retryPauseMs: 0, runTimeoutMs: 600 });
  assert.ok(Date.now() - from < 2500);
  assert.equal(left.failures.length, 7);
  assert.ok(left.failures.every((f) => f.reason === LATE));
  assert.equal(deaf.length, 1 + 7 * 2, "each read asked a second time after its first attempt's own limit");
  assert.equal(left.keep, true);
});

test("S1-S6: the route publishes every list, throws to keep the published sitemap, and says what it leaves out", async (t) => {
  const { default: sitemap } = await import("../dashboard/frontend/app/sitemap.js");
  const { SITE_URL } = await import("../dashboard/frontend/src/server/seo.js");
  const origin = globalThis.fetch;
  const phase = process.env.NEXT_PHASE;
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args.join(" ")));
  t.after(() => {
    globalThis.fetch = origin;
    if (phase === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = phase;
  });
  const calls = [];
  const serve = (changed) => {
    const { get } = api(changed);
    globalThis.fetch = (url, options) => {
      calls.push({ url: String(url), options });
      return get(new URL(url).pathname + new URL(url).search, options.signal);
    };
  };
  const urls = async () => (await sitemap()).map((entry) => entry.url.replace(SITE_URL, ""));

  delete process.env.NEXT_PHASE;
  serve();
  const complete = await urls();
  for (const address of [
    "/competitions?id=l_3FJFUl",
    "/clubs?id=t_0tnX1I",
    "/joueurs?id=p_2e0FPo",
    "/joueurs?id=p_3aBcDe",
    "/nations?id=t_v0000001",
    "/matchs?id=m_4dn4R5",
    "/matchs?id=m_2MOmPS",
  ])
    assert.ok(complete.includes(address), address);
  assert.deepEqual(logged, []);
  assert.equal(calls.length, 8);
  assert.ok(calls.every((call) => call.options.next.revalidate === 3600 && call.options.headers.Accept === "application/json"));
  assert.ok(calls.some((call) => call.url.endsWith("/api/fixtures?season=2026%2F2027&status=played&order=desc&limit=100")));

  // A visitor's request, a read the API does not answer: the route throws and names it.
  serve({ [PLAYERS_FIRST]: status(503) });
  await assert.rejects(urls(), (error) => {
    assert.equal(
      error.message,
      `[sitemap] 1 of its reads failed: ${PLAYERS_FIRST} (HTTP 503). The sitemap already published stays.`,
    );
    return true;
  });
  assert.deepEqual(logged, []);

  // The build, the same failure: published without the players' first page, and said.
  process.env.NEXT_PHASE = BUILD_PHASE;
  const built = await urls();
  assert.ok(!built.includes("/joueurs?id=p_2e0FPo") && built.includes("/joueurs?id=p_3aBcDe") && built.includes("/clubs?id=t_0tnX1I"));
  assert.deepEqual(logged, [
    `[sitemap] 1 of its reads failed: ${PLAYERS_FIRST} (HTTP 503). The sitemap is published without them.`,
  ]);

  // A refused read, at a visitor's request: the rest is published, and it is said.
  delete process.env.NEXT_PHASE;
  logged.length = 0;
  serve({ [READS.played.path]: status(400) });
  const partial = await urls();
  assert.ok(!partial.includes("/matchs?id=m_4dn4R5") && partial.includes("/matchs?id=m_2MOmPS") && partial.includes("/joueurs?id=p_2e0FPo"));
  assert.deepEqual(logged, [
    `[sitemap] 1 of its reads failed: ${READS.played.path} (HTTP 400). The sitemap is published without them.`,
  ]);
});

test("S8: the API's own routes accept every address the sitemap asks", async () => {
  // The routes as the API's handler tries them (backend/api/src/handler.mjs), on an empty base: a request
  // whose parameters pass goes on to read it, and a refused one is rejected with a 400 before any read. The
  // manifest's address carries no parameter (its route needs the database's driver, absent from the site's tests).
  const outcome = async (address) => {
    let statements = 0;
    const read = async () => (statements++, []);
    const routes = [createMatchRoute(read), createCupRoute(read), createNationRoute(read), createRankingRoute(read)];
    const url = new URL("https://api.test" + address);
    try {
      for (const route of routes) {
        const response = await route(new Request(url), url.pathname, url.searchParams);
        if (response) return { status: response.status, statements };
      }
      return { status: "no route", statements };
    } catch (error) {
      return { status: error.status ?? error.name, statements };
    }
  };
  const asked = [...Object.values(READS), sitemapReads(SEASON, "worker").cupIndex].map((r) => r.path);
  assert.equal(asked.length, 8);
  for (const address of asked) {
    const { status: code } = await outcome(address);
    assert.notEqual(code, 400, `${address} is refused by the API`);
    assert.notEqual(code, "no route", `${address} is served by no route`);
  }
  // What this test sees of a refused address: the one the sitemap asked until 15 December 2026, and others.
  for (const refused of [
    "/api/fixtures?season=2026%2F2027&status=finished&limit=100",
    "/api/rankings/level?season=2026%2F2027&limit=500&page=1",
    "/api/rankings/power?kind=club&season=2026%2F2027&limit=200",
    "/api/cup-index?kind=other",
    "/api/nations?saison=2026%2F2027",
  ])
    assert.deepEqual(await outcome(refused), { status: 400, statements: 0 }, refused);
});

test("S9: `next build` still writes the phase the route tells a build by", () => {
  // Were it gone, a build would be taken for a visitor's request: a slow API would then stop the build
  // (S4's throw) instead of publishing without a list (S5).
  const require = createRequire(new URL("../dashboard/package.json", import.meta.url));
  assert.equal(require("next/constants").PHASE_PRODUCTION_BUILD, BUILD_PHASE);
  const build = readFileSync(require.resolve("next/dist/build/index.js"), "utf8");
  assert.match(build, /process\.env\.NEXT_PHASE = [\w.]*PHASE_PRODUCTION_BUILD/);
  const route = readFileSync(new URL("../dashboard/frontend/app/sitemap.js", import.meta.url), "utf8");
  assert.match(route, /building: process\.env\.NEXT_PHASE === BUILD_PHASE/);
});
