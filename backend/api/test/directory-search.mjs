// What the two files of the directory's search share (directory-search.test.mjs, directory-search-season.test.mjs): the seeded
// season, the requests, and the plain statement over the appearances they are compared with.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before } from "node:test";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createReader, PLANNER_SETTINGS } from "../src/db.mjs";
import { createHandler } from "../src/handler.mjs";

const S = encodeURIComponent("2025/2026");
export const LIMIT = 20;
export let owner;
let reader, finished;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const statement of readFileSync(new URL("./read-10x.sql", import.meta.url), "utf8").split(/;\s*\n/).filter((s) => s.trim()))
    await owner.query(statement);
  await owner.query(`INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,run_id)
    SELECT 2025,match_id,player_id,2025,team_id,'winger',minutes_played,(player_id%7)/4.0-0.5,0,(SELECT min(id) FROM agg.power_runs)
    FROM core.player_match_stats WHERE season_id=2025 AND match_id BETWEEN 300001 AND 301200 AND player_id%5>0`);
  // A5: players without a name; an alias that is in nobody's name.
  await owner.query("UPDATE core.players SET name='' WHERE id IN (30040,30041,30042)");
  await owner.query("INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source) SELECT 'player',i,'Le Réserviste','le reserviste','alias','vega' FROM generate_series(30100,30104) i");
  // 2026-12-25 B2: eight players who never left the bench, and a club without a name.
  await owner.query("INSERT INTO core.players(id,name) SELECT i,'Banc '||i FROM generate_series(33001,33008) i");
  await owner.query(`INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter)
    SELECT 2025,m.id,CASE WHEN i%2=0 THEN m.home_team_id ELSE m.away_team_id END,i,false FROM generate_series(33001,33008) i JOIN core.matches m ON m.id IN(300000+i%100,300400+i%100) AND m.status='finished'`);
  await owner.query("UPDATE core.teams SET name='' WHERE id=31039");
  await owner.query("SELECT agg.refresh_player_list(31000),agg.refresh_player_list(31001)");
  await owner.query(`INSERT INTO agg.player_grade_editions(season_id,competition_season_id,player_id,grade_count,grade_minutes,zm_sum)
    SELECT 2025,m.competition_season_id,g.player_id,count(*),sum(g.minutes),sum(g.minutes*g.z) FROM agg.player_match_grades g JOIN core.matches m ON m.id=g.match_id
    WHERE g.match_id BETWEEN 300001 AND 301200 AND g.minutes>=20 GROUP BY 2,3 ON CONFLICT DO NOTHING`);
  await owner.query("ANALYZE core.players; ANALYZE core.entity_names");
  finished = (await owner.query("SELECT id FROM core.matches WHERE season_id=2025 AND status='finished' ORDER BY id")).rows.map((r) => r.id);
  // Only now, or each foreign key check of the rows above plans again. From here each batch is planned for its own matches: the plan
  // PostgreSQL keeps after a few calls expects ten of them, and a season took 30 s to rebuild instead of 2.5.
  await owner.query("SET plan_cache_mode=force_custom_plan");
  reader = createReader(process.env.VEGA_V2_API_NODE_TEST_DSN, { role: "vega_read", max: 4 });
});
after(() => Promise.all([owner?.end(), reader?.end()]));

export async function ask(query) {
  const statements = [];
  const read = (sql, values, options) => (statements.push({ sql, values, options }), reader.read(sql, values, options));
  const response = await createHandler({ read, clock: () => context.now, versions: { strict: true } })(new Request(`https://api.test/api/read/players?season=${S}&${query}`));
  const body = await response.json();
  assert.equal(response.status, 200, query + " " + JSON.stringify(body).slice(0, 300));
  return { players: body.data.players, teams: body.data.teams, total: body.pagination.total, statements };
}
async function prepare(matches) {
  await owner.query("DELETE FROM agg.dated_player_state");
  for (let i = 0; i < matches.length; i += 128)
    await owner.query("SELECT agg.refresh_dated_player_facts(2025::smallint,$1::int[])", [matches.slice(i, i + 128)]);
}
// Half comes last: the tests that follow start from it, and preparing a season takes seconds.
export const STATES = {
  none: () => owner.query("DELETE FROM agg.dated_player_state"),
  all: () => prepare(finished),
  corrected: () => owner.query("INSERT INTO ops.dated_player_pending(season_id,match_id) VALUES (2025,300200),(2025,300201) ON CONFLICT DO NOTHING"),
  half: () => prepare(finished.filter((_, i) => i % 2)),
};
let current;
export async function reach(state) {
  if (state !== current) await STATES[state]();
  current = state;
}

export const HOME = "a.team_id=a.home_team_id";
export const FILTERS = [
  ["venue=home", HOME],
  ["role=sub&minutes=0", "a.starter=false"],
  ["result=win", `CASE WHEN ${HOME} THEN a.home_score>a.away_score WHEN a.team_id=a.away_team_id THEN a.away_score>a.home_score END`],
  ["from=2025-07-10&to=2025-07-12&minutes=0", "a.date BETWEEN '2025-07-10' AND '2025-07-12'"],
];
export const fold = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Every player of the selection in the default order, with his text, from the plain appearances. */
export const plain = async (where, minutes) => (await owner.query(`
  WITH a AS MATERIALIZED (
    SELECT a.*,t.name club FROM api.player_appearances a LEFT JOIN api.team_keys t ON t.team_id=a.team_id
    WHERE a.season_id=2025 AND a.status='finished' AND ${where}
  ), clubs AS (
    SELECT player_id,string_agg(club,' · ' ORDER BY league_id,date,kickoff_at,match_id) names FROM (
      SELECT DISTINCT ON(player_id,club) * FROM a WHERE minutes>0 AND club<>'' ORDER BY player_id,club,league_id,date,kickoff_at,match_id) q GROUP BY player_id
  ), latest AS (
    SELECT DISTINCT ON(player_id) player_id,club FROM a ORDER BY player_id,date DESC NULLS LAST,league_id,kickoff_at,match_id
  ), leagues AS (
    SELECT player_id,string_agg(league,' · ' ORDER BY first) names FROM (SELECT player_id,league,min(league_id) first FROM a GROUP BY 1,2) q GROUP BY player_id
  )
  SELECT k.public_id id,x.matches,x.minutes,concat_ws(' ',coalesce(nullif(k.name,''),'Joueur'),coalesce(c.names,l.club,''),g.names,al.search_aliases) text FROM (
    SELECT player_id,count(*) FILTER(WHERE minutes>0)::int matches,coalesce(sum(minutes) FILTER(WHERE minutes>0),0)::float8 minutes,
      sum(minutes*grade_z) FILTER(WHERE minutes>=20 AND grade_z IS NOT NULL) zm,sum(minutes) FILTER(WHERE minutes>=20 AND grade_z IS NOT NULL) zn
    FROM a GROUP BY player_id
  ) x JOIN api.player_keys k USING(player_id) LEFT JOIN clubs c USING(player_id) LEFT JOIN latest l USING(player_id) LEFT JOIN leagues g USING(player_id)
  LEFT JOIN api.player_search_aliases al USING(player_id)
  WHERE ${minutes ? "x.matches>0 AND x.minutes/x.matches>=1" : "TRUE"}
  ORDER BY round((100/(1+power(10,-(x.zm)/nullif(x.zn,0)/4.0)))::numeric,12) DESC NULLS LAST,
    regexp_replace(normalize(lower(coalesce(nullif(k.name,''),'joueur')),NFD),'[̀-ͯ]','','g'),k.name COLLATE "C",k.public_id`)).rows;
/** A whole selection comes in pages too. */
export async function everyPage(query) {
  const players = [];
  for (let page = 1, total = 1; players.length < total; page += 1) {
    const answer = await ask(`${query}&whole=1&page=${page}`);
    if (!answer.players.length) return players;
    total = answer.total;
    players.push(...answer.players);
  }
  return players;
}
export const bare = ({ statements: _, ...answer }) => answer;
export const identity = (players) => players.map((p) => [p.id, p.matches]);

/** The real statement's plan, on an eighth of production's memory: its nodes, and what it wrote to disk. */
export async function plan(query, memory = "512kB", statement = /facts AS/, before = "") {
  const { sql, values, options } = (await ask(query)).statements.find((s) => statement.test(s.sql));
  await owner.query("BEGIN; " + before + "; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0; SET LOCAL enable_seqscan=off; SET LOCAL work_mem='" + memory + "'");
  try {
    for (const name of options?.plan ?? []) await owner.query(`SET LOCAL ${PLANNER_SETTINGS[name]}`);
    const root = (await owner.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, values)).rows[0]["QUERY PLAN"][0].Plan;
    const walk = (n) => [n, ...(n.Plans || []).flatMap(walk)];
    return { nodes: walk(root), temp: (root["Temp Read Blocks"] ?? 0) + (root["Temp Written Blocks"] ?? 0) };
  } finally {
    await owner.query("ROLLBACK");
  }
}
export const cte = (nodes, name) => nodes.find((n) => n["Subplan Name"] === `CTE ${name}`);
export const scans = (nodes, relation) => nodes.filter((n) => n["Relation Name"]?.startsWith(relation) && n["Actual Loops"]);
