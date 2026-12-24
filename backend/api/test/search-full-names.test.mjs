/**
 * Red before code: docs/audits/2026-12-23/FAILURE_MODES_GLOBAL_SEARCH_FULL_NAMES.md, whose items name the tests.
 * The global search and the players stored as "J. Last": who answers a full name, in what order, and what does not change.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";
import { context, counting, get, skip } from "./context.mjs";

const SEASON = "2025/2026", path = (q, season = SEASON) => `/api/search?season=${encodeURIComponent(season)}&q=${encodeURIComponent(q)}`;
const players = async (q, season) => (await get(path(q, season))).body.players.map((p) => [p.id, p.rank]);
// (id, public id, stored name, fuller name, club, match of the seed): no club, he did not play in the season.
const PEOPLE = [
  [9101, "p_judebe", "J. Berrin", "Jude Berrin", 1, 5],
  [9102, "p_jobebe", "J. Berrin", "Jobe Berrin", 2, 4],
  [9103, "p_erling", "E. Håland", "Erling Braut Håland", 3, 2],
  [9104, "p_sakarb", "B. Sakar", null, 4, 5],
  [9105, "p_lucash", "Lucas Herrán", null, 1, 3],
  [9106, "p_lshort", "L. Herrán", "Lucas Herrán", 2, 1],
  [9107, "p_luislh", "L. Herrán", "Luis Herrán", 3, 3],
  [9108, "p_lucand", "Lucas Andrés Herrán", null, 4, 4],
  [9109, "p_javier", "Luis Javier Suarel", null, 1, 5],
  [9110, "p_lsuare", "L. Suarel", null, 2, 4],
  [9111, "p_absent", "D. Ricer", "Declan Ricer", null, null],
  [9112, "p_dorelx", "D. Morel", "Didier Morel", 3, 2],
];
let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const [id, key, name, fuller, team, match] of PEOPLE) {
    await owner.query("INSERT INTO core.players(id,name) VALUES ($1,$2)", [id, name]);
    await owner.query("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi',$1,$2)", [key, id]);
    if (fuller) await owner.query("INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source) VALUES ('player',$1,$2,lower($2),'source_spelling','opta')", [id, fuller]);
    if (team) await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) VALUES (2025,$1,$2,$3,true)", [match, team, id]);
  }
  for (const { id } of (await owner.query("SELECT id FROM core.competition_seasons WHERE season_id=2025")).rows) await owner.query("SELECT agg.refresh_player_list($1)", [id]);
});
after(() => owner?.end());

test("A1, A2: judged on the fuller name, by the rules of the others", { skip }, async () => {
  assert.deepEqual(await players("jude berrin"), [["p_judebe", 0]]);
  assert.deepEqual(await players("jobe berrin"), [["p_jobebe", 0]]);
  assert.deepEqual(await players("erling haland"), [["p_erling", 1]], "two whole words of three");
  assert.deepEqual(await players("erling braut haland"), [], "the stored name has no middle word: not looked for, as in the directory");
  assert.deepEqual(await players("jude ber"), [["p_judebe", 2]], "a fragment");
  assert.deepEqual(await players("josh berrin"), []);
  const [row] = (await get(path("jude berrin"))).body.players;
  assert.deepEqual([row.name, row.kind, typeof row.meta], ["J. Berrin", "players", "string"]);
});

test("A3: a guess only when nobody else answers, and never as an exact name", { skip }, async () => {
  assert.deepEqual(await players("bukayo sakar"), [["p_sakarb", 2]]);
  assert.deepEqual(await players("bukayo sak"), []);
  assert.deepEqual(await players("luis suarel"), [["p_javier", 1]]);
  assert.deepEqual(await players("leo suarel"), [["p_lsuare", 2]]);
});

test("A4: not in the season, not shown", { skip }, async () => {
  assert.deepEqual(await players("declan ricer"), []);
  assert.deepEqual(await players("jude berrin", "2024/2025"), []);
});

test("A5: case, accents, separators", { skip }, async () => {
  for (const q of ["JUDE BERRIN", "Judé  Bérrin"]) assert.deepEqual(await players(q), [["p_judebe", 0]], q);
  for (const q of ["jude %", "jude _errin", "jude berrin\\"]) assert.deepEqual(await players(q), [], q);
});

test("B2: those already found keep their order; the fuller name has the place of its relevance, after the names shown as typed", { skip }, async () => {
  assert.deepEqual(await players("lucas herran"), [["p_lucash", 0], ["p_lshort", 0], ["p_lucand", 1]]);
  assert.deepEqual(await players("herran"), [["p_lshort", 1], ["p_luislh", 1], ["p_lucand", 1], ["p_lucash", 1]]);
});

test("B1, B3, C1: any other search: the same statement, and one word asks nothing more", { skip }, async () => {
  const ask = counting(), main = async (q) => (await ask(path(q))).statements;
  const plain = (await main("berrin")).at(-1);
  assert.equal((await main("berrin")).length, 2, "the season, then the search");
  for (const q of ["cr7", "us", "j. berrin", "berrin j", "olympique ete", "durand olympique", "berrin jude", "zzzz zzzz", "luis javier suarel"]) {
    const statements = await main(q);
    assert.equal(statements.at(-1), plain, `${q}: the statement of before`);
    assert.ok(statements.length <= 3, `${q}: ${statements.length} statements`);
  }
  assert.notEqual((await main("jude berrin")).at(-1), plain);
  assert.deepEqual(await players("cr7"), [["p_aaaab4", 0]]);
  assert.deepEqual(await players("didier"), [], "a word of a fuller name is no alias");
});

test("B4: an answer of before is not confirmed", { skip }, async () => {
  const first = await get(path("jude berrin")), version = first.body.generation;
  const v2 = `W/"search-v2-${createHash("sha256").update(JSON.stringify([version, SEASON, "jude berrin"])).digest("hex")}"`;
  assert.equal((await get(path("jude berrin"), { "if-none-match": v2 })).response.status, 200);
  assert.equal((await get(path("jude berrin"), { "if-none-match": first.response.headers.get("etag") })).response.status, 304);
  assert.ok(context.reader);
});
