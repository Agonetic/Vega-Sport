// What a provider leaves out of a match (services/match-gaps.js). Seen on 23 December 2026 on
// Dila Gori–Apollon Limassol (m_v0762063) and on a third of the European matches of the season.
//
// Failure modes (written before the code):
//  P1 every starter of a side at (0, 0) or without a position → stands in his formation's line.
//  P2 one side placed, the other not                          → only the second one is rebuilt.
//  P3 a real (0, y) or (x, 0)                                 → kept: only (0, 0) means « none ».
//  P4 no formation, or one that does not count the eleven     → lines read from the position codes.
//  P5 neither formation nor codes                             → no place is invented.
//  X1 xG at 0–0 while the match has no shot                   → no measure: not shown as 0.00.
//  X2 xG at 0–0 with shots, or 0.00 on one side only          → a measure: kept.
//  G1 a goal event of a player whose figures say « own goal » → counts for the other side.
//  G2 a goal event of a player without a goal                 → what the final score settles, alone.
//  G3 the goals go past the score after the 90th minute       → extra time, never a contradiction.
//  G4 the goals contradict the score                          → no running score is given.
//  G5 no event, no player figures, an unknown team            → an empty list, never an exception.
import test from "node:test";
import assert from "node:assert/strict";
import {
  matchTimeline,
  measuredXg,
  placeStarters,
  withoutEmptyXg,
} from "../dashboard/frontend/src/services/match-gaps.js";
import {
  lineupView,
  playerRows,
} from "../dashboard/frontend/src/services/match-tabs.js";
import { navMatch } from "../dashboard/frontend/src/services/match-nav.js";

const eleven = (codes, at = () => ({ x: 0, y: 0 })) =>
  codes.map((positionId, i) => ({ id: `p${i}`, positionId, ...at(i) }));
const DILA = [11, 38, 32, 65, 36, 34, 85, 65, 105, 85, 85];
const APOLLON = [11, 38, 32, 75, 36, 34, 75, 75, 105, 105, 105];
const lines = (players) =>
  Object.values(Object.groupBy(players, (p) => p.x))
    .sort((a, b) => a[0].x - b[0].x)
    .map((line) => line.length);

test("P1 a side without positions stands in its formation", () => {
  const home = placeStarters(eleven(DILA), "4231");
  assert.equal(home.schematic, true);
  assert.deepEqual(lines(home.starters), [1, 4, 2, 3, 1]);
  assert.deepEqual(
    lines(placeStarters(eleven(APOLLON), "4-3-3").starters),
    [1, 4, 3, 3],
  );
  // As the provider places a 4-2-3-1: the right back (32) at 0.88, the left one (38) at 0.13.
  const at = (code) => home.starters.find((p) => p.positionId === code);
  assert.deepEqual([at(11).x, at(11).y], [0.1, 0.5]);
  assert.deepEqual(
    [at(32).y, at(34).y, at(36).y, at(38).y],
    [0.88, 0.63, 0.38, 0.13],
  );
  // No two players share a place, and all are on the pitch.
  for (const side of [home, placeStarters(eleven(APOLLON), "433")]) {
    assert.equal(new Set(side.starters.map((p) => `${p.x}:${p.y}`)).size, 11);
    assert.ok(
      side.starters.every((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1),
    );
  }
  const missing = placeStarters(
    eleven(DILA, () => ({ x: null, y: undefined })),
    "4231",
  );
  assert.deepEqual(lines(missing.starters), [1, 4, 2, 3, 1]);
});

test("P2-P3 real positions are left alone", () => {
  const placed = eleven(DILA, (i) => ({ x: i / 11, y: 0.5 }));
  assert.deepEqual(placeStarters(placed, "4231"), {
    starters: placed,
    schematic: false,
  });
  const payload = {
    home: {
      formation: "4231",
      starters: DILA.map((position_id, i) => ({
        player_id: `h${i}`,
        position_id,
        pitch_x: 0.1 + i / 20,
        pitch_y: 0.4,
      })),
    },
    away: {
      formation: "433",
      starters: APOLLON.map((position_id, i) => ({
        player_id: `a${i}`,
        position_id,
        pitch_x: 0,
        pitch_y: 0,
      })),
    },
  };
  const view = lineupView(payload);
  assert.equal(view.home.schematic, false);
  assert.equal(view.home.starters[3].x, 0.1 + 3 / 20);
  assert.equal(view.away.schematic, true);
  assert.deepEqual(lines(view.away.starters), [1, 4, 3, 3]);
});

test("P4 a formation that does not count the eleven gives way to the position codes", () => {
  for (const formation of [null, "", "442", "4-2-3-1-1", "x"])
    assert.deepEqual(
      lines(
        placeStarters(eleven(DILA), formation === "442" ? "44" : formation)
          .starters,
      ),
      [1, 4, 2, 3, 1],
    );
  // Codes of a usual line (2: midfielder) take the places the formation leaves them.
  const odd = placeStarters(
    eleven([11, 65, 2, 34, 35, 36, 85, 85, 105, 85, 2]),
    "3241",
  );
  assert.deepEqual(lines(odd.starters), [1, 3, 2, 4, 1]);
  // Ten men named, an eleven without a keeper: still nobody on top of another.
  for (const codes of [DILA.slice(0, 10), DILA.slice(1)]) {
    const side = placeStarters(eleven(codes), "4231").starters;
    assert.equal(new Set(side.map((p) => `${p.x}:${p.y}`)).size, codes.length);
  }
});

test("P5 without a formation or a code nobody is placed", () => {
  const side = placeStarters(eleven(Array(11).fill(null)), null);
  assert.equal(side.schematic, false);
  assert.ok(side.starters.every((p) => p.x === null && p.y === null));
  assert.deepEqual(placeStarters([], "433"), {
    starters: [],
    schematic: false,
  });
});

test("X1-X2 an xG of 0-0 without a shot is not a measure", () => {
  assert.deepEqual(measuredXg(0, 0), [null, null]);
  assert.deepEqual(measuredXg(0, 1.2), [0, 1.2]);
  assert.deepEqual(measuredXg(undefined, "1"), [null, null]);
  const row = (home, away) =>
    navMatch({
      id: "m",
      home_team: {},
      away_team: {},
      xg_home: home,
      xg_away: away,
    });
  assert.deepEqual([row(0, 0).home.xg, row(0, 0).away.xg], [null, null]);
  assert.deepEqual([row(0, 0.4).home.xg, row(0, 0.4).away.xg], [0, 0.4]);

  const item = (key, home, away) => ({ key, home, away });
  const xg = [
    item("expected_goals", "0.00", "0.00"),
    item("expected_goals_non_penalty", "0.00", "0.00"),
  ];
  const stats = (...groups) => ({
    match_id: "m",
    periods: [{ period: "All", groups: groups.map((items) => ({ items })) }],
  });
  assert.deepEqual(withoutEmptyXg(stats(xg)).periods, []);
  assert.deepEqual(
    withoutEmptyXg(stats(xg, [item("yellow_cards", "3", "2")])).periods[0]
      .groups,
    [{ items: [item("yellow_cards", "3", "2")] }],
  );
  for (const kept of [
    stats(xg, [item("total_shots", "4", "0")]),
    stats([item("expected_goals", "0.00", "1.10")]),
    { periods: [] },
    null,
  ])
    assert.equal(withoutEmptyXg(kept), kept);

  const player = (stats) => ({ player: { id: "p" }, stats: [{ stats }] });
  const figure = (key, value) => ({ key, stat: { value } });
  const bare = {
    a: figure("expected_goals", 0),
    b: figure("expected_assists", 0),
    c: figure("minutes_played", 90),
  };
  assert.deepEqual(
    playerRows([player(bare)]).map((r) => [r.xg, r.xa, r.minutes]),
    [[null, null, 90]],
  );
  // One shot in the whole match: every zero of its players is a measure again.
  const [first] = playerRows([
    player(bare),
    player({ ...bare, d: figure("total_shots", 1) }),
  ]);
  assert.deepEqual([first.xg, first.xa], [0, 0]);
});

const match = (home, away) => ({
  home: { id: "H", score: home },
  away: { id: "A", score: away },
});
const goal = (team_id, id, minute, more) => ({
  event_type: "goal",
  team_id,
  minute,
  player: { id, name: id },
  period: minute > 45 ? "SecondHalf" : "FirstHalf",
  is_own_goal: false,
  ...more,
});
const figures = (list) =>
  Object.entries(list).map(([id, [goals, ownGoals]]) => ({
    id,
    goals,
    ownGoals,
  }));
const told = ({ rows }) =>
  rows
    .filter((r) => r.kind === "goal")
    .map((r) => [r.player, r.side, r.ownGoal, r.score]);

test("G1 a player whose figures say own goal scored for the other side", () => {
  const events = [
    goal("A", "Thomas", 14),
    goal("H", "Kikabidze", 51),
    goal("A", "Ozbolt", 88),
  ];
  const timeline = matchTimeline(
    events,
    match(0, 3),
    figures({ Thomas: [1, null], Kikabidze: [null, 1], Ozbolt: [1, null] }),
  );
  assert.deepEqual(told(timeline), [
    ["Thomas", "away", false, "0–1"],
    ["Kikabidze", "home", true, "0–2"],
    ["Ozbolt", "away", false, "0–3"],
  ]);
  assert.equal(timeline.halfTime, "0–1");
  const view = lineupView(
    { home: { starters: [{ player_id: "Kikabidze" }] } },
    events,
    figures({ Kikabidze: [null, 1] }),
  );
  assert.deepEqual(
    [view.home.starters[0].goals, view.home.starters[0].ownGoals],
    [[], [51]],
  );
});

test("G2 the final score settles a goal event without a scorer, when it can", () => {
  const cska = matchTimeline(
    [
      goal("A", "Peretz", 12),
      goal("A", "Sokler", 61),
      goal("H", "Sensi", 66),
      goal("H", "Lapoukhov", 69),
    ],
    match(1, 3),
    figures({ Peretz: [1], Sokler: [1], Sensi: [1], Lapoukhov: [null] }),
  );
  assert.deepEqual(told(cska).at(-1), ["Lapoukhov", "home", true, "1–3"]);
  const shamrock = matchTimeline(
    [
      goal("H", "Burke", 29),
      goal("A", "Jaime", 41),
      goal("H", "Greene", 41),
      goal("H", "Lopes", 55),
      goal("A", "Yago", 57),
      goal("H", "Greene", 57),
    ],
    match(3, 1),
    figures({
      Burke: [1],
      Jaime: [1],
      Greene: [null],
      Lopes: [1],
      Yago: [null, 1],
    }),
  );
  assert.deepEqual(
    told(shamrock).map((g) => g[0]),
    ["Burke", "Jaime", "Lopes", "Yago"],
  );
  assert.equal(told(shamrock).at(-1)[3], "3–1");
});

test("G3 goals after the 90th minute are extra time's", () => {
  const { rows, extraTime } = matchTimeline(
    [
      goal("H", "Guga", 40),
      goal("H", "Goldar", 91),
      goal("H", "Biel", 93),
      goal("H", "Correia", 117),
    ],
    match(2, 0),
    figures({ Guga: [1], Goldar: [1], Biel: [1], Correia: [1] }),
  );
  assert.equal(extraTime, true);
  assert.deepEqual(
    rows.map((r) => [r.score, r.extra]),
    [
      ["1–0", false],
      ["2–0", false],
      ["3–0", true],
      ["4–0", true],
    ],
  );
});

test("G4 goals that contradict the score give no running score", () => {
  const timeline = matchTimeline(
    [goal("H", "a", 10), goal("H", "b", 20)],
    match(0, 1),
    figures({ a: [1], b: [1] }),
  );
  assert.deepEqual(
    told(timeline).map((g) => g[3]),
    [null, null],
  );
  assert.equal(timeline.halfTime, null);
});

test("G5 cards and substitutions follow, and nothing breaks without data", () => {
  const { rows } = matchTimeline(
    [
      {
        event_type: "substitution",
        team_id: "H",
        minute: 60,
        player: { id: "o", name: "Out" },
        sub_in_player: { id: "i", name: "In" },
      },
      {
        event_type: "redcard",
        team_id: "H",
        minute: 40,
        player: { id: "d", name: "Donkor" },
      },
      {
        event_type: "yellowcard",
        team_id: "A",
        minute: 45,
        minute_added: 2,
        player: null,
      },
      { event_type: "offside", team_id: "A", minute: 5 },
      {
        event_type: "goal",
        team_id: "?",
        minute: 6,
        player: { id: "x", name: "x" },
      },
    ],
    match(0, 0),
  );
  assert.deepEqual(
    rows.map((r) => [r.kind, r.side, r.player, r.other]),
    [
      ["red", "home", "Donkor", null],
      ["yellow", "away", null, null],
      ["sub", "home", "In", "Out"],
    ],
  );
  for (const nothing of [null, undefined, []])
    assert.deepEqual(matchTimeline(nothing, match(0, 0)), {
      rows: [],
      extraTime: false,
      halfTime: null,
    });
});
