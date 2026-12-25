// Whole dated comparisons can spend their entire timeout reading the opposite
// sides of a left join and an anti-join for unrelated matches in the same season.
// A rewrite must also keep bench-only and stats-only players, NULL versus zero
// minutes, keeper blanks, current grades and corrections made after a rollup.
// Full, later and empty pages must preserve ordered rows, power, totals and teams.
// A projected match can be valid but empty. A missing or invalidated match must
// read the whole live match exactly once. Corrections can move a match across
// date boundaries or change a player's eligibility, even before recalculation.
// A fully ready scope must not open the underlying live player tables.
// Float sums depend on scan order. A whole selection can have the same version
// and player IDs as its short pages, but disagree on xG, xA and finishing.
// Require exact decimal totals before/after a correction and across editions.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { context, skip, get } from "./context.mjs";
import { parsePlayerRead, playerRollupQuery } from "../src/routes/players.mjs";
import { resolveEditions } from "../src/publication.mjs";

let db;
const leagues = Array.from({ length: 10 }, (_, i) => "l_v" + String(100 + i).padStart(7, "0")).join(",");
const cohort = "season=2025/2026&leagues=" + leagues + "&from=2025-08-01&to=2025-08-05&group=O&minTotalMinutes=450"
  + "&basis=total&minutes=0&sort=name&direction=asc&limit=100&whole=1";
const plan = { plan: ["hashJoins"] };

test("only broad reads use the projection, with one season and match set per source", () => {
  const query = (selection) => {
    const params = new URLSearchParams(selection);
    const filters = parsePlayerRead(params);
    return playerRollupQuery(filters, params, { seasonId: 2025, ids: [100, 101] },
      { fromAppearances: true, includePower: !filters.profiles }).sql;
  };
  for (const detail of ["&detail=profile", ""]) {
    const sql = query(cohort + detail);
    assert.ok(sql.includes("JOIN api.dated_player_ready"));
    assert.ok(sql.includes("FROM api.dated_player_facts"));
    for (const source of ["dated_player_facts", "dated_player_stats", "dated_player_lineups", "dated_player_grades", "dated_match_zeros"]) {
      const input = sql.split("FROM api." + source)[1];
      assert.match(input?.slice(0, 170) || "", /season_id=\$\d+::smallint AND match_id=ANY\(ARRAY\(SELECT match_id FROM /, source);
    }
  }
  const narrow = "season=2025/2026&leagues=l_3FJFUl&from=2025-08-01";
  assert.doesNotMatch(query(narrow), /api\.dated_player_/);
  // A venue over several leagues reads as many appearances as a period (December 2026: 4.6 s live, 1 s projected).
  assert.match(query(cohort.replace("&from=2025-08-01&to=2025-08-05", "&venue=home")), /FROM api\.dated_player_facts/);
  assert.doesNotMatch(query("season=2025/2026&leagues=l_3FJFUl&venue=home"), /api\.dated_player_/);
});

before(async () => {
  if (skip) return;
  db = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await db.connect();
  assert.ok(Number((await db.query("SHOW server_version_num")).rows[0].server_version_num) >= 180000);
  await db.query(`
    INSERT INTO core.competitions(id,name,kind)
    SELECT i,'Scope '||i,'league' FROM generate_series(100,109) i;
    INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current)
    SELECT i,i,2025,'2025/2026',true FROM generate_series(100,109) i;
    INSERT INTO core.players(id,name) SELECT 50000+i,'Forward '||i FROM generate_series(0,3199) i;
    INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date)
    SELECT 50000+i,100+i%10,2025,'pitchapi','finished',2,3,1,0,
      CASE WHEN i<800 THEN '2025-08-01'::date+i/160 ELSE '2025-07-31'::date END FROM generate_series(0,2399) i;
    INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals,touches,xg)
    SELECT 2025,50000+i,2,50000+((i*20+j)%3200),90,1,40,0.125 FROM generate_series(0,2399) i,generate_series(0,19) j;
    INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,position_id,is_starter)
    SELECT season_id,match_id,team_id,player_id,CASE WHEN player_id%2=0 THEN 81 ELSE 91 END,true
    FROM core.player_match_stats WHERE season_id=2025 AND match_id>=50000;
    INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,run_id)
    SELECT season_id,match_id,player_id,2025,team_id,'centre_forward',19,0.5,0.5,(SELECT min(id) FROM agg.power_runs)
    FROM core.player_match_stats WHERE season_id=2025 AND match_id>=50000;
    ANALYZE core.matches; ANALYZE core.player_match_stats; ANALYZE core.lineup_players;
    ANALYZE agg.player_match_grades; ANALYZE core.players;
  `);
  // Only now, or each foreign key check of the rows above plans again. From here each batch is planned for its own matches: the plan
  // PostgreSQL keeps after a few calls expects ten of them, and a season took 30 s to rebuild instead of 2.5.
  await db.query("SET plan_cache_mode=force_custom_plan");
});
after(() => db?.end());

async function versions() {
  const sources = ["core.player_match_stats", "core.lineup_players", "agg.match_zeros", "agg.player_match_grades", "core.matches"];
  return (await db.query(sources.map(t => `SELECT '${t}',xmin::text,count(*) FROM ${t} WHERE season_id=2025 GROUP BY xmin`)
    .join(" UNION ALL ") + " ORDER BY 1,2")).rows;
}

async function exactRows(actual, expected, query) {
  const delta = await db.query(`WITH a AS (SELECT value FROM jsonb_array_elements($1::jsonb)),
    b AS (SELECT value FROM jsonb_array_elements($2::jsonb))
    SELECT count(*)::int n FROM ((TABLE a EXCEPT ALL TABLE b) UNION ALL (TABLE b EXCEPT ALL TABLE a)) differences`,
  [JSON.stringify(actual), JSON.stringify(expected)]);
  assert.equal(delta.rows[0].n, 0, query);
}

async function compare(query, label, { liveMatches = 800 } = {}) {
  const params = new URLSearchParams(query);
  const filters = parsePlayerRead(params);
  const editions = await resolveEditions(context.reader.read, filters.scope);
  const { sql, values } = playerRollupQuery(filters, params, editions, { fromAppearances: true, includePower: !filters.profiles });
  // Swap only the live appearance source back to 196. Keep the same scope,
  // publication, ordering and JSON projection, including the regular power join.
  const legacy = sql.replace(/live_appearances AS MATERIALIZED \([\s\S]*?\), dated_appearances AS NOT MATERIALIZED \([\s\S]*?\),\s*facts AS (?:NOT )?MATERIALIZED/, `dated_appearances AS (
    SELECT * FROM api.player_appearances WHERE match_id=ANY(ARRAY(SELECT match_id FROM picked_matches))
  ), facts AS MATERIALIZED`);
  const execute = q => context.reader.read(q, values, plan);
  const explain = async (q, which) => {
    const [report] = await execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + q);
    const [result] = report["QUERY PLAN"];
    if (process.env.VEGA_PLAN_DIR)
      writeFileSync(`${process.env.VEGA_PLAN_DIR}/${label}-${which}.json`, JSON.stringify(result, null, 2));
    return result.Plan;
  };
  if (label && process.env.VEGA_PLAN_DIR) await explain(legacy, "former");
  const actual = await execute(sql);
  const expected = await execute(legacy);
  if (!(label?.endsWith("ordinary") || query === cohort || query.startsWith(cohort + "&"))) {
    const facts = q => execute(q.slice(0, q.lastIndexOf("SELECT publication.*")) + "SELECT * FROM facts");
    await exactRows(await facts(sql), await facts(legacy), query);
  }
  await exactRows(actual, expected, query);
  if (label) {
    const root = await explain(sql, "current");
    assert.ok(sql !== legacy, "expected a scoped alternative to the union and anti-join");
    assert.doesNotMatch(sql, /api\.player_appearances/);
    assert.match(sql, /FULL JOIN/);
    assert.equal(root["Temp Written Blocks"], 0);
    const walk = n => [n, ...(n.Plans || []).flatMap(walk)];
    const nodes = walk(root).filter(n => n["Actual Loops"]);
    for (const n of nodes) {
      const partition = n["Relation Name"]?.match(/_s(\d{4})$/);
      if (partition) assert.equal(partition[1], "2025");
    }
    if (!liveMatches) assert.equal(nodes.some(n => n["Relation Name"] === "match_zeros"), false);
    const projected = nodes.filter(n => n["Relation Name"]?.startsWith("dated_player_facts"));
    assert.equal(projected.reduce((n, scan) => n + scan["Actual Rows"] * scan["Actual Loops"], 0),
      (800 - liveMatches) * 20, "only clean selected matches use the projection");
    for (const source of ["player_match_stats_s2025", "lineup_players_s2025", "player_match_grades"]) {
      const scans = nodes.filter(n => n["Relation Name"] === source);
      if (!liveMatches) {
        assert.equal(scans.length, 0, source);
        continue;
      }
      assert.equal(scans.length, 1, source);
      const [scan] = scans;
      assert.ok((scan["Actual Rows"] + (scan["Rows Removed by Filter"] || 0)) * scan["Actual Loops"] <= liveMatches * 20, source);
      assert.match(scan["Index Cond"] || scan["Recheck Cond"] || "", /match_id = ANY/);
    }
  }
  return actual[0];
}

test("ten leagues read only the five selected matchdays, for profiles and regular pages", { skip }, async () => {
  const beforeRead = await versions();
  for (const detail of ["&detail=profile", ""]) {
    for (const [page, length] of [[1,3000], [2,200], [3,0]]) {
      const q = cohort + detail + "&page=" + page;
      const result = await compare(q, page === 1 ? (detail ? "profile" : "regular") : null);
      assert.equal(result.total, 3200);
      assert.equal(result.players.length, length);
    }
  }
  assert.deepEqual(await versions(), beforeRead);
});

// A 100-player directory page timed out over the same ten competitions.
// Limiting the output must not restore the full-season anti-join on its inputs.
test("the ordinary multi-league page also scopes facts and keeps the first 100 records", { skip }, async () => {
  const query = cohort.replace("&whole=1", "");
  const ordinary = await compare(query, "ordinary");
  assert.equal(ordinary.players.length, 100);
  const whole = await compare(cohort);
  assert.deepEqual(ordinary.players, whole.players.slice(0, 100));
});

async function refresh(matches) {
  for (let i = 0; i < matches.length; i += 128)
    await db.query("SELECT agg.refresh_dated_player_facts($1::smallint,$2::integer[])", [2025, matches.slice(i, i + 128)]);
}

test("ready ten-league comparisons and mixed corrections match live rows, without re-reading clean inputs", { skip }, async () => {
  // Include out-of-range data in the projection. Match dates and results
  // remain live, even when the underlying player rows do not change.
  const matches = Array.from({ length: 900 }, (_, i) => 50000 + i);
  await db.query("SELECT agg.refresh_match_zeros(103)");
  await refresh(matches);
  await db.query("ANALYZE agg.dated_player_facts");
  const state = async () => (await db.query(`SELECT xmin::text,count(*) FROM agg.dated_player_facts
    WHERE season_id=2025 AND match_id>=50000 GROUP BY xmin ORDER BY 1`)).rows;
  const clean = await state();
  assert.ok(clean.length);
  await refresh(matches.slice(0, 100));
  assert.deepEqual(await state(), clean, "unchanged projected rows retain xmin");
  for (const detail of ["&detail=profile", ""]) {
    const name = detail ? "profile" : "regular";
    for (const [page, length] of [[1,3000], [2,200], [3,0]]) {
      const result = await compare(cohort + detail + "&page=" + page, page === 1 ? "ready-" + name : null, { liveMatches: 0 });
      assert.equal(result.total, 3200);
      assert.equal(result.players.length, length);
    }
  }
  assert.deepEqual(await state(), clean);
  await db.query(`
    UPDATE core.player_match_stats SET minutes_played=30
      WHERE season_id=2025 AND match_id=50000 AND player_id=50000;
    DELETE FROM core.lineup_players WHERE season_id=2025 AND match_id=50001 AND player_id=50020;
    UPDATE agg.player_match_grades SET z=-2 WHERE season_id=2025 AND match_id=50002 AND player_id=50040;
    UPDATE agg.match_zeros SET assists=true WHERE season_id=2025 AND match_id=50003;
  `);
  const changed = await versions();
  for (const detail of ["&detail=profile", ""]) {
    const result = await compare(cohort + detail, detail ? "mixed-profile" : "mixed-regular", { liveMatches: 4 });
    assert.equal(result.total, 3199, "one short appearance drops its player below the minimum");
  }
  assert.deepEqual(await versions(), changed);
  await refresh(matches.slice(0, 4));
  await compare(cohort + "&detail=profile", "corrected", { liveMatches: 0 });
  const ordinary = cohort.replace("&whole=1", "").replace("&to=2025-08-05", "");
  assert.equal((await compare(ordinary, "ready-ordinary", { liveMatches: 0 })).players.length, 100);
});

test("period reads preserve nulls, lineup coverage, position and fresh corrections", { skip }, async () => {
  const q = "season=2025/2026&leagues=l_3FJFUl&from=2025-09-01&whole=1&minutes=0&detail=profile";
  await refresh([1, 2, 3, 4, 5]);
  await compare(q);
  const players = async () => (await get("/api/read/players?" + q)).body.data.players.map(p => p.profile);
  const before = await players();
  await db.query(`
    UPDATE core.match_coverage SET player_stats='pending' WHERE season_id=2025 AND match_id=3;
    UPDATE core.player_match_stats SET team_id=NULL,position_id=NULL,goals=4 WHERE season_id=2025 AND match_id=1 AND player_id=101;
    UPDATE core.player_match_stats SET touches=20,saves=NULL,goals_conceded=NULL,goals_prevented=NULL
      WHERE season_id=2025 AND match_id=2 AND player_id=103;
    SELECT agg.refresh_match_zeros(1);
    UPDATE agg.match_zeros SET goals_prevented=true WHERE season_id=2025 AND match_id=2;
    DELETE FROM core.lineup_players WHERE season_id=2025 AND match_id=1 AND player_id=104;
    UPDATE agg.player_match_grades SET z=-1 WHERE season_id=2025 AND match_id=1 AND player_id=101;
  `);
  const prior = await versions();
  await compare(q);
  await compare(q + "&role=starter&venue=home&result=win");
  await compare(q.replace("from=2025-09-01", "to=2025-09-02"));
  const after = await players();
  const player = (rows,id) => rows.find(p => p.id === "p_aaaab" + id);
  assert.equal(player(after,1).stats.goals.sum, player(before,1).stats.goals.sum + 2);
  assert.notEqual(player(after,1).grade, player(before,1).grade);
  assert.equal(player(after,2).unknownMinutes, player(before,2).unknownMinutes + 1);
  assert.equal(player(after,3).stats.goalsPrevented.count, 2);
  assert.deepEqual(await versions(), prior);
  await refresh([1, 2, 3, 4, 5]);
  await compare(q);
  await db.query("UPDATE core.matches SET match_date='2025-08-31',home_score=0,away_score=1 WHERE season_id=2025 AND id=1");
  await compare(q);
  await compare(q.replace("from=2025-09-01", "to=2025-08-31") + "&venue=home&result=loss");
  const day = q.replace("from=2025-09-01", "from=2025-09-04&to=2025-09-04");
  await db.query(`
    DELETE FROM core.lineup_players WHERE season_id=2025 AND match_id=4;
    DELETE FROM core.player_match_stats WHERE season_id=2025 AND match_id=4;
  `);
  assert.equal((await compare(day)).total, 0);
  await refresh([4]);
  assert.equal((await compare(day)).total, 0);
  await db.query(`INSERT INTO core.lineup_players(season_id,match_id,player_id,team_id,position_id,is_starter)
    VALUES (2025,4,104,2,81,false)`);
  assert.equal((await compare(day)).total, 1);
});

test("dated fractional totals agree exactly across short, whole and corrected reads", { skip }, async () => {
  // One league has 320 players in four pages. Five games in the same edition
  // are intentionally inexact in binary. Leave the other nine leagues alone.
  const matches = Array.from({ length: 80 }, (_, i) => 50009 + 10 * i);
  await db.query(`
    UPDATE core.player_match_stats s SET xg=f.xg,npxg=f.xg,xgot=f.xg,xa=f.xg,goals_prevented=-f.xg
      FROM (VALUES (0,1.2),(1,0.4),(2,0.3),(3,0),(4,0)) f(day,xg)
      WHERE s.season_id=2025 AND s.match_id=ANY($1::int[]) AND (s.match_id-50000)/160=f.day`, [matches]);
  await db.query(`UPDATE agg.player_match_grades SET z=(match_id-50000)/160 * 0.07 - 0.15
    WHERE season_id=2025 AND match_id=ANY($1::int[])`, [matches]);
  const path = "/api/read/players?" + cohort.replace(leagues, "l_v0000109").replace("&whole=1", "");
  const read = async url => {
    const { response, body } = await get(url);
    assert.equal(response.status, 200);
    return body;
  };
  const verify = async (detail, corrected) => {
    const query = path + detail;
    const whole = await read(query + "&whole=1");
    assert.equal(whole.pagination.total, 320);
    const pages = [];
    for (let page = 1; page <= 4; page++) {
      const part = await read(query + "&page=" + page + "&v=" + whole.meta.version);
      assert.deepEqual(part.meta, whole.meta);
      assert.deepEqual(part.data.teams, whole.data.teams);
      pages.push(...part.data.players);
    }
    await exactRows([{ players: pages }], [{ players: whole.data.players }], query);
    for (const p of pages) {
      const changed = corrected && p.id === "p_v0050180";
      const { stats } = p.profile;
      const sum = changed ? 2.2 : 1.9;
      assert.equal(stats.xg.sum, sum);
      for (const key of ["npxg", "xgot", "xa"]) assert.equal(stats[key].sum, 1.9);
      assert.equal(stats.goalsPrevented.sum, -1.9);
      assert.equal(stats.finishing.xg, sum);
      assert.equal(stats.finishing.sum, changed ? 2.8 : 3.1);
      if (!detail) {
        assert.equal(p.xg, sum);
        assert.equal(p.finishingDelta, stats.finishing.sum);
      }
    }
    return pages;
  };
  const both = async corrected => {
    const profiles = await verify("&detail=profile", corrected);
    const records = await verify("", corrected);
    assert.deepEqual(records.map(({ id, profile }) => ({ id, profile })), profiles);
    return profiles;
  };
  const live = await both(false);
  await refresh(matches);
  assert.deepEqual(await both(false), live);
  await db.query(`UPDATE core.player_match_stats SET xg=1.5
    WHERE season_id=2025 AND match_id=50009 AND player_id=50180`);
  const mixed = await both(true);
  assert.notDeepEqual(mixed, live);
  await refresh([50009]);
  assert.deepEqual(await both(true), mixed);
});

test("fractional support and ranking survive the second sum across editions", { skip }, async () => {
  await db.query(`
    INSERT INTO core.players(id,name) VALUES (49997,'Crossover');
    INSERT INTO core.player_match_stats(season_id,match_id,player_id,team_id,minutes_played,position_id,goals,xg,xa)
    SELECT 2025,50000+i,49997,2,90,91,CASE WHEN i<4 THEN 1 END,xg,xg
      FROM (VALUES (0,1.2),(1,0.4),(2,0.3),(3,0),(4,0.2)) v(i,xg)`);
  await refresh([50000,50001,50002,50003,50004]);
  const query = cohort.replace("sort=name", "sort=finishingDelta") + "&q=Crossover&stats=xg:2.1";
  for (const detail of ["", "&detail=profile"]) {
    const { body, response } = await get("/api/read/players?" + query + detail);
    assert.equal(response.status, 200);
    assert.equal(body.pagination.total, 1);
    const [player] = body.data.players;
    assert.equal(player.profile.stats.xa.sum, 2.1);
    assert.equal(player.profile.stats.xg.sum, 2.1);
    assert.deepEqual(player.profile.stats.finishing, { sum: 2.1, count: 4, minutes: 360, goals: 4, xg: 1.9 });
  }
});

// An origin revalidation must retire cached binary sums, without changing
// unrelated selections or the version shared by pages in the same scope.
test("only date-filtered totals retire the prior validator", { skip }, async () => {
  for (const detail of ["", "&detail=profile"]) {
    const base = "/api/read/players?season=2025/2026&leagues=l_3FJFUl" + detail;
    const undated = await get(base);
    for (const filter of ["", "&from=2025-08-01"]) {
      const url = base + filter;
      const { response, body } = await get(url);
      assert.equal(body.meta.version, undated.body.meta.version);
      const params = [...new URL(url, "https://api.test").searchParams].sort(([a],[b]) => a.localeCompare(b));
      const prior = [...(detail ? [] : ["/api/read/players"]), params, body.meta.version];
      const tag = `W/"${detail ? "players-profile" : "versioned"}-${createHash("sha256").update(JSON.stringify(prior)).digest("hex")}"`;
      assert.equal((await get(url, { "if-none-match": tag })).response.status, filter ? 200 : 304);
      assert.equal((await get(url, { "if-none-match": response.headers.get("etag") })).response.status, 304);
    }
  }
});
