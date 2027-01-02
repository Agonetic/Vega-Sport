// The pages that moved while they loaded hold the place of what is still on its way (layout shift measured on a slow phone,
// 26 December 2026; good is under 0.1). What moved, and what each test keeps:
//  P1 The footer came into view under a short wait, then left (/archives 0.39, the player's tabs 0.6 to 1.1).
//  P2 The players' page drew a sentence above its table, or above the profile, for the half second it said it was reading.
//  P3 The nation's pill came last into the player's header, and made its row one line taller (0.21).
//  P4 The scene beside the sign-in form pushed the form down by 182 px (0.25).
//  P5 The card of a locked tab moved up when its sentences arrived.
//  P6 The coming match's channels were drawn as bare links, taken away, and drawn again (0.10 with the strip under them).
//  P7 The waits of the line-ups and of a player's advanced figures were a few lines tall, with a card under them (0.34, 0.24).
// What a test cannot see without a browser, the size of a place, was measured: the pull request gives the figures.
import { installGlobals } from "./support/globals.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { matchDetailStubs } from "./support/match-detail-stubs.mjs";
import { compile, React, renderToStaticMarkup, root, src } from "./support/render-component.mjs";
import { prepareEntityBootstrap } from "../dashboard/frontend/src/server/entity-bootstrap.js";

const h = React.createElement;
globalThis.React = React; // Some components leave it to the build.
const read = (file) => fs.readFile(path.join(root, "dashboard/frontend/src", file), "utf8");
/** The rule of `selector` in `css`, on one line. */
const rule = (css, selector) => css.replace(/\s+/g, " ").match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{[^}]*\\}"))?.[0];
/** A module of which only `own` matters: its other parts give `rest`. */
const partly = (own = {}, rest = null) => new Proxy(own, { get: (known, name) => (name in known ? known[name] : name === "__esModule" ? true : () => rest) });
/** A component with the parts a test looks at; its other parts draw nothing. */
const page = (file, parts = {}) =>
  compile(file, new Proxy(parts, { has: (own, name) => name in own || (name !== "react" && !name.startsWith("../i18n/")), get: (own, name) => own[name] ?? partly() }));

test("P1 the footer waits below the screen while a block of the page loads, and only then", async () => {
  assert.match(rule(await read("skeletons.css"), ".workspace:has([data-page-loading], .skeleton-block, .skeleton-table)") || "", /min-height: 100vh/);
  // The marks are those the site's waits carry.
  const { Skeleton, AsyncState } = await page("components/UI.jsx");
  assert.match(renderToStaticMarkup(h(Skeleton, { kind: "table" })), /skeleton-table/);
  assert.match(renderToStaticMarkup(h(Skeleton, { kind: "block" })), /skeleton-block/);
  assert.match(renderToStaticMarkup(h(AsyncState, { resource: { status: "loading", loading: true } }, "x")), /data-page-loading/);
});

test("P2 the players' page says it is reading without drawing it", async () => {
  const workspace = await read("components/PlayerWorkspace.jsx"), players = await read("views/PlayersPage.jsx");
  assert.match(workspace, /resource\?\.refreshing && \(\s*<p className="sr-only" role="status">/);
  assert.match(players, /cohort\.loading && \([^]{0,200}?<p className="sr-only" role="status">\s*\{t\("players\.loadingComparisons"\)\}/);
  assert.doesNotMatch(players, /<Skeleton label=\{t\("players\.loadingComparisons"\)/);
});

test("P3 the player's page knows from its HTML whether a nation's pill is to come", async () => {
  const PLAYER = "p_v0000123", club = { id: "t_0tnX1I", name: "Paris SG" };
  const manifest = {
    storage: "aws-relational", publicationVersion: "75", generation: "75", defaultSeason: "2026/2027",
    capabilities: { compactReads: { player: true, club: true, match: true }, versionedReads: { player: true, club: true } },
    competitions: [{ id: "l_3FJFUl", name: "Ligue 1", country: "France" }], clubCountries: {},
    seasons: [{ id: "2026/2027", chunks: [{ leagueId: "l_3FJFUl", sourceDigest: "sha256-a", meta: { matchCount: 306, startDate: "2026-08-15", endDate: "2027-05-25" } }] }],
  };
  const match = { id: "m_111111", season: "2026/2027", date: "2026-10-12", status: "finished", leagueId: "l_3FJFUl", league: "Ligue 1", home: { ...club, score: 2 }, away: { id: "t_222222", name: "Lyon", score: 0 } };
  const row = { id: `m_111111:${PLAYER}`, playerId: PLAYER, name: "A", matchId: match.id, teamId: club.id, team: club.name, leagueId: "l_3FJFUl", league: "Ligue 1", minutes: 90, grade: 80, gradeZ: 2 };
  const asked = [];
  const ready = async (routes) => {
    asked.length = 0;
    const answers = async (url) => {
      asked.push(url);
      if (url.startsWith("/api/dashboard/manifest")) return manifest;
      if (url.startsWith("/api/scouting/routes?")) return routes();
      if (url.startsWith("/api/read/player?"))
        return { meta: { generation: "75", actor: { kind: "player", id: PLAYER }, complete: true }, data: { competitions: [], teams: [club], matches: [match], fixtures: [], appearances: [row] } };
      return null;
    };
    return (await prepareEntityBootstrap("player", new URLSearchParams(`id=${PLAYER}`), answers, Date.parse("2026-12-24T12:00:00Z")))?.entityReady;
  };
  const routes = (leagues) => async () => ({ routes: { [PLAYER]: { "2025/2026": leagues } } });
  const international = await ready(routes(["l_3FJFUl", "l_1XLtP0"]));
  assert.equal(international?.id, PLAYER);
  assert.equal(international.nation, true);
  assert.deepEqual(asked.filter((url) => url.startsWith("/api/scouting/routes")), [`/api/scouting/routes?player=${PLAYER}`]);
  assert.equal("nation" in (await ready(routes(["l_3FJFUl", "l_0bfbkO"]))), false);
  // The read is a help, never a condition: refused or unknown, the page is as before.
  for (const lost of [async () => null, async () => { throw Error("503"); }, async () => ({ routes: {} })]) {
    const left = await ready(lost);
    assert.equal(left?.id, PLAYER);
    assert.equal("nation" in left, false);
  }
});

test("P3 the header holds the pill's place until the seasons are read, in their failure too", async () => {
  const state = {};
  const { usePlayerScoutData, default: Rail } = await page("components/PlayerScoutRail.jsx", {
    "../services/scouting-history.js": await src("services/scouting-history.js"),
    "../services/resource-bootstrap.js": { useResourceBootstrap: () => state.page },
    "../services/resources.js": { useResource: () => state.history },
    "../services/player-bio.js": { playerFacts: () => ({ facts: [] }) },
    "../services/player-market-values.js": partly({ marketValueRows: () => [] }),
    "../services/player-availability.js": partly({ injuryRows: () => [], usePlayerInjuries: () => ({}) }),
    "../services/player-team-seasons.js": { playerTeamSeasons: () => [] },
    "../hooks/FootballContext.jsx": { useFootball: () => ({ href: () => "#", manifest: {}, data: {}, filters: {} }) },
    "./PhoneFold.jsx": partly({ usePhoneFold: () => ({ fold: {}, open: true }) }),
    "../hooks/useActorRead.js": { default: () => ({ value: { data: { matches: [] } } }), __esModule: true },
  });
  const awaited = (ready, history) => {
    Object.assign(state, { page: ready && { entityReady: ready }, history });
    let data;
    renderToStaticMarkup(h(() => ((data = usePlayerScoutData({ id: "p_a", profile: { name: "A" } })), null)));
    assert.equal(data.facts.filter((fact) => fact.label === "Sélection").length, Number(data.nationAwaited), "his figure's place");
    return data.nationAwaited;
  };
  const LOADING = { loading: true, value: null, error: null };
  assert.equal(awaited({ id: "p_a", nation: true }, LOADING), true);
  assert.equal(awaited({ id: "p_a", nation: true }, { value: { rows: [] } }), false);
  assert.equal(awaited({ id: "p_a", nation: true }, { value: null, error: "503" }), false);
  assert.equal(awaited({ id: "p_b", nation: true }, LOADING), false, "another player's page");
  assert.equal(awaited({ id: "p_a" }, LOADING), false);
  assert.equal(awaited(null, LOADING), false);
  const chips = (nationAwaited) => renderToStaticMarkup(h(Rail, { identity: { name: "A" }, profile: {}, data: { nationAwaited } }));
  assert.match(chips(true), /<span aria-hidden="true"><span class="skeleton-line" style="width:68px"><\/span><\/span>/);
  assert.doesNotMatch(chips(false), /skeleton-line/);
});

test("P4 the scene's place is held beside the form, and given back when no replay can be read", async () => {
  const held = ".signin-stage:not(:has(.scene, .scene-none))", css = await read("account.css");
  assert.doesNotMatch(css, /min-height: 244px/, "no match is played above the form on a phone (signin-form.test.mjs, F5)");
  assert.match(rule(css, `.signin[data-mode="sign-up"] ${held}`) || "", /min-height: 202px/);
  assert.match(await read("components/signin-scene-styles.js"), /\.scene-grid:empty\{min-height:102px\}/, "the clubs to choose from");
  assert.match(await read("views/SignInPage.jsx"), /<Boundary fallback=\{<i className="scene-none" hidden \/>\}>/, "its code did not load");
  const drawn = async (replays) =>
    renderToStaticMarkup(h((await page("components/SignInScene.jsx", { react: { ...React, useState: (first) => React.useState(first === null ? replays : first) } })).default));
  assert.equal(await drawn(null), "", "still on its way: the place stands");
  assert.match(await drawn([]), /class="scene-none" hidden/);
});

test("P5 a locked tab's card keeps two lines for a sentence that takes two", async () => {
  const card = async (says, text) => {
    const { PlanLock } = await page("components/PlanGate.jsx", {
      "../../../shared/plan-access.js": { PRICES: { plus: { month: 499 }, pro: { month: 999 } }, TRIAL_DAYS: 14 },
      "../hooks/useAccess.js": partly({ useLevel: () => 0 }),
      "../i18n/tools.js": { useTools: () => ({ tl: () => text }) },
      "../services/plan-access.js": partly({ planOf: () => "plus" }),
      "../services/visitor-offer.js": await src("services/visitor-offer.js"),
    });
    return renderToStaticMarkup(h(PlanLock, { feature: "physical", plan: "plus", says, title: "Physique", level: 0 }));
  };
  assert.equal((await card("physical", "")).match(/data-awaited/g)?.length, 2, "the sentence and the trial");
  assert.equal((await card("squad", "")).match(/data-awaited/g)?.length, 1, "a one-line sentence holds nothing more than its line");
  assert.doesNotMatch(await card("physical", "Ses courses et ses sprints."), /data-awaited/);
});

/** The match page's header as the server draws it at `now`. The page's other parts are left out. */
async function matchHeader(match, now) {
  const file = "components/MatchDetail.jsx", stubs = {};
  for (const [, name] of (await read(file)).matchAll(/from "(\.\.?\/[^"]+)"/g))
    if (!name.includes("i18n/")) stubs[name] = name.includes("/hooks/") ? partly({ FINAL_READS: { first: [0] } }, {}) : name.endsWith(".jsx") ? partly() : await src(path.join("components", name));
  const { default: MatchDetail } = await compile(file, {
    ...matchDetailStubs(stubs, match, now),
    // The channels' code is on its way: what a browser shows until it comes.
    "./MatchBroadcast.jsx": { MatchBroadcastStrip: () => h("i", { "data-channels": "" }) },
    "./MatchReserved.jsx": await compile("components/MatchReserved.jsx", {}),
  });
  return renderToStaticMarkup(h(MatchDetail, { match }));
}

test("P6 the channels' row has its place while its code or the live feed is on its way, where one is to come", async () => {
  const NOW = Date.parse("2026-12-26T16:00:00Z"), MIN = 60_000, side = (id) => ({ id, name: id, score: null });
  const match = { id: "m_steady1", season: "2026/2027", leagueId: "l_3FJFUl", date: "2026-12-26", timeUtc: new Date(NOW).toISOString(), status: "in_play", home: side("t_home01"), away: side("t_away01"), shots: [], stats: [] };
  const place = /class="match-broadcast-place" aria-hidden="true"/;
  assert.match(await matchHeader({ ...match, status: "not_started" }, NOW - 60 * MIN), place, "coming, its code on its way");
  assert.match(await matchHeader(match, NOW + 40 * MIN), place, "in play, the live feed on its way");
  assert.doesNotMatch(await matchHeader({ ...match, leagueId: "l_nobody1" }, NOW + 40 * MIN), place, "no channel for this competition");
  assert.doesNotMatch(await matchHeader({ ...match, status: "finished", home: { ...match.home, score: 1 }, away: { ...match.away, score: 0 } }, NOW + 600 * MIN), place);
  // Where the server drew the row, its place has its height, two lines included.
  const { BroadcastPlace } = await compile("components/MatchReserved.jsx", {});
  const restore = installGlobals({ document: { querySelector: (q) => (q === "[data-match-broadcast]" ? { offsetHeight: 74 } : null) } });
  try { assert.match(renderToStaticMarkup(h(BroadcastPlace)), /style="height:74px"/); } finally { restore(); }
  assert.doesNotMatch(renderToStaticMarkup(h(BroadcastPlace)), /style/);
  // The server draws the row itself: its style comes with the page, not with the code of the row.
  assert.match(await read("components/MatchDetail.jsx"), /^import "\.\/MatchBroadcast\.module\.css";$/m);
  // Coming earlier, that file is also read before the site's rule for the icons: the arrow keeps its size by two classes.
  assert.match(rule(await read("components/MatchBroadcast.module.css"), ".countryBtn .chevron") || "", /width: 13px/);
  const css = await read("match-analysis.css");
  assert.match(css, /\.match-broadcast-place \{\s*height: 46px/);
  // On a phone the strip under it takes two rows: its place was one (15 December 2026).
  assert.match(css.replace(/\s+/g, " "), /@media \(max-width: 760px\) \{ (\/\*[^*]*\*\/ )?\.match-kpis\[data-reserved\] > div \{ min-height: 124px/);
});

test("P7 a wait for a block taller than the screen, with another under it, keeps the screen", async () => {
  const lineups = await read("components/MatchLineups.jsx");
  assert.match(lineups, /\{\.\.\.\(before\s*\? null\s*: \{ "data-page-loading": "", className: "skeleton-screen" \}\)\}/, "once the match has started");
  assert.match(lineups, /\{fieldsAwaited && \([^]{0,160}?aria-hidden="true"[^]{0,60}?visibility: "hidden"/);
  assert.match(rule(await read("skeletons.css"), ".skeleton-screen") || "", /min-height: 100vh/);
  // A club's « Informations » is empty until it is seen.
  assert.match(rule(await read("team-pages.css"), ".club-overview-info:empty") || "", /min-height: 100vh/);
});
