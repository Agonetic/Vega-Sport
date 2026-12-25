import test from "node:test";
import assert from "node:assert/strict";
import {
  fixtureWeek,
  upcomingFixtures,
} from "../dashboard/frontend/src/services/fixtures.js";

const now = Date.parse("2026-11-02T12:00:00Z");

test("compact fixture selection intersects favorites with the explicit league filter", () => {
  const fixtures = [
    {
      id: "eng1",
      status: "not_started",
      date: "2026-11-03",
      league: { id: "eng" },
    },
    {
      id: "fra1",
      status: "not_started",
      date: "2026-11-03",
      league: { id: "fra" },
    },
  ];
  const options = {
    week: fixtureWeek("2026-11-02"),
    now,
    league: "all",
    query: "",
  };
  assert.deepEqual(
    upcomingFixtures(fixtures, { ...options, favoriteLeagueIds: ["eng"] }).map(
      (x) => x.fixture.id,
    ),
    ["eng1"],
  );
  assert.equal(
    upcomingFixtures(fixtures, {
      ...options,
      league: "fra",
      favoriteLeagueIds: ["eng"],
    }).length,
    0,
  );
  assert.equal(upcomingFixtures(fixtures, options).length, 2);
});
