// What the home page reads when its data is not in memory (docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md, the letters below).
// Written before the code.
//
// A league of 40 clubs, eleven players each, twenty Sundays from 27 July to 7 December 2025: 400 matches, 8,800 appearances. The last Sunday's
// are all graded. Then a Monday match of 8 December whose players have a poor grade: that week has no performance to show, the previous one is read.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";

const SUNDAY = Date.parse("2025-12-07T22:30:00Z"), TUESDAY = Date.parse("2025-12-09T08:00:00Z");
const URL_ALL = "/api/read/home?season=2025/2026&leagues=all", URL_ONE = "/api/read/home?season=2025/2026&leagues=l_Cold01";
let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  await owner.query(`
    INSERT INTO core.competitions(id,name,country_code,kind) VALUES (9901,'Froid','FRA','league');
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi','l_Cold01',9901);
    INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (9901,9901,2025,'2025/2026',true);
    INSERT INTO core.teams(id,name,country_code) SELECT 9900+t,'Club froid '||t,'FRA' FROM generate_series(1,40) t;
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) SELECT 'team','pitchapi','t_cd'||(9900+t),9900+t FROM generate_series(1,40) t;
    INSERT INTO core.players(id,name) SELECT 99000+p,'Joueur froid '||p FROM generate_series(1,440) p;
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
      SELECT 'player','pitchapi','p_c'||(99000+p),99000+p FROM generate_series(1,440) p;
    -- Round r, match g: clubs g and 21+(g+r)%20, on Sunday r.
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
      SELECT 990000+r*20+g,9901,2025,'pitchapi','finished',9901+g,9921+(g+r)%20,(g+r)%4,g%3,DATE '2025-07-27'+r*7,(DATE '2025-07-27'+r*7+time '15:00') AT TIME ZONE 'UTC'
      FROM generate_series(0,19) r, generate_series(0,19) g;
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
      VALUES (990500,9901,2025,'pitchapi','finished',9901,9922,1,0,'2025-12-08','2025-12-08T19:00Z');
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
      SELECT 'match','pitchapi','m_c'||id,id FROM core.matches WHERE competition_season_id=9901;
    INSERT INTO agg.power_runs(id,kind,method_version,status,finished_at) VALUES (9901,'players','cold','published',now());
    CREATE TEMP TABLE played AS
      SELECT m.id match_id,m.match_date,s.team_id,99000+(s.team_id-9901)*11+n player_id,n
      FROM core.matches m CROSS JOIN LATERAL (VALUES(m.home_team_id),(m.away_team_id)) s(team_id) CROSS JOIN generate_series(1,11) n
      WHERE m.competition_season_id=9901;
    INSERT INTO core.match_coverage(season_id,match_id,player_stats) SELECT DISTINCT 2025,match_id,'ok'::core.coverage_status FROM played;
    INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id) SELECT 2025,match_id,team_id,player_id,true,105 FROM played;
    INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals,assists,xg,xa,touches)
      SELECT 2025,match_id,team_id,player_id,90,(player_id+match_id)%5/4,(player_id+match_id)%7/6,0.1,0.1,40 FROM played;
    INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,run_id,graded_at,changed_at)
      SELECT 2025,match_id,player_id,2025,team_id,'M',90,z,z,9901,now(),now() FROM (
        -- A Sunday's 440 grades are all different. Before the last one, three players a club are graded: as for the real ones, the planner expects
        -- fewer grades than appearances in a match.
        SELECT p.*,CASE WHEN match_id=990500 THEN 0.1 ELSE 1+((player_id-99000)*7919+(match_id-990000)/20*131)%440/250.0 END z FROM played p
        WHERE match_id>=990380 OR n<=3) g;
    INSERT INTO agg.player_season_stats(season_id,competition_season_id,player_id,team_id,appearances,starts,minutes,goals_sum,goals_n,assists_sum,assists_n,xg_sum,xg_n,xa_sum,xa_n)
      SELECT 2025,9901,player_id,min(team_id),count(*),count(*),90*count(*),sum((player_id+match_id)%5/4),count(*),sum((player_id+match_id)%7/6),count(*),
        0.1*count(*),count(*),0.1*count(*),count(*) FROM played GROUP BY player_id;
    INSERT INTO agg.player_grade_editions(season_id,competition_season_id,player_id,grade_count,grade_minutes,zm_sum)
      SELECT season_id,9901,player_id,count(*),sum(minutes),sum(minutes*z::float8) FROM agg.player_match_grades WHERE run_id=9901 GROUP BY 1,3;
    SELECT ops.refresh_editions();
    DELETE FROM ops.dirty_editions;
  `);
  for (const table of ["core.matches", "core.player_match_stats", "agg.player_match_grades", "agg.player_season_stats", "agg.player_grade_editions", "core.provider_ids"])
    await owner.query(`VACUUM (ANALYZE) ${table}`);
});
after(() => owner?.end());

/** The home on `now`: its answer, its main statement and that statement's plan, step by step. */
async function home(url, now) {
  const statements = [];
  const handle = createHandler({
    read: (sql, values, ...rest) => (statements.push({ sql, values }), context.reader.read(sql, values, ...rest)), mediaBase: "https://media.test/", clock: () => now,
    versions: { strict: true },
  });
  const response = await handle(new Request("https://api.test" + url)), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body).slice(0, 300));
  const { sql, values } = statements.find((s) => s.sql.startsWith("/*vega:v2:home*/"));
  await owner.query("BEGIN");
  try {
    for (const setting of ["jit=off", "max_parallel_workers_per_gather=0", "search_path=api"]) await owner.query(`SET LOCAL ${setting}`);
    await owner.query("SET LOCAL ROLE vega_read");
    const plan = (await owner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, values)).rows[0]["QUERY PLAN"][0].Plan;
    const nodes = [];
    (function walk(node, step) {
      const own = node["Subplan Name"] || step;
      nodes.push({ ...node, step: own });
      for (const child of node.Plans || []) walk(child, own);
    })(plan, "main");
    return { data: body.data, statements, plan, nodes };
  } finally {
    await owner.query("ROLLBACK");
  }
}
const loops = (node, ...fields) => (node["Actual Loops"] || 1) * fields.reduce((sum, field) => sum + (node[field] || 0), 0);
/** The rows a step takes from a table, kept or thrown away. */
const taken = (nodes, steps, table) =>
  nodes.filter((n) => steps.includes(n.step) && (n["Relation Name"] || "").startsWith(table)).reduce((sum, n) => sum + loops(n, "Actual Rows", "Rows Removed by Filter"), 0);
const compared = (nodes, steps) => nodes.filter((n) => steps.includes(n.step)).reduce((sum, n) => sum + loops(n, "Rows Removed by Join Filter"), 0);

for (const [name, url] of [["every competition", URL_ALL], ["one league", URL_ONE]]) {
  test(`B1 B3 B4 B6 ${name}, a Sunday evening: the week's appearances, each leader's matches by their keys`, { skip }, async () => {
    const { data, statements, plan, nodes } = await home(url, SUNDAY);
    assert.equal(data.resultCount, 20);
    assert.equal(statements.length, 2);
    assert.equal((plan["Temp Read Blocks"] || 0) + (plan["Temp Written Blocks"] || 0), 0);
    const appearances = taken(nodes, ["CTE week_apps"], "player_match_stats");
    assert.ok(appearances >= 440 && appearances <= 880, `the week has 440 appearances, the read went through ${appearances}`);
    const steps = ["CTE leader_apps", "CTE leader_matches"], leaders = nodes.find((n) => n.step === "CTE leader_apps")["Actual Rows"];
    assert.ok(leaders >= 200, `the leaders played ${leaders} matches`);
    assert.ok(compared(nodes, steps) <= 10 * leaders, `${compared(nodes, steps)} comparisons for the ${leaders} matches of the leaders`);
    const stages = taken(nodes, ["CTE champions_stages"], "matches") + nodes.filter((n) => n.step === "CTE champions_stages" && n["Node Type"] === "Bitmap Index Scan").reduce((sum, n) => sum + loops(n, "Actual Rows"), 0);
    const { rows: [{ n }] } = await owner.query("SELECT count(*)::int n FROM api.home_match_meta WHERE season_id=2025 AND league_id='l_0bfbkO'");
    assert.ok(stages <= n * 2, `${stages} matches read for the ${n} of the Champions League`);
  });
}

test("B2 B5 a Tuesday whose week has no performance to show: the previous week's appearances", { skip }, async () => {
  const { data, nodes } = await home(URL_ONE, TUESDAY);
  assert.equal(data.resultCount, 1);
  const { rows: [best] } = await owner.query(`SELECT 'm_c'||g.match_id||':p_c'||g.player_id id FROM agg.player_match_grades g JOIN core.matches m ON m.id=g.match_id AND m.season_id=g.season_id
    WHERE m.competition_season_id=9901 AND m.match_date='2025-12-07' ORDER BY g.z DESC LIMIT 1`);
  assert.equal(data.potw.id, best.id);
  const appearances = taken(nodes, ["CTE week_apps", "CTE prev_week_apps"], "player_match_stats");
  assert.ok(appearances >= 462 && appearances <= 924, `the two weeks have 462 appearances, the read went through ${appearances}`);
});

test("A1 A2 A3 the week's best performances and the leaders' last matches are those of a plain statement", { skip }, async () => {
  // Two corrections the grades do not know yet: the best performance of the week lasted 59 minutes, a graded one of 59 minutes lasted 60.
  await owner.query("BEGIN");
  const week = `SELECT g.match_id,g.player_id,g.z FROM agg.player_match_grades g JOIN core.matches m ON m.id=g.match_id AND m.season_id=g.season_id
    JOIN core.player_match_stats s ON s.season_id=g.season_id AND s.match_id=g.match_id AND s.player_id=g.player_id
    WHERE m.competition_season_id=9901 AND m.match_date='2025-12-07' AND s.minutes_played>=60 ORDER BY g.z DESC,s.goals DESC,g.player_id LIMIT 10`;
  const { rows: [first, second] } = await owner.query(week);
  await owner.query("COMMIT");
  const minutes = (appearance, value) => owner.query("UPDATE core.player_match_stats SET minutes_played=$1 WHERE season_id=2025 AND match_id=$2 AND player_id=$3", [value, appearance.match_id, appearance.player_id]);
  const graded = (appearance, value) => owner.query("UPDATE agg.player_match_grades SET minutes=$1 WHERE season_id=2025 AND match_id=$2 AND player_id=$3", [value, appearance.match_id, appearance.player_id]);
  await minutes(first, 59);
  await graded(second, 59);
  try {
    const { data } = await home(URL_ONE, SUNDAY), key = (row) => `m_c${row.match_id}:p_c${row.player_id}`;
    const { rows } = await owner.query(week);
    assert.equal(data.potw.id, key(second));
    assert.deepEqual([data.potw, ...data.others].map((a) => a.grade).map((grade) => Math.round(grade * 10)), rows.map((row) => Math.round(1000 / (1 + 10 ** (-row.z / 4)))));
    assert.ok(![data.potw, ...data.others].some((a) => a.id === key(first)));
    const { rows: last } = await owner.query(`SELECT DISTINCT ON(s.player_id) 'p_c'||s.player_id id,'m_c'||m.id match FROM core.player_match_stats s
      JOIN core.matches m ON m.id=s.match_id AND m.season_id=s.season_id WHERE m.competition_season_id=9901 ORDER BY s.player_id,m.match_date DESC`);
    const latest = new Map(last.map((row) => [row.id, `${row.match}:${row.id}`]));
    assert.equal(data.leaders.goals.length, 10);
    for (const player of data.leaders.goals) assert.equal(player.lastId, latest.get(player.playerId));
  } finally {
    await minutes(first, 90);
    await graded(second, 90);
  }
});
