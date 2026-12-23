// The half of an event on the site (docs/FAILURE_MODES_SITE_HALVES.md, SH-1 to SH-13). Written before the code.
import assert from "node:assert/strict";
import test from "node:test";
import { gameStates } from "../dashboard/frontend/src/services/club-game-states.js";
import { halfTimeScore, homeShotReview, xgTimeline } from "../dashboard/frontend/src/services/home-insights.js";
import { byClock, halfOf, minuteOf } from "../dashboard/frontend/src/services/match-clock.js";
import { liveEventsToLineupEvents } from "../dashboard/frontend/src/services/match-live.js";
import { momentumPanels } from "../dashboard/frontend/src/services/match-momentum.js";
import { reviewShots } from "../dashboard/frontend/src/services/match-summary.js";
import { boardRows, cardsOf, lineupView } from "../dashboard/frontend/src/services/match-tabs.js";
import { compactHomePresentation } from "../backend/api/src/home-presentation.mjs";
import { compile } from "./support/render-component.mjs";

const H = "t_h", A = "t_a";
const match = (home, away, shots) => ({ home: { id: H, score: home }, away: { id: A, score: away }, shots });
const shot = (minute, period, teamId, extra = {}) => ({ id: `${period}-${minute}`, minute, period, teamId, xg: 0.1, ...extra });
const goal = (minute, period, teamId, extra) => shot(minute, period, teamId, { isGoal: true, ...extra });
const event = (minute, period, event_type, team_id, id, extra = {}) => ({ minute, period, event_type, team_id, player: { id, name: id }, ...extra });

test("SH-2, SH-3: the half comes from the period, else from a minute that proves it", () => {
  const of = (minute, period, minuteAdded) => halfOf({ minute, period, minuteAdded });
  assert.deepEqual([of(52, "FirstHalf"), of(45, "second_half"), of(95, "extra_time"), of(120, "Penalties")], ["first", "second", "other", "other"]);
  assert.deepEqual([of(44, null), of(45, null), of(60, null), of(61, null), of(45, null, 3), of(45, null, 0)], ["first", null, null, "second", "first", null]);
  // Past 90 without a period: stoppage or extra time.
  assert.deepEqual([of(95, null), of(null, null), of(undefined, "FirstHalf")], [null, null, "first"]);
});

test("SH-1, SH-2, SH-6: the order of a match, in either spelling of the fields", () => {
  const order = [
    { minute: 20, period: null }, { minute: 45, period: "FirstHalf", minuteAdded: 1 }, { minute: 45, period: "first_half", minute_added: 4 },
    { minute: 52, period: "FirstHalf" }, { minute: 48, period: null }, { minute: 45, period: "SecondHalf" }, { minute: 46, period: "second_half" },
    { minute: 95, period: "SecondHalf" }, { minute: 91, period: "ExtraTime" }, { minute: 106, period: "ExtraTime" }, { minute: 107, period: "extra_second_half" }, { minute: 1, period: "Penalties" },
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
  assert.deepEqual(cardsOf(events, match(2, 1)).map((c) => c.player.id), ["e", "f", "d"]);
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
    "../hooks/useMatchSection.js": () => null, "./MatchSections.jsx": {}, "./MatchAnalyses.jsx": {}, "./PlayerMatch.module.css": {}, "../services/match-clock.js": { byClock, minuteOf },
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
