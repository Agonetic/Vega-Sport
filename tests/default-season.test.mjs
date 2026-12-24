// The season the site opens on, and the calendar-year leagues from January to June. Failure modes, written first:
// docs/audits/2026-12-24/FAILURE_MODES_DEFAULT_SEASON.md, B (the numbers in the names).
import test from "node:test";
import assert from "node:assert/strict";
import { seasonBounds, weekFilters } from "../dashboard/frontend/src/services/calendar-week.js";
import { openingSeason } from "../dashboard/frontend/src/services/competition-selector.js";
import { completeCatalogue } from "../dashboard/frontend/src/services/cup-catalog.js";
import { slimBootstrapManifest } from "../dashboard/frontend/src/services/bootstrap-manifest.js";

const chunk = (leagueId, startDate, endDate) => ({ leagueId, sourceDigest: "d", meta: { startDate, endDate, matchCount: 10, retrievedAt: "x" } });
const SEASONS = [
  { id: "2027/2028", chunks: [chunk("l_1D8Xrl", "2027-01-28", "2027-12-05"), chunk("l_MLS27S", "2027-02-20", "2027-05-29")] },
  { id: "2026/2027", chunks: [chunk("l_3FJFUl", "2026-08-14", "2027-05-22"), chunk("l_1D8Xrl", "2026-01-28", "2026-12-03"), chunk("l_0eg6C9", "2026-02-21", "2026-12-19")] },
  { id: "2025/2026", chunks: [chunk("l_3FJFUl", "2025-08-15", "2026-05-17"), chunk("l_1D8Xrl", "2025-03-29", "2025-12-21")] },
];
const manifest = { defaultSeason: "2026/2027", competitions: [], seasons: SEASONS };
const alone = { ...manifest, seasons: SEASONS.slice(1) };
const BRAZIL = { id: "l_1D8Xrl", seasons: ["2027", "2026", "2025"] };
const LIGUE1 = { id: "l_3FJFUl", seasons: ["2026/2027", "2025/2026"] };
const MARCH = { start: "2027-03-08", end: "2027-03-14" };
const read = (options) => weekFilters({ manifest, season: "2026/2027", focus: "all", range: MARCH, ...options });

test("B1 from January to June, a day is read in both seasons", () => {
  const all = read();
  assert.equal(all.seasons, "2026/2027,2027/2028");
  assert.equal("season" in all, false, "the API takes one or the other");
  assert.deepEqual([read({ league: "l_1D8Xrl" }).league, read({ league: "l_1D8Xrl" }).seasons], ["l_1D8Xrl", "2026/2027,2027/2028"]);
  for (const [start, end, both] of [["2026-12-21", "2026-12-27", false], ["2026-12-28", "2027-01-03", true], ["2027-01-01", "2027-01-01", true], ["2027-06-28", "2027-07-04", true], ["2027-07-05", "2027-07-11", false]])
    assert.equal("seasons" in read({ range: { start, end } }), both, start);
  assert.equal(read({ season: "2025/2026", range: { start: "2026-03-02", end: "2026-03-08" } }).seasons, "2025/2026,2026/2027", "a past season too");
});

test("B2 B3 the other requests do not change", () => {
  const before = (o) => { const { seasons, ...rest } = o; return rest; };
  const europe = read({ focus: "europe" });
  assert.equal(europe.season, "2026/2027");
  assert.deepEqual(Object.keys(europe), ["season", "status", "from", "to", "limit", "leagues"]);
  assert.equal(read({ focus: "europe", league: "l_3FJFUl" }).season, "2026/2027");
  const autumn = read({ range: { start: "2026-11-23", end: "2026-11-29" } });
  assert.deepEqual(before(autumn), autumn);
  assert.deepEqual(Object.keys(autumn), ["season", "status", "from", "to", "limit"]);
  assert.equal(read({ manifest: alone }).season, "2026/2027", "the next season is not in the base");
  assert.equal(read({ season: "2027/2028", range: MARCH }).season, "2027/2028", "the latest season has none after it");
});

test("B4 MLS chosen in the calendar brings its Sprint Season", () => {
  const mls = read({ league: "l_0eg6C9" });
  assert.deepEqual([mls.leagues, "league" in mls, mls.seasons], ["l_0eg6C9,l_MLS27S", false, "2026/2027,2027/2028"]);
  assert.equal(read({ league: "l_0eg6C9", range: { start: "2026-11-23", end: "2026-11-29" } }).league, "l_0eg6C9");
});

test("B5 B6 B7 a league opens on its last season that has started", () => {
  const open = (competition, today, season = "2026/2027", from = manifest) => openingSeason(competition, from, season, today);
  assert.equal(open(BRAZIL, "2027-01-27"), "2026");
  assert.equal(open(BRAZIL, "2027-01-28"), "2027");
  assert.equal(open(BRAZIL, "2027-06-30"), "2027");
  assert.equal(open(BRAZIL, "2027-03-10", "2025/2026"), "2025", "the season the visitor chose");
  assert.equal(open(BRAZIL, "2027-03-10", "2027/2028"), "2027");
  assert.equal(open(LIGUE1, "2027-03-10"), "2026/2027");
  assert.equal(open({ id: "l_0eg6C9", seasons: ["2026", "2025"] }, "2027-03-10"), "2026");
  assert.equal(open({ id: "l_other1", seasons: ["2024"] }, "2027-03-10"), "2024", "no season open on the site");
  assert.equal(open({ id: "l_other1" }, "2027-03-10"), "2026/2027");
  const july = { ...manifest, defaultSeason: "2027/2028" };
  assert.equal(open(BRAZIL, "2027-08-10", "2027/2028", july), "2027");
  assert.equal(open(LIGUE1, "2027-07-10", "2027/2028", july), "2026/2027", "not collected yet: its last one, as before");
});

test("B8 the first HTML knows when these leagues started", () => {
  const slim = slimBootstrapManifest(manifest, { activeSeason: "2026/2027" });
  assert.equal(openingSeason(BRAZIL, slim, "2026/2027", "2027-03-10"), "2027");
  assert.deepEqual(slim.seasons[2].chunks[0], { leagueId: "l_3FJFUl" }, "a past season stays bare");
});

test("B9 in June the calendar of all competitions goes to the end of the month", () => {
  assert.deepEqual(seasonBounds(manifest, "2026/2027"), { start: "2026-01-28", end: "2027-05-22" });
  assert.deepEqual(seasonBounds(manifest, "2026/2027", true), { start: "2026-01-28", end: "2027-06-30" });
  assert.deepEqual(seasonBounds(alone, "2026/2027", true), { start: "2026-01-28", end: "2027-05-22" });
});

test("A5 a league asked for is found whatever the open season holds", () => {
  const whole = [LIGUE1, BRAZIL, { id: "l_other1", seasons: ["2024"] }];
  const ids = (open, id) => completeCatalogue(open, whole, id).map((c) => c.id);
  assert.deepEqual(ids([BRAZIL], "l_3FJFUl"), ["l_1D8Xrl", "l_3FJFUl"]);
  assert.deepEqual(ids([BRAZIL], "l_1D8Xrl"), ["l_1D8Xrl"]);
  assert.deepEqual(ids([BRAZIL], null), ["l_1D8Xrl"]);
  assert.deepEqual(ids([BRAZIL], "l_nobody"), ["l_1D8Xrl"]);
});
