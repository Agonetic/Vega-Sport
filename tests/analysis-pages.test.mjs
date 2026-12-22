// What each « Analyse » view reads from the site's data (gallery 02, 04, 10 and 15).
// Failure modes, written before the code:
//  1. Threat: a corner and a pass from a restart are set pieces. Counted as open play, they
//     credit the side that never passed its way through. A pass that loses threat adds none.
//  2. Threat bins cover the whole match, added time included, and keep every pass once.
//  3. A receiver the feed does not name must not become a player called « null ».
//  4. A finished match without a forecast, or without xG, has no verdict of that kind. It
//     leaves the counts instead of being counted as a favourite's defeat.
//  5. « The favourites won N » is compared with what their chances announced, not with all
//     the matches, and a draw is not a favourite's win.
//  6. « Contradicts the chances » needs a real xG gap: 1.1 against 1.0 contradicts nothing.
//  7. A match's own goals and shoot-out do not change who created more.
//  8. Age: read at the middle of the season, from the birth date. Without one, no curve.
//  9. Nation lines: a player without a score is left out, a line with nobody is unknown, and
//     the eleven never uses one player twice or two goalkeepers.
// 10. The Elo gained in a match is the difference with the previous date. Two matches on one
//     date, or a match without an Elo after it, have no gain. Before September 2021 the
//     history joins two scales, so nothing is read there.
import test from "node:test";
import assert from "node:assert/strict";
import {
  threatBins,
  threatLedger,
  threatLinks,
  threatMoves,
  threatTotal,
} from "../dashboard/frontend/src/services/threat-map.js";
import {
  dayReview,
  matchVerdict,
} from "../dashboard/frontend/src/services/day-review.js";
import {
  ageInSeason,
  aheadAtAge,
  eloGains,
  lineRanks,
  nationLines,
  swapPosition,
} from "../dashboard/frontend/src/services/level-analysis.js";

const near = (a, b, by = 1e-9) =>
  assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const act = (over) => ({
  side: "home",
  name: "A. One",
  to: "B. Two",
  moved: true,
  kind: "pass",
  minute: 10,
  x: 50,
  y: 50,
  ex: 80,
  ey: 50,
  gain: 0.1,
  xt: 0.1,
  ...over,
});
const lens = {
  length: 90,
  actions: [
    act({}),
    act({ minute: 12, gain: -0.05, xt: 0, name: "B. Two", to: "A. One" }),
    act({ minute: 40, kind: "corner", gain: 0.2, xt: 0.2 }),
    act({ minute: 41, restart: true, gain: 0.3, xt: 0.3 }),
    act({ minute: 89.999, to: null, gain: 0.02, xt: 0.02 }),
    act({
      side: "away",
      name: "C. Three",
      to: "D. Four",
      gain: 0.05,
      xt: 0.05,
    }),
    act({ moved: false, xt: null, gain: null, kind: "loss" }),
  ],
};

test("set pieces stay out of open play until asked for", () => {
  near(threatTotal(threatMoves(lens.actions, "home")), 0.12);
  near(
    threatTotal(threatMoves(lens.actions, "home", { setPieces: true })),
    0.62,
  );
  near(threatTotal(threatMoves(lens.actions, "away")), 0.05);
});

test("the bins keep every pass once, to the last minute", () => {
  const bins = threatBins(lens, { width: 3, setPieces: true });
  assert.equal(bins.length, 30);
  near(
    bins.reduce((t, b) => t + b.home, 0),
    0.62,
  );
  near(
    bins.reduce((t, b) => t + b.away, 0),
    0.05,
  );
  near(bins.at(-1).home, 0.02);
});

test("who creates, who receives, and who finds whom", () => {
  const moves = threatMoves(lens.actions, "home");
  const ledger = threatLedger(moves);
  assert.deepEqual(
    ledger.map((r) => r.name),
    ["A. One", "B. Two"],
  );
  near(ledger[0].creates, 0.12);
  near(ledger[0].receives, 0);
  near(ledger[1].receives, 0.1);
  const links = threatLinks(moves);
  assert.deepEqual(
    links.map((l) => [l.from, l.to, l.passes]),
    [
      ["A. One", "B. Two", 1],
      ["B. Two", "A. One", 1],
    ],
  );
});

const match = (over) => ({
  id: "m_1",
  home: { score: 2, xg: 0.6 },
  away: { score: 1, xg: 1.9 },
  before: { home: 0.25, draw: 0.25, away: 0.5 },
  ...over,
});

test("a match's verdict: how surprising, how deserved", () => {
  const v = matchVerdict(match());
  assert.equal(v.result, "home");
  assert.equal(v.favourite, "away");
  near(v.chance, 0.25);
  assert.ok(v.deserved < 0.2);
  assert.equal(v.contradicts, true);
  near(v.xgGap, -1.3);
  assert.equal(
    matchVerdict(
      match({ home: { score: 2, xg: 1.1 }, away: { score: 1, xg: 1.2 } }),
    ).contradicts,
    false,
  );
  assert.equal(matchVerdict(match({ before: null })).chance, null);
  assert.equal(
    matchVerdict(match({ away: { score: 1, xg: null } })).deserved,
    null,
  );
  assert.equal(matchVerdict(match({ home: { score: null, xg: 1 } })), null);
});

test("a day against what was expected of it", () => {
  const review = dayReview([
    match(),
    match({
      id: "m_2",
      home: { score: 3, xg: 2.4 },
      away: { score: 0, xg: 0.3 },
      before: { home: 0.7, draw: 0.2, away: 0.1 },
    }),
    match({
      id: "m_3",
      home: { score: 1, xg: 1 },
      away: { score: 1, xg: 1 },
      before: { home: 0.6, draw: 0.3, away: 0.1 },
    }),
    match({ id: "m_4", before: null }),
    match({ id: "m_5", home: { score: null } }),
  ]);
  assert.equal(review.forecast, 3);
  assert.equal(review.favouritesWon, 1);
  near(review.favouritesExpected, 0.5 + 0.7 + 0.6);
  assert.equal(review.surprise.id, "m_1");
  assert.equal(review.contradictions, 2);
  assert.equal(review.withXg, 4);
  const empty = dayReview([]);
  assert.equal(empty.surprise, null);
  assert.equal(empty.forecast, 0);
});

test("an age is read at the middle of the season", () => {
  near(ageInSeason("2007-07-13", "2026/2027"), 19.5, 0.05);
  assert.equal(ageInSeason(null, "2026/2027"), null);
  assert.equal(ageInSeason("2007-07-13", "2026"), null);
});

const p = (id, positionKey, score, minutes = 300) => ({
  id,
  name: id,
  positionKey,
  score,
  minutes,
});
test("a nation's lines and its eleven", () => {
  const squad = [
    p("g1", "goalkeeper", 70),
    p("g2", "goalkeeper", 65),
    p("d1", "centre_back", 60),
    p("d2", "centre_back", 58),
    p("d3", "full_back", 62),
    p("d4", "full_back", 50),
    p("d5", "centre_back", 40),
    p("m1", "central_midfielder", 66),
    p("m2", "defensive_midfielder", 64),
    p("m3", "central_midfielder", 40),
    p("f1", "winger", 72),
    p("f2", "attacking_midfielder", 68),
    p("f3", "centre_forward", 74),
    p("f4", "centre_forward", null),
  ];
  const lines = nationLines(squad);
  assert.deepEqual(
    lines.map((l) => l.key),
    ["goal", "defence", "midfield", "attack"],
  );
  near(lines[0].score, 70);
  near(lines[1].score, (60 + 58 + 62 + 50) / 4);
  near(lines[3].score, (72 + 68 + 74) / 3);
  assert.equal(
    nationLines(squad.filter((q) => q.positionKey !== "goalkeeper"))[0].score,
    null,
  );
  const eleven = lines.flatMap((l) => l.players);
  assert.equal(eleven.length, 11);
  assert.equal(new Set(eleven.map((q) => q.id)).size, 11);
  assert.equal(eleven.filter((q) => q.positionKey === "goalkeeper").length, 1);
  assert.ok(!eleven.some((q) => q.id === "f4"));
});

test("the Elo each match gained or cost", () => {
  const game = (date, over = {}) => ({
    date,
    status: "finished",
    home: { id: "t_f" },
    away: { id: "t_x" },
    homeScore: 1,
    awayScore: 0,
    ...over,
  });
  const elo = [
    { date: "2020-01-01", elo: 1500 },
    { date: "2021-09-02", elo: 2000 },
    { date: "2021-09-05", elo: 2010 },
    { date: "2021-10-01", elo: 2004 },
    { date: "2021-11-01", elo: 2009 },
  ];
  const gains = eloGains("t_f", elo, [
    game("2021-09-05"),
    game("2021-10-01", { homeScore: 0, awayScore: 1 }),
    game("2021-11-01"),
    game("2021-11-01", { away: { id: "t_y" } }),
    game("2021-12-01"),
    game("2020-01-01"),
  ]);
  assert.deepEqual(
    gains.map((g) => [g.match.date, g.gain]),
    [
      ["2021-09-05", 10],
      ["2021-10-01", -6],
    ],
  );
});

// The swap model reads a player's most played role over two seasons, in seven roles; the
// ranking gives his position of the season, in nine. Candidates taken from the ranking's
// position can all be refused (Lamine Yamal: ranked attacking midfielder, read as a forward).
test("swap candidates come from the role the model reads", () => {
  assert.equal(
    swapPosition("centre_forward", "attacking_midfielder"),
    "centre_forward",
  );
  assert.equal(
    swapPosition("winger", "attacking_midfielder"),
    "attacking_midfielder",
  );
  assert.equal(swapPosition("winger", "wide_midfielder"), "wide_midfielder");
  assert.equal(swapPosition("winger", "centre_forward"), "winger");
  assert.equal(swapPosition("goalkeeper", "goalkeeper"), "goalkeeper");
  assert.equal(
    swapPosition(null, "full_back"),
    "full_back",
    "no answer yet: the ranking's",
  );
  assert.equal(swapPosition(null, null), null);
});

// A nation short of ranked players in one line is left out of that line only: counting full
// squads alone put France « 8th of 8 » in midfield when ten nations have a midfield.
test("a line is ranked among the nations that have it complete", () => {
  const side = (id, goal, attack) => ({
    id,
    players: [
      ...(goal
        ? [{ id: `${id}g`, positionKey: "goalkeeper", score: goal }]
        : []),
      ...attack.map((score, i) => ({
        id: `${id}a${i}`,
        positionKey: "winger",
        score,
      })),
    ],
  });
  const ranks = lineRanks(
    [
      side("fr", 60, [70, 70, 70]),
      side("es", 65, [80, 60]),
      side("ma", null, [75, 75, 75]),
      side("it", 60, [50, 50, 50]),
    ],
    "fr",
  );
  assert.deepEqual(
    ranks[0],
    { key: "goal", rank: 2, count: 3 },
    "ties share the rank",
  );
  assert.deepEqual(
    ranks[3],
    { key: "attack", rank: 2, count: 3 },
    "Spain has two forwards only",
  );
  assert.deepEqual(ranks[1], { key: "defence", rank: null, count: 0 });
  assert.equal(lineRanks([], "fr"), null);
});

// « None of the 8 best had it at his age » was written for a goalkeeper ranked 1,037th in a past
// season: his latest season was read instead of the page's, and peers with no season on record
// at that age counted as beaten.
test("the peers who had already done better at a player's age", () => {
  const at = (...points) =>
    points.map(([season, age, score]) => ({ season, age, score }));
  const curves = new Map([
    ["me", at(["2023/2024", 21, 55], ["2026/2027", 24, 72])],
    ["a", at(["2022/2023", 20, 60])],
    ["b", at(["2025/2026", 24.4, 68])],
    ["c", at(["2024/2025", 29, 80])],
  ]);
  assert.deepEqual(aheadAtAge(curves, "me", "2023/2024"), {
    known: 1,
    ahead: 1,
  });
  assert.deepEqual(aheadAtAge(curves, "me", "2026/2027"), {
    known: 2,
    ahead: 0,
  });
  assert.equal(aheadAtAge(curves, "me", "2020/2021"), null);
  assert.equal(aheadAtAge(curves, "nobody", "2026/2027"), null);
  assert.equal(aheadAtAge(null, "me", "2026/2027"), null);
});
