// The league's single table (gallery 17). Failure modes, written before the code:
//  1. A fixture's forecast is stored from the home side. Reading it as is for the away club
//     swaps its chances of winning and losing.
//  2. A missing or malformed forecast must stay unknown. Counted as zero, it would lower the
//     expected points of the next five matches and bend the projected curve.
//  3. The venue filter applies to the next fixtures too, the period filter never does.
//  4. The projected curve ends on the published projection, starts from the official points
//     (a deduction included) and stops at today when one remaining fixture has no forecast.
//  5. A club without the sorted value goes last in both directions. Equal values keep the rank.
//  6. A finished season or a league without xG has no projection, no fixture or no expected
//     points: every reader returns null or an empty list, never NaN.
//  7. Zones differ by league (18 to 24 clubs, Europe or promotion). Odds are summed over the
//     league's own zones and a zone it does not have is not listed.
//  8. Addresses from the former tabs (#xpts/5, #away/gap/t_1, view=projection) keep working, and
//     an unknown part of an address is ignored.
import test from "node:test";
import assert from "node:assert/strict";
import {
  boardHash,
  outcomes,
  placeBreaks,
  pointsAxis,
  rankIn,
  readBoard,
  seasonBoard,
  seasonPath,
  sortBoard,
  swings,
} from "../dashboard/frontend/src/services/season-board.js";

const club = (id) => ({ id: "t_" + id, name: "Club " + id });
const played = (day, home, away, gf, ga, xg, xga) => ({
  id: "m_" + day,
  date: "2026-09-" + String(day).padStart(2, "0"),
  home_team: club(home),
  away_team: club(away),
  status: "finished",
  score_home: gf,
  score_away: ga,
  xg_home: xg,
  xg_away: xga,
});
const coming = (day, home, away, forecast) => ({
  id: "n_" + day,
  date: "2027-01-" + String(day).padStart(2, "0"),
  home_team: club(home),
  away_team: club(away),
  status: "not_started",
  score_home: null,
  score_away: null,
  forecast,
});
const odds = (home, draw, away) => ({ home, draw, away });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

// a beats b, draws at c. b beats c. Then six fixtures, a at home on odd days.
const results = [
  played(1, "a", "b", 2, 0, 1.8, 0.4),
  played(2, "c", "a", 1, 1, 0.3, 1.6),
  played(3, "b", "c", 1, 0, 0.6, 1.4),
];
const calendar = [
  coming(1, "a", "b", odds(0.6, 0.3, 0.1)),
  coming(2, "c", "a", odds(0.2, 0.3, 0.5)),
  coming(3, "b", "c", odds(0.4, 0.3, 0.3)),
];
const official = [
  { ...club("a"), position: 1, played: 2, points: 3 }, // 4 won, 1 deducted
  { ...club("b"), position: 2, played: 2, points: 3 },
  { ...club("c"), position: 3, played: 2, points: 1 },
];
const projection = {
  teams: [
    {
      ...club("a"),
      played: 2,
      points: 4,
      projectedPoints: 7,
      places: [0.7, 0.2, 0.1],
    },
    {
      ...club("b"),
      played: 2,
      points: 3,
      projectedPoints: 5,
      places: [0.2, 0.5, 0.3],
    },
    {
      ...club("c"),
      played: 2,
      points: 1,
      projectedPoints: 3,
      places: [0.1, 0.3, 0.6],
    },
  ],
};
const matches = [...results, ...calendar];
const build = (over = {}) =>
  seasonBoard({ matches, official, projection, ...over });
const of = (rows, id) => rows.find((r) => r.id === "t_" + id);

test("1. a fixture's forecast is read from each club's side", () => {
  const a = of(build(), "a");
  assert.deepEqual(
    a.ahead.map((m) => [m.id, m.home, m.opponent.id, m.win, m.draw, m.loss]),
    [
      ["n_1", true, "t_b", 0.6, 0.3, 0.1],
      ["n_2", false, "t_c", 0.5, 0.3, 0.2],
    ],
  );
  near(a.ahead[0].xpts, 2.1);
  near(a.nextXpts, 2.1 + 1.8);
});

test("2. an unusable forecast leaves its match and the five-match total unknown", () => {
  for (const forecast of [
    undefined,
    null,
    odds(0.6, 0.3),
    odds(0.6, 0.3, NaN),
    odds(1.2, -0.3, 0.1),
    odds(0.5, 0.1, 0.1),
  ]) {
    const a = of(
      build({
        matches: [...results, { ...calendar[0], forecast }, calendar[1]],
      }),
      "a",
    );
    assert.equal(a.ahead.length, 2);
    for (const key of ["win", "draw", "loss", "xpts"])
      assert.equal(a.ahead[0][key], null);
    assert.equal(a.ahead[1].win, 0.5);
    assert.equal(a.nextXpts, null);
  }
});

test("3. the venue narrows results and fixtures, the period only results, at most five fixtures", () => {
  const away = of(build({ venue: "away" }), "a");
  assert.deepEqual([away.points, away.played, away.log.length], [1, 1, 1]);
  assert.deepEqual(
    away.ahead.map((m) => m.id),
    ["n_2"],
  );
  // The season's odds do not depend on the filter.
  assert.deepEqual(away.places, [0.7, 0.2, 0.1]);
  const long = Array.from({ length: 7 }, (_, i) =>
    coming(i + 10, "a", "b", odds(0.5, 0.3, 0.2)),
  );
  const recent = of(build({ matches: [...results, ...long], last: 1 }), "a");
  assert.deepEqual([recent.points, recent.log.length], [1, 1]);
  assert.deepEqual(
    recent.ahead.map((m) => m.id),
    ["n_10", "n_11", "n_12", "n_13", "n_14"],
  );
  assert.equal(recent.upcoming.length, 7);
});

test("4. the curve joins official points to the published projection, or stops today", () => {
  const a = of(build(), "a");
  const path = seasonPath(a);
  assert.deepEqual(
    path.map((p) => p.future),
    [false, false, false, true, true],
  );
  assert.deepEqual([path[0].points, path[1].points, path[2].points], [0, 3, 3]);
  near(path[2].expected, a.xpts);
  near(path.at(-1).points, 7);
  // 2.1 then 1.8 expected points, scaled onto the four that remain to reach 7.
  near(path[3].points, 3 + (4 * 2.1) / 3.9);
  assert.equal(path[3].match.id, "n_1");
  const hole = of(
    build({
      matches: [...results, calendar[0], { ...calendar[1], forecast: null }],
    }),
    "a",
  );
  assert.equal(seasonPath(hole).length, 3);
  assert.equal(seasonPath(of(build({ projection: null }), "a")).length, 3);
  // The table can be ahead of the results feed: no partial curve.
  const late = official.map((r) => ({ ...r, played: 3 }));
  assert.deepEqual(seasonPath(of(build({ official: late }), "a")), []);
});

test("5. unknown values sort last both ways and ties keep the official rank", () => {
  const rows = [
    { id: "1", rank: 1, gap: null },
    { id: "2", rank: 2, gap: 1 },
    { id: "3", rank: 3, gap: -2 },
    { id: "4", rank: 4, gap: 1 },
  ];
  const ids = (key, dir) =>
    sortBoard(rows, key, dir)
      .map((r) => r.id)
      .join("");
  assert.equal(ids("gap", "desc"), "2431");
  assert.equal(ids("gap", "asc"), "3241");
  assert.equal(ids("rank", "desc"), "1234");
  assert.equal(ids("rank", "asc"), "4321");
  assert.equal(rows[0].id, "1");
});

test("6. a finished season without xG, forecast or fixtures yields no invented number", () => {
  const bare = results.map(({ xg_home, xg_away, ...m }) => m);
  const rows = seasonBoard({ matches: bare, official });
  for (const r of rows) {
    assert.deepEqual(
      [r.xpts, r.gap, r.nextXpts, r.places, r.projectedPoints],
      [null, null, null, null, null],
    );
    assert.deepEqual(r.ahead, []);
    assert.deepEqual(swings(r), []);
  }
  const axis = pointsAxis(rows);
  assert.ok(axis.ticks.every(Number.isFinite) && axis.at(3) > axis.at(1));
  assert.equal(pointsAxis([]), null);
  assert.deepEqual(seasonBoard({ matches: [] }), []);
  assert.equal(outcomes(null, []).length, 0);
  // Every club level: one point on the axis, not a division by zero.
  assert.ok(Number.isFinite(pointsAxis([{ points: 0, xpts: 0 }]).at(0)));
});

test("6b. the largest gaps between points and expected points come first, whichever the sign", () => {
  const a = of(build(), "a");
  const list = swings(a, 1);
  assert.equal(list.length, 1);
  const sizes = a.log.map((m) => Math.abs(m.points - m.xpts));
  near(Math.abs(list[0].swing), Math.max(...sizes));
  assert.deepEqual(
    a.log.map((m) => m.id),
    ["m_1", "m_2"],
  );
});

test("7. odds follow the league's own zones", () => {
  const top = [
    "cl",
    "cl",
    "cl",
    "cl-q",
    "el",
    "ecl",
    null,
    "relegation-po",
    "relegation",
    "relegation",
  ];
  const p = [0.3, 0.2, 0.1, 0.1, 0.1, 0.05, 0.05, 0.05, 0.03, 0.02];
  const shares = (zones, places = p) =>
    Object.fromEntries(
      outcomes(places, zones).map((o) => [o.key, +o.share.toFixed(4)]),
    );
  assert.deepEqual(shares(top), {
    title: 0.3,
    top4: 0.7,
    europe: 0.85,
    relegation: 0.05,
  });
  const second = [
    "promotion",
    "promotion",
    "promotion-po",
    "promotion-po",
    null,
    null,
    null,
    null,
    "relegation",
    "relegation",
  ];
  assert.deepEqual(shares(second), {
    title: 0.3,
    promotion: 0.5,
    "promotion-po": 0.2,
    relegation: 0.05,
  });
  // No recorded rule: the title and the top four are the only odds that need none.
  assert.deepEqual(shares(Array(10).fill(null)), { title: 0.3, top4: 0.7 });
  assert.deepEqual([...placeBreaks(top)], [4, 6, 7]);
  assert.deepEqual([...placeBreaks(second)], [2, 4, 8]);
  assert.deepEqual([...placeBreaks(Array(10).fill(null))], []);
});

test("7b. a rank counts clubs strictly better, and lower is better for what is conceded", () => {
  assert.equal(rankIn([1, 3, 3, 5], 3), 2);
  assert.equal(rankIn([1, 3, 3, 5], 3, true), 2);
  assert.equal(rankIn([1, 3, null, 5], 1, true), 1);
  assert.equal(rankIn([1, 3], null), null);
});

test("8. former addresses open the same selection and the new state survives a round trip", () => {
  const base = {
    view: "table",
    venue: "all",
    last: 0,
    sort: "rank",
    club: null,
    versus: null,
  };
  assert.deepEqual(readBoard("", ""), base);
  assert.deepEqual(readBoard("#xpts/5", ""), {
    ...base,
    sort: "xpts",
    last: 5,
  });
  assert.deepEqual(readBoard("#away/gap/t_1", ""), {
    ...base,
    venue: "away",
    sort: "gap",
    club: "t_1",
  });
  assert.deepEqual(readBoard("#places/t_1", "?view=projection"), {
    ...base,
    sort: "final",
    club: "t_1",
  });
  assert.deepEqual(readBoard("#top4/%E0%A4%A/t_1/t_1", ""), {
    ...base,
    club: "t_1",
  });
  const state = {
    view: "scatter",
    venue: "home",
    last: 10,
    sort: "next",
    club: "t_1",
    versus: "t_2",
  };
  assert.deepEqual(readBoard(boardHash(state), ""), state);
  assert.equal(boardHash(base), "");
  // A comparison needs a club to compare.
  assert.equal(boardHash({ ...base, versus: "t_2" }), "");
});
