// Timeout regressions under the production reader's 4 MB work_mem and serial planner.
// * An infix query must still find a player by alias, team, league or across fields.
//   Building ordered arrays and recent identities for every non-match wastes the budget.
// * A date window must read both appearances and bench rows, but must not walk earlier
//   match stats. Null minutes, empty pages and the score fallback must survive.
// * Passing must resolve a team once, preserve away edges and the action fallback,
//   and reject a malformed season label even when its first year is valid.
// * A goalkeeper's shots faced must look his id up once, not once per keeper of the season.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { context, skip, get } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";
import { parsePlayerRead, playerReadQuery, playerReadRecord, playerRollupQuery } from "../src/routes/players.mjs";
import { resolveEditions } from "../src/publication.mjs";

let db;
before(async () => {
  if (skip) return;
  db = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await db.connect();
  await db.query(`
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date)
    SELECT 50000+i,1,2025,'pitchapi','finished',2,3,1,0,'2025-08-01' FROM generate_series(0,999) i;
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('match','pitchapi','m_k00001',50000);
    INSERT INTO core.players(id,name) SELECT 50000+i, 'Player '||i FROM generate_series(0,3999) i;
    INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals)
    SELECT 2025,50000+i,2,50000+((i*20+j)%4000),90,0 FROM generate_series(0,999) i,generate_series(0,19) j;
    INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,position_id,is_starter)
    SELECT season_id,match_id,team_id,player_id,61,true FROM core.player_match_stats
    WHERE season_id=2025 AND match_id BETWEEN 50000 AND 50999;
    SELECT agg.refresh_player_list(1);
    INSERT INTO core.match_actions(season_id,match_id,ordinal,player_id,team_id,period_code,type_code,outcome_code)
    SELECT 2025,mid,i,101+(i%2),1,1,1,1 FROM (VALUES (1),(3)) m(mid), generate_series(1,600) i;
    INSERT INTO core.pass_network_edges(season_id, match_id, team_id, from_player_id, to_player_id, passes)
    SELECT 2025,1,2,50000+i,50001+i,1 FROM generate_series(0,149) i;
    INSERT INTO core.pass_network_edges(season_id, match_id, team_id, from_player_id, to_player_id, passes)
    SELECT 2025,50000+i,2,50000+j,50001+j,1 FROM generate_series(0,999) i,generate_series(0,19) j;
    INSERT INTO core.match_actions(season_id,match_id,ordinal,player_id,team_id,period_code,type_code,outcome_code)
    SELECT 2025,50000+i,j,50000+j,2,1,1,1 FROM generate_series(0,999) i,generate_series(0,19) j;
    ANALYZE core.pass_network_edges;
    ANALYZE core.matches; ANALYZE core.players; ANALYZE core.match_actions;
    ANALYZE core.player_match_stats; ANALYZE core.lineup_players;
    ANALYZE agg.player_list_editions; ANALYZE agg.player_list_positions; ANALYZE agg.player_list_teams;
  `);
});
after(() => db?.end());

async function versions() {
  const { rows } = await db.query(`SELECT 'rollup' kind,xmin::text, count(*) FROM agg.player_list_editions GROUP BY xmin
    UNION ALL SELECT 'edges',xmin::text,count(*) FROM core.pass_network_edges GROUP BY xmin
    UNION ALL SELECT 'actions',xmin::text,count(*) FROM core.match_actions WHERE season_id=2025 GROUP BY xmin
    UNION ALL SELECT 'stats',xmin::text,count(*) FROM core.player_match_stats WHERE season_id=2025 GROUP BY xmin
    ORDER BY 1,2`);
  return rows;
}

async function equivalent(actual, expected) {
  const { rows } = await db.query(`WITH a AS (SELECT value FROM jsonb_array_elements($1::jsonb)),
    b AS (SELECT value FROM jsonb_array_elements($2::jsonb))
    (TABLE a EXCEPT ALL TABLE b) UNION ALL (TABLE b EXCEPT ALL TABLE a)`, [JSON.stringify(actual), JSON.stringify(expected)]);
  assert.deepEqual(rows, []);
}

const flatten = (root) => [root, ...(root.Plans ?? []).flatMap(flatten)];
async function measured(name, path) {
  const beforeRead = await versions();
  let query, results;
  const handle = createHandler({
    clock: () => context.now,
    read: async (sql, values, options) => {
      const rows = await context.reader.read(sql, values, options);
      if (/vega:v2:players:|FROM api\.(team_pass_edges|keeper_shot_totals)/.test(sql)) {
        query = { sql, values, options };
        results = rows;
      }
      return rows;
    },
  });
  const response = await handle(new Request("https://api.test" + path));
  assert.equal(response.status, 200);
  const { sql, values, options } = query;
  const [report] = await context.reader.read("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, values, options);
  const [plan] = report["QUERY PLAN"];
  if (process.env.VEGA_PLAN_DIR) writeFileSync(`${process.env.VEGA_PLAN_DIR}/${name}.json`, JSON.stringify(plan, null, 2));
  assert.deepEqual(await versions(), beforeRead);
  const nodes = flatten(plan.Plan).filter((node) => node["Actual Loops"]);
  for (const n of nodes) {
    const season = n["Relation Name"]?.match(/_s(\d{4})$/);
    if (season) assert.equal(season[1], "2025");
  }
  assert.equal(plan.Plan["Temp Written Blocks"], 0);
  return { sql, values, results, nodes, body: await response.json() };
}

test("passing uses one team lookup with a bound season and reads only the club’s matches", { skip }, async () => {
  const path = "/api/teams/t_aaaaa1/passing?season=2025/2026";
  const { sql, results, nodes, body } = await measured("passing", path);
  const reference = await context.reader.read(`SELECT least(e.from_player_id,e.to_player_id) a,
    greatest(e.from_player_id,e.to_player_id) b,sum(e.passes)::int passes FROM api.team_pass_edges e
    WHERE e.season_id=(SELECT season_id FROM api.season_keys WHERE season=$2)
      AND e.team_key=api.internal_id('team',$1) AND e.from_player_id<>e.to_player_id GROUP BY 1,2`, ["t_aaaaa1","2025/2026"]);
  await equivalent(results, reference);
  assert.equal(body.data.pair.passes, 613);
  assert.equal((await get(path.replace("2026", "2027"))).response.status, 404);
  assert.match(sql, /e\.season_id\s*=\s*\$\d+::smallint/);
  const actions = nodes.filter((n) => /^match_actions/.test(n["Relation Name"]));
  // PG can apply the anti-join before or after a covered match's action stream.
  const visited = actions.reduce((sum, n) => sum + n["Actual Rows"] * n["Actual Loops"], 0);
  assert.ok(visited >= 600 && visited <= 1200);
  for (const n of nodes) assert.doesNotMatch(n.Filter ?? "", /internal_id/);
});

for (const [name, search] of [
  ["rollup", "leagues=all&q=cr7"],
  ["appearances", "leagues=l_3FJFUl&from=2025-09-01&stats=goals:1"],
]) {
  test(`${name} prunes nonmatching rows before expensive details`, { skip }, async () => {
    const path = "/api/read/players?season=2025/2026&" + search;
    const { nodes, results: [row] } = await measured(name, path);
    const params = new URL(path, "https://api.test").searchParams;
    const filters = parsePlayerRead(params);
    const editions = await resolveEditions(context.reader.read, filters.scope);
    const ref = playerReadQuery(filters, params, editions, { includePower: true });
    const [expected] = await context.reader.read(ref.sql, ref.values);
    assert.ok(expected.total > 0);
    const records = (r) => [{ total: r.total, teams: r.teams, players: r.players.map(playerReadRecord) }, ...r.power];
    await equivalent(records(row), records(expected));
    if (name === "appearances") {
      const scans = nodes.filter((n) => /^(player_match_stats|lineup_players)_s/.test(n["Relation Name"]));
      assert.ok(scans.length > 0);
      for (const n of scans) assert.ok(n["Actual Rows"] * n["Actual Loops"] <= 20, JSON.stringify(n));
    } else {
      for (const n of nodes.filter((n) => n["Node Type"] === "Unique" || n["Strategy"] === "Sorted"))
        assert.ok(n["Actual Rows"] <= 50, n["Actual Rows"] + " sorted groups");
    }
  });
}

// Whole comparisons can put 3,000 IDs on a page. An array membership test
// against each appearance then repeats a linear walk of the page. A different
// membership plan must preserve full ordered rows, page boundaries and totals.
// Both identity and last-played IDs must keep the PitchAPI key or Agonetic fallback
// without scanning all matches twice, even on an empty page.
test("dated comparison pages keep the same results without repeated page array scans", { skip }, async () => {
  const before = await versions();
  const url = "/api/read/players?season=2025/2026&leagues=l_3FJFUl&from=2025-08-01&minTotalMinutes=450"
    + "&minutes=0&group=M&sort=name&direction=asc&basis=total&whole=1";
  const seen = new Set();
  for (const [page, size] of [[1, 3000], [2, 1000], [3, 0]]) {
    const { sql, results, nodes, body } = await measured("dated-cohort-" + page, url + "&page=" + page);
    assert.equal(body.pagination.total, 4000);
    assert.equal(body.data.players.length, size);
    for (const player of body.data.players) seen.add(player.id);
    const params = new URL(url + "&page=" + page, "https://api.test").searchParams;
    const filters = parsePlayerRead(params);
    const editions = await resolveEditions(context.reader.read, filters.scope);
    const original = sql.replace(/page_match_keys AS MATERIALIZED \([\s\S]*?\), page_records AS \(/, "page_records AS (")
      .replaceAll("JOIN page_match_keys ", "JOIN api.match_keys ")
      .replaceAll(" IN (SELECT internal_id FROM page)", "=ANY(ARRAY(SELECT internal_id FROM page))");
    const { values } = playerRollupQuery(filters, params, editions, { fromAppearances: true, includePower: true });
    const expected = await context.reader.read(original, values, { plan: ["hashJoins"] });
    await equivalent(results, expected);
    if (page === 1) {
      assert.ok(results[0].players.some(row => row.x.identity.id.startsWith("m_k00001:")));
      assert.ok(results[0].players.some(row => row.x.latest.id.startsWith("m_v0050001:")));
    }
    for (const n of nodes.filter(n => n["Relation Name"] === "matches")) {
      assert.ok(n["Actual Rows"] * n["Actual Loops"] <= 1020, "unbounded match scan");
    }
    assert.doesNotMatch(sql, /JOIN api\.match_keys /);
    const keys = nodes.find(n => n["Subplan Name"] === "CTE page_match_keys");
    if (size) {
      assert.equal(keys["Actual Loops"], 1);
      assert.ok(keys["Actual Rows"] > 0 && keys["Actual Rows"] <= 200);
    }
    assert.doesNotMatch(sql, /player_id=ANY\(ARRAY\(SELECT internal_id FROM page\)\)/);
    for (const n of nodes.filter(n => n["CTE Name"] === "facts")) {
      assert.equal(n["Actual Loops"], 1);
      assert.ok(n["Actual Rows"] <= 20100);
      assert.doesNotMatch(n.Filter ?? "", /player_id = ANY/);
    }
  }
  assert.equal(seen.size, 4000);
  assert.deepEqual(await versions(), before);
});

test("a goalkeeper's shots faced look his id up once, however many keepers the season has", { skip }, async () => {
  const keepers = 300, faced = 40;
  // Every keeper faces shots from both clubs, as one who changed clubs. p_oldkp1 is the address of a page since merged into the first one's.
  await db.query(`INSERT INTO core.players(id,name,merged_into) VALUES (54000,'Old page',50000);
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi','p_oldkp1',54000)`);
  await db.query(`INSERT INTO core.shots(season_id,match_id,team_id,shot_no,period,minute,player_id,keeper_id,xg,xgot,outcome,is_on_target,is_blocked,is_own_goal)
    SELECT 2025,50000+n%1000,2+s%2,100+n/1000,'second_half',70,53999,50000+k,0.2,0.1+(k%7)/20.0,
      (CASE WHEN s%4=0 THEN 'goal' ELSE 'saved' END)::core.shot_outcome,true,false,false
    FROM generate_series(0,$1::int-1) k, generate_series(0,$2::int-1) s, LATERAL (SELECT k*$2::int+s n) x`, [keepers, faced]);
  await db.query("ANALYZE core.shots");
  // The counter also holds the calls of the transactions just before, until they are flushed: read before and after.
  const lookups = async () => (await db.query("SELECT coalesce(pg_stat_get_xact_function_calls('api.internal_id(core.entity_type,text)'::regprocedure),0)::int n")).rows[0].n;
  const answers = {};
  for (const id of ["p_v0050000", "p_v0050299", "p_oldkp1"]) {
    const { sql, values, results, body } = await measured("faced-" + id, `/api/players/${id}/faced?season=2025/2026`);
    assert.equal(results.length, keepers);
    assert.equal(results.filter((r) => r.own).length, 1);
    await equivalent(results, await context.reader.read(`SELECT k.shots,k.goals,k.xgot,k.keeper_key=api.internal_id('player',$1) AS own
      FROM api.keeper_shot_totals k WHERE k.season_id=(SELECT season_id FROM api.season_keys WHERE season=$2)`, [id, "2025/2026"]));
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL track_functions='all'");
      const before = await lookups();
      await db.query(sql, values);
      assert.equal(await lookups() - before, 1, `lookups of one id for ${keepers} keepers`);
    } finally {
      await db.query("ROLLBACK");
    }
    answers[id] = body.data;
  }
  assert.deepEqual([answers.p_v0050000.shots, answers.p_v0050000.goals, answers.p_v0050000.keepers], [faced, 10, keepers]);
  assert.deepEqual({ ...answers.p_oldkp1, id: "p_v0050000" }, answers.p_v0050000);
  // An outfield player and an id nobody has: no reading.
  for (const id of ["p_v0053999", "p_v0099999"])
    assert.equal((await get(`/api/players/${id}/faced?season=2025/2026`)).response.status, 404);
});
