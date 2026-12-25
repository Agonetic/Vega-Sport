// The points a league took from a club: the official total, and beside it what the results gave.
import test from "node:test";
import assert from "node:assert/strict";
import { pointsDeducted } from "../dashboard/frontend/src/services/points-deducted.js";
import { forecastTable, leagueReview } from "../dashboard/frontend/src/services/league-review.js";
import { outlookRows } from "../dashboard/frontend/src/services/league-outlook.js";
import { pointsAxis, seasonBoard } from "../dashboard/frontend/src/services/season-board.js";

const row = (id, wins, draws, losses, points) => ({ id, name: id, wins, draws, losses, played: wins + draws + losses, points });

test("a deduction is what the wins and draws are worth less the official total", () => {
  // Championship, 25 December 2026: Southampton 11-6-5 and 35 points.
  const table = [row("leicester", 14, 4, 4, 46), row("west-brom", 12, 6, 4, 42), row("southampton", 11, 6, 5, 35)];
  assert.deepEqual([...pointsDeducted(table)], [["southampton", 4]]);
  assert.deepEqual([...pointsDeducted([row("a", 0, 0, 0, -6), row("b", 0, 0, 0, 0), row("c", 0, 0, 0, 0)])], [["a", 6]]);
});

test("a table counted another way, or that contradicts itself, says nothing was taken", () => {
  const halved = [row("a", 10, 0, 0, 15), row("b", 8, 0, 2, 12), row("c", 0, 0, 10, 0)];
  assert.equal(pointsDeducted(halved).size, 0);
  assert.equal(pointsDeducted([row("a", 1, 0, 0, 4), row("b", 0, 0, 1, 0), row("c", 0, 0, 0, 0)]).size, 0); // a bonus
  assert.equal(pointsDeducted([row("a", 3, 0, 0, 5), { ...row("b", 1, 0, 0, 3), played: 2 }, row("c", 0, 0, 0, 0)]).size, 0);
  assert.equal(pointsDeducted([{ id: "a", points: 3 }, { id: "b", points: 1 }, { id: "c", points: 1 }]).size, 0);
  assert.equal(pointsDeducted().size, 0);
});

const team = (id) => ({ id, name: id });
const game = (id, day, home, away, hs, as, xh, xa) => ({
  id, date: `2026-08-${day}`, time_utc: "18:00", status: hs == null ? "not_started" : "finished",
  home_team: team(home), away_team: team(away), score_home: hs, score_away: as, xg_home: xh, xg_away: xa,
});
const matches = [
  game("m1", "10", "a", "b", 2, 0, 1.6, 0.7),
  game("m2", "17", "c", "a", 0, 1, 0.9, 1.1),
  game("m3", "24", "b", "c", 1, 1, 1.2, 1.2),
  game("m4", "31", "b", "a", null, null, null, null),
];
// Club a: six points won, two taken.
const official = [row("a", 2, 0, 0, 4), row("b", 0, 1, 1, 1), row("c", 0, 1, 1, 1)].map((r, i) => ({ ...r, position: i + 1 }));

test("the table keeps the official points; the gap counts those won on the pitch", () => {
  const [a, b] = outlookRows(matches, official);
  assert.deepEqual([a.points, a.deducted, a.earned, b.deducted, b.earned], [4, 2, 6, 0, 1]);
  assert.ok(Math.abs(a.gap - (6 - a.xpts)) < 1e-12);
  assert.equal(leagueReview(matches, official)[0].gap, a.gap);
  // The matches' own gaps add up to it, as the club's panel says.
  assert.ok(Math.abs(a.log.reduce((sum, m) => sum + m.points - m.xpts, 0) - a.gap) < 1e-12);
  assert.ok(pointsAxis([a]).at(6) <= 100, "the points won fit the row's scale");
  // At home, or over the last matches, the results are counted again: nothing taken.
  assert.ok(outlookRows(matches, official, "home").every((r) => r.deducted === 0 && r.earned === r.points));
  assert.ok(outlookRows(matches, official, "all", 5).every((r) => r.deducted === 0));
});

test("a projection that starts from the official points agrees with the table", () => {
  const projection = (points) => [
    { id: "a", played: 2, points, projectedPoints: points + 3, places: [1, 0, 0] },
    { id: "b", played: 2, points: 1, projectedPoints: 2, places: [0, 1, 0] },
    { id: "c", played: 2, points: 1, projectedPoints: 2, places: [0, 0, 1] },
  ];
  assert.equal(forecastTable(projection(4), matches, official)[0].modelPoints, null);
  // One computed before the points were counted out says what it starts from.
  assert.equal(forecastTable(projection(6), matches, official)[0].modelPoints, 6);
  // The table is a match ahead of the results: the projection's own matchday still has its form.
  const ahead = official.map((r) => ({ ...r, played: 3, losses: r.losses + 1 }));
  for (const points of [4, 6]) assert.equal(forecastTable(projection(points), matches, ahead)[0].log.length, 2);
  const [a] = seasonBoard({ matches, official, projection: { teams: projection(4) } });
  assert.deepEqual([a.points, a.projectedPoints, a.modelPoints], [4, 7, null]);
});
