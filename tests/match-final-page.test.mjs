// The end of a match on its open page (docs/audits/2026-12-26/FAILURE_MODES_FINAL_WHISTLE.md; the numbers in the names):
// the real MatchDetail, its state and its reads, on a clock the test holds. What it draws below itself is not drawn: the
// test reads what each block is given. The feed and the base say what the test makes them say.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { compile, React, renderToStaticMarkup, root, src } from "./support/render-component.mjs";
import { openPage } from "./support/drive-component.mjs";

const h = React.createElement;
const KICKOFF = Date.parse("2026-12-26T19:00:00Z"), MINUTE = 60_000;
const ID = "m_aaaaaa";

const component = (name) => ({ [name]: () => null })[name];
const parts = (file) =>
  new Proxy({ __esModule: true, default: component(path.basename(file, ".jsx")) }, {
    get: (own, name) => (typeof name !== "string" ? undefined : (own[name] ??= component(name))),
    has: () => true,
  });
/** Every import of a component: its real module, but for the other components, which are only names. */
async function given(file, own) {
  const source = await fs.readFile(path.join(root, "dashboard/frontend/src", file), "utf8");
  const stubs = {};
  for (const [, name] of source.matchAll(/^(?:import|\}) .*?from "([^"]+)";$/gm)) {
    if (name in own || name === "react" || name.endsWith(".css") || /\/i18n\/|useStaticRender|brand-config/.test(name)) continue;
    stubs[name] = name.endsWith(".jsx") ? parts(name) : await src(path.join(path.dirname(file), name));
  }
  return { ...stubs, ...own };
}

const STATS = [{ teamId: "t_h", totalShots: 9, possessionPct: 60 }, { teamId: "t_a", totalShots: 4, possessionPct: 40 }];
const GOAL = { seq: 1, type: "goal", teamId: "t_h", minute: 12, playerName: "Un Joueur" };
const feedOf = (status, families, more) => ({
  match: ID, revision: 1, status, minute: 90, period: "second_half", score: { home: 2, away: 1 }, events: [GOAL], stats: STATS,
  families: Object.fromEntries(["score", "events", "stats"].map((f) => [f, families.includes(f) ? "core" : "live"])), ...more,
});
const baseOf = (status, more) => ({
  id: ID, status, timeUtc: "2026-12-26T19:00:00Z", season: "2026/2027", leagueId: "l_1", summaryVersion: 1, stats: [],
  home: { id: "t_h", name: "Un", score: status === "in_play" ? null : 2 },
  away: { id: "t_a", name: "Deux", score: status === "in_play" ? null : 1 }, ...more,
});
const FULL = { stats: [{ key: "totalShots", home: 9, away: 4 }] };

/** The key of the match's page, from the real route. */
const routed = async (page) => {
  const { default: MatchesPage } = await compile("views/MatchesPage.jsx", await given("views/MatchesPage.jsx", {
    "next/navigation": { useSearchParams: () => new URLSearchParams({ id: ID }) },
    "../hooks/FootballContext.jsx": { useFootball: () => ({ manifest: {}, client: {}, data: {}, filters: {}, allCompetitions: [] }) },
    "../services/resources.js": { useResource: () => ({ value: null }), primeResource: async () => {}, json: async () => {} },
    "../hooks/usePreselect.js": { __esModule: true, default: () => {} },
  }));
  const route = (await page.mount(MatchesPage)).find((e) => e.type?.name === "RemoteDetail");
  const { props } = (await page.mount(route.type, route.props)).find((e) => typeof e.props.children === "function");
  return (match) => props.children(match).key;
};

async function open(t, { minutes = 113, feed = null, base = baseOf("in_play"), shown = base } = {}) {
  const page = openPage(t);
  const pageKey = await routed(page);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: KICKOFF + minutes * MINUTE });
  const say = { feed, base, events: false, fails: false, listening: null, reads: [], forgotten: 0, published: [], reread: [] };
  let publish = null, wake = null, drawn = null, mounts = 0;
  const { matchResourceKey } = await src("services/match-resources.js");
  const { default: MatchDetail } = await compile("components/MatchDetail.jsx", await given("components/MatchDetail.jsx", {
    "next/link": component("Link"),
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "../hooks/FootballContext.jsx": {
      useFootball: () => football,
    },
    "../hooks/useLiveMatch.js": {
      useLiveMatchState: (id, enabled) => {
        say.listening = enabled;
        return { data: enabled ? say.feed : null, settling: false };
      },
    },
    "../hooks/useFinalRead.js": await compile("hooks/useFinalRead.js", {}),
    "../hooks/useLeagueSeason.js": { __esModule: true, default: () => ({ loading: true }) },
    "../hooks/useCrestColours.js": { __esModule: true, default: () => ({}) },
    "../services/resources.js": {
      useResource: () => ({}), useResourceState: () => ({}),
      updateResource: (key, value) => (say.published.push(value), publish(value)),
      rereadResources: (test) => say.reread.push([`match:statistics:["${ID}"]`, "match-grades:m_bbbbbb", summaryKey].map(test)),
      json: async (url) => {
        if (url === `/api/matches/${ID}/events`) {
          if (!say.events) throw Object.assign(new Error("HTTP 404"), { status: 404 });
          return { data: { events: [] } };
        }
        assert.equal(url, `/api/matches/${ID}/summary`);
        say.reads.push(Math.round((Date.now() - opened) / 1000));
        if (say.fails) throw new Error("cut");
        return { data: { state: say.base.summaryState || "ready", match: say.base } };
      },
    },
    "../services/match-preview.js": { useCompetitionTable: () => null, tableRow: () => null, place: String, countdown: () => null },
    "../services/match-reserve.js": { holdsOverviewRest: () => false, useHoldWindow: () => false, winProbabilityKey: () => "" },
    "../services/match-grades.js": { useMatchGrades: () => new Map(), leadingPlayers: () => [], playerOf: () => null },
    "../services/forecasts.js": { useMatchWinProbability: () => null },
    "./MatchSummary.jsx": { __esModule: true, default: component("MatchSummary"), SummaryBanner: component("SummaryBanner"), useSummaryReview: (match, on) => (on ? {} : null) },
  }));
  const football = {
    data: { appearances: [] }, allCompetitions: [], season: "2026/2027", statusKnown: true, href: (to) => to,
    client: { payloads: new Map(), manifest: {}, forgetAbsent: () => say.forgotten++ },
  };
  const opened = Date.now(), summaryKey = matchResourceKey(football.client, "summary", ID);
  const Shown = ({ match }) => {
    React.useState(() => (mounts += 1));
    drawn = MatchDetail({ match });
    return null;
  };
  const Page = () => {
    const [match, set] = React.useState(shown);
    [, wake] = React.useState(0);
    publish = set;
    return h(Shown, { key: pageKey(match), match, at: wake });
  };
  await page.place()(h(Page));
  const all = (test) => {
    const found = [];
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!React.isValidElement(node)) return;
      if (test(node)) found.push(node);
      walk(node.props.children);
    };
    walk(drawn);
    return found;
  };
  const text = (className) => {
    const [node] = all((e) => String(e.props.className || "").startsWith(className));
    return node ? renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : null;
  };
  /** Time goes by, a second at a time. */
  const wait = async (seconds) => {
    for (let i = 0; i < seconds; i += 1)
      await React.act(async () => {
        t.mock.timers.tick(1000);
        for (let k = 0; k < 6; k += 1) await null;
      });
  };
  return {
    say, wait, window: page.window,
    tell: async ({ cached, ...change }) => {
      Object.assign(say, change);
      await React.act(async () => (cached && publish(cached), wake((n) => n + 1)));
      await wait(1);
    },
    note: () => text("scoreboard-shootout"),
    mounts: () => mounts,
    /** What a visitor sees: the view, the score, the state in words, and the feed's blocks. */
    seen: () => ({
      view: all((e) => e.type?.name === "MatchViewTabs")[0].props.view,
      final: Boolean(all((e) => e.type?.default?.name === "MatchNav" || e.type?.name === "MatchNav")[0].props.renderBanner),
      status: text("match-status")?.split(" · ")[0] ?? null,
      score: text("scoreboard-score"),
      goals: all((e) => e.type?.name === "LiveTimeline")[0]?.props.events.length ?? 0,
      stats: all((e) => e.type?.name === "MatchKpis" || (e.props.className === "match-kpis" && e.props["data-live"] === "")).length,
      listening: say.listening,
    }),
  };
}
const LIVE = { view: "live", final: false, status: "Terminé", score: "2 – 1", goals: 1, listening: true };
const isLive = (page, more) => {
  const { stats, ...seen } = page.seen();
  assert.deepEqual(seen, { ...LIVE, ...more });
};
const isFinal = (page) => {
  const seen = page.seen();
  assert.deepEqual([seen.view, seen.final, seen.listening], ["overview", true, false]);
};

/** The seconds between the reads. */
const gaps = (reads) => reads.map((s, i) => s - (reads[i - 1] ?? s)).slice(1);

test("FW1 the score first: the live blocks stay, then the final page comes by itself", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []) });
  await page.tell({ feed: feedOf("finished", []) });
  isLive(page, { status: "Résultat provisoire" });
  await page.tell({ feed: feedOf("finished", ["score"]), base: baseOf("finished") });
  isLive(page);
  await page.wait(180);
  isLive(page);
  assert.deepEqual(gaps(page.say.reads), [16, 5, 27, 60, 60]);
  // The statistics are the last to come: the feed says so, and the summary has them.
  await page.tell({ feed: feedOf("finished", ["score", "events"]) });
  isLive(page);
  await page.tell({ feed: feedOf("finished", ["score", "events", "stats"]), base: baseOf("finished", FULL) });
  isFinal(page);
  assert.ok(page.say.forgotten, "FW11 the 404s kept for the visit are asked again");
  const reread = [true, false, false];
  await page.wait(1);
  assert.deepEqual(page.say.reread, [reread], "FW15 this match's reads, but its summary, just read");
  assert.equal(page.mounts(), 1, "FW15 the page is not drawn afresh: a dialog open, a field being typed in stay");
  const { length } = page.say.reads;
  await page.wait(3600);
  assert.equal(page.say.reads.length, length, "nothing more is read");
  assert.deepEqual(page.say.reread, [reread, reread], "FW15 once more, when the edge has forgotten its 404s");
});

test("FW1 the feed never says that the details are in: the summary read every minute finds them", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score", "events"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(60);
  isLive(page);
  await page.tell({ base: baseOf("finished", FULL) });
  isLive(page);
  await page.wait(60);
  isFinal(page);
});

test("FW2 the statistics first: the final page waits for the events", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score", "stats"]), base: baseOf("finished", FULL), shown: baseOf("in_play") });
  await page.wait(30);
  isLive(page);
  await page.tell({ feed: feedOf("finished", ["score", "events", "stats"]) });
  isFinal(page);
});

test("FW2 the feed is never told that the events are in: the base, asked for them, says so", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished", FULL), shown: baseOf("in_play") });
  await page.wait(30);
  isLive(page);
  page.say.events = true;
  await page.wait(20);
  isFinal(page);
});

test("FW2 the events never come: the final page all the same, with the statistics", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score", "stats"]), base: baseOf("finished", FULL), shown: baseOf("in_play") });
  await page.wait(800);
  isLive(page);
  await page.wait(120);
  isFinal(page);
  assert.equal(page.say.reads.length, 18);
});

test("FW3 the base has all at once: the final page at the first read", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []) });
  await page.tell({ feed: feedOf("finished", ["score", "events", "stats"]), base: baseOf("finished", FULL) });
  isFinal(page);
  assert.equal(page.say.reads.length, 1);
});

test("FW4 a league that never has the statistics: eighteen reads, then the final page, and nothing more", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(870);
  isLive(page);
  await page.wait(30);
  isFinal(page);
  assert.deepEqual([page.say.reads.length, page.say.reads.at(-1) - page.say.reads[0]], [18, 888]);
  await page.wait(3 * 3600);
  assert.equal(page.say.reads.length, 18);
  isFinal(page);
});

test("FW5 a feed that had nothing: the final page at once, and the same limit", async (t) => {
  const nothing = { events: [], stats: [] };
  const page = await open(t, { feed: feedOf("in_play", [], nothing) });
  await page.tell({ feed: feedOf("finished", ["score"], nothing), base: baseOf("finished") });
  assert.deepEqual([page.seen().view, page.seen().final], ["overview", true]);
  await page.tell({ base: baseOf("finished", FULL) });
  await page.wait(16);
  isFinal(page);
});

test("FW6 the page opened between the score and the statistics", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished") });
  isLive(page);
  await page.wait(15);
  assert.deepEqual(page.say.reads, [], "its summary has just been read");
  await page.wait(50);
  assert.deepEqual(page.say.reads, [16, 32, 37, 64]);
  await page.tell({ base: baseOf("finished", FULL), feed: feedOf("finished", ["score", "events", "stats"]) });
  isFinal(page);
});

test("FW6 the page opened with an older summary, kept by the site's server: read again at once when the feed knows better", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score", "events", "stats"]), base: baseOf("finished", FULL), shown: baseOf("finished") });
  isLive(page);
  await page.wait(1);
  isFinal(page);
  assert.equal(page.say.reads.length, 1);
});

test("FW5 FW6 opened after the whistle, no feed and no statistics: the final page, and eighteen reads at most", async (t) => {
  const page = await open(t, { feed: null, base: baseOf("finished") });
  assert.deepEqual([page.seen().view, page.seen().final], ["overview", true]);
  await page.wait(3600);
  isFinal(page);
  assert.equal(page.say.reads.length, 18);
});

test("FW7 a late feed that still says « in play » never replaces the base's result", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", [], { minute: 88, score: { home: 1, away: 1 } }), base: baseOf("finished") });
  assert.deepEqual([page.seen().view, page.seen().final], ["overview", true]);
  await page.tell({ feed: feedOf("finished", [], { score: { home: 1, away: 1 } }) });
  isLive(page, { score: "2 – 1" });
});

test("FW15 opened when the match is over and whole: nothing is asked twice", async (t) => {
  const page = await open(t, { feed: null, base: baseOf("finished", FULL) });
  await page.wait(200);
  assert.deepEqual([page.say.reread, page.say.forgotten, page.say.reads], [[], 0, []]);
});

test("FW14 the base corrects its score after the feed was told of it: the base's, at the next read", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(2);
  isLive(page);
  const corrected = baseOf("finished", { home: { id: "t_h", name: "Un", score: 3 } });
  await page.tell({ base: corrected });
  await page.wait(60);
  isLive(page, { score: "3 – 1" });
  // Told of it at last, the feed changes nothing on screen; told of another score, it has the base asked at once.
  const { length } = page.say.reads;
  await page.tell({ feed: feedOf("finished", ["score"], { score: { home: 3, away: 2 } }) });
  assert.equal(page.say.reads.length, length + 1);
});

test("FW14 a page opened after the correction, before the feed is told of it", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished", { home: { id: "t_h", name: "Un", score: 3 } }) });
  isLive(page, { score: "3 – 1" });
});

test("FW16 a match over in the base, then in play again: live again, and its new result is the one shown", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []) });
  await page.tell({ feed: feedOf("finished", ["score"], { revision: 2 }), base: baseOf("finished") });
  isLive(page);
  await page.tell({ feed: feedOf("in_play", [], { revision: 3, period: "extra_first", minute: 95 }), base: baseOf("in_play") });
  isLive(page, { status: "En direct" });
  const { length } = page.say.reads;
  await page.wait(1200);
  isLive(page, { status: "En direct" });
  assert.equal(page.say.reads.length, length, "no read of the base while the match is played");
  const score = { home: 3, away: 1 }, won = { home: { id: "t_h", name: "Un", score: 3 } };
  await page.tell({ feed: feedOf("finished", [], { revision: 4, score }) });
  isLive(page, { status: "Résultat provisoire", score: "3 – 1" });
  await page.tell({ feed: feedOf("finished", ["score"], { revision: 5, score }), base: baseOf("finished", won) });
  isLive(page, { score: "3 – 1" });
  await page.tell({ feed: feedOf("finished", ["score", "events", "stats"], { revision: 6, score }), base: baseOf("finished", { ...won, ...FULL }) });
  isFinal(page);
});

test("FW16 in play again for the feed alone: the base, read again, still has the result, and it stays", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(1);
  await page.tell({ feed: feedOf("in_play", [], { revision: 2 }) });
  isLive(page, { status: "En direct" });
  await page.tell({ cached: baseOf("finished") });
  assert.equal(page.seen().final, true);
  await page.wait(1200);
  assert.deepEqual([page.seen().final, page.seen().listening], [true, false]);
});

test("FW8 an abandoned match that the base is slow to have: the same reads, no block of the feed kept", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []), minutes: 60 });
  await page.tell({ feed: feedOf("abandoned", ["score"]) });
  assert.notEqual(page.seen().view, "live");
  await page.wait(100);
  assert.deepEqual(gaps(page.say.reads), [16, 5, 27]);
  await page.tell({ base: baseOf("abandoned") });
  await page.wait(60);
  assert.deepEqual([page.seen().status, page.seen().listening], ["Interrompu", false]);
  const { length } = page.say.reads;
  await page.wait(3600);
  assert.equal(page.say.reads.length, length);
});

test("FW8 a match that the feed calls abandoned and the base never closes: eighteen reads at most", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []), minutes: 60 });
  await page.tell({ feed: feedOf("abandoned", ["score"]) });
  await page.wait(3 * 3600);
  assert.equal(page.say.reads.length, 18);
});

test("FW8 an abandoned match that the base has: as before, at the first read", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []), minutes: 60 });
  await page.tell({ feed: feedOf("abandoned", ["score"]), base: baseOf("abandoned") });
  assert.deepEqual([page.say.reads.length, page.seen().status, page.seen().listening], [1, "Interrompu", false]);
});

test("FW9 the tab hidden at the whistle: no read, one when it is seen again", async (t) => {
  const page = await open(t, { feed: feedOf("in_play", []) });
  document.visibilityState = "hidden";
  await page.tell({ feed: feedOf("finished", ["score"]), base: baseOf("finished") });
  await page.wait(600);
  assert.deepEqual(page.say.reads, []);
  document.visibilityState = "visible";
  await React.act(async () => document.emit("visibilitychange"));
  await page.wait(1);
  assert.equal(page.say.reads.length, 1);
  isLive(page);
  await page.tell({ base: baseOf("finished", FULL), feed: feedOf("finished", ["score", "events", "stats"]) });
  isFinal(page);
});

test("FW10 the connection cut at the whistle: no read while offline, one when it is back; a failed read ends nothing", async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const online = (onLine) => Object.defineProperty(globalThis, "navigator", { value: { onLine }, configurable: true });
  t.after(() => (before ? Object.defineProperty(globalThis, "navigator", before) : delete globalThis.navigator));
  online(false);
  const page = await open(t, { feed: feedOf("finished", ["score"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(1200);
  assert.deepEqual(page.say.reads, []);
  isLive(page);
  online(true);
  page.say.fails = true;
  await React.act(async () => page.window.emit("online"));
  await page.wait(20);
  assert.equal(page.say.reads.length, 2);
  isLive(page);
  await page.tell({ fails: false, base: baseOf("finished", FULL), feed: feedOf("finished", ["score", "events", "stats"]) });
  isFinal(page);
});

test("FW12 four and a half hours after the kick-off, the final page whatever the base has", async (t) => {
  const page = await open(t, { minutes: 268, feed: feedOf("finished", ["score"]), base: baseOf("finished"), shown: baseOf("in_play") });
  await page.wait(60);
  isLive(page);
  await page.wait(120);
  isFinal(page);
  const { length } = page.say.reads;
  await page.wait(3600);
  assert.equal(page.say.reads.length, length);
});

test("FW13 an API that keeps the summary of the match in play for minutes: the live blocks until the reads outlast it", async (t) => {
  const page = await open(t, { feed: feedOf("finished", ["score", "events", "stats"]), base: baseOf("in_play") });
  await page.wait(170);
  isLive(page);
  await page.tell({ base: baseOf("finished", FULL) });
  await page.wait(60);
  isFinal(page);
});

test("extra time, then a shoot-out: the score of the shoot-out stays with the live blocks", async (t) => {
  const shootout = { period: "penalties", minute: 120, score: { home: 2, away: 1 }, penalties: { home: 4, away: 3 } };
  const page = await open(t, { minutes: 170, feed: feedOf("in_play", [], shootout) });
  await page.tell({ feed: feedOf("finished", ["score"], shootout), base: baseOf("finished") });
  isLive(page);
  assert.match(page.note(), /4\D+3/);
  await page.tell({ base: baseOf("finished", FULL), feed: feedOf("finished", ["score", "events", "stats"], shootout) });
  isFinal(page);
});
