// A club's states of play for a match whose goals are known without a shot
// (docs/calculs/09-audit-2026-11/FAILURE_MODES.md, section 94). Written before the change to
// services/club-game-states.js.
import assert from "node:assert/strict";
import test from "node:test";
import { gameStates } from "../dashboard/frontend/src/services/club-game-states.js";

const CLUB = "t_club", OTHER = "t_other";
const row = (gf, ga, match) => ({
  gf, ga, points: gf > ga ? 3 : gf === ga ? 1 : 0, result: gf > ga ? "V" : gf === ga ? "N" : "D",
  match: { shots: [], ...match },
});
// As /api/read/club writes them: `teamId` is the side credited.
const goal = (minute, mine, period) => ({ minute, minuteAdded: null, period, teamId: mine ? CLUB : OTHER });
const states = (...rows) => gameStates(rows, CLUB);

test("94a goals known without a shot: the match counts in every state of play", () => {
  // Behind from 20, level at 50, ahead from 80.
  const s = states(row(2, 1, { goals: [goal(20, false, "first_half"), goal(50, true, "second_half"), goal(80, true, "second_half")] }));
  assert.equal(s.matches, 1);
  assert.deepEqual(s.minutes, { lead: 13, level: 50, behind: 30 });
  assert.deepEqual([s.concededFirst.matches, s.concededFirst.w, s.pointsFromBehind], [1, 1, 3]);
  assert.equal(s.halfMatches, 1);
  assert.deepEqual(s.halves, { first: { gf: 0, ga: 1 }, second: { gf: 2, ga: 0 }, halfTimePoints: 0, points: 3 });
});

test("94a it adds to the matches read from their shots", () => {
  const shot = { isGoal: true, minute: 30, period: "first_half", teamId: CLUB };
  const s = states(row(1, 0, { shots: [shot] }), row(1, 0, { goals: [goal(30, true, "first_half")] }));
  assert.deepEqual([s.matches, s.scoredFirst.matches, s.scoredFirst.w], [2, 2, 2]);
  assert.deepEqual(s.minutes, { lead: 126, level: 60, behind: 0 });
});

test("94b goals that do not add up to the final score leave the match out", () => {
  const s = states(
    row(2, 0, { goals: [goal(20, true, "first_half")] }),
    row(1, 0, { goals: [goal(20, false, "first_half")] }), // the right number, the wrong side
    row(1, 0, { goals: [goal(20, true, "first_half"), goal(99, true, "extra_time")] }),
  );
  assert.deepEqual([s.matches, s.minutes, s.scoredFirst.matches, s.concededFirst.matches], [0, null, 0, 0]);
});

test("94c a match shown 0-0 whose events hold goals is not goalless", () => {
  const s = states(row(0, 0, { goals: [goal(105, true, "extra_time")] }));
  assert.deepEqual([s.matches, s.goalless], [0, 0]);
});

test("94e a match with shots is read from them alone", () => {
  const miss = { isGoal: false, minute: 12, period: "first_half", teamId: CLUB };
  const s = states(row(1, 0, { shots: [miss], goals: [goal(20, true, "first_half")] }));
  assert.equal(s.matches, 0);
});

test("94f a goal event without a minute leaves the match out", () => {
  assert.equal(states(row(1, 0, { goals: [goal(null, true, "first_half")] })).matches, 0);
});

test("94g a goal event without a half leaves the halves only", () => {
  const s = states(row(1, 0, { goals: [goal(52, true, null)] }));
  assert.deepEqual([s.matches, s.halfMatches, s.scoredFirst.matches], [1, 0, 1]);
});

test("94h shoot-out kicks filed as goals are not goals", () => {
  const s = states(row(1, 1, { goals: [goal(20, true, "first_half"), goal(70, false, "second_half"), goal(120, true, "penalties")] }));
  assert.deepEqual([s.matches, s.pointsDropped], [1, 2]);
});

test("94i 94k without a shot nor a goal event, the match is read as before", () => {
  const s = states(row(0, 0, {}), row(2, 1, {}), row(0, 0, { goals: undefined }), row(1, 0, { goals: null }));
  assert.deepEqual([s.matches, s.goalless], [2, 2]);
});
