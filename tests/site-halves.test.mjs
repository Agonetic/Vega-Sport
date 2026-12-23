// The half of an event on the site (docs/FAILURE_MODES_SITE_HALVES.md, SH-1 to SH-23). Written before the code.
import assert from "node:assert/strict";
import test from "node:test";
import { gameStates } from "../dashboard/frontend/src/services/club-game-states.js";
import { halfTimeScore, homeShotReview, xgTimeline } from "../dashboard/frontend/src/services/home-insights.js";
import * as clock from "../dashboard/frontend/src/services/match-clock.js";
import { clubSummary } from "../dashboard/frontend/src/services/club-analysis.js";
import { probabilityLines } from "../dashboard/frontend/src/services/forecasts.js";
import { liveEventsToLineupEvents, liveFeed, liveInsights, liveMinute, liveStatus } from "../dashboard/frontend/src/services/match-live.js";
import { matchTimeline } from "../dashboard/frontend/src/services/match-gaps.js";
import { momentumPanels } from "../dashboard/frontend/src/services/match-momentum.js";
import * as summary from "../dashboard/frontend/src/services/match-summary.js";
import { matchTurns, play } from "../dashboard/frontend/src/services/match-turns.js";
import { boardRows, cardsOf, lineupView } from "../dashboard/frontend/src/services/match-tabs.js";
import { compactHomePresentation } from "../backend/api/src/home-presentation.mjs";
import { compile, React, renderToStaticMarkup } from "./support/render-component.mjs";

const { byClock, clockOf, halfOf, minuteOf, placeOf } = clock;
const { goalChanges, reviewShots, shotWindow } = summary;

const H = "t_h", A = "t_a";
const match = (home, away, shots) => ({ home: { id: H, score: home }, away: { id: A, score: away }, shots });
const shot = (minute, period, teamId, extra = {}) => ({ id: `${period}-${minute}`, minute, period, teamId, xg: 0.1, ...extra });
const goal = (minute, period, teamId, extra) => shot(minute, period, teamId, { isGoal: true, ...extra });
const event = (minute, period, event_type, team_id, id, extra = {}) => ({ minute, period, event_type, team_id, player: { id, name: id }, ...extra });

test("SH-2, SH-3: the half comes from the period, else from a minute that proves it", () => {
  const of = (minute, period, minuteAdded) => halfOf({ minute, period, minuteAdded });
  assert.deepEqual([of(52, "FirstHalf"), of(45, "second_half"), of(95, "extra_time"), of(120, "Penalties")], ["first", "second", "other", "other"]);
  assert.deepEqual([of(44, null), of(45, null), of(60, null), of(61, null), of(45, null, 3), of(48, null, 3), of(45, null, 0)], ["first", null, null, "second", "first", "first", null]);
  // Past 90 without a period: stoppage or extra time.
  assert.deepEqual([of(95, null), of(null, null), of(undefined, "FirstHalf")], [null, null, "first"]);
});

test("SH-1, SH-2, SH-6: the order of a match, in either spelling of the fields", () => {
  const order = [
    { minute: 20, period: null }, { minute: 45, period: "FirstHalf", minuteAdded: 1 }, { minute: 45, period: "first_half", minute_added: 4 },
    { minute: 46, period: null }, { minute: 52, period: "FirstHalf" }, { minute: 45, period: "SecondHalf" }, { minute: 46, period: "second_half" }, { minute: 48, period: null }, { minute: 50, period: "SecondHalf" },
    { minute: 95, period: "SecondHalf" }, { minute: 91, period: "ExtraTime" }, { minute: 94, period: null }, { minute: 106, period: "ExtraTime" }, { minute: 107, period: "extra_second_half" }, { minute: 1, period: "Penalties" },
    { minute: null, period: "FirstHalf" },
  ];
  assert.deepEqual([...order].reverse().sort(byClock), order);
  const bare = [3, 44, 45, 46, 60, 61, 90, 95, 120].map((minute) => ({ minute, period: null }));
  assert.deepEqual([...bare].reverse().sort(byClock), bare);
});

// 1-0 at 52' of the first half, 1-1 at 46' of the second, 2-1 at 80'.
const SHOTS = [goal(46, "SecondHalf", A), goal(52, "FirstHalf", H), goal(80, "SecondHalf", H), shot(49, "FirstHalf", A)];

test("SH-1, SH-4: the match page and the home page tell the same match", () => {
  for (const rows of [reviewShots(match(2, 1, SHOTS)).rows, homeShotReview(match(2, 1, SHOTS)).rows]) {
    assert.deepEqual(rows.map((r) => [r.minute, r.score]), [[49, "0–0"], [52, "1–0"], [46, "1–1"], [80, "2–1"]]);
    assert.equal(halfTimeScore(rows), "1–0");
  }
  assert.equal(reviewShots(match(2, 1, SHOTS)).halfTime, "1–0");
});

test("SH-4: a second-half goal at 45' is not in the half-time score, and an unknown half hides it", () => {
  const score = (...goals) => halfTimeScore(homeShotReview(match(goals.length, 0, goals)).rows);
  assert.equal(score(goal(45, "SecondHalf", H)), "0–0");
  assert.equal(score(goal(30, "FirstHalf", H), goal(47, null, H)), null);
  assert.equal(score(goal(30, "first_half", H), goal(47, "first_half", H)), "2–0");
  // The goals do not add up to the final score: no score to give.
  assert.equal(halfTimeScore(homeShotReview(match(3, 0, [goal(30, "FirstHalf", H)])).rows), null);
  assert.equal(halfTimeScore([]), null);
});

test("SH-5: shots without the field `period` never give a wrong half-time score", () => {
  const bare = (...minutes) => halfTimeScore(homeShotReview(match(minutes.length, 0, minutes.map((minute) => ({ id: String(minute), minute, teamId: H, isGoal: true })))).rows);
  assert.equal(bare(20, 70), "1–0");
  assert.equal(bare(20, 52), null);
  assert.equal(bare(20, 45), null);
});

test("SH-9: the xG line follows the minutes, the scorers follow the match", () => {
  const { lines, goals } = xgTimeline(match(2, 1, SHOTS));
  for (const line of Object.values(lines)) assert.ok(line.every(([x], i) => !i || x >= line[i - 1][0]));
  assert.deepEqual(goals.map((g) => g.minute), [52, 46, 80]);
});

test("SH-1: the cards, and the goals of the momentum chart with their score", () => {
  const events = [
    event(46, "SecondHalf", "goal", A, "a"), event(80, "SecondHalf", "goal", H, "c"), event(48, "SecondHalf", "yellowcard", A, "d"),
    event(52, "FirstHalf", "redcard", H, "e"), event(52, "FirstHalf", "goal", H, "b"), event(50, null, "yellowcard", H, "f"),
  ];
  assert.deepEqual(cardsOf(events, match(2, 1)).map((c) => c.player.id), ["e", "d", "f"]);
  const points = Array.from({ length: 91 }, (_, minute) => ({ minute, value: 1 }));
  const { goals } = momentumPanels(points, events, { homeId: H });
  assert.deepEqual(goals.map((g) => [g.player, g.panel, g.score]), [["b", 0, [1, 0]], ["a", 1, [1, 1]], ["c", 1, [2, 1]]]);
});

test("SH-1: the substitutes in the order they came on, and a player's moments", async () => {
  const swap = (minute, period, off, on) => event(minute, period, "substitution", H, off, { sub_in_player: { id: on, name: on } });
  const events = [swap(45, "SecondHalf", "x", "y"), swap(50, "FirstHalf", "v", "w"), event(47, "FirstHalf", "yellowcard", H, "x")];
  const view = lineupView({ home: { starters: [], subs: ["y", "w"].map((id) => ({ player_id: id, name: id })) } }, events);
  assert.deepEqual(view.home.entered.map((p) => p.name), ["w", "y"]);
  const { playerMoments } = await compile("components/PlayerMatchSections.jsx", {
    "../hooks/useMatchSection.js": () => null, "./MatchSections.jsx": {}, "./MatchAnalyses.jsx": {}, "./PlayerMatch.module.css": {}, "../services/match-clock.js": clock,
  });
  assert.deepEqual(playerMoments(events, "x").map((m) => m.kind), ["yellow", "off"]);
});

test("SH-7: a club's halves leave out a goal of unknown half, which stays before the later goals", () => {
  const row = (gf, ga, shots) => ({ gf, ga, points: gf > ga ? 3 : gf === ga ? 1 : 0, result: gf > ga ? "V" : gf === ga ? "N" : "D", match: { shots } });
  const states = gameStates([row(1, 1, [goal(80, "second_half", A), goal(50, null, H)])], H);
  assert.deepEqual([states.matches, states.halfMatches, states.scoredFirst.matches, states.concededFirst.matches], [1, 0, 1, 0]);
});

test("SH-8: the home API gives each shot its period", () => {
  const { featured } = compactHomePresentation({
    results: [], tables: [], defences: [], ranks: [], billboard: [],
    featured: { id: "m_1", home: { id: H }, away: { id: A }, shots: [{ id: "1", minute: 52, period: "first_half" }, { id: "2", minute: 50, period: null }] },
  });
  assert.deepEqual(featured.shots, [{ id: "1", minute: 52, period: "first_half" }, { id: "2", minute: 50, period: null }]);
});

test("SH-10, SH-11: a minute past the end of its half, and the minutes that stay as they came", () => {
  const of = (minute, period, minuteAdded) => minuteOf({ minute, period, minuteAdded });
  assert.deepEqual([of(48, "FirstHalf"), of(52, "first_half"), of(94, "SecondHalf"), of(122, "ExtraTime"), of(107, "extra_first_half")], ["45+3", "45+7", "90+4", "120+2", "105+2"]);
  // Added time given apart, in either spelling, and a clock that already includes it.
  assert.deepEqual([of(45, "FirstHalf", 3), of(48, "FirstHalf", 3), of(90, null, 4), of(105, "ExtraTime", 1), minuteOf({ minute: 45, period: null, minute_added: 2 })], ["45+3", "45+3", "90+4", "105+1", "45+2"]);
  assert.deepEqual([of(45, "FirstHalf"), of(45, "SecondHalf"), of(48, "SecondHalf"), of(90, "SecondHalf"), of(12, "FirstHalf", 0)], [45, 45, 48, 90, 12]);
  assert.deepEqual([of(52, null), of(95, null), of(107, "ExtraTime"), of(121, "Penalties"), of(120, "penalties", 0)], [52, 95, 107, 121, 120]);
  assert.deepEqual([of(null, "FirstHalf"), of(undefined, null), of(NaN, "SecondHalf")], [null, null, null]);
});

test("SH-12: the line-ups, the cards, the players board and the momentum chart write the same minute", () => {
  const events = [
    event(48, "FirstHalf", "goal", H, "x"), event(52, "FirstHalf", "redcard", H, "x"), event(48, "SecondHalf", "yellowcard", H, "z"),
    event(47, "FirstHalf", "substitution", H, "z", { sub_in_player: { id: "y", name: "y" } }),
  ];
  const side = { starters: ["x", "z"].map((id) => ({ player_id: id, name: id })), subs: [{ player_id: "y", name: "y" }] };
  const { home } = lineupView({ home: side }, events);
  const [x, z] = home.starters;
  assert.deepEqual([x.goals, x.cards.map((c) => c.minute), z.cards.map((c) => c.minute), z.off.minute, home.entered[0].on.minute], [["45+3"], ["45+7"], [48], "45+2", "45+2"]);
  assert.deepEqual(cardsOf(events, match(1, 0)).map((c) => c.minute), ["45+7", 48]);
  const board = boardRows(["x", "y", "z"].map((id) => ({ team_id: H, player: { id, name: id }, stats: [{ stats: { m: { key: "minutes_played", stat: { value: 45 } } } }] })), events);
  assert.deepEqual(board.map((r) => [r.id, r.on, r.off]).sort(), [["x", null, null], ["y", "45+2", null], ["z", null, "45+2"]]);
  const points = Array.from({ length: 91 }, (_, minute) => ({ minute, value: 1 }));
  assert.equal(momentumPanels(points, events, { homeId: H }).goals[0].label, "45+3′");
});

test("SH-12: the live line-ups keep the feed's added time and period", () => {
  const live = { events: [
    { type: "goal", minute: 45, minuteAdded: 3, period: "first_half", player: "x", playerName: "X" },
    { type: "yellow_card", minute: 90, minuteAdded: 2, period: "second_half", player: "x", playerName: "X" },
    { type: "substitution", minute: 46, minuteAdded: null, period: "second_half", player: "y", playerName: "Y", relatedPlayer: "x", relatedPlayerName: "X" },
  ] };
  assert.deepEqual(liveEventsToLineupEvents(live).map(minuteOf), ["45+3", "90+2", 46]);
});

test("SH-12: the home page has what the label needs, from its API to its scorers", () => {
  const rows = [{ ...goal(45, "first_half", H), minuteAdded: 3 }, goal(52, "first_half", H), goal(48, "second_half", A)];
  const { featured } = compactHomePresentation({
    results: [], tables: [], defences: [], ranks: [], billboard: [], featured: { id: "m_1", home: { id: H, score: 2 }, away: { id: A, score: 1 }, shots: rows },
  });
  const { timeline } = homeShotReview(featured);
  assert.deepEqual(timeline.goals.map(minuteOf), ["45+3", "45+7", 48]);
  assert.deepEqual(timeline.events.map(minuteOf), ["45+3", 48, "45+7"]);
});

test("SH-2, SH-14: the place of an event, and its minute on the clock of the whole match", () => {
  const of = (minute, period, minuteAdded) => { const e = { minute, period, minuteAdded }; return [placeOf(e), clockOf(e)]; };
  assert.deepEqual([of(46, null), of(47, null), of(90, null, 4), of(94, null)], [["first", 45], ["second", 47], ["second", 90], ["extra", 94]]);
  assert.deepEqual([of(52, "FirstHalf"), of(45, "FirstHalf", 7), of(45, "second_half"), of(94, "SecondHalf"), of(107, "extra_time"), of(120, "Penalties")],
    [["first", 45], ["first", 45], ["second", 45], ["second", 90], ["extra", 107], ["penalties", 120]]);
});

/* ------------------------------------------------- the story of a match without shots */

const UI = { Media: () => null, Skeleton: () => null, Modal: () => null };
const HomeCommon = { clubLabel: (name) => name };
const Shots = { minute: (row) => `${minuteOf(row)}′`, scoringSide: (row) => row.side, Periods: () => null };
const named = (home, away) => ({ id: "m_1", home: { id: H, name: "Home", score: home }, away: { id: A, name: "Away", score: away } });

test("SH-17: a match without shots is told by halves, its half-time line after the first half", async () => {
  const events = [event(46, "SecondHalf", "goal", A, "a"), event(47, "FirstHalf", "goal", H, "h"), event(52, "FirstHalf", "yellowcard", H, "x"), event(57, null, "yellowcard", H, "z"), event(50, "SecondHalf", "yellowcard", A, "y")];
  const timeline = matchTimeline(events, named(1, 1));
  assert.deepEqual(timeline.rows.map((r) => [r.player, r.score]), [["h", "1–0"], ["x", null], ["a", "1–1"], ["y", null], ["z", null]]);
  assert.equal(timeline.halfTime, "1–0");
  const { default: Timeline } = await compile("components/MatchSummaryTimeline.jsx", {
    "./UI.jsx": UI, "./HomeCommon.jsx": HomeCommon, "./MatchSummaryShots.jsx": Shots, "../services/match-clock.js": clock,
  });
  const html = renderToStaticMarkup(React.createElement(Timeline, { match: named(1, 1), timeline }));
  const [before, after] = html.split(/<h3>.*?<\/h3>/);
  assert.deepEqual([before, after].map((part) => [...part.matchAll(/<time>(.*?)<\/time>/g)].map((m) => m[1])), [["45+2′", "45+7′"], ["46′", "50′", "57′"]]);
});

test("SH-4, SH-21: 94' of the second half is no extra time, and a goal past 90 hides no half-time score", () => {
  const late = matchTimeline([event(30, "FirstHalf", "goal", H, "a"), event(94, "SecondHalf", "goal", H, "b")], named(1, 0));
  assert.deepEqual([late.extraTime, late.rows.map((r) => r.extra)], [false, [false, false]]);
  const extra = matchTimeline([event(30, "FirstHalf", "goal", H, "a"), event(94, null, "goal", H, "b")], named(1, 0));
  assert.deepEqual([extra.extraTime, extra.halfTime], [true, "1–0"]);
  assert.equal(halfTimeScore(homeShotReview(match(2, 0, [goal(30, "FirstHalf", H), goal(95, null, H)])).rows), "1–0");
});

/* -------------------------------------------------------------- win probability */

// A curve whose home share is its minute, so that every reading says which minute it comes from.
const points = Array.from({ length: 91 }, (_, minute) => ({ minute, home: minute / 100, draw: 0, away: 1 - minute / 100, score: [0, 0] }));
const answer = (events) => ({ status: "finished", points, events });

test("SH-12, SH-14, SH-15: each goal of the match has its change and its label", () => {
  const goals = [goal(47, "FirstHalf", H), goal(47, "SecondHalf", A), goal(94, "SecondHalf", H)];
  const chart = probabilityLines(answer([
    { minute: 45, added: 2, kind: "goal", side: "home" }, { minute: 47, added: 0, kind: "goal", side: "away" }, { minute: 90, added: 4, kind: "goal", side: "home" }, { minute: 45, added: 7, kind: "red", side: "away" },
  ]));
  assert.deepEqual([chart.goals.map((g) => g.at), chart.reds.map((g) => g.at)], [["45+2", 47, "90+4"], ["45+7"]]);
  const without = { ...chart, reds: [] };
  assert.deepEqual([...goalChanges(reviewShots(match(2, 1, goals)).goals, without).values()].map((c) => c.label), ["1–0", "1–1", "2–1"]);
  // A dismissal in the same minute of the model: the change is not the goal's alone.
  assert.equal(goalChanges(reviewShots(match(2, 1, goals)).goals, chart).size, 2);
});

test("SH-15: two goals of the same stoppage time share one change, or show none", () => {
  const changes = (first, second, home, away) => {
    const chart = probabilityLines(answer([{ minute: 90, added: 2, kind: "goal", side: first }, { minute: 90, added: 5, kind: "goal", side: second }]));
    const id = { home: H, away: A }, { goals } = reviewShots(match(home, away, [goal(92, "SecondHalf", id[first]), goal(95, "SecondHalf", id[second])]));
    return [chart.goals.map((g) => g.from != null), [...goalChanges(goals, chart).values()].map((c) => c.label), chart.lines.filter((p) => p.minute === 90).length];
  };
  assert.deepEqual(changes("home", "home", 2, 0), [[false, true], ["2–0"], 2]);
  assert.deepEqual(changes("home", "away", 1, 1), [[false, false], [], 2]);
});

async function story(props) {
  const { MatchStory } = await compile("components/MatchSummaryTrends.jsx", {
    "../hooks/useMatchSection.js": (_match, family) => ({ data: family === "momentum" ? { points: props.pressure || [] } : { events: [] } }),
    "../services/match-momentum.js": { momentumPanels }, "../services/forecasts.js": { shareTriplet: (home, draw, away) => ({ home: `H${Math.round(home * 100)}`, draw, away }) },
    "../services/match-summary.js": summary, "../services/match-clock.js": clock, "../services/format.js": { number: (n, d) => n.toFixed(d) }, "../hooks/useBoxWidth.js": () => [null, 710],
    "./HomeCommon.jsx": HomeCommon, "./MatchWinProbability.jsx": { __esModule: true, default: () => null, spreadChips: (at) => at }, "./MatchMomentum.jsx": () => null,
    "./MatchSummaryShots.jsx": Shots, "./Hint.jsx": { Hint: () => null }, "./UI.jsx": UI, "./Icon.jsx": () => null,
  });
  const review = reviewShots(props.match), windowed = shotWindow(review, props.period);
  const active = windowed.rows.find((row) => row.minute === props.minute);
  const html = renderToStaticMarkup(React.createElement(MatchStory, {
    match: props.match, chart: props.chart, windowed, active, pick: () => {}, periods: review.periods, period: props.period, change: () => {}, mode: props.mode, setMode: () => {}, hasVega: false, hasRaw: true, goalChanges: new Map(),
  }));
  const attr = (pattern) => html.match(pattern)?.[1];
  return {
    label: attr(/<strong>(.*?)<\/strong>/), home: attr(/<b>(H\d+)<\/b>/), reds: html.split("#db5656").length - 1,
    stem: +attr(new RegExp(`data-shot="${active.id}".*?<path d="M([\\d.]+) `)), chip: attr(/ 19L([\d.]+) /),
    curve: attr(/<g data-side="home"><path d="(.*?)"/)?.match(/[ML]/g).length, html,
  };
}
// Between the axis' two ends (36 and 695 for a width of 710), the place of a minute.
const place = (minute, start = 0, end = 90) => 36 + (659 * (minute - start)) / (end - start);

test("SH-13, SH-14: a chosen shot reads the curve at its own moment and stands there", async () => {
  const game = { ...named(1, 1), shots: [goal(52, "FirstHalf", H), goal(47, "SecondHalf", A), shot(94, "SecondHalf", H)] };
  const chart = probabilityLines(answer([{ minute: 45, added: 7, kind: "goal", side: "home" }, { minute: 47, added: 0, kind: "goal", side: "away" }, { minute: 45, added: 6, kind: "red", side: "away" }]));
  const all = await story({ match: game, chart, period: "all", minute: 52, mode: "probability" });
  assert.deepEqual([all.label, all.home, all.stem, +all.chip, all.reds], ["45+7′", "H45", place(45), place(45), 1]);
  const last = await story({ match: game, chart, period: "all", minute: 94, mode: "probability" });
  assert.deepEqual([last.label, last.home, last.stem], ["90+4′", "H90", place(90)]);
  // The first half's curve ends at the break: 0 to 45 and the step of the goal, and nothing of the second half.
  const first = await story({ match: game, chart, period: "FirstHalf", minute: 52, mode: "probability" });
  assert.deepEqual([first.curve, first.stem, first.reds], [47, place(45, 0, 45), 1]);
  const second = await story({ match: game, chart, period: "SecondHalf", minute: 47, mode: "probability" });
  // Its curve starts at the break, after the first half's last step: 45 to 90 and the step of its own goal.
  assert.deepEqual([second.label, second.home, second.reds, second.curve], ["47′", "H47", 0, 47]);
});

test("SH-9, SH-14: the pressure chart too; the xG curve keeps the minutes", async () => {
  const pressure = [...Array.from({ length: 91 }, (_, minute) => ({ minute, value: minute === 52 ? -90 : 10 })), { minute: 45.5, value: 80 }];
  const game = { ...named(1, 0), shots: [goal(52, "FirstHalf", H), shot(80, "SecondHalf", A)] };
  const { label, stem } = await story({ match: game, chart: null, period: "all", minute: 52, mode: "momentum", pressure });
  assert.deepEqual([label, stem], ["45+7′", place(45.5)]);
  assert.equal((await story({ match: game, chart: null, period: "all", minute: 52, mode: "xg", pressure })).stem, place(52));
});

test("SH-22: a goal at 45+2 comes before a dismissal at 45+7", () => {
  const inplay = { profile: [0.13, 0.15, 0.16, 0.16, 0.17, 0.18, 0.05], down: 0.7, up: 1.2, ahead: 1, behind: 1 };
  const shots = [goal(47, "FirstHalf", H, { vegaXg: 0.1 }), shot(45, "SecondHalf", A, { vegaXg: 0.1 })];
  const past = (added) => ({ model: { version: "inplay-v3" }, inplay, rates: { home: 1.4, away: 1.1 }, events: [{ minute: 45, added: 2, kind: "goal", side: "home" }, { minute: 45, added, kind: "red", side: "home" }] });
  const order = (added) => play(matchTurns(reviewShots(match(1, 0, shots)), past(added)), 0).rows.map((e) => (e.kind === "red" ? "red" : e.goal ? "goal" : "shot"));
  assert.deepEqual([order(7), order(2), order(1)], [["goal", "red", "shot"], ["red", "goal", "shot"], ["red", "goal", "shot"]]);
  assert.equal(matchTurns(reviewShots(match(1, 0, shots)), past(7)).reds[0].at, "45+7");
});

/* ---------------------------------------------------------------------- the live feed */

const live = (fields, ...events) => ({ status: "in_play", score: { home: 1, away: 0 }, ...fields, events: events.map((e, seq) => ({ seq, teamId: H, ...e })) });
const told = (feed) => liveFeed(feed, named(1, 0)).map((r) => r.marker || r.minute);

test("SH-18: without a period, an event belongs to the half being played", () => {
  const scored = { type: "goal", minute: 47, period: null };
  assert.deepEqual(told(live({ period: "first_half", minute: 48 }, scored)), ["47’", "kickoff"]);
  assert.deepEqual(told(live({ status: "half_time", period: null, minute: null }, scored)), ["half_time", "47’", "kickoff"]);
  // Stopped at 47' with no period: nothing says that the break has come.
  assert.deepEqual(told(live({ status: "suspended", suspended: true, period: null, minute: 47 }, scored)), ["47’", "kickoff"]);
  const second = liveFeed(live({ period: "second_half", minute: 60 }, scored), named(1, 0));
  assert.deepEqual(second.map((r) => r.marker || r.minute), ["47’", "half_time", "kickoff"]);
  assert.equal(second[1].score, undefined);
  assert.deepEqual(told(live({ period: null, minute: 62 }, { type: "goal", minute: 20, period: null })), ["half_time", "20’", "kickoff"]);
});

test("SH-12: the live page writes one minute", () => {
  assert.deepEqual([liveMinute(52, null, "first_half"), liveMinute(48, 3, "first_half"), liveMinute(48, 3, null), liveMinute(45, 2), liveMinute(93, null, "second_half"), liveMinute(63), liveMinute(null)], ["45+7’", "45+3’", "45+3’", "45+2’", "90+3’", "63’", "—"]);
  assert.equal(liveStatus(live({ period: "first_half", minute: 47 }), null).clock, "45+2’");
  const chart = probabilityLines(answer([{ minute: 90, added: 4, kind: "goal", side: "home" }]));
  assert.equal(liveInsights(live({}), named(1, 0), { chart }).turningPoint.minute, "90+4");
});

/* -------------------------------------------------------- the momentum chart, the shoot-out */

test("SH-2, SH-19: the momentum chart places an unknown half and leaves the shoot-out out", () => {
  const pressure = Array.from({ length: 121 }, (_, minute) => ({ minute, value: 1 }));
  const { goals } = momentumPanels(pressure, [event(46, null, "goal", H, "a"), event(48, null, "goal", A, "b"), ...["c", "d", "e"].map((id) => event(120, "Penalties", "goal", H, id))], { homeId: H });
  assert.deepEqual(goals.map((g) => [g.player, g.panel, g.score]), [["a", 0, [1, 0]], ["b", 1, [1, 1]]]);
});

const KICKS = [goal(30, "first_half", H, { xg: 0.78 }), goal(60, "second_half", A, { xg: 0.78 }), goal(120, "penalties", H, { xg: 0.78, id: "k1" }), goal(120, "penalties", A, { xg: 0.78, id: "k2" })];

test("SH-19: the shoot-out's kicks are no goals on the home page, in the line-ups or for the player", async () => {
  const { timeline, rows } = homeShotReview(match(1, 1, KICKS));
  assert.deepEqual([timeline.total, timeline.goals.length, rows.map((r) => r.score), halfTimeScore(rows)], [{ home: 0.78, away: 0.78 }, 2, ["1–0", "1–1"], "1–0"]);
  const kick = event(120, "Penalties", "goal", H, "x");
  assert.deepEqual(lineupView({ home: { starters: [{ player_id: "x", name: "x" }], subs: [] } }, [kick]).home.starters[0].goals, []);
  const { default: Sections, playerMoments } = await compile("components/PlayerMatchSections.jsx", {
    "../hooks/useMatchSection.js": (_match, family) => ({ data: family === "events" ? { events: [kick, event(52, "FirstHalf", "yellowcard", H, "x"), event(45, "SecondHalf", "substitution", H, "x"), event(94, "SecondHalf", "goal", H, "y")] } : family === "shots" ? KICKS : null }),
    "./MatchSections.jsx": { normalizeShots: (rows) => rows.map((s) => ({ ...s, playerId: "x", x: 94, y: 34 })) }, "./MatchAnalyses.jsx": { ZonePitch: () => null }, "./PlayerMatch.module.css": {}, "../services/match-clock.js": clock,
  });
  assert.deepEqual(playerMoments([kick, event(120, "Penalties", "yellowcard", H, "x")], "x").map((m) => m.kind), ["yellow"]);
  const html = renderToStaticMarkup(React.createElement(Sections, { match: named(1, 1), row: { playerId: "x", teamId: H, starter: true } }));
  const drawn = [...html.matchAll(/style="left:([\d.]+%)(?:;width:calc\(([\d.]+%))?/g)];
  // SH-14: booked at 45+7 and off at the break, he stands at half-time, where his bar ends.
  assert.deepEqual(drawn.map((m) => m.slice(1).filter(Boolean)), [["0%", "50%"], ["50%"], ["50%"]]);
  assert.match(html, /90′/);
  assert.equal(html.split("<circle").length - 1, 2);
});

/* ------------------------------------------------------------------- the club, the home page */

test("SH-16, SH-19: a club's goals by quarter of an hour follow the halves", () => {
  const games = [{ id: "m_1", status: "finished", date: "2026-10-17", home: { id: H, score: 5 }, away: { id: A, score: 0 }, shots: [
    goal(52, "first_half", H), goal(45, "second_half", H, { id: "s45" }), goal(46, null, H), goal(94, "second_half", H), goal(107, "extra_time", H), ...KICKS.slice(2),
  ] }];
  assert.deepEqual(clubSummary({ matches: games, teams: [] }, H).goalTimes, { for: [0, 0, 2, 1, 0, 2], against: [0, 0, 0, 0, 0, 0], observed: 5 });
});

test("SH-20: a shot of unknown half takes the halves away, not the match", () => {
  const review = (period) => reviewShots(match(0, 0, [shot(20, "first_half", H), shot(50, period, H), shot(70, "second_half", H)]));
  assert.deepEqual(review("second_half").periods.map(([key]) => key), ["all", "FirstHalf", "SecondHalf"]);
  assert.deepEqual(review(null).periods, []);
  assert.equal(shotWindow(review(null), "all").timeline.total.home.toFixed(1), "0.3");
});

test("SH-24: 105+2 of extra time stays before 106 of its second period, as the server orders them", () => {
  const told = [{ minute: 107, period: "ExtraTime" }, { minute: 106, period: "ExtraTime" }, { minute: 94, period: "SecondHalf" }, { minute: 12, period: "FirstHalf" }];
  assert.deepEqual([...told].sort(byClock).map((e) => e.minute), [12, 94, 107, 106]);
});

test("SH-23: on the home page, the totals under a shot's label are the match's at that shot", () => {
  const { timeline } = homeShotReview(match(1, 0, [goal(52, "first_half", H, { xg: 0.2 }), shot(48, "second_half", H, { xg: 0.5 }), shot(47, "second_half", A, { xg: 0.1 })]));
  assert.deepEqual(timeline.events.map((e) => [minuteOf(e), e.sofar]), [[47, { home: 0.2, away: 0.1 }], [48, { home: 0.7, away: 0.1 }], ["45+7", { home: 0.2, away: 0 }]]);
});

test("SH-19, SH-21: the xG chart of a match without a review", async () => {
  const { XgTimeline } = await compile("components/Charts.jsx", {
    "../services/format.js": { isNumber: Number.isFinite, number: String }, "../services/match-clock.js": clock, "../services/match-shots.js": { shotTrajectoryTagKeys: () => [] },
    "./UI.jsx": { Empty: () => null }, "./HoverCard.jsx": { useHoverBubble: () => ({ bind: () => ({}), bubble: null }) }, "../hooks/useBoxWidth.js": () => [null, 640],
  });
  const draw = (...shots) => renderToStaticMarkup(React.createElement(XgTimeline, { match: { ...named(1, 1), status: "finished", shots } }));
  assert.doesNotMatch(draw(shot(20, "first_half", H), shot(93, "second_half", H)), /data-extra-time/);
  assert.match(draw(shot(20, "first_half", H), shot(93, "extra_time", H)), /data-extra-time/);
  const one = (html) => html.split("<circle").length - 1;
  assert.equal(one(draw(...KICKS)), one(draw(...KICKS.slice(0, 2))));
});
