// A season read includes the selected fixture, later rounds and sometimes
// partial or duplicate rows. None may inflate pre-match points or form. An
// absent xG pair is unknown, while a genuine 0–0 xG observation counts.
// The recent fixture ids must line up with the visible form letters, including
// away games, so opening a result never shows the wrong opponent or score.
import test from "node:test";
import assert from "node:assert/strict";
import { calendarForm } from "../dashboard/frontend/src/services/calendar-form.js";

const game = (id, day, a, b, x = null, y = null, home = "a", away = "b") => ({
  id,
  status: "finished",
  date: `2026-12-${String(day).padStart(2, "0")}`,
  home: { id: home, score: a, xg: x },
  away: { id: away, score: b, xg: y },
});
const selected = {
  id: "selected",
  home_team: { id: "a" },
  away_team: { id: "b" },
};

test("Schedule uses earlier completed Paris days, paired xG and each club's own perspective", () => {
  const games = [
    game("second", 9, 0, 1, 0, 2, "c", "a"),
    game("first", 7, 1, 1, 1.5, 0),
    game("third", 10, 4, 2, 1, null),
    game("first", 7, 1, 1),
    game("selected", 10, 9, 0),
    game("today", 11, 6, 0),
    { ...game("late", 10, 7, 0), timeUtc: "2026-12-10T23:15:00Z" },
    { ...game("playing", 9, 7, 0), status: "in_play" },
    game("missing", 8, 3, null),
    game("later", 15, 8, 1),
  ];
  const [home, away] = calendarForm(games, selected, "2026-12-10");
  assert.deepEqual(home, {
    played: 3,
    points: 7,
    form: ["D", "W", "W"],
    recent: ["first", "second", "third"],
    goals: 2,
    xg: 1.75,
    xga: 0,
  });
  assert.deepEqual(away, {
    played: 2,
    points: 1,
    form: ["D", "L"],
    recent: ["first", "third"],
    goals: 1.5,
    xg: 0,
    xga: 1.5,
  });
});

test("Schedule keeps season totals, only five recent results and no invented averages", () => {
  const games = Array.from({ length: 6 }, (_, i) =>
    game(String(i), i + 1, 1, i ? 0 : 2, null, null, "a", "c"),
  );
  const [home, away] = calendarForm(games.reverse(), selected, "2026-12-10");
  assert.deepEqual(home, {
    played: 6,
    points: 15,
    form: ["W", "W", "W", "W", "W"],
    recent: ["1", "2", "3", "4", "5"],
    goals: 1,
    xg: null,
    xga: null,
  });
  assert.deepEqual(away, {
    played: 0,
    points: 0,
    form: [],
    recent: [],
    goals: null,
    xg: null,
    xga: null,
  });
});
