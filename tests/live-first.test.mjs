// The live score before the page's code (services/live-first.js, components/LiveFirst.jsx, the start of
// services/live-client.js). The match page's hook is tested in use-live-match.test.mjs (F1 to F4).
//
// Failure modes and expected outcomes:
//  S1 The inline script reads the settings and the scores together, once, and never /live/matches/{id}: that read tells
//     the feed someone has the match open (backend/api/src/live.mjs), which a visitor who leaves at once must not do.
//  S2 Nothing is read when it cannot serve: no match drawn in play still in its window, a hidden tab, an address that
//     asks for another page than the one drawn, a script already run.
//  S3 Each place gets its side, its own match's; words without a side are only uncovered.
//  S4 A score that needs other words, that the base has taken over, or whose feed is paused stays for the page.
//  S5 Live off, a refusal, an answer that is cut or never comes: no score, and no error.
//  S6 Without the page's code the score goes away after a minute.
//  C1 The page starts from both answers: no second read of the settings, none of the scores while they are fresh; older
//     than 2 s they are shown and read again.
//  C2 An answer still on its way is waited for, not asked twice.
//  C3 A read the script could not make is made by the page; another origin's answers are not taken.
//  H1 The home's strip has its places, its script in the server's HTML only, and still opens on its anchor: the anchor
//     script looks for the strip right before itself.
//  M1 The match page leaves its places as soon as the kick-off has passed, whatever the base says: it says « not started »
//     until the result (seen on 26 December 2026), and the page then showed the hour until its code ran. Before the
//     kick-off, and once the match is over, it has neither places nor script.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs/promises";
import path from "node:path";
import { compile, React, renderToStaticMarkup, root, src } from "./support/render-component.mjs";
import { liveFirstScript } from "../dashboard/frontend/src/services/live-first.js";
import * as live from "../dashboard/frontend/src/services/live-client.js";

const NOW = Date.parse("2026-12-26T16:00:00Z"), MIN = 60_000;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const state = (over = {}) => ({
  match: "m_live01", revision: 5, generation: 1, status: "in_play", suspended: false, minute: 40, period: "first_half",
  score: { home: 2, away: 1 }, freshAt: new Date(NOW - 10_000).toISOString(), families: { score: "live" }, ...over,
});
const ON = { enabled: true, http: "h", realtime: "r", key: "k" };

/** Runs the inline script in a page of its own: { places, reads, window, later } (later: the timers, by delay). */
function page({ kickoffs = [NOW - 40 * MIN], drawn, search = "", hidden = false, answer = {}, window = {}, places = [["m_live01", "home"], ["m_live01", "away"], ["m_live01", "both"], ["m_live01", null]] } = {}) {
  const made = places.map(([id, side]) => ({
    hidden: true, textContent: side ? "" : "words", getAttribute: (name) => (name === "data-live-first" ? id : side),
  }));
  const reads = [], later = new Map();
  const sandbox = {
    window, location: { search }, document: { hidden, querySelectorAll: (q) => (q === "[data-live-first]" ? made : []) },
    URLSearchParams, AbortController, Promise, Number, JSON,
    Date: class extends Date { static now() { return NOW; } },
    setTimeout: (fn, ms) => later.set(ms, fn),
    fetch: async (url, options) => {
      reads.push(url);
      assert.deepEqual({ ...options.headers }, { Accept: "application/json" }, "a simple request: no preflight");
      const body = url.endsWith("/config") ? (answer.config ?? ON) : (answer.scores ?? { matches: { m_live01: state(answer.state) } });
      if (body === "hang") return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted"))));
      if (typeof body === "number") return { ok: false, status: body, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => { if (body === "cut") throw new SyntaxError("cut"); return body; } };
    },
  };
  vm.runInNewContext(liveFirstScript(kickoffs, drawn), sandbox);
  return { places: made, reads, window, later, shown: () => made.filter((p) => !p.hidden).map((p) => p.textContent) };
}

test("S1 S3 the settings and the scores, once and together; each place its own side", async () => {
  const p = page({ places: [["m_live01", "home"], ["m_live01", "away"], ["m_live01", "both"], ["m_live01", null], ["m_other1", "home"]] });
  assert.deepEqual(p.reads.map((url) => url.replace(/^.*\/live/, "/live")), ["/live/config", "/live/scores"]);
  assert.deepEqual(p.shown(), []);
  await tick();
  assert.deepEqual(p.shown(), [2, 1, "2 – 1", "words"]);
  assert.equal(p.places[4].hidden, true);
});

test("S2 nothing is read when it cannot serve", async () => {
  const drawn = { season: "2026/2027", focus: "europe", day: "2026-12-26" };
  for (const [why, options] of Object.entries({
    "the window is over": { kickoffs: [NOW - 5 * 60 * MIN] },
    "not kicked off": { kickoffs: [NOW + MIN] },
    "no kick-off": { kickoffs: [null] },
    "a hidden tab": { hidden: true },
    "already run": { window: { __vegaLiveFirst: {} } },
    "another day": { drawn, search: "?day=2026-12-12" },
    "a tab the page was not drawn for": { drawn, search: "?season=2026%2F2027&focus=europe&tab=saved" },
  })) {
    const p = page(options);
    await tick();
    assert.deepEqual(p.reads, [], why);
  }
  assert.equal(page({ drawn }).reads.length, 2);
  assert.equal(page({ drawn, search: "?season=2026%2F2027&focus=europe&day=2026-12-26" }).reads.length, 2);
  assert.equal(page({ search: "?id=m_live01&view=lineups" }).reads.length, 2, "a page whose HTML knows its address");
});

test("S4 only the score of a match under way", async () => {
  for (const [name, over, shown] of [
    ["half-time, however old", { status: "half_time", freshAt: new Date(NOW - 20 * MIN).toISOString() }, true],
    ["extra time", { minute: 101, period: "extra_time" }, true],
    ["0–0", { score: { home: 0, away: 0 } }, true],
    ["finished", { status: "finished", provisional: true }, false],
    ["the base has it", { families: { score: "core" } }, false],
    ["postponed", { status: "abandoned", statusReason: "postponed", score: { home: null, away: null } }, false],
    ["not started", { status: "scheduled", score: { home: null, away: null } }, false],
    ["no score", { score: null }, false],
    ["suspended", { suspended: true }, false],
    ["shoot-out", { minute: 120, period: "penalties", penalties: { home: 3, away: 2 } }, false],
    ["feed paused", { freshAt: new Date(NOW - 4 * MIN).toISOString() }, false],
  ]) {
    const p = page({ answer: { state: over } });
    await tick();
    assert.equal(p.shown().length, shown ? 4 : 0, name);
  }
});

test("S5 no score and no error without both answers", async () => {
  for (const answer of [{ config: { enabled: false } }, { config: 503 }, { config: "cut" }, { config: "hang" }, { scores: 404 }, { scores: 503 }, { scores: "cut" }, { scores: "hang" }, { scores: {} }]) {
    const p = page({ answer });
    await tick();
    assert.deepEqual(p.shown(), [], JSON.stringify(answer));
    p.later.get(15_000)(); // the reads that never answer are given up, as null
    const [config, scores] = await Promise.all([p.window.__vegaLiveFirst.config, p.window.__vegaLiveFirst.scores]);
    assert.ok(config === null || scores === null || config.enabled === false || !scores.matches);
  }
});

test("S6 without the page's code the score goes away after a minute", async () => {
  const p = page();
  await tick();
  assert.equal(p.shown().length, 4);
  p.later.get(60_000)();
  assert.deepEqual(p.shown(), []);
});

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
async function client(first, fn) {
  const before = globalThis.window;
  globalThis.window = { __vegaLiveFirst: { origin: "", ...first } };
  live.forgetLiveConfig(); live.clearLiveScoresCache();
  const reads = [];
  const fetcher = async (url) => { reads.push(url); return { ok: true, status: 200, json: async () => (url.endsWith("config") ? ON : { matches: { m_live01: state({ revision: 9 }) } }) }; };
  try { await fn({ reads, fetcher }); } finally { live.forgetLiveConfig(); live.clearLiveScoresCache(); globalThis.window = before; }
}

test("C1 the page starts from both answers", async () => {
  const scores = { matches: { m_live01: state() } }, at = 1_000_000;
  await client({ at, config: Promise.resolve(ON), scores: Promise.resolve(scores) }, async ({ reads, fetcher }) => {
    const config = await live.loadLiveConfig({ fetcher, now: at + 500 });
    assert.equal(live.liveConfigured(config), true);
    assert.equal(live.peekLiveScore("m_live01", { now: at + 5_000 }).revision, 5);
    assert.equal(live.peekLiveMatch("m_live01", { now: at + 5_000 })._scoreOnlySeed, true);
    assert.equal(await live.readLiveScores({ config, fetcher, now: at + 1_500 }), scores);
    assert.deepEqual(reads, []);
    // As old as when it was asked, not as when it was taken: read again.
    assert.equal((await live.readLiveScores({ config, fetcher, now: at + 4_000 })).matches.m_live01.revision, 9);
    assert.deepEqual(reads, ["/live/scores"]);
  });
});

test("C2 an answer still on its way is waited for", async () => {
  let arrive;
  const scores = new Promise((resolve) => { arrive = resolve; });
  await client({ at: 0, config: Promise.resolve(ON), scores }, async ({ reads, fetcher }) => {
    const config = await live.loadLiveConfig({ fetcher });
    const asked = Promise.all([live.readLiveScores({ config, fetcher }), live.readLiveScores({ config, fetcher })]);
    assert.ok(live.pendingLiveScores(""));
    arrive({ matches: { m_live01: state() } });
    assert.deepEqual((await asked).map((body) => body.matches.m_live01.revision), [5, 5]);
    await settle();
    assert.equal(live.pendingLiveScores(""), null);
    assert.deepEqual(reads, []);
  });
});

test("C3 what the script could not read, the page reads; another origin's answers are left", async () => {
  await client({ at: 0, config: Promise.resolve(null), scores: Promise.resolve(null) }, async ({ reads, fetcher }) => {
    const config = await live.loadLiveConfig({ fetcher });
    assert.equal(live.liveConfigured(config), true);
    assert.equal((await live.readLiveScores({ config, fetcher })).matches.m_live01.revision, 9);
    assert.deepEqual(reads, ["/live/config", "/live/scores"]);
  });
  await client({ origin: "https://other", at: 0, config: Promise.resolve(ON), scores: Promise.resolve({ matches: {} }) }, async ({ reads, fetcher }) => {
    await live.loadLiveConfig({ fetcher });
    assert.deepEqual(reads, ["/live/config"]);
  });
});

test("H1 the home's strip: places on the matches in play, the script after them, the anchor's right after the strip", async () => {
  const LiveFirst = await compile("components/LiveFirst.jsx", { "../services/live-first.js": { liveFirstScript } });
  const Link = ({ prefetch, ...props }) => React.createElement("a", props);
  const team = (name) => ({ id: "t_" + name, name, image_url: null });
  const one = (id, tick) => ({ id, tick, time: NOW - 40 * MIN, fixture: { id, status: tick === "live" ? "in_play" : "not_started", home_team: team(id + "h"), away_team: team(id + "a"), league: { id: "l", name: "League" } } });
  const { HomeTicker } = await compile("components/HomeMatchday.jsx", {
    "next/link": { __esModule: true, default: Link },
    "./Icon.jsx": { __esModule: true, default: () => null }, "./PhoneFold.jsx": {}, "./UI.jsx": { Media: () => null }, "./NationalFlag.jsx": {}, "../services/national-flags.js": {}, "./Hint.jsx": {},
    "./LiveFirst.jsx": LiveFirst,
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: () => "/", manifest: {} }) }, "../hooks/useCrestColours.js": {},
    "../hooks/useLiveMatch.js": { __esModule: true, default: () => null },
    "../services/match-live.js": { liveTickState: () => ({ tone: "live", showDot: true, clock: "En direct", scores: null }) },
    "../services/forecasts.js": { liveForecast: () => null }, "../services/resources.js": {}, "../services/format.js": {}, "../services/grades.js": {}, "../services/match-shots.js": {},
    "../services/home-insights.js": { scoreboardTicker: () => ({ days: [{ day: "2026-12-26", matches: [one("m_live01", "live"), one("m_later1", "upcoming")] }], anchor: "m_live01", ahead: true }), leagueOf: () => "l", shortCompetition: () => "L", weekPeriodLabel: () => "", tickForecast: () => null },
    "./HomeCommon.jsx": { shortDay: () => "sam.", clubLabel: (name) => name, matchHref: () => "/m", fixtureHref: () => "/f" },
  });
  const html = renderToStaticMarkup(React.createElement(HomeTicker, { results: [], competitions: new Map(), now: NOW }));
  assert.deepEqual([...html.matchAll(/<b hidden="" data-live-first="(\w+)" data-live-side="(\w+)"><\/b>/g)].map((m) => m.slice(1)), [["m_live01", "home"], ["m_live01", "away"]]);
  assert.match(html, /<\/nav><div hidden=""><script>\(function\(n,a\)/, "the anchor script finds the strip right before it");
  assert.ok(html.indexOf("__vegaLiveFirst") > html.lastIndexOf("data-live-first=\""));
  // In the browser React draws the same element without the script: it would never run.
  const before = globalThis.window;
  globalThis.window = {};
  try { assert.doesNotMatch(renderToStaticMarkup(React.createElement(LiveFirst.LiveFirstScript, { kickoffs: [NOW] })), /script/); } finally { globalThis.window = before; }
});

/** The match page's header as the server draws it at `now`, before any live read. The page's other parts are left out. */
async function matchHeader(match, now) {
  const file = "components/MatchDetail.jsx", source = await fs.readFile(path.join(root, "dashboard/frontend/src", file), "utf8");
  const only = (value) => new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : () => value) }), stubs = {};
  for (const [, name] of source.matchAll(/from "(\.\.?\/[^"]+)"/g))
    if (!name.includes("i18n/")) stubs[name] = name.includes("/hooks/") ? only({}) : name.endsWith(".jsx") ? only(null) : await src(path.join("components", name));
  const { default: MatchDetail } = await compile(file, {
    ...stubs,
    "next/link": { __esModule: true, default: ({ prefetch, ...props }) => React.createElement("a", props) },
    "next/navigation": { useSearchParams: () => new URLSearchParams("id=" + match.id) },
    "./LiveFirst.jsx": await compile("components/LiveFirst.jsx", { "../services/live-first.js": { liveFirstScript } }),
    "../hooks/FootballContext.jsx": { useFootball: () => ({ href: () => "/", data: { appearances: [] }, allCompetitions: [], manifest: {}, client: {}, season: match.season }) },
    "../hooks/useLiveMatch.js": { useLiveMatchState: (id, open) => ({ data: null, settling: open }) },
    "../hooks/useStaticRender.js": { useStaticQuery: (query) => query, useStaticTime: () => now },
    "../services/forecasts.js": { useMatchWinProbability: () => null },
    "../services/match-preview.js": { ...stubs["../services/match-preview.js"], useCompetitionTable: () => ({}) },
    "../services/match-reserve.js": { ...stubs["../services/match-reserve.js"], useHoldWindow: () => false },
    "../services/match-grades.js": { ...stubs["../services/match-grades.js"], useMatchGrades: () => null },
    "../services/resources.js": { ...stubs["../services/resources.js"], useResource: () => ({ data: null }), useResourceState: () => ({ data: null }) },
  });
  const html = renderToStaticMarkup(React.createElement(MatchDetail, { match }));
  return html.slice(html.indexOf('class="scoreboard-center"'), html.indexOf("scoreboard-away"));
}

test("M1 the match page has its places from the kick-off, also while the base says « not started »", async () => {
  const side = (id) => ({ id, name: id, score: null }), sides = (html) => [...html.matchAll(/data-live-first="(\w+)"(?: data-live-side="(\w+)")?/g)].map((m) => m[2] || m[1]);
  const match = { id: "m_live01", season: "2026/2027", leagueId: "l_live01", date: "2026-12-26", timeUtc: new Date(NOW - 40 * MIN).toISOString(), home: side("t_home01"), away: side("t_away01"), shots: [], stats: [] };
  for (const status of ["not_started", "in_play"]) {
    const html = await matchHeader({ ...match, status }, NOW);
    assert.deepEqual(sides(html), ["m_live01", "home", "m_live01", "away"], status);
    assert.match(html, /__vegaLiveFirst/, status);
    assert.match(html, status === "in_play" ? /scoreboard-upcoming">—</ : /scoreboard-upcoming">\d\d:\d\d</, "what shows until the score comes");
  }
  const before = await matchHeader({ ...match, status: "not_started" }, NOW - 41 * MIN);
  assert.match(before, /scoreboard-upcoming">\d\d:\d\d</);
  assert.doesNotMatch(before, /live-first|__vegaLiveFirst/);
  const over = await matchHeader({ ...match, status: "finished", home: { ...match.home, score: 2 }, away: { ...match.away, score: 0 } }, NOW + 120 * MIN);
  assert.doesNotMatch(over, /live-first|__vegaLiveFirst/);
});
