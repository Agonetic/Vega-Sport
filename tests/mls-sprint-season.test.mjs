// MLS plays two seasons that start in 2027. Failure modes, written first:
// docs/audits/2026-12-24/FAILURE_MODES_MLS_SPRINT_SEASON.md, D (the numbers in the names).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { competitionEditions, editionHolder, listedCompetitions, completeCatalogue } from "../dashboard/frontend/src/services/cup-catalog.js";
import { globalCompetitionCatalog } from "../dashboard/frontend/src/services/global-search.js";
import { SPRINT_SEASONS } from "../dashboard/shared/sprint-seasons.js";

const NORWAY = { id: "l_0uqFK8", name: "Eliteserien", country: "NOR", seasons: ["2027", "2026"] };
const SPRINT = { id: "l_MLS27S", name: "MLS Sprint Season", country: "USA", seasons: ["2027"] };
const mls = (...seasons) => ({ id: "l_0eg6C9", name: "MLS", country: "USA", seasons });
const pairs = (editions) => editions.map((e) => `${e.season} ${e.id}`);

test("D1 one selector for the two competitions, from either of them", () => {
  const league = mls("2027/2028", "2026", "2025"), catalog = [NORWAY, league, SPRINT];
  const expected = ["2027/2028 l_0eg6C9", "2027 l_MLS27S", "2026 l_0eg6C9", "2025 l_0eg6C9"];
  assert.deepEqual(pairs(competitionEditions(league, catalog)), expected);
  assert.deepEqual(pairs(competitionEditions(SPRINT, catalog)), expected);
});

test("D2 D6 opened without a season, MLS shows the last one that started", () => {
  const before = mls("2026", "2025"), after = mls("2027/2028", "2026");
  const at = (league, day, catalog = [league, SPRINT]) => editionHolder(league, "", catalog, day).id;
  assert.equal(at(before, "2026-12-24", [before]), "l_0eg6C9", "the Sprint Season is not collected yet");
  assert.equal(at(before, "2027-01-20"), "l_0eg6C9", "not started");
  assert.equal(at(before, "2027-02-01"), "l_MLS27S");
  assert.equal(at(before, "2027-06-10"), "l_MLS27S", "over, and still the last one");
  assert.equal(at(after, "2027-06-30"), "l_MLS27S", "the next one is announced, not started");
  assert.equal(at(after, "2027-07-01"), "l_0eg6C9");
  assert.equal(at(before, "2027-07-10"), "l_MLS27S", "the next one is late in the base");
  assert.equal(at(after, "2028-03-01"), "l_0eg6C9");
});

test("D1 D4 an address with a season, or the Sprint Season's own, opens what it names", () => {
  const league = mls("2027/2028", "2026"), catalog = [league, SPRINT];
  const holder = (from, edition) => editionHolder(from, edition, catalog, "2027-03-10").id;
  assert.equal(holder(league, "2027"), "l_MLS27S");
  assert.equal(holder(league, "2026"), "l_0eg6C9");
  assert.equal(holder(league, "2027/2028"), "l_0eg6C9");
  assert.equal(holder(SPRINT, "2026"), "l_0eg6C9");
  assert.equal(holder(SPRINT, ""), "l_MLS27S");
  assert.equal(holder(league, "1999"), "l_0eg6C9", "an unknown season stays where it was asked");
});

test("D7 the sister comes from the whole catalogue when the open season does not hold it", () => {
  const league = mls("2026"), whole = [NORWAY, league, SPRINT];
  const ids = (season) => completeCatalogue(season, whole).map((c) => c.id);
  assert.deepEqual(ids([NORWAY, league]), ["l_0uqFK8", "l_0eg6C9", "l_MLS27S"], "2026/2027 is open");
  assert.deepEqual(ids([NORWAY, SPRINT]), ["l_0uqFK8", "l_MLS27S", "l_0eg6C9"], "2027/2028 is open");
  assert.deepEqual(ids([NORWAY]), ["l_0uqFK8"]);
  const both = [league, SPRINT];
  assert.equal(completeCatalogue(both, whole), both);
  assert.equal(completeCatalogue([league], undefined).length, 1);
});

test("D3 MLS is listed once, and found once", () => {
  const league = mls("2026"), catalog = [NORWAY, league, SPRINT];
  assert.deepEqual(listedCompetitions(catalog).map((c) => c.id), ["l_0uqFK8", "l_0eg6C9"]);
  assert.deepEqual(listedCompetitions([NORWAY, SPRINT]).map((c) => c.id), ["l_0uqFK8", "l_MLS27S"], "alone, it stays");
  // The search also holds the site's own cups.
  assert.deepEqual(globalCompetitionCatalog(catalog).map((c) => c.id).filter((id) => catalog.some((c) => c.id === id)), ["l_0uqFK8", "l_0eg6C9"]);
});

test("D5 the other competitions: nothing changes", () => {
  const catalog = [NORWAY, mls("2026"), SPRINT];
  assert.deepEqual(pairs(competitionEditions(NORWAY, catalog)), ["2027 l_0uqFK8", "2026 l_0uqFK8"]);
  for (const edition of ["", "2026"]) assert.equal(editionHolder(NORWAY, edition, catalog, "2027-03-10"), NORWAY);
  assert.equal(editionHolder(undefined, "", catalog, "2027-03-10"), undefined);
});

test("the site and the worker name the same Sprint Season", async () => {
  const text = await readFile(new URL("../backend/vega/seasons.py", import.meta.url), "utf8");
  const [, league, id, , label, year, month, day] = text.match(/SPRINTS = \{"(l_\w+)": Sprint\("(l_\w+)", "([^"]+)", "(\d+)", date\([^)]*\), date\((\d+), (\d+), (\d+)\)\)\}/);
  const until = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  assert.deepEqual(SPRINT_SEASONS.map((s) => [s.league, s.id, s.season, s.until]), [[league, id, label, until]]);
});
