// Where the analysis tools live (docs/FAILURE_MODES_TOOLS.md § 7 and 8), written before the code.
import assert from "node:assert/strict";
import test from "node:test";
import { isCurrent, itemHref, SECTIONS } from "../dashboard/frontend/src/components/navigation.js";
import { bench, redsAt, scorePath, toAttack } from "../dashboard/frontend/src/services/bench.js";
import { closest, duelHref, pairs, readDuel, replaceIn } from "../dashboard/frontend/src/services/duel.js";
import { hasBench } from "../dashboard/frontend/src/services/forecasts.js";
import { playerDirectoryView } from "../dashboard/frontend/src/services/player-leaderboard.js";
import { clearState } from "../dashboard/frontend/src/services/tool-state.js";

const items = SECTIONS.flatMap((section) => section.items || []),
  item = (key) => items.find((i) => i.key === key),
  lit = (path, query) => items.filter((i) => isCurrent(path, i, new URLSearchParams(query))).map((i) => i.key);
const href = (page) => `${page}?season=2026%2F2027&playersView=finds&clubsView=styles`;

test("PL-1 the tools of the players and clubs pages are in the menus", () => {
  assert.deepEqual(SECTIONS.find((s) => s.key === "players").items.map((i) => i.key), ["players", "finds", "replace", "compare", "transfer", "player-ranking"]);
  assert.deepEqual(SECTIONS.find((s) => s.key === "teams").items.map((i) => i.key), ["clubs", "nations", "styles"]);
  for (const view of ["finds", "compare", "transfer", "replace", "lists"]) assert.equal(playerDirectoryView(view), view);
  assert.equal(playerDirectoryView("anything"), "table");
});

test("the players menu follows the effective comparison, including links without a view", () => {
  const pair = "duel=p_217YMB,p_0pG7uM";
  for (const [query, expected] of [
    [pair, "compare"],
    [pair + "&playersView=finds", "compare"],
    ["duel=p_217YMB", "compare"],
    ["duel=p_217YMB&playersView=transfer", "transfer"],
    ["duel=bad&playersView=finds", "finds"],
    [pair + "&id=p_217YMB&playersView=compare", "players"],
  ]) assert.deepEqual(lit("/joueurs/", query), [expected], query);
});

test("PL-2 one page is lit, and each link opens its own view", () => {
  assert.deepEqual(lit("/joueurs/", ""), ["players"]);
  assert.deepEqual(lit("/joueurs/", "playersView=finds"), ["finds"]);
  assert.deepEqual(lit("/joueurs/", "playersView=compare&duel=p_217YMB"), ["compare"]);
  assert.deepEqual(lit("/joueurs/", "playersView=transfer&joueur=p_217YMB"), ["transfer"]);
  assert.deepEqual(lit("/joueurs/", "playersView=replace"), ["replace"]);
  assert.deepEqual(lit("/clubs/", "clubsView=styles"), ["styles"]);
  assert.deepEqual(lit("/clubs/", "clubsView=opposition"), ["clubs"]);
  assert.deepEqual(lit("/power-ranking/", "tab=nations"), ["power-nations"]);
  assert.deepEqual(items.filter((i) => isCurrent("/joueurs/", i)).map((i) => i.key), ["players"]);
  const query = (key) => new URL(itemHref(href, item(key)), "https://x.test").searchParams;
  assert.equal(query("finds").get("playersView"), "finds");
  assert.equal(query("compare").get("playersView"), "compare");
  assert.equal(query("replace").get("playersView"), "replace");
  assert.equal(query("transfer").get("playersView"), "transfer");
  assert.equal(query("players").get("playersView"), null);
  assert.equal(query("clubs").get("clubsView"), null);
  assert.equal(query("styles").get("clubsView"), "styles");
  assert.equal(query("players").get("season"), "2026/2027");
});

test("PL-3 the players an address compares", () => {
  assert.deepEqual(readDuel("p_217YMB,p_0pG7uM"), ["p_217YMB", "p_0pG7uM"]);
  assert.deepEqual(readDuel("p_217YMB"), ["p_217YMB"]);
  assert.deepEqual(readDuel("p_217YMB,p_217YMB, p_x,t_1cpjqO,p_v0000001"), ["p_217YMB", "p_v0000001"]);
  assert.equal(readDuel("p_aaaaaa,p_bbbbbb,p_cccccc,p_dddddd,p_eeeeee").length, 4);
  for (const none of [null, undefined, "", ","]) assert.deepEqual(readDuel(none), []);
  const f = { href: (page, params) => `${page}?${new URLSearchParams(params)}` };
  assert.equal(duelHref(f, "p_217YMB", "p_0pG7uM"), "/joueurs/?playersView=compare&duel=p_217YMB%2Cp_0pG7uM");
  assert.equal(duelHref(f, "p_217YMB"), "/joueurs/?playersView=compare&duel=p_217YMB");
});

test("PL-4 changing a side keeps the other in its place", () => {
  assert.deepEqual(replaceIn(["a", "b"], 0, "c"), ["c", "b"]);
  assert.deepEqual(replaceIn(["a", "b"], 1, "c"), ["a", "c"]);
  assert.deepEqual(replaceIn(["a"], 1, "c"), ["a", "c"]);
  assert.deepEqual(replaceIn([], 0, "c"), ["c"]);
  // Choosing the other side's player swaps them: never the same one twice.
  assert.deepEqual(replaceIn(["a", "b"], 0, "b"), ["b", "a"]);
});

const goals = [
  { kind: "goal", side: "home", minute: 12 },
  { kind: "red", side: "home", minute: 40 },
  { kind: "goal", side: "away", minute: 45, added: 2 },
  { kind: "goal", side: "away", minute: 70 },
  { kind: "goal", side: "away", minute: 90, added: 4 },
];

test("PL-5 the bench follows the real score, from the side chosen", () => {
  const home = scorePath(goals, "home"), away = scorePath(goals, "away");
  assert.deepEqual(home, [
    { from: 0, to: 12, gap: 0 },
    { from: 12, to: 45, gap: 1 },
    { from: 45, to: 70, gap: 0 },
    { from: 70, to: 94, gap: -1 },
    { from: 94, to: 95, gap: -2 },
  ]);
  assert.deepEqual(away.map((s) => s.gap), home.map((s) => -s.gap + 0));
  assert.deepEqual(scorePath([], "home"), [{ from: 0, to: 95, gap: 0 }]);
  // Two goals in the same minute leave no empty step, and events out of order are put back.
  assert.deepEqual(scorePath([{ kind: "goal", side: "home", minute: 30 }, { kind: "goal", side: "home", minute: 30 }, { kind: "goal", side: "away", minute: 5 }], "home"), [
    { from: 0, to: 5, gap: 0 },
    { from: 5, to: 30, gap: -1 },
    { from: 30, to: 95, gap: 1 },
  ]);
});

const model = { version: "inplay-v3", profile: [0.135, 0.141, 0.156, 0.183, 0.16, 0.165, 0.06], down: 0.545, up: 1.605, ahead: 1, behind: 1 };

test("PL-6 the minutes to attack are those where the advice was to attack at the real score", () => {
  const game = bench({ rates: [1.5, 1.2], model, tempo: { close: [0.7, 0.7], open: [1.4, 1.4] } });
  const steps = scorePath(goals, "home");
  let by = 0;
  for (const s of steps) for (let m = s.from; m < Math.min(90, s.to); m++) by += game.advice(m, s.gap) === "open";
  assert.equal(toAttack(game.advice, steps), by);
  assert.ok(by > 0 && by < 90);
  const still = bench({ rates: [1.5, 1.2], model, tempo: { close: [1, 1], open: [1, 1] } });
  assert.equal(toAttack(still.advice, steps), 0);
  // Stoppage time is outside the ninety minutes counted.
  assert.equal(toAttack(() => "open", steps), 90);
});

test("PL-9 a dismissal counts from its minute, on the right side", () => {
  assert.deepEqual(redsAt(goals, "home", 39), [0, 0]);
  assert.deepEqual(redsAt(goals, "home", 40), [1, 0]);
  assert.deepEqual(redsAt(goals, "away", 80), [0, 1]);
  assert.deepEqual(redsAt(undefined, "home", 80), [0, 0]);
});

test("LK-6 leaving a tool takes only its own settings out of the address", () => {
  const shape = { poste: "O", moins: [900, 180, 2100] };
  assert.equal(clearState(shape, "?season=2026%2F2027&playersView=table&poste=M&moins=300"), "?season=2026%2F2027&playersView=table");
  assert.equal(clearState(shape, "?poste=M"), "");
  assert.equal(clearState(shape, ""), "");
});

test("PL-7 no bench without goal rates, nor after extra time", () => {
  const live = { status: "finished", rates: { home: 1.4, away: 1.2 }, inplay: { profile: model.profile, down: 0.5, up: 1.6 } };
  assert.equal(hasBench(live), true);
  assert.equal(hasBench({ ...live, status: "not_started" }), true);
  assert.equal(hasBench({ ...live, extraTime: true }), false);
  assert.equal(hasBench({ ...live, rates: undefined }), false);
  assert.equal(hasBench({ ...live, inplay: null }), false);
  for (const none of [null, undefined]) assert.equal(hasBench(none), false);
});

const ranked = [["a", "winger", 80], ["b", "centre_back", 79], ["c", "winger", 78], ["d", "winger", 77, true], ["e", "centre_back", 70], ["f", "winger", 60], ["g", "goalkeeper", 59]].map(([playerId, positionKey, score, provisional]) => ({ playerId, positionKey, score, provisional: !!provisional }));

test("PL-10 pairs follow each other at their position, each player once", () => {
  const ids = (list) => list.map((pair) => pair.map((r) => r.playerId).join(""));
  // Nine points apart, two centre-backs are no close call.
  assert.deepEqual(ids(pairs(ranked, 10)), ["ac"]);
  assert.deepEqual(ids(pairs([...ranked, { playerId: "h", positionKey: "goalkeeper", score: 58 }], 10)), ["ac", "gh"]);
  assert.deepEqual(ids(pairs(ranked, 1)), ["ac"]);
  for (const none of [undefined, null, []]) assert.deepEqual(pairs(none, 3), []);
});

test("PL-10 the nearest by score, never himself nor a provisional rank", () => {
  const wingers = ranked.filter((r) => r.positionKey === "winger");
  assert.deepEqual(closest(wingers, "c", 5).map((r) => r.playerId), ["a", "f"]);
  assert.deepEqual(closest(wingers, "c", 1).map((r) => r.playerId), ["a"]);
  assert.deepEqual(closest(wingers, "zz", 5), []);
  assert.deepEqual(closest(undefined, "c", 5), []);
});
