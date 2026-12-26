// A club's expected points are counted once, shot by shot, by the base (agg.match_xpts_v3), and each played match carries
// them. The site worked them out again from the two totals of xG: Manchester United were 10th on their page and 13th in the
// preview of their next match.
import test from "node:test";
import assert from "node:assert/strict";
import { matchChances, outcomeChances } from "../dashboard/shared/match-outcome.js";
import { summarizeEuropeMatches } from "../dashboard/shared/europe-pool.js";
import { matchVerdict } from "../dashboard/frontend/src/services/day-review.js";
import { leagueReview } from "../dashboard/frontend/src/services/league-review.js";
import { navMatch } from "../dashboard/frontend/src/services/match-nav.js";

// One shot of 0.9 against nine of 0.1: the same xG on both sides, and not the same chances.
const OUTCOME = [0.3487, 0.3874, 0.2639];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("the base's expected result is read from each side", () => {
  const home = matchChances({ outcome: OUTCOME }, "home", 0.9, 0.9),
    away = matchChances({ outcome: OUTCOME }, "away", 0.9, 0.9);
  assert.deepEqual([home.win, home.draw, home.loss], [0.3487, 0.3874, 0.2639]);
  assert.deepEqual([away.win, away.draw, away.loss], [0.2639, 0.3874, 0.3487]);
  near(home.xpts, 3 * 0.3487 + 0.3874);
  near(away.xpts, 3 * 0.2639 + 0.3874);
});

test("a match sent without it keeps the law of its two xG, and one whose xG is unknown has none", () => {
  assert.deepEqual(matchChances({}, "home", 1.8, 0.9), outcomeChances(1.8, 0.9));
  assert.deepEqual(matchChances({ outcome: null }, "away", 0.9, 1.8), outcomeChances(0.9, 1.8));
  assert.equal(matchChances({ outcome: OUTCOME }, "home", null, 0.9), null);
  assert.equal(matchChances({ outcome: OUTCOME }, "home", undefined, undefined), null);
});

test("the season's table, a day's review and the European clubs all count it", () => {
  const team = (id) => ({ id, name: id });
  const row = { id: "m1", date: "2026-10-01", status: "finished", home_team: team("a"), away_team: team("b"), score_home: 0, score_away: 1, xg_home: 0.9, xg_away: 0.9, outcome: OUTCOME };
  const xpts = { a: 3 * 0.3487 + 0.3874, b: 3 * 0.2639 + 0.3874 };

  for (const club of leagueReview([row])) near(club.log[0].xpts, xpts[club.id]);

  const verdict = matchVerdict(navMatch(row));
  assert.deepEqual(verdict.earned, { home: 0.3487, draw: 0.3874, away: 0.2639 });
  assert.equal(verdict.deserved, 0.2639);

  const { clubs } = summarizeEuropeMatches({
    clubs: ["a", "b"].map((id) => ({ ...team(id), leagueId: "l" })),
    matches: [{ id: "m1", leagueId: "l", date: "2026-10-01", status: "finished", home: { id: "a", score: 0 }, away: { id: "b", score: 1 }, outcome: OUTCOME, stats: [{ key: "expected_goals", home: 0.9, away: 0.9 }] }],
  });
  for (const club of clubs) near(club.domestic.pairedExpectedPoints, xpts[club.id]);
});
