import test from "node:test";
import assert from "node:assert/strict";
import { orderCompetitionMatches } from "../dashboard/frontend/src/services/competition-matches.js";

const match = (id, date, status, time_utc) => ({ id, date, status, time_utc });

test("finished results appear newest first, with known times and missing dates handled safely", () => {
  const matches = [
    match("old", "2026-08-15", "finished", "2026-08-15T20:00:00Z"),
    match("early", "2026-11-01", "finished", "2026-11-01T13:00:00Z"),
    match("future", "2026-11-03", "not_started", "2026-11-03T20:00:00Z"),
    match("unknown", "", "finished"),
    match("late", "2026-11-01", "finished", "2026-11-01T21:00:00+01:00"),
    match("date-only", "2026-11-01", "finished"),
    { id: "legacy", date: "2026-10-15", finished: true },
  ];
  const original = matches.slice();
  assert.deepEqual(
    orderCompetitionMatches(matches, { status: "finished" }).map(
      (item) => item.id,
    ),
    ["late", "early", "date-only", "legacy", "old", "unknown"],
  );
  assert.deepEqual(matches, original);
});

test("upcoming fixtures appear nearest first", () => {
  const matches = [
    match("far", "2027-01-05", "not_started"),
    match("near", "2026-11-03", "not_started"),
    match("result", "2026-11-01", "finished"),
  ];
  assert.deepEqual(
    orderCompetitionMatches(matches, { status: "not_started" }).map(
      (item) => item.id,
    ),
    ["near", "far"],
  );
});
