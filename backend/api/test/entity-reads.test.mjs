/**
 * Red before code: docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, parts D, J and P.
 * The nearest profiles, one season of a table and a nation set beside others: the plain statement's answer (for the
 * nations, that of the reads replaced), and what the route's statement touches.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createReader } from "../src/db.mjs";
import { createHandler } from "../src/handler.mjs";
import { eloSince } from "../../../dashboard/frontend/src/services/level-analysis.js";

const S = encodeURIComponent("2025/2026");
let owner, reader;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const statement of readFileSync(new URL("./read-10x.sql", import.meta.url), "utf8").split(/;\s*\n/).filter((s) => s.trim()))
    await owner.query(statement);
  // Two thousand profiles; the third of every four is a woman's, the last has no level (no role, no team).
  await owner.query(`INSERT INTO agg.player_embeddings(season_id,player_id,minutes,women,e1,e2,e3,e4,e5,e6,e7,e8,e9,e10)
    SELECT 2025,p,900+p%50,p%4=3,(p*37%101)/10.0,(p*53%89)/10.0,(p*7%13)/10.0,0,0,0,0,0,0,0 FROM generate_series(30002,32001) p`);
  await owner.query("DELETE FROM agg.player_level WHERE season_id=2025 AND player_id BETWEEN 30002 AND 32001 AND player_id%4=0");
  // A league of five seasons whose own table replaces an official one a match late, each: the longest question of the view (213).
  await owner.query("BEGIN; SET LOCAL session_replication_role=replica");
  await owner.query("INSERT INTO core.seasons(id,label) SELECT y,y||'/'||(y+1) FROM generate_series(2021,2025) y ON CONFLICT DO NOTHING");
  await owner.query("INSERT INTO core.competitions(id,name,country_code,kind) VALUES (3300,'Ligue de cinq saisons','FRA','league')");
  await owner.query("INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) VALUES ('competition','pitchapi',3300,'l_cinq55')");
  await owner.query("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) SELECT 33000+y-2021,3300,y,CASE WHEN y=2023 THEN '2023 bis' ELSE y::text END,y=2025 FROM generate_series(2021,2025) y");
  await owner.query(`INSERT INTO core.matches(competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date)
    SELECT 33000+y-2021,2025,'pitchapi','finished',31000+h,31000+a,(h+a+y)%3,a%2,make_date(y,9,1) FROM generate_series(2021,2025) y,generate_series(1,8) h,generate_series(1,8) a WHERE h<a`);
  await owner.query(`INSERT INTO agg.standings(competition_season_id,team_id,position,played,won,drawn,lost,goals_for,goals_against,points)
    SELECT e,team_id,row_number() OVER (PARTITION BY e ORDER BY team_id),results[1],results[2],results[3],results[4],results[5],results[6],3*results[2]+results[3] FROM generate_series(33000,33004) e,core.table_results(e)`);
  await owner.query(`INSERT INTO core.standings_official(competition_season_id,team_id,position,played,won,drawn,lost,goals_for,goals_against,points,source,as_of)
    SELECT e,team_id,team_id-31000,results[1]-1,results[2],results[3],results[4],results[5],results[6],100-team_id%100,'sportscore','2021-01-01Z' FROM generate_series(33000,33003) e,core.table_results(e)`);
  await owner.query("COMMIT");
  await owner.query("SELECT ops.refresh_editions()");
  await owner.query("ANALYZE");
  reader = createReader(process.env.VEGA_V2_API_NODE_TEST_DSN, { role: "vega_read", max: 1 });
});
after(() => Promise.all([owner?.end(), reader?.end()]));

async function ask(path) {
  const statements = [];
  const read = (sql, values, options) => (statements.push({ sql, values, options }), reader.read(sql, values, options));
  const response = await createHandler({ read, clock: () => context.now, versions: { strict: true } })(new Request("https://api.test" + path));
  return { status: response.status, body: await response.json(), statements };
}
/** The nodes of a statement as it ran under the read role, without the choice of reading these small tables whole. */
async function nodes({ sql, values }) {
  await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0; SET LOCAL enable_seqscan=off");
  try {
    const root = (await owner.query("EXPLAIN (ANALYZE, FORMAT JSON) " + sql, values)).rows[0]["QUERY PLAN"][0].Plan;
    const walk = (n) => [n, ...(n.Plans ?? []).flatMap(walk)];
    return walk(root);
  } finally {
    await owner.query("ROLLBACK");
  }
}
const rowsOf = (list, table) => list.filter((n) => n["Relation Name"]?.replace(/_s\d{4}$/, "") === table).reduce((sum, n) => sum + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)), 0);

test("D1, D2: the nearest profiles, named one by one", { skip }, async () => {
  for (const key of [30002, 30003, 30500, 31999]) {
    const id = (await owner.query("SELECT public_id FROM api.player_keys WHERE player_id=$1", [key])).rows[0].public_id;
    const { status, body, statements } = await ask(`/api/players/${id}/similar?season=${S}`);
    assert.equal(status, 200);
    const wanted = (await owner.query(`WITH me AS (SELECT * FROM agg.player_embeddings WHERE season_id=2025 AND player_id=$1)
      SELECT k.public_id id,e.minutes,l.position AS role FROM me JOIN agg.player_embeddings e ON e.season_id=2025 AND e.women=me.women AND e.subspace=me.subspace AND e.player_id<>me.player_id
      JOIN api.player_keys k ON k.player_id=e.player_id LEFT JOIN agg.player_level l ON l.season_id=2025 AND l.player_id=e.player_id
      ORDER BY sqrt((e.e1::float8-me.e1)^2+(e.e2::float8-me.e2)^2+(e.e3::float8-me.e3)^2),e.player_id LIMIT 8`, [key])).rows;
    assert.deepEqual((body.data ?? body).similar.map((p) => [p.id, p.minutes, p.role ?? null]), wanted.map((p) => [p.id, p.minutes, p.role]));
    const list = await nodes(statements.find((s) => /player_embedding_people/.test(s.sql)));
    assert.ok(rowsOf(list, "players") <= 2 * 8 + 2, `${rowsOf(list, "players")} players named for eight`);
  }
});

test("J3, J4: a table asked by its season, or its own label, builds no other season's", { skip }, async () => {
  const path = "/api/standings?competition=l_cinq55", latest = await ask(path), counts = [];
  assert.equal(latest.status, 200);
  for (const [asked, season] of [["2021/2022", 2021], ["2022/2023", 2022], ["2023 bis", 2023], ["2024", 2024], ["2025/2026", 2025]]) {
    const { status, body, statements } = await ask(`${path}&season=${encodeURIComponent(asked)}`);
    assert.equal(status, 200, asked);
    const wanted = (await owner.query("SELECT r.id,r.points,r.position FROM api.standing_rows r WHERE r.competition_season_id=$1 ORDER BY r.position,r.name", [33000 + season - 2021])).rows;
    assert.equal(wanted.length, 8);
    assert.deepEqual([body.season, body.tables.length, body.tables[0].rows.map((r) => [r.id, r.points, r.position])], [asked, 1, wanted.map((r) => [r.id, r.points, r.position])]);
    if (season === 2025) assert.deepEqual({ ...body, season: "" }, { ...latest.body, season: "" }, "without a season: the current one");
    const statement = statements.find((s) => /WITH edition AS/.test(s.sql)), list = await nodes(statement);
    const counted = list.filter((n) => n["Function Name"] === "table_results").reduce((sum, n) => sum + n["Actual Loops"], 0);
    counts.push(counted);
  }
  // Which edition is served, then its rows, each asking whether the official table is late: never the four other seasons.
  assert.ok(Math.max(...counts) <= 3, `the results of an edition counted ${counts} times`);
  assert.equal((await ask(`${path}&season=2019%2F2020`)).status, 404);
});

// France and Spain have a squad, Malta played without statistics, « Winner Group A » is a place to be taken; t_wfrold was
// merged into France. France's Elo starts the day before the two scales join.
const NATIONS = `BEGIN; SET LOCAL session_replication_role=replica;
  INSERT INTO core.teams(id,name,is_national,merged_into) VALUES (35001,'France',true,NULL),(35002,'Spain',true,NULL),(35003,'Malta',true,NULL),(35004,'Winner Group A',true,NULL),(35005,'France',true,35001);
  INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) VALUES ('team','pitchapi',35001,'t_wfranc'),('team','pitchapi',35002,'t_wspain'),('team','pitchapi',35005,'t_wfrold');
  INSERT INTO core.competitions(id,name,kind) VALUES (3500,'Sélections','cup');
  INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) VALUES (35000,3500,2025,'2025/2026');
  INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date)
    VALUES (350001,35000,2025,'pitchapi','finished',35001,35002,2,1,'2025-10-10'),(350002,35000,2025,'pitchapi','finished',35002,35001,0,0,'2025-11-14'),
      (350003,35000,2025,'pitchapi','finished',35003,35001,0,3,'2025-09-08'),(350004,35000,2025,'pitchapi','not_started',35001,35004,NULL,NULL,'2026-06-20');
  INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
    SELECT 2025,350001+p%2,CASE WHEN p<30030 THEN 35001 ELSE 35002 END,p,CASE WHEN p%13=0 THEN 0 ELSE 20+p%70 END FROM generate_series(30002,30056) p;
  INSERT INTO agg.team_elo(match_id,team_id,season_id,kickoff_at,elo_before,elo_after,expected,result,run_id)
    SELECT m,t,2025,k,1800,e,0.5,1,(SELECT max(run_id) FROM agg.team_elo) FROM (VALUES (350003,35001,timestamptz '2021-08-31 18:00Z',1400.5),(350004,35001,timestamptz '2021-09-01 18:00Z',1810.25),
      (350001,35001,timestamptz '2025-10-10 18:00Z',1822.75),(350002,35001,timestamptz '2025-11-14 18:00Z',1819.4),(350001,35002,timestamptz '2025-10-10 18:00Z',1790.1)) v(m,t,k,e);
  UPDATE agg.player_level SET score=71.25 WHERE season_id=2025 AND player_id=30002;
  COMMIT; ANALYZE`;
/** What the site read before, for one nation: its page, then each of its players' level, one by one. */
async function apart(id, season = S) {
  const { status, body } = await ask(`/api/nations/${id}?season=${season}`);
  assert.equal(status, 200, id);
  const players = [];
  for (const { id: player, name, imageUrl } of body.data.players?.rows ?? []) {
    const level = await ask(`/api/rankings/level/player?season=${season}&player=${player}`);
    if (level.status === 200) players.push({ id: player, name, imageUrl, score: level.body.player.score, positionKey: level.body.player.positionKey });
    else assert.equal(level.status, 404);
  }
  return { id, elo: eloSince(body.data.elo).map(({ date, elo }) => ({ date, elo })), players };
}
const together = (ids, season = S) => ask(`/api/nations/lines?season=${season}&nations=${ids.join()}`);

test("P1 to P5: nations set side by side are what their pages and their players' levels say, in one statement", { skip }, async () => {
  for (const statement of NATIONS.split(";")) await owner.query(statement);
  const [france, spain, malta, place] = ["t_wfranc", "t_wspain", "t_v0035003", "t_v0035004"], every = [france, spain, malta, place];
  const { status, body, statements } = await together(every);
  assert.equal(status, 200);
  assert.deepEqual(body.data, { season: "2025/2026", nations: [await apart(malta), await apart(france), await apart(spain)] }, "P1; a place to be taken is no nation");
  assert.equal(statements.length, 2, "the version, then the answer");
  const [none, french, spanish] = body.data.nations;
  assert.deepEqual(none, { id: malta, elo: [], players: [] }, "P3");
  assert.ok(french.players.length > 15 && spanish.players.length > 15, "both squads");
  assert.equal(french.players.find((p) => p.id === "p_w30002").score, 71.3, "P2: rounded before any mean");
  assert.deepEqual(french.elo.map((e) => e.date), ["2021-09-01", "2025-10-10", "2025-11-14"], "P4");
  // P3: an id that names no national team takes nothing from the others.
  assert.deepEqual((await together([spain, "t_zzzzzz", "t_w31001"])).body.data.nations, [spanish]);
  assert.deepEqual((await together(["t_wfrold"])).body.data.nations, [french], "a team merged into another");
  // P5: a season without levels keeps the Elo; one the base does not hold has nobody.
  assert.deepEqual((await together([france], "2024%2F2025")).body.data.nations, [{ ...french, players: [] }]);
  assert.deepEqual((await together([france], "1800%2F1801")).body.data.nations, []);
});

test("P6: the levels of the squads' players are read, nobody else's, and nothing goes to the disk", { skip }, async () => {
  const { body, statements } = await together(["t_wfranc", "t_wspain"]);
  const squads = (await owner.query("SELECT count(*)::int n FROM (VALUES (35001),(35002)) t(k) CROSS JOIN LATERAL api.nation_squad(t.k)")).rows[0].n;
  assert.ok(body.data.nations.flatMap((n) => n.players).length <= squads);
  const list = await nodes(statements.at(-1));
  assert.ok(rowsOf(list, "player_level") <= squads, `${rowsOf(list, "player_level")} levels for ${squads} players`);
  assert.equal(list[0]["Temp Written Blocks"], 0);
});

test("P7: a list of nations that cannot be one is refused before any read", async () => {
  const names = Array.from({ length: 14 }, (_, i) => `t_v${String(i).padStart(7, "0")}`);
  const refused = async (query) => {
    const handle = createHandler({ read: async () => assert.fail("a read") });
    return (await handle(new Request(`https://api.test/api/nations/lines?${query}`))).status;
  };
  for (const nations of [names.join(), `${names[0]},${names[0]}`, "t_1", "p_4NUmpH", `${names[0]},`, ""]) assert.equal(await refused(`season=${S}&nations=${nations}`), 400, nations);
  for (const query of [`season=${S}`, `nations=${names[0]}`, `season=2025&nations=${names[0]}`, `season=${S}&nations=${names[0]}&limit=1`, `season=${S}&nations=${names[0]}&nations=${names[1]}`])
    assert.equal(await refused(query), 400, query);
});
