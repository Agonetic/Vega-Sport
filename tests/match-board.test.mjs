// The Board of a finished match (services/match-board.js): one clock, who is on the pitch, what was done so far.
import assert from "node:assert/strict";
import test from "node:test";
import {
  boardClock,
  boardEnd,
  boardMoments,
  boardTotals,
  chanceSteps,
  chancesAt,
  elevenAt,
  onBoard,
  onHalf,
  touchSurface,
} from "../dashboard/frontend/src/services/match-board.js";

test("added time stays in its half, and the second half starts after the first", () => {
  const at = (minute, period, minuteAdded) => boardClock({ minute, period, minuteAdded });
  assert.equal(at(null, "FirstHalf"), null);
  assert.ok(at(45, "FirstHalf", 3) > 45 && at(45, "FirstHalf", 12) < at(46, "SecondHalf"));
  assert.equal(at(48, "FirstHalf"), at(45, "FirstHalf", 3), "a source that counts on");
  assert.equal(at(48, "FIRST_HALF"), at(45, "FirstHalf", 3));
  assert.ok(at(107, "extra_first_half") < at(105, "extra_second_half"));
  assert.ok(at(90, "SecondHalf", 10) > at(90, "SecondHalf", 1));
  assert.ok(at(44, "SecondHalf") < 46 && at(44, "SecondHalf") > at(45, "FirstHalf", 5));
});

const match = { home: { id: "h" }, away: { id: "a" } };
const shot = (id, over) => ({ id, side: "home", minute: 10, period: "FirstHalf", playerId: "p1", player: "One", shotXg: 0.2, onTarget: true, ...over });
const review = (rows, spots = {}) => ({ rows, sources: new Map(rows.map((r) => [r.id, spots[r.id] || { x: 95, y: 34 }])) });

test("SH-25: the restart substitute is on the pitch for his first shot, even when the second half starts at 45", () => {
  const player = { id: "p1", name: "One", x: 0.1, y: 0.5 };
  const lineup = { starters: [player] };
  const change = { team_id: "h", event_type: "substitution", minute: 46, player, sub_in_player: { id: "p2", name: "Two" } };
  const last = boardClock({ period: "FirstHalf", minute: 45, minuteAdded: 15 });
  for (const minute of [45, 46]) {
    const goal = shot("2", { minute, period: "SecondHalf", goal: true, playerId: "p2", score: "1–0" });
    const moments = boardMoments(match, review([goal]), [change]);
    const at = (time) => elevenAt(lineup, moments, "home", time).map(p => [p.player.id, p.goals]);
    assert.deepEqual(at(last), [["p1", 0]]);
    assert.deepEqual(at(boardClock(goal)), [["p2", 1]]);
    assert.deepEqual(moments.map(m => m.kind), ["change", "goal"]);
  }
  assert.ok(boardClock({ ...change, period: "first_half" }) < last);
  assert.ok(boardClock({ ...change, minute_added: 2 }) < last);
});

test("the board awards the earlier goal first across both added-time encodings", () => {
  const finished = { home: { id: "h", score: 1 }, away: { id: "a", score: 1 } };
  for (const [period, end] of [["first_half", 45], ["second_half", 90], ["extra_first_half", 105], ["extra_second_half", 120]]) {
    const early = { event_type: "goal", period, minute: end + 2, team_id: "h" };
    for (const field of ["minute_added", "minuteAdded"]) {
      const late = { event_type: "goal", period, minute: end, [field]: 6, team_id: "a" };
      for (const events of [[early, late], [late, early]]) {
        const [first, last] = boardMoments(finished, null, events);
        assert.deepEqual([first.score, last.score], ["1–0", "1–1"], period);
        assert.equal(first.side, "home");
        assert.ok(first.at < last.at, field);
      }
    }
  }
});

test("an own goal counts for the other side, a second yellow card is one dismissal, a card to the bench is left out", () => {
  const card = (event_type, player, minute = 60) => ({ event_type, minute, period: "SecondHalf", team_id: "a", player });
  const moments = boardMoments(match, review([shot("1", { goal: true, ownGoal: true, side: "away", minute: 30 })]), [
    card("secondyellow", { id: "p9", name: "Nine" }), card("redcard", { id: "p9", name: "Nine" }), card("yellowcard", null),
    { event_type: "substitution", minute: 70, period: "SecondHalf", team_id: "h", player: { id: "p1", name: "One" }, sub_in_player: { id: "p2", name: "Two" } },
  ]);
  assert.deepEqual(moments.map((m) => m.kind), ["goal", "card", "change"]);
  assert.deepEqual([moments[0].side, moments[0].gains, moments[0].from], ["away", "home", null]);
  assert.equal(moments[1].card, "red");
  assert.equal(boardEnd(moments), 90.6);
  assert.equal(boardEnd([], true), 120.6);
});

test("the eleven at a minute: who came on holds the place, who was sent off leaves it", () => {
  const lineup = { starters: [{ id: "p1", x: 0.5, y: 0.5 }, { id: "p3", x: 0.2, y: 0.5 }, { id: "p4", x: null }], bench: [{ id: "p2", name: "Two" }] };
  const moments = [
    { kind: "goal", at: 5, side: "home", playerId: "p1" },
    { kind: "change", at: 60, side: "home", playerId: "p1", cameOn: { id: "p2" } },
    { kind: "card", at: 70, side: "home", playerId: "p3", card: "red" },
  ];
  const ids = (at) => elevenAt(lineup, moments, "home", at).map((p) => p.player.id);
  assert.deepEqual([ids(10), ids(65), ids(80)], [["p1", "p3"], ["p2", "p3"], ["p2"]]);
  assert.equal(elevenAt(lineup, moments, "home", 10)[0].goals, 1);
  assert.deepEqual(elevenAt(null, moments, "home", 90), []);
});

test("the two sides face each other: each attacks the other's goal", () => {
  assert.deepEqual([onBoard({ x: 100, y: 30 }, "home"), onBoard({ x: 100, y: 30 }, "away")], [{ x: 100, y: 38 }, { x: 5, y: 30 }]);
  const keeper = { x: 0.1, y: 0.5 };
  assert.deepEqual([onHalf(keeper, "home"), onHalf(keeper, "away")], [{ x: 5.5, y: 34 }, { x: 99.5, y: 34 }]);
});

test("shot places stay on the pitch without inventing half a blocked endpoint or changing the box count", () => {
  const spots = {
    1: { x: 87, y: 72.2, isBlocked: true, blockedX: 92, goalY: 23 },
    2: { x: 108, y: 32, isBlocked: true, blockedX: 112, blockedY: -2, insideBox: false },
  };
  const moments = boardMoments(match, review([shot("1"), shot("2")], spots), []);
  assert.deepEqual(onBoard(moments[0].from, "home"), { x: 87, y: 0 });
  assert.equal(moments[0].to, null);
  assert.deepEqual(onBoard(moments[1].to, "away"), { x: 0, y: 0 });
  assert.equal(boardTotals(moments, 90).home.box, 0);
  const blocked = boardMoments(match, review([shot("1")], { 1: { type: "BlockedShot", goalY: 23 } }), []);
  assert.equal(blocked[0].to, null);
});

test("the figures so far: own goals and shots without a player are not a side's shots", () => {
  const moments = boardMoments(match, review([
    shot("1"), shot("2", { minute: 20, onTarget: false }), shot("3", { minute: 21, playerId: undefined }), shot("4", { minute: 22, goal: true, ownGoal: true }),
  ], { 2: { x: 70, y: 34 } }), []);
  assert.deepEqual(boardTotals(moments, 15).home, { shots: 1, framed: 1, xg: 0.2, box: 1, cards: 0 });
  const { shots, framed, box, xg } = boardTotals(moments, 90).home;
  assert.deepEqual([shots, framed, box, Number(xg.toFixed(2))], [2, 1, 1, 0.6]);
});

test("the probabilities step at a goal and hold their last value", () => {
  const points = [{ minute: 0, home: 0.5, score: [0, 0] }, { minute: 10, home: 0.8, score: [1, 0] }];
  assert.deepEqual(chanceSteps(points).map((p) => [p.minute, p.home]), [[0, 0.5], [10, 0.5], [10, 0.8]]);
  assert.deepEqual([chancesAt(points, 9).home, chancesAt(points, 99).home, chancesAt(null, 5)], [0.5, 0.8, null]);
});

test("the touches become a surface between 0 and 1, highest where he played", () => {
  const surface = touchSurface({ cells: [[15, 0, 4]], grid: { cell_length_m: 105 / 16, cell_width_m: 68 / 12 } });
  assert.equal(Math.max(...surface.flat()), 1);
  assert.ok(surface.at(-1)[1] > 0.5 && surface[0].at(-1) < 0.01);
});
