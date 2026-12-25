// The leagues Opta alone brings, on the site. Failure modes, written first:
// docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md, C (the numbers in the names).
import test from "node:test";
import assert from "node:assert/strict";
import { competitionEditions, completeCatalogue, editionHolder, findCompetition, listedCompetitions, mergeCupCatalog } from "../dashboard/frontend/src/services/cup-catalog.js";
import { globalCompetitionCatalog } from "../dashboard/frontend/src/services/global-search.js";
import { plainLeagueTable } from "../dashboard/frontend/src/services/competition-standings.js";
import { SPORTSCORE_LEAGUES } from "../dashboard/frontend/src/services/sportscore-standings.js";
import { LEAGUE_COPIES, LEAGUE_TWINS } from "../dashboard/shared/league-twins.js";

const UAE = { id: "l_0aEfof", name: "Pro League", country: "UAE", seasons: ["2026/2027", "2025/2026", "2024/2025"] };
const TWIN = { id: "l_v0000337", name: "UAE Pro League", seasons: ["2026-2027", "2025-2026", "2024-2025", "2023-2024", "2022-2023"] };
const NORWAY = { id: "l_0uqFK8", name: "Eliteserien", country: "NOR", seasons: ["2027", "2026"] };
const index = (results, fixtures, folder = "BUL_1_efbet-liga") => ({
  competitions: [{ name: "efbet Liga", folder, season: "2026/2027", tables: { results: { rows: results }, fixtures: { rows: fixtures } }, competition_id: "l_v0000248" }],
});

test("C1 a league and its empty twin are listed once", () => {
  const catalog = [NORWAY, UAE, TWIN];
  assert.deepEqual(listedCompetitions(catalog).map((c) => c.id), ["l_0uqFK8", "l_0aEfof"]);
  assert.deepEqual(globalCompetitionCatalog(catalog, null, []).filter((c) => /UAE|Pro League/.test(c.name)).map((c) => c.id), ["l_0aEfof"]);
  assert.deepEqual(listedCompetitions([NORWAY, TWIN]).map((c) => c.id), ["l_0uqFK8", "l_v0000337"], "alone in an older season, it stays");
});

test("C1 the league's page offers the twin's older seasons, each season once", () => {
  const expected = ["2026/2027 l_0aEfof", "2025/2026 l_0aEfof", "2024/2025 l_0aEfof", "2023-2024 l_v0000337", "2022-2023 l_v0000337"];
  for (const from of [UAE, TWIN]) assert.deepEqual(competitionEditions(from, [UAE, TWIN]).map((e) => `${e.season} ${e.id}`), expected);
});

test("C2 an old address opens the league", () => {
  const catalog = [UAE, TWIN], open = (id, edition = "") => editionHolder(findCompetition(catalog, id), edition, catalog, "2026-12-24").id;
  assert.equal(open("l_v0000337"), "l_0aEfof");
  assert.equal(open("l_0aEfof"), "l_0aEfof");
  assert.equal(open("l_0aEfof", "2023-2024"), "l_v0000337");
  assert.equal(open("l_v0000337", "2025/2026"), "l_0aEfof");
  assert.deepEqual(completeCatalogue([UAE], [NORWAY, UAE, TWIN]).map((c) => c.id), ["l_0aEfof", "l_v0000337"]);
  const bulgaria = { id: "l_v0000270", name: "Bulgarian First League", sampleMatches: 175 };
  assert.equal(findCompetition(mergeCupCatalog([bulgaria], index(20, 16)), "open-matchday:BUL_1_efbet-liga")?.id, "l_v0000270");
});

test("C1 C3 a copy is left out once the league holds as many matches, not before", () => {
  const listed = (sampleMatches, results, fixtures) =>
    mergeCupCatalog([{ id: "l_v0000270", name: "Bulgarian First League", ...(sampleMatches && { sampleMatches }) }], index(results, fixtures)).some((c) => c.id === "open-matchday:BUL_1_efbet-liga");
  assert.equal(listed(82, 100, 61), true, "24 December: the copy holds 161 matches, the league 82");
  assert.equal(listed(175, 20, 16), false);
  assert.equal(listed(180, 90, 90), false, "as many: Bosnia");
  assert.equal(listed(0, 100, 61), true, "the league is not of the open season, or its count is unknown");
  assert.equal(mergeCupCatalog([{ id: "l_v0000270", sampleMatches: 999 }], index(5, 5, "WAL_1_cymru-premier")).some((c) => c.id === "open-matchday:WAL_1_cymru-premier"), true);
});

test("A7 C4 every league of the site with an official table has its address, and PrvaLiga a computed one", () => {
  for (const id of Object.values(LEAGUE_COPIES)) assert.ok(SPORTSCORE_LEAGUES[id], id);
  for (const { league, id } of LEAGUE_TWINS) assert.ok(SPORTSCORE_LEAGUES[league] && !SPORTSCORE_LEAGUES[id], id);
  const rows = Array.from({ length: 10 }, (_, n) => ({ id: `t_${n}`, played: 18 }));
  assert.equal(plainLeagueTable({ id: "l_v0000324" }, [{ rows }], "2026-2027"), true);
  assert.equal(SPORTSCORE_LEAGUES.l_v0000324, undefined);
});

// docs/audits/2026-12-25/FAILURE_MODES_AWARDED_TIE_AND_IRISH_COPY.md, B: a league PitchAPI holds, copied by the source.
test("B4 B5 the Irish league is listed once, and the copy's old addresses open it", () => {
  const ireland = { id: "l_1eJSA7", name: "Premier Division", country: "IRL", seasons: ["2026"], sampleMatches: 180 };
  const copy = (results) => ({ competitions: [{ name: "League of Ireland Premier Division", folder: "IRE_1_premier-division", season: "2026/2027", country_code: "IRE",
    tables: { results: { rows: results }, fixtures: { rows: 0 } }, competition_id: "l_v0000245" }] });
  const ids = (league, results) => mergeCupCatalog([league], copy(results)).map((c) => c.id).filter((id) => /IRE|l_1eJSA7/.test(id));
  assert.deepEqual(ids(ireland, 108), ["l_1eJSA7"]);
  assert.deepEqual(ids({ ...ireland, sampleMatches: 20 }, 108), ["l_1eJSA7", "open-matchday:IRE_1_premier-division"], "the league holds fewer: nothing disappears");
  const catalog = mergeCupCatalog([ireland], copy(108));
  for (const id of ["open-matchday:IRE_1_premier-division", "l_v0000245", "l_1eJSA7"]) assert.equal(findCompetition(catalog, id)?.id, "l_1eJSA7", id);
  const shown = mergeCupCatalog([{ ...ireland, sampleMatches: 20 }], copy(108));
  assert.equal(findCompetition(shown, "l_v0000245")?.id, "open-matchday:IRE_1_premier-division", "still listed, the copy answers to its own id");
});

// docs/audits/2026-12-25/FAILURE_MODES_FOUR_LEAGUE_COPIES.md: names, counts and ids as the live API gave them on 25 December.
const FOUR = [
  ["ISL_1_besta-deild-karla", "l_v0000246", "Besta deild karla", "ISL", 106, 0, { id: "l_1TTHxD", name: "Besta deild", country: "ISL", sampleMatches: 162 }],
  ["ISR_1_premier-league", "l_v0000348", "Israeli Premier League", "ISR", 105, 77, { id: "l_16Sq13", name: "Ligat ha'Al", country: "ISR", sampleMatches: 182 }],
  ["BEL_2_challenger-pro-league", "l_v0000253", "Challenger Pro League", "BEL", 105, 105, { id: "l_1pQOHK", name: "Challenger Pro League", country: "BEL", sampleMatches: 210 }],
  ["TUR_2_1-lig", "l_v0000251", "1. Lig", "TUR", 140, 120, { id: "l_1BFfna", name: "1. Lig", country: "TUR", sampleMatches: 380 }],
];
const copyOf = ([folder, competition_id, name, country_code, results, fixtures]) => ({ competitions: [{ name, folder, season: "2026/2027", country_code,
  tables: { results: { rows: results }, fixtures: { rows: fixtures } }, competition_id }] });

test("D5 D6 the four copied leagues are listed once, and the copies' old addresses open them", () => {
  for (const four of FOUR) {
    const [folder, own, , , , , league] = four, catalog = mergeCupCatalog([league], copyOf(four));
    assert.deepEqual(catalog.map((c) => c.id).filter((id) => id === league.id || id.includes(folder)), [league.id], folder);
    for (const id of [`open-matchday:${folder}`, own, league.id]) assert.equal(findCompetition(catalog, id)?.id, league.id, id);
  }
});

test("D5 a copy that holds more matches than its league stays listed, under its own addresses", () => {
  for (const four of FOUR.slice(0, 2)) {
    const [folder, own, , , , , league] = four, catalog = mergeCupCatalog([{ ...league, sampleMatches: 20 }], copyOf(four));
    for (const id of [`open-matchday:${folder}`, own]) assert.equal(findCompetition(catalog, id)?.id, `open-matchday:${folder}`, id);
  }
});
