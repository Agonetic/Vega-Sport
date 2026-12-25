// What the home page reads when its data is not in memory (docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md, the letters below).
// Written before the code.
//
// A league of 40 clubs, eleven players each, twenty Sundays from 27 July to 7 December 2025: 400 matches, 8,800 appearances. The last Sunday's
// are all graded. Then a Monday match of 8 December whose players have a poor grade: that week has no performance to show, the previous one is read.
// Beside it the Champions League: eight quarter-finals in October, and a match of Tuesday 9 December that the league's best scorer played.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";

const SUNDAY = Date.parse("2025-12-07T22:30:00Z"), TUESDAY = Date.parse("2025-12-09T08:00:00Z"), WEDNESDAY = Date.parse("2025-12-10T08:00:00Z");
const URL_ALL = "/api/read/home?season=2025/2026&leagues=all", URL_ONE = "/api/read/home?season=2025/2026&leagues=l_Cold01";
const SCORER = "SELECT player_id,team_id FROM agg.player_season_stats WHERE competition_season_id=9901 ORDER BY goals_sum DESC,xg_sum DESC,player_id LIMIT 1";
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
    -- The best grades of the season, of a player whose appearances the totals no longer hold: on no board.
    INSERT INTO core.players(id,name) VALUES (99500,'Joueur froid retiré');
    INSERT INTO agg.player_grade_editions(season_id,competition_season_id,player_id,grade_count,grade_minutes,zm_sum) VALUES (2025,9901,99500,20,1800,1800*5);
    INSERT INTO core.competitions(id,name,country_code,kind) VALUES (9902,'Ligue des champions froide',NULL,'cup');
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi','l_0bfbkO',9902);
    INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (9902,9902,2025,'2025/2026',true);
    INSERT INTO core.rounds(id,competition_season_id,name) VALUES (9901,9902,'Quarter-finals'),(9902,9902,'Round 6'),(9903,9902,'Semi-finals');
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at,round_id)
      SELECT 990600+g,9902,2025,'pitchapi','finished',9900+g,9920+g,1,0,'2025-10-21','2025-10-21T19:00Z',9901 FROM generate_series(1,8) g;
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at,round_id)
      SELECT 990610,9902,2025,'pitchapi','finished',team_id,CASE team_id WHEN 9940 THEN 9939 ELSE 9940 END,1,0,'2025-12-09','2025-12-09T20:00Z',9902
      FROM (${SCORER}) best;
    INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
      SELECT 'match','pitchapi','m_c'||id,id FROM core.matches WHERE competition_season_id=9902;
    INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals,touches) SELECT 2025,990610,team_id,player_id,90,1,40 FROM (${SCORER}) best;
    SELECT ops.refresh_editions();
    DELETE FROM ops.dirty_editions;
  `);
  for (const table of ["core.matches", "core.player_match_stats", "agg.player_match_grades", "agg.player_season_stats", "agg.player_grade_editions", "core.provider_ids"])
    await owner.query(`VACUUM (ANALYZE) ${table}`);
});
after(() => owner?.end());

/** The home on `now`: its answer, its statements and the main one. */
async function answer(url, now) {
  const statements = [];
  const handle = createHandler({
    read: (sql, values, ...rest) => (statements.push({ sql, values }), context.reader.read(sql, values, ...rest)), mediaBase: "https://media.test/", clock: () => now,
    versions: { strict: true },
  });
  const response = await handle(new Request("https://api.test" + url)), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body).slice(0, 300));
  return { data: body.data, statements, main: statements.find((s) => s.sql.startsWith("/*vega:v2:home*/")) };
}
/** A statement as the read API runs it; `settings` hold the planner to one kind of plan. */
async function asReader(sql, values, settings = []) {
  await owner.query("BEGIN");
  try {
    for (const setting of ["jit=off", "max_parallel_workers_per_gather=0", "search_path=api", ...settings]) await owner.query(`SET LOCAL ${setting}`);
    await owner.query("SET LOCAL ROLE vega_read");
    return (await owner.query(sql, values)).rows;
  } finally {
    await owner.query("ROLLBACK");
  }
}
/** The home on `now` and its main statement's plan, step by step. */
async function home(url, now, settings) {
  const { data, statements, main } = await answer(url, now);
  const plan = (await asReader(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${main.sql}`, main.values, settings))[0]["QUERY PLAN"][0].Plan;
  const nodes = [];
  (function walk(node, step) {
    const own = node["Subplan Name"] || step;
    nodes.push({ ...node, step: own });
    for (const child of node.Plans || []) walk(child, own);
  })(plan, "main");
  return { data, statements, plan, nodes };
}
const loops = (node, ...fields) => (node["Actual Loops"] || 1) * fields.reduce((sum, field) => sum + (node[field] || 0), 0);
/** The rows a step takes from a table, kept or thrown away. */
const taken = (nodes, steps, table) =>
  nodes.filter((n) => steps.includes(n.step) && (n["Relation Name"] || "").startsWith(table)).reduce((sum, n) => sum + loops(n, "Actual Rows", "Rows Removed by Filter"), 0);
const compared = (nodes, steps) => nodes.filter((n) => steps.includes(n.step)).reduce((sum, n) => sum + loops(n, "Rows Removed by Join Filter"), 0);

for (const [name, url] of [["every competition", URL_ALL], ["one league", URL_ONE]]) {
  test(`B1 B4 B6 ${name}, a Sunday evening: the week's appearances, not their players' season`, { skip }, async () => {
    const { data, statements, plan, nodes } = await home(url, SUNDAY);
    assert.equal(data.resultCount, 20);
    assert.equal(statements.length, 2);
    assert.equal((plan["Temp Read Blocks"] || 0) + (plan["Temp Written Blocks"] || 0), 0);
    const appearances = taken(nodes, ["CTE week_apps"], "player_match_stats");
    assert.ok(appearances >= 440 && appearances <= 480, `the week has 440 appearances, the read went through ${appearances}`);
    const stages = taken(nodes, ["CTE champions_stages"], "matches") + nodes.filter((n) => n.step === "CTE champions_stages" && n["Node Type"] === "Bitmap Index Scan").reduce((sum, n) => sum + loops(n, "Actual Rows"), 0);
    assert.ok(stages <= 9 * 2, `${stages} matches read for the 9 of the Champions League`);
  });

  // With hash and merge joins the leaders' matches cost little on a base this small. On production's statistics the planner expected a
  // handful and went through the lists by nested loops: held to these, the leaders' matches must still be found by their keys.
  test(`B3 B5 ${name}: each leader's match by its key, whatever join the planner takes`, { skip }, async () => {
    const { nodes } = await home(url, SUNDAY, ["enable_hashjoin=off", "enable_mergejoin=off"]);
    const steps = ["CTE leader_apps", "CTE leader_matches"], leaders = nodes.find((n) => n.step === "CTE leader_apps")["Actual Rows"];
    assert.ok(leaders >= 600, `the leaders played ${leaders} matches`);
    assert.ok(compared(nodes, steps) <= 10 * leaders, `${compared(nodes, steps)} comparisons for the ${leaders} matches of the leaders`);
  });

  test(`B7 ${name}: the season's grades from their index alone`, { skip }, async () => {
    const { nodes } = await home(url, SUNDAY, ["enable_seqscan=off"]);
    const scans = nodes.filter((n) => ["CTE leader_ids", "CTE grade_leaders"].includes(n.step) && n["Relation Name"] === "player_grade_editions");
    assert.deepEqual(scans.map((n) => [n["Node Type"], n["Index Name"], n["Heap Fetches"]]), [["Index Only Scan", "player_grade_editions_home_leaders", 0]]);
  });
}

test("B2 B5 a Tuesday whose week has no performance to show: the previous week's appearances", { skip }, async () => {
  const { data, nodes } = await home(URL_ONE, TUESDAY);
  assert.equal(data.resultCount, 1);
  const { rows: [best] } = await owner.query(`SELECT 'm_c'||g.match_id||':p_c'||g.player_id id FROM agg.player_match_grades g JOIN core.matches m ON m.id=g.match_id AND m.season_id=g.season_id
    WHERE m.competition_season_id=9901 AND m.match_date='2025-12-07' ORDER BY g.z DESC LIMIT 1`);
  assert.equal(data.potw.id, best.id);
  const appearances = taken(nodes, ["CTE week_apps", "CTE prev_week_apps"], "player_match_stats");
  assert.ok(appearances >= 462 && appearances <= 500, `the two weeks have 462 appearances, the read went through ${appearances}`);
});

// The rewritten steps beside their former text, on the same steps before them: the same rows, both ways (backend/AGENTS.md).
const FORMER = (stage) => ({
  week_apps: `SELECT g.season_id,g.match_id,g.player_id,w.league_id,w.day,w.kickoff_at,g.grade_z FROM api.home_weekly_grades g
    JOIN weekly w ON w.season_id=g.season_id AND w.match_id=g.match_id WHERE g.season_id=2025::smallint`,
  prev_week_apps: `SELECT g.season_id,g.match_id,g.player_id,w.league_id,w.day,w.kickoff_at,g.grade_z FROM prev_need pn JOIN prev_weekly w ON pn.need_potw
    JOIN api.home_weekly_grades g ON g.season_id=2025::smallint AND g.season_id=w.season_id AND g.match_id=w.match_id`,
  leader_apps: `SELECT a.season_id,a.player_id,m.day AS date,m.kickoff_at,a.match_id,a.team_id,se.league_id FROM leader_raw a
    JOIN api.home_match_dates m ON m.season_id=a.season_id AND m.match_id=a.match_id
    JOIN scope_editions se ON se.competition_season_id=m.competition_season_id WHERE m.season_id=2025::smallint`,
  champions_stages: `SELECT ${stage} stage,(m.status='finished') finished FROM api.home_match_meta m WHERE m.season_id=2025::smallint
    AND m.competition_season_id=ANY(ARRAY(SELECT se.competition_season_id FROM scope_editions se WHERE se.league_id='l_0bfbkO'))`,
  grade_leaders: `SELECT e.player_id FROM api.player_grade_editions e
    WHERE e.season_id=2025::smallint AND e.competition_season_id=ANY(ARRAY(SELECT competition_season_id FROM scope_editions)) GROUP BY e.player_id
    HAVING sum(e.grade_minutes)>=(SELECT graded_min FROM grade_minimum) AND EXISTS(SELECT 1 FROM season_stats sp WHERE sp.player_id=e.player_id)
    ORDER BY (100/(1+power(10,-(sum(e.grade_zm)/sum(e.grade_minutes))/4.0))) DESC,e.player_id LIMIT 10`,
});
for (const [name, url, now, rows] of [
  ["every competition, Sunday", URL_ALL, SUNDAY, { week_apps: 440, prev_week_apps: 0, leader_apps: 609, champions_stages: 9, grade_leaders: 10 }],
  ["one league, Sunday", URL_ONE, SUNDAY, { week_apps: 440, prev_week_apps: 0, leader_apps: 608, champions_stages: 0, grade_leaders: 10 }],
  ["one league, Tuesday", URL_ONE, TUESDAY, { week_apps: 22, prev_week_apps: 440, leader_apps: 608, champions_stages: 0, grade_leaders: 10 }],
])
  test(`A1 ${name}: each rewritten step gives the rows of its former text`, { skip }, async () => {
    const { main: { sql, values } } = await answer(url, now);
    const former = Object.entries(FORMER(sql.match(/champions_stages AS \(\s*SELECT (.+?) stage,/s)[1]));
    const end = sql.lastIndexOf("\nSELECT publication.*,"), from = sql.lastIndexOf("\nFROM publication");
    assert.ok(end > 0 && from > end);
    const [{ parity }] = await asReader(`${sql.slice(0, end)}${former.map(([step, text]) => `,former_${step} AS MATERIALIZED (${text})`).join("")}${sql.slice(end, from)},
      jsonb_build_object(${former.map(([step]) => `'${step}',jsonb_build_array((SELECT count(*) FROM former_${step}),
        (SELECT count(*) FROM (TABLE former_${step} EXCEPT ALL TABLE ${step}) x),(SELECT count(*) FROM (TABLE ${step} EXCEPT ALL TABLE former_${step}) x))`).join(",")}) parity${sql.slice(from)}`, values);
    assert.deepEqual(parity, Object.fromEntries(Object.entries(rows).map(([step, n]) => [step, [n, 0, 0]])));
  });

test("A4 a leader's last match is one of the chosen competitions", { skip }, async () => {
  const { rows: [scorer] } = await owner.query(SCORER);
  const last = async (url) => (await answer(url, WEDNESDAY)).data.leaders.goals.find((player) => player.playerId === `p_c${scorer.player_id}`).lastId;
  assert.equal(await last(URL_ALL), `m_c990610:p_c${scorer.player_id}`);
  const { rows: [league] } = await owner.query(`SELECT 'm_c'||m.id||':p_c'||s.player_id id FROM core.player_match_stats s JOIN core.matches m ON m.id=s.match_id AND m.season_id=s.season_id
    WHERE m.competition_season_id=9901 AND s.player_id=$1 ORDER BY m.match_date DESC LIMIT 1`, [scorer.player_id]);
  assert.equal(await last(URL_ONE), league.id);
});

test("A5 the award race opens once the Champions League's eight quarter-finals, or a semi-final, are played", { skip }, async () => {
  const open = async (url) => (await answer(url, SUNDAY)).data.raceOpen;
  assert.equal(await open(URL_ALL), true);
  assert.equal(await open(URL_ONE), false);
  try {
    await owner.query("UPDATE core.matches SET status='not_started',home_score=NULL,away_score=NULL WHERE id=990608");
    assert.equal(await open(URL_ALL), false);
    await owner.query("UPDATE core.matches SET round_id=9903 WHERE id=990607");
    assert.equal(await open(URL_ALL), true);
  } finally {
    await owner.query("UPDATE core.matches SET status='finished',home_score=1,away_score=0,round_id=9901 WHERE id IN (990607,990608)");
  }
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
