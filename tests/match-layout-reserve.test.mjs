// The match page holds the place of the blocks that arrive after its first paint, so that they no longer push
// what is already drawn (layout shift measured at 0.54 to 0.69 on a phone, WORKLOG 15 December 2026): the
// finished match's leaders, the upcoming match's strip and preview, and what a late « minute par minute » card
// would push. A place is held only for a block the page has reason to expect. A wait (the preview, what follows
// the card) ends after 4 s, and the page goes on as before; a held place stays while its reads are out: closed by
// a timer it moved the page once, and the block arriving moved it again (1.14 measured with a 5 s API).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { compile, React, renderToStaticMarkup, root, src } from "./support/render-component.mjs";

const e = React.createElement;
const read = (file) => fs.readFile(path.join(root, "dashboard/frontend/src", file), "utf8");
const reserve = await src("services/match-reserve.js");

const PENDING = { loading: true };
const SETTLED = { loading: false, value: {} };
const FAILED = { loading: false, error: "Données indisponibles (HTTP 503)" };

// The hold's clock as the components read it: `elapsed` ms after the mount, against the limit each one asks for.
// `open` alone: the mount itself (true), or past every limit (false).
const clock = (state) => (key, ms = reserve.HOLD_MS) =>
  (state.elapsed ?? (state.open === false ? Infinity : 0)) < ms;
const PAST_THE_WAIT = reserve.HOLD_MS + 1000;

test("the held reads carry the names their own hooks give them", async () => {
  const forecasts = await read("services/forecasts.js");
  const grades = await read("services/match-grades.js");
  assert.ok(forecasts.includes('`match-forecast:${matchId || "none"}`'));
  assert.ok(forecasts.includes('`match-win-probability:${matchId || "none"}`'));
  assert.ok(grades.includes('`match-grades:${matchId || "none"}`'));
  assert.equal(reserve.forecastKey("m_4dn4R5"), "match-forecast:m_4dn4R5");
  assert.equal(reserve.winProbabilityKey("m_4dn4R5"), "match-win-probability:m_4dn4R5");
  assert.equal(reserve.gradesKey("m_4dn4R5"), "match-grades:m_4dn4R5");
  assert.equal(reserve.forecastKey(undefined), "match-forecast:none");
});

test("a read is pending until it has a value or an error", () => {
  assert.equal(reserve.anyPending(PENDING), true);
  assert.equal(reserve.anyPending(SETTLED, PENDING), true);
  assert.equal(reserve.anyPending(SETTLED, FAILED), false);
  assert.equal(reserve.anyPending(), false);
  assert.equal(reserve.anyPending(null, undefined), false);
});

test("the leaders are expected only when the summary announces the players' statistics", () => {
  assert.equal(reserve.expectsLeaders({ coverage: { playerStats: true } }), true);
  assert.equal(reserve.expectsLeaders({ coverage: { playerStats: false, players: true } }), false);
  assert.equal(reserve.expectsLeaders({ coverage: {} }), false);
  assert.equal(reserve.expectsLeaders({}), false);
  assert.equal(reserve.expectsLeaders(null), false);
});

test("what a late « minute par minute » card would push waits for its probabilities, and only then", () => {
  const held = (over) =>
    reserve.holdsOverviewRest({ matchId: "m_v0752929", hasXg: false, probability: PENDING, open: true, ...over });
  assert.equal(held(), true);
  // The summary's xG already draws the card: nothing is inserted above the rest.
  assert.equal(held({ hasXg: true }), false);
  assert.equal(held({ probability: SETTLED }), false);
  assert.equal(held({ probability: FAILED }), false);
  // Past the hold's time limit the page goes on as it did before.
  assert.equal(held({ open: false }), false);
  // A match the forecasts are never asked for.
  assert.equal(held({ matchId: "a_1998_final" }), false);
});

async function leadersSlot(state) {
  const mod = await compile("components/MatchLeadersSlot.jsx", {
    "./MatchPlayersBoard.jsx": { MatchLeaders: () => e("div", { "data-match-leaders": "" }, "leaders") },
    // `__esModule`: Babel's interop then reads `default` as the module's default export.
    "../hooks/useMatchPlayerStats.js": { __esModule: true, default: () => state.players },
    "../services/match-grades.js": { useMatchGrades: () => new Map() },
    "../services/resources.js": { useResourceState: () => state.grades },
    "../services/match-reserve.js": { ...reserve, useHoldWindow: clock(state) },
  });
  return (match) => renderToStaticMarkup(e(mod.default, { match }));
}
const FULL = { id: "m_4dn4R5", coverage: { playerStats: true } };
const SPARSE = { id: "m_v0752929", coverage: { playerStats: false } };

test("a finished match with players' statistics holds its leaders' place while they load", async () => {
  for (const state of [
    { players: PENDING, grades: PENDING, open: true },
    { players: SETTLED, grades: PENDING, open: true },
    { players: PENDING, grades: SETTLED, open: true },
  ]) {
    const html = (await leadersSlot(state))(FULL);
    assert.match(html, /class="[^"]*match-leaders-strip[^"]*"/);
    assert.match(html, /data-reserved=""/);
    assert.match(html, /aria-hidden="true"/);
    // The best grade and the three leaders: four cards, as the block draws them.
    assert.equal(html.match(/class="card /g)?.length, 4);
    assert.doesNotMatch(html, /data-match-leaders/);
  }
});

test("the leaders replace their held place once their reads have answered", async () => {
  for (const state of [
    { players: SETTLED, grades: SETTLED, open: true },
    { players: FAILED, grades: SETTLED, open: true },
  ]) {
    const html = (await leadersSlot(state))(FULL);
    assert.match(html, /data-match-leaders/);
    assert.doesNotMatch(html, /data-reserved/);
  }
});

test("no place is held for leaders the summary does not announce, nor past the time limit", async () => {
  const pending = { players: PENDING, grades: PENDING, open: true };
  assert.doesNotMatch((await leadersSlot(pending))(SPARSE), /data-reserved/);
  assert.doesNotMatch((await leadersSlot(pending))({ id: "m_v0792254" }), /data-reserved/);
  assert.doesNotMatch((await leadersSlot({ ...pending, open: false }))(FULL), /data-reserved/);
});

async function heldPreview(state) {
  const asked = [];
  const mod = await compile("components/MatchPreviewHeld.jsx", {
    "./MatchPreview.jsx": {
      __esModule: true,
      default: () => e("div", { "data-preview": "" }, "preview"),
      PreviewStrip: () => e("div", { "data-strip": "" }, "strip"),
    },
    "./MatchContext.jsx": { useMatchContext: () => (asked.push("context"), state.context) },
    "./Absences.jsx": { useUpcomingAbsences: () => (asked.push("absences"), {}) },
    "./MatchReserved.jsx": { PreviewStripPlaceholder: () => e("div", { "data-reserved": "" }) },
    "./UI.jsx": {
      Skeleton: ({ label, lines, ...rest }) => e("div", { "data-skeleton": lines, ...rest }, label),
    },
    "../services/forecasts.js": {
      useMatchForecast: () => (asked.push("forecast"), null),
      useMatchWinProbability: () => (asked.push("probability"), null),
      useMatchOdds: (id, upcoming) => (asked.push(upcoming ? "odds" : "no odds"), null),
      isUpcomingForOdds: () => true,
    },
    "../services/match-preview-insights.js": {
      useMatchPreviewInsights: () => (asked.push("insights"), state.insights ?? SETTLED),
    },
    "../services/resources.js": { useResourceState: () => state.forecast },
    "../services/match-reserve.js": { ...reserve, useHoldWindow: clock(state) },
  });
  const match = { id: "m_2MOmPS", leagueId: "l_7Hx0Jr", season: "2026-2027" };
  const preview = renderToStaticMarkup(e(mod.default, { match }));
  const askedByPreview = [...asked];
  return { preview, strip: renderToStaticMarkup(e(mod.HeldPreviewStrip, { match })), askedByPreview };
}

test("an upcoming match draws its preview and its strip at once, when the forecast and the clubs are in", async () => {
  for (const state of [
    { forecast: PENDING, context: PENDING, open: true },
    { forecast: SETTLED, context: PENDING, open: true },
    { forecast: PENDING, context: SETTLED, open: true },
  ]) {
    const { preview, strip } = await heldPreview(state);
    // The loading mark the panel keeps its height on, and nothing of the preview yet.
    assert.match(preview, /data-page-loading=""/);
    assert.doesNotMatch(preview, /data-preview/);
    assert.match(strip, /data-reserved/);
    assert.doesNotMatch(strip, /data-strip/);
  }
  for (const state of [
    { forecast: SETTLED, context: SETTLED, open: true },
    { forecast: FAILED, context: FAILED, open: true },
    { forecast: PENDING, context: PENDING, open: false },
  ]) {
    const { preview, strip } = await heldPreview(state);
    assert.match(preview, /data-preview/);
    assert.doesNotMatch(preview, /data-page-loading/);
    assert.match(strip, /data-strip/);
    assert.doesNotMatch(strip, /data-reserved/);
  }
});

test("the preview waits for its insights, which decide how its style card opens; the strip does not", async () => {
  const waiting = { forecast: SETTLED, context: SETTLED, insights: PENDING, open: true };
  const { preview, strip } = await heldPreview(waiting);
  assert.match(preview, /data-page-loading=""/);
  assert.doesNotMatch(preview, /data-preview/);
  assert.match(strip, /data-strip/);
  // No insights for the match (a 404 gives null), or the time limit: the preview is drawn without them.
  for (const state of [
    { ...waiting, insights: { loading: false, value: null } },
    { ...waiting, open: false },
  ])
    assert.match((await heldPreview(state)).preview, /data-preview/);
});

test("the preview's reads all leave from the first render, none later for being waited on", async () => {
  const { askedByPreview } = await heldPreview({ forecast: PENDING, context: PENDING, insights: PENDING, open: true });
  assert.deepEqual([...askedByPreview].sort(), ["absences", "context", "forecast", "insights", "odds", "probability"]);
});

async function kpis(state) {
  const stat = (key) => ({ key, label: key });
  const mod = await compile("components/MatchKpis.jsx", {
    "./HoverCard.jsx": {
      __esModule: true,
      default: ({ children, className }) => e("div", { className, "data-tile": "" }, children),
    },
    "../hooks/useMatchSection.js": { __esModule: true, default: (match, section) => state[section] },
    "../services/match-data.js": {
      overviewStats: () => ["xg", "shots", "onTarget", "possession"].map(stat),
      statValue: () => "1",
    },
    "../services/match-tabs.js": {
      cardCount: () => ({ home: {}, away: {} }),
      cardsOf: () => [],
      shootersOf: () => [],
      teamStatsByPeriod: () => null,
    },
    "../services/glossary.js": { explain: () => "" },
    "../services/format.js": { number: String },
    "../services/match-reserve.js": { ...reserve, useHoldWindow: clock(state) },
  });
  return renderToStaticMarkup(e(mod.default, { match: { id: "m_4dn4R5", home: {}, away: {} } }));
}

test("the finished match's figures hold their fifth tile's place while the events load", async () => {
  const stats = { loading: false, data: null };
  const held = await kpis({ stats, events: { loading: true, data: null }, open: true });
  assert.equal(held.match(/data-tile=""/g)?.length, 4);
  assert.match(held, /data-reserved="" aria-hidden="true"/);
  // The events in: the tile itself, and no held place beside it.
  const drawn = await kpis({ stats, events: { loading: false, data: { events: [] } }, open: true });
  assert.equal(drawn.match(/data-tile=""/g)?.length, 5);
  assert.doesNotMatch(drawn, /data-reserved/);
  // No events (the read failed), or the time limit passed: the four tiles alone, as before.
  for (const state of [
    { stats, events: { loading: false, data: null, error: "HTTP 404" }, open: true },
    { stats, events: { loading: true, data: null }, open: false },
  ]) {
    const four = await kpis(state);
    assert.equal(four.match(/data-tile=""/g)?.length, 4);
    assert.doesNotMatch(four, /data-reserved/);
  }
});

test("a held place outlasts the wait's limit while its reads are still out", async () => {
  // Closing a place on a timer moves the page, and the block that then arrives moves it again.
  assert.equal(reserve.HOLD_MS, 4000);
  assert.ok(reserve.PLACE_HOLD_MS >= 5 * reserve.HOLD_MS);
  const late = { elapsed: PAST_THE_WAIT };
  assert.match((await leadersSlot({ players: PENDING, grades: PENDING, ...late }))(FULL), /data-reserved/);
  const upcoming = await heldPreview({ forecast: PENDING, context: PENDING, insights: PENDING, ...late });
  assert.match(upcoming.strip, /data-reserved/);
  // The preview's wait is over: it is drawn with what it has, as before.
  assert.match(upcoming.preview, /data-preview/);
  const stats = { loading: false, data: null };
  assert.match(await kpis({ stats, events: { loading: true, data: null }, ...late }), /data-reserved/);
  // The reads in, the places close at once, whatever the clock says.
  assert.doesNotMatch((await leadersSlot({ players: SETTLED, grades: SETTLED, ...late }))(FULL), /data-reserved/);
  // A read that never ends: the place does not stay for ever.
  const never = { elapsed: reserve.PLACE_HOLD_MS + 1 };
  assert.doesNotMatch((await leadersSlot({ players: PENDING, grades: PENDING, ...never }))(FULL), /data-reserved/);
  assert.doesNotMatch((await heldPreview({ forecast: PENDING, context: PENDING, ...never })).strip, /data-reserved/);
  assert.doesNotMatch(await kpis({ stats, events: { loading: true, data: null }, ...never }), /data-reserved/);
});

test("what both the page and the on-demand preview load brings no component and no CSS module", async () => {
  // A CSS module shared between the page's code and code loaded on demand moves to an earlier stylesheet,
  // where the page's global rules override it: the leaders' cards lost their side borders that way.
  const shared = await read("components/MatchReserved.jsx");
  const imports = [...shared.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["react"]);
  const held = await read("components/MatchPreviewHeld.jsx");
  assert.doesNotMatch(held, /MatchLeadersSlot|MatchPlayersBoard|\.module\.css/);
  // The strip's held place is drawn with global classes only.
  const { PreviewStripPlaceholder } = await compile("components/MatchReserved.jsx", {});
  assert.equal(
    renderToStaticMarkup(e(PreviewStripPlaceholder)),
    '<div class="match-kpis" data-upcoming="" data-reserved="" aria-hidden="true"><div><span>\u00a0</span><strong>\u00a0</strong></div></div>',
  );
});

test("the match page mounts the held blocks and their places", async () => {
  const page = await read("components/MatchDetail.jsx");
  assert.match(page, /<MatchLeadersSlot match=\{match\} \/>/);
  assert.doesNotMatch(page, /<MatchLeaders match=\{match\} \/>/);
  // The strip's place is held from the server's HTML on, before its code arrives.
  assert.match(page, /<Suspense fallback=\{<PreviewStripPlaceholder \/>\}>\s*<HeldPreviewStrip match=\{match\} \/>/);
  assert.match(page, /<HeldMatchPreview match=\{match\} \/>/);
  assert.match(page, /const HeldMatchPreview = lazy\(loadMatchPreview\);/);
  assert.match(await read("services/page-code.js"), /loadMatchPreview = \(\) =>\s*import\("\.\.\/components\/MatchPreviewHeld\.jsx"\)/);
  assert.match(page, /holdsOverviewRest\(/);
});

test("the styles keep the held places at the size of what replaces them", async () => {
  const css = await read("match-analysis.css");
  // While a section loads, the panel keeps the rest of the screen: the footer is not pushed.
  assert.match(css, /\.match-view-panel:has\(\[data-page-loading\]\) \{\s*min-height: 100vh;/);
  // The leaders' cards measure 139 to 158 px, on one, two or four columns.
  assert.match(css, /\.match-leaders-strip\[data-reserved\] > \.card \{\s*min-height: 144px;/);
  // The strip's form tile: two rows of pills (18 + 4 + 18) on a wide screen.
  assert.match(css, /\.match-kpis\[data-reserved\] strong \{\s*min-height: 40px;/);
  // The thread of the competition's matches measures 87 px: its place must not be 11 px short.
  const nav = await read("components/MatchNav.module.css");
  assert.match(nav, /\.threadLoading \{\s*height: 87px;/);
});
