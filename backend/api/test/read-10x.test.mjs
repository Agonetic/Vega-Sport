/**
 * Red before code: docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, whose items name the tests.
 * Each faster read is compared with a plain statement over the same views (same rows, same order), then its plan is
 * read: what it touches is bounded by the page it answers, not by the season.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createReader, PLANNER_SETTINGS } from "../src/db.mjs";
import { createHandler } from "../src/handler.mjs";
import { __resetRankingCountCacheForTests } from "../src/routes/rankings.mjs";

const SEASON = "2025/2026", S = encodeURIComponent(SEASON);
let owner, reader;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const statement of readFileSync(new URL("./read-10x.sql", import.meta.url), "utf8").split(/;\s*\n/).filter((s) => s.trim()))
    await owner.query(statement);
  reader = createReader(process.env.VEGA_V2_API_NODE_TEST_DSN, { role: "vega_read", max: 1 });
});
after(() => Promise.all([owner?.end(), reader?.end()]));

async function ask(path) {
  const statements = [];
  const read = (sql, values, options) => (statements.push({ sql, values, options }), reader.read(sql, values, options));
  __resetRankingCountCacheForTests();
  const response = await createHandler({ read, clock: () => context.now, versions: { strict: true } })(new Request("https://api.test" + path));
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, statements };
}
/** Every table access of a statement as it ran: { table: rows it returned or discarded, all loops }, { table: loops }, the
 * seasons of the partitions it names, and its temp blocks. */
async function touched({ sql, values, options }, settings = []) {
  await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0; SET LOCAL work_mem='4MB'");
  try {
    for (const name of options?.plan ?? []) await owner.query(`SET LOCAL ${PLANNER_SETTINGS[name]}`);
    for (const setting of settings) await owner.query(`SET LOCAL ${setting}`);
    const { rows: [row] } = await owner.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, values);
    const tables = {}, loops = {}, seasons = new Set(), root = row["QUERY PLAN"][0].Plan;
    (function walk(node) {
      if (node["Relation Name"]) {
        const name = node["Relation Name"].replace(/_s\d{4}$/, "");
        tables[name] = (tables[name] ?? 0) + node["Actual Loops"] * (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0));
        loops[name] = (loops[name] ?? 0) + node["Actual Loops"];
        if (name !== node["Relation Name"]) seasons.add(node["Relation Name"].slice(name.length + 1));
      }
      for (const child of node.Plans ?? []) walk(child);
    })(root);
    return { tables, loops, seasons: [...seasons], temp: (root["Temp Read Blocks"] ?? 0) + (root["Temp Written Blocks"] ?? 0) };
  } finally {
    await owner.query("ROLLBACK");
  }
}
// The seed's tables are small enough for PostgreSQL to read them whole, on some builds and not on others. Production's are
// not: what a statement must read is counted without that choice.
const BY_INDEX = ["enable_seqscan = off"];
const reference = async (sql, values = []) => (await owner.query(sql, values)).rows;
const one = (statements, pattern) => {
  const found = statements.filter((s) => pattern.test(s.sql));
  assert.equal(found.length, 1, String(pattern));
  return found[0];
};

// A ------------------------------------------------------------------------------------------------------------------
const RANKINGS = [
  ["level", `/api/rankings/level?season=${S}`, "api.player_levels", "universe='men'", "rank,player_key", "player_level", 50],
  ["level, winger", `/api/rankings/level?season=${S}&position=winger`, "api.player_levels", "universe='men' AND position='winger'", "rank,player_key", "player_level", 50],
  ["level, women", `/api/rankings/level?season=${S}&universe=women`, "api.player_levels", "universe='women'", "rank,player_key", "player_level", 50],
  ["award", `/api/rankings/award?season=${S}`, "api.award_race", "rank IS NOT NULL", "rank,player_key", "player_award", 30],
  ["power, all", `/api/rankings/power?season=${S}&scope=all`, "api.power_players", "universe='men' AND rank IS NOT NULL", "rank,player_key", "player_power", 30],
  ["power, one role", `/api/rankings/power?season=${S}&scope=all&role=winger`, "api.power_players", "universe='men' AND rank IS NOT NULL AND role='winger'", "role_rank,player_key", "player_power", 30],
];
for (const [name, path, view, where, order, table, limit] of RANKINGS)
  test(`A1-A4: ${name}: the ranking's order and values, read for the page alone`, { skip }, async () => {
    const all = await reference(`SELECT player_id,rank,name,team_id,score::float8 score FROM ${view} WHERE season=$1 AND ${where} ORDER BY ${order}`, [SEASON]);
    assert.ok(all.length > limit * 3, "enough rows to page: " + all.length);
    const last = Math.ceil(all.length / limit);
    for (const page of [1, 2, last]) {
      const { status, body, statements } = await ask(`${path}&limit=${limit}&page=${page}`);
      assert.equal(status, 200);
      assert.equal(body.total, all.length);
      const wanted = all.slice((page - 1) * limit, page * limit);
      assert.deepEqual(body.rows.map((r) => [r.playerId, r.rank, r.name, r.teamId]), wanted.map((r) => [r.player_id, r.rank, r.name, r.team_id]));
      const { tables, temp } = await touched(one(statements, /page_keys/), BY_INDEX);
      // The keys and the count read the table by index too: a page's rows, the pages before it and one count.
      assert.ok(tables[table] <= all.length + page * limit + 2 * limit, `${table}: ${tables[table]} rows for page ${page}`);
      assert.ok((tables.players ?? 0) <= 2 * limit, `players: ${tables.players} rows for page ${page}`);
      assert.equal(temp, 0);
    }
    const past = await ask(`${path}&limit=${limit}&page=${last + 1}`);
    assert.deepEqual([past.status, past.body.rows, past.body.total], [200, [], all.length]);
  });

test("A1, A3: the eligible top of the power ranking, with its roles", { skip }, async () => {
  const wanted = await reference(
    `SELECT player_id,rank FROM api.power_players WHERE season=$1 AND rank IS NOT NULL AND top_division AND eligible AND linked ORDER BY coalesce(index_season,index) DESC NULLS LAST,rank,player_key LIMIT 40`, [SEASON]);
  const { body, statements } = await ask(`/api/rankings/power?season=${S}&limit=40`);
  assert.deepEqual(body.rows.map((r) => [r.playerId, r.powerRank]), wanted.map((r) => [r.player_id, r.rank]));
  const { tables, temp } = await touched(one(statements, /page_keys/));
  assert.ok(tables.players <= 80, `players: ${tables.players} rows`);
  assert.equal(temp, 0);
});

// B ------------------------------------------------------------------------------------------------------------------
const DIRECTORY = `/api/read/players?season=${S}&leagues=l_wideAA,l_wideBB&limit=20`;
const FOLD = `regexp_replace(normalize(lower(k.name),NFD),'[̀-ͯ]','','g')`;
const listed = `FROM (SELECT r.player_id,sum(r.matches)::int matches,sum(r.goals_sum)::float8 goals,sum(r.xg_sum)::float8/nullif(sum(r.xg_count),0) xg
   FROM api.player_list_editions r WHERE r.season_id=2025 AND r.competition_season_id IN(31000,31001) GROUP BY r.player_id HAVING sum(r.matches)>0) a JOIN api.player_keys k ON k.player_id=a.player_id`;
for (const [name, query, order] of [
  ["goals", "&sort=goals&basis=total", "a.goals DESC NULLS LAST"],
  ["goals, ascending", "&sort=goals&basis=total&direction=asc", "a.goals ASC NULLS LAST"],
  ["matches", "&sort=matches", "a.matches DESC"],
  ["xG, unknown for one in five", "&sort=xg&direction=asc", "round(a.xg::numeric,12) ASC NULLS LAST"],
])
  test(`B1-B3, B6: the directory by ${name}: ties by folded name, no player lost or repeated`, { skip }, async () => {
    const wanted = (await reference(`SELECT k.public_id ${listed} ORDER BY ${order},${FOLD},k.name COLLATE "C",k.public_id`)).map((r) => r.public_id);
    assert.ok(!wanted.includes("p_w30001"), "the merged player");
    const pages = [1, 2, 3, Math.ceil(wanted.length / 20)];
    for (const page of pages) {
      const { status, body, statements } = await ask(`${DIRECTORY}${query}&page=${page}`);
      assert.equal(status, 200);
      assert.equal(body.pagination.total, wanted.length);
      assert.deepEqual(body.data.players.map((p) => p.id), wanted.slice((page - 1) * 20, page * 20), "page " + page);
      if (page === 1 && !name.includes("ascending")) {
        const { tables } = await touched(one(statements, /vega:v2:players:rollup/));
        assert.ok(tables.players < wanted.length / 2, `players: ${tables.players} rows for a page of 20 among ${wanted.length}`);
      }
    }
    const past = await ask(`${DIRECTORY}${query}&page=400`);
    assert.deepEqual([past.body.data.players, past.body.pagination.total], [[], wanted.length]);
  });

test("B4, B5: names, a search, profiles, positions and conditions keep their answer", { skip }, async () => {
  const names = (await reference(`SELECT k.public_id ${listed} ORDER BY ${FOLD},k.name COLLATE "C",k.public_id LIMIT 20`)).map((r) => r.public_id);
  assert.deepEqual((await ask(`${DIRECTORY}&sort=name&direction=asc`)).body.data.players.map((p) => p.id), names);
  const search = await ask(`${DIRECTORY}&q=egal 7`);
  assert.ok(search.body.pagination.total > 50 && search.body.data.players.every((p) => /gal 7|Club large|Ligue/i.test([p.name, p.team, p.league].join())));
  const whole = await ask(`${DIRECTORY.replace("&limit=20", "")}&whole=1&detail=profile`);
  const list = await ask(`${DIRECTORY}&sort=matches`);
  assert.equal(whole.body.data.players.length, list.body.pagination.total);
  const forwards = await ask(`${DIRECTORY}&pos=A&sort=goals&basis=total`);
  assert.ok(forwards.body.data.players.length === 20 && forwards.body.data.players.every((p) => p.position === "Attaquant"));
  const scorers = await ask(`${DIRECTORY}&stats=goals:1&basis=total&sort=matches`);
  const expected = await reference(`SELECT count(*)::int n ${listed} WHERE a.goals>=1`);
  assert.equal(scorers.body.pagination.total, expected[0].n);
});

// C ------------------------------------------------------------------------------------------------------------------
test("C1, C2, C4: every competition by its absence or by its name: the same dated players", { skip }, async () => {
  const leagues = (await reference("SELECT DISTINCT league_id FROM api.editions WHERE season=$1 ORDER BY 1", [SEASON])).map((r) => r.league_id);
  for (const query of ["&from=2025-07-10&to=2025-08-20&sort=xg&basis=total", "&from=2025-07-20&sort=goals&basis=per90", "&to=2025-08-01&ranking=goals&pos=M"]) {
    const every = await ask(`/api/read/players?season=${S}&limit=50${query}`);
    const named = await ask(`/api/read/players?season=${S}&limit=50&leagues=${leagues.join(",")}${query}`);
    assert.equal(every.status, 200);
    assert.ok(every.body.pagination.total > 100);
    assert.deepEqual([every.body.pagination, every.body.data.players, every.body.data.teams], [named.body.pagination, named.body.data.players, named.body.data.teams]);
    const { sql } = one(every.statements, /vega:v2:players:appearances/);
    assert.match(sql, /api\.dated_player_facts/);
    assert.match(sql, /api\.dated_player_stats/);
  }
});
test("C3: one league named keeps its live read", { skip }, async () => {
  const { statements } = await ask(`/api/read/players?season=${S}&league=l_wideAA&from=2025-07-10&to=2025-08-20`);
  assert.doesNotMatch(one(statements, /vega:v2:players:appearances/).sql, /api\.dated_player_facts/);
});

// D ------------------------------------------------------------------------------------------------------------------
const walk = async (path) => {
  const ids = [];
  let cursor = null, pages = 0, first;
  do {
    const answer = await ask(path + (cursor ? "&cursor=" + cursor : ""));
    assert.equal(answer.status, 200);
    first ??= answer;
    ids.push(...answer.body.data.matches.map((m) => m.id));
    cursor = answer.body.pagination.nextCursor;
  } while (cursor && ++pages < 200);
  return { ids, first };
};
for (const [name, query, where, order] of [
  ["to come", "&status=upcoming", "status='not_started'", "asc"],
  ["to come, latest first", "&status=upcoming&order=desc", "status='not_started'", "desc"],
  ["played, latest first", "&status=played&order=desc", "status='finished'", "desc"],
  ["every status", "", "true", "asc"],
  ["between two days", "&from=2025-07-20&to=2025-10-04", "day BETWEEN '2025-07-20' AND '2025-10-04'", "asc"],
  ["of one league", "&status=upcoming&league=l_wideBB", "status='not_started' AND league_id='l_wideBB'", "asc"],
])
  test(`D1-D3, D7: the season's fixtures ${name}, page after page`, { skip }, async () => {
    const wanted = (await reference(`SELECT id FROM api.fixtures WHERE season=$1 AND ${where} ORDER BY day ${order} NULLS LAST,id ${order}`, [SEASON])).map((r) => r.id);
    const { ids, first } = await walk(`/api/fixtures?season=${S}&limit=37${query}`);
    assert.deepEqual(ids, wanted);
    // Four public ids a match (its own, its clubs', its league's), looked up for the page's matches and the rest of its
    // last day, never for the season's. Small tables would be hashed whole here, which production's are not.
    const { tables } = await touched(one(first.statements, /json_agg\(r\)/), ["enable_hashjoin=off", "enable_mergejoin=off"]);
    assert.ok(tables.provider_ids <= 4 * 80 + 100, `provider_ids: ${tables.provider_ids} rows for 38 matches`);
  });
test("D4: fewer matches than a page", { skip }, async () => {
  const wanted = await reference("SELECT id FROM api.fixtures WHERE season=$1 AND day BETWEEN '2025-10-01' AND '2025-10-02' ORDER BY day,id", [SEASON]);
  assert.ok(wanted.length > 5 && wanted.length < 50);
  const { body } = await ask(`/api/fixtures?season=${S}&from=2025-10-01&to=2025-10-02&limit=50`);
  assert.deepEqual(body.data.matches.map((m) => m.id), wanted.map((r) => r.id));
  assert.equal(body.pagination.nextCursor, null);
  assert.deepEqual((await ask(`/api/fixtures?season=${S}&from=2031-01-01`)).body.data.matches, []);
});
test("D5: a season by its native label", { skip }, async () => {
  const wanted = (await reference("SELECT id FROM api.fixtures WHERE native_season='2025 Large' AND status='not_started' ORDER BY day NULLS LAST,id LIMIT 30")).map((r) => r.id);
  const { body } = await ask(`/api/fixtures?season=${encodeURIComponent("2025 Large")}&status=upcoming&limit=30`);
  assert.deepEqual(body.data.matches.map((m) => m.id), wanted);
});
test("D6, D7: a text and two clubs", { skip }, async () => {
  const text = (await reference("SELECT id FROM api.fixtures WHERE season=$1 AND (home_name='Club large 31005' OR away_name='Club large 31005') ORDER BY day NULLS LAST,id LIMIT 50", [SEASON])).map((r) => r.id);
  assert.deepEqual((await ask(`/api/fixtures?season=${S}&q=large 31005&limit=50`)).body.data.matches.map((m) => m.id), text);
  const [{ clubs }] = await reference("SELECT ARRAY[least(home_team_id,away_team_id),greatest(home_team_id,away_team_id)] clubs FROM api.fixtures WHERE home_team_id LIKE 't_w%' GROUP BY 1 ORDER BY count(*) DESC,1 LIMIT 1");
  const pair = (await reference("SELECT id FROM api.fixtures WHERE home_team_id=ANY($1) AND away_team_id=ANY($1) ORDER BY day DESC NULLS LAST,id DESC", [clubs])).map((r) => r.id);
  assert.ok(pair.length > 1);
  assert.deepEqual((await ask(`/api/fixtures?teams=${clubs}&order=desc&limit=100`)).body.data.matches.map((m) => m.id), pair);
});

// D8 (docs/audits/2026-12-25/FAILURE_MODES_CALENDAR_PLANS.md, CP7): a search by text looked up the clubs' ids, their crests, the
// round and the referee of every match of the season before its names were compared.
const TEXT = `translate(replace(regexp_replace(normalize(lower(concat_ws(' ',home_name,away_name,league_name)),NFD),'[̀-ͯ]','','g'),'œ','oe'),'ø','o')`;
for (const [name, query, where, text, order] of [
  ["every match", "", "true", "large", "asc"],
  ["one club, latest first", "&order=desc", "true", "large 31005", "desc"],
  ["the two clubs of a match, home first", "", "true", "large 31005 club large 310", "asc"],
  ["a club and its competition", "&status=upcoming", "status='not_started'", "large 31005 ligue", "asc"],
  ["one league", "&league=l_wideBB", "league_id='l_wideBB'", "LÀRGE 3103", "asc"],
  ["between two days", "&from=2025-07-20&to=2025-10-04", "day BETWEEN '2025-07-20' AND '2025-10-04'", "large 3100", "asc"],
  ["a pattern's own signs", "", "true", "large_31005", "asc"],
])
  test(`D8: a text among the season's fixtures, ${name}, page after page`, { skip }, async () => {
    const folded = text.toLowerCase().replace("à", "a").replace("_", "\\_");
    const wanted = (await reference(`SELECT id FROM api.fixtures WHERE season=$1 AND ${where} AND ${TEXT} LIKE '%'||$2||'%' ORDER BY day ${order} NULLS LAST,id ${order}`, [SEASON, folded])).map((r) => r.id);
    assert.equal(wanted.length > 0, !text.includes("_"));
    const { ids, first } = await walk(`/api/fixtures?season=${S}&limit=37${query}&q=${encodeURIComponent(text)}`);
    assert.deepEqual(ids, wanted);
    const { tables } = await touched(one(first.statements, /json_agg\(r\)/), ["enable_hashjoin=off", "enable_mergejoin=off"]);
    assert.ok(tables.provider_ids <= 4 * 80 + 100, `provider_ids: ${tables.provider_ids} rows for 38 matches`);
  });

// docs/audits/2026-12-25/FAILURE_MODES_CALENDAR_PLANS.md, CP1: looked for among the orders of eighteen tables, a page's
// plan took the planner 8 to 25 MB, and up to ten times longer than the page's own reads. Its memory is counted here:
// unlike its time, it is the same at each run.
const PLAN_KB = 7 * 1024;
for (const [name, query] of [
  ["a week", `?season=${S}&status=all&from=2025-07-20&to=2025-07-27&limit=100`],
  ["a week of two leagues", `?season=${S}&status=all&from=2025-07-20&to=2025-07-27&limit=100&leagues=l_wideAA,l_wideBB`],
  ["a year", "?status=all&from=2025-07-01&to=2026-06-30&limit=100"],
  ["the last played", `?season=${S}&status=played&order=desc&limit=100`],
  ["one league to come", `?season=${S}&status=upcoming&league=l_wideBB&limit=100`],
  ["two clubs", "?teams=t_w31005,t_w31006&order=desc&limit=20"],
  ["a text, a week", `?season=${S}&status=all&from=2025-07-20&to=2025-07-27&limit=100&q=large`],
  ["a text, a season", `?season=${S}&q=large 31005&limit=50`],
  ["a league's season", `/season?season=${S}&league=l_wideAA`],
  ["a league's season, lean", `/season?season=${S}&league=l_wideAA&detail=nav`],
])
  test(`CP1: the fixtures of ${name}: planned as they are written`, { skip }, async () => {
    const { status, statements } = await ask("/api/fixtures" + query);
    assert.equal(status, 200);
    const { sql, values, options } = one(statements, /json_agg\(r\)/);
    await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api");
    try {
      for (const setting of options?.plan ?? []) await owner.query(`SET LOCAL ${PLANNER_SETTINGS[setting]}`);
      const { rows: [row] } = await owner.query("EXPLAIN (MEMORY, FORMAT JSON) " + sql, values);
      const used = row["QUERY PLAN"][0].Planning["Memory Used"];
      assert.ok(used <= PLAN_KB, `${Math.round(used)} kB to plan it, over ${PLAN_KB}`);
    } finally {
      await owner.query("ROLLBACK");
    }
  });

// CP2: a table without statistics is taken for one row, and the written order cannot move it: each match of a season was
// compared with every key of the base. The rows compared for nothing are counted, on 20,000 keys more than the seed's.
for (const [name, query] of [["a league's season", `/season?season=${S}&league=l_wideAA`], ["two clubs", "?teams=t_w31005,t_w31006&order=desc&limit=20"]])
  test(`CP2: the fixtures of ${name}, the key table without statistics: no row is compared with all of its keys`, { skip }, async () => {
    const { statements } = await ask("/api/fixtures" + query);
    const { sql, values, options } = one(statements, /json_agg\(r\)/);
    await owner.query("BEGIN; SET LOCAL session_replication_role=replica; SET LOCAL jit=off");
    try {
      await owner.query("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) SELECT 'match','pitchapi','m_none'||n,900000+n FROM generate_series(1,20000) n");
      await owner.query("DELETE FROM pg_statistic WHERE starelid='core.provider_ids'::regclass");
      await owner.query("SELECT pg_clear_relation_stats('core','provider_ids')");
      await owner.query("SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL max_parallel_workers_per_gather=0");
      for (const setting of options?.plan ?? []) await owner.query(`SET LOCAL ${PLANNER_SETTINGS[setting]}`);
      const { rows: [row] } = await owner.query("EXPLAIN (ANALYZE, FORMAT JSON) " + sql, values);
      let compared = 0;
      (function walk(node) {
        compared += (node["Rows Removed by Join Filter"] ?? 0) * node["Actual Loops"];
        for (const child of node.Plans ?? []) walk(child);
      })(row["QUERY PLAN"][0].Plan);
      assert.ok(compared < 20000, `${compared} rows compared for nothing`);
    } finally {
      await owner.query("ROLLBACK");
    }
  });

// E ------------------------------------------------------------------------------------------------------------------
for (const [name, path, own] of [
  ["a club", `/api/read/club?season=${S}&team=t_w31005&include=appearances&limit=25`, "team_id=31005"],
  ["a club, preview", `/api/read/club?season=${S}&team=t_w31005&include=appearances&detail=preview&played=1&limit=25`, "team_id=31005"],
  ["a player", `/api/read/player?season=${S}&player=p_w30050&limit=25`, "player_id=30050"],
])
  test(`E1-E3: the appearances of ${name}: each once, read once`, { skip }, async () => {
    const { status, body, statements } = await ask(path);
    assert.equal(status, 200);
    const wanted = await reference(
      `SELECT mk.public_id||':'||pk.public_id id,a.minutes FROM api.player_appearances a JOIN api.match_keys mk ON mk.match_id=a.match_id JOIN api.player_keys pk ON pk.player_id=a.player_id
       WHERE a.season_id=2025 AND a.${own} AND mk.public_id=ANY($1::text[])`, [body.data.fixtures.map((f) => f.id)]);
    assert.ok(wanted.length >= 5);
    assert.deepEqual(body.data.appearances.map((a) => a.id).sort(), wanted.map((r) => r.id).sort());
    // At production's size the planner expects one fixture on the page and reads every appearance again for each of the
    // 25 (preuves/read-api-10x): too few rows here to make it choose so. The statement must leave it no such choice.
    const statement = one(statements, /actor_appearances AS MATERIALIZED/);
    assert.match(statement.sql, /page_appearances AS MATERIALIZED \(\s*SELECT [^;]*? FROM api\.player_appearances a WHERE/);
    assert.equal(statement.sql.match(/api\.player_appearances/g).length, 1);
    const { tables } = await touched(statement, BY_INDEX);
    // A page has 25 matches of 26 players at most, each looked up once, at worst among his own matches (8 in this seed).
    // Read again for each fixture, they were 25 times two halves of 650.
    assert.ok(tables.lineup_players <= 10 * 25 * 26, `lineup_players: ${tables.lineup_players} rows`);
    assert.ok(tables.player_match_stats <= 10 * 25 * 26, `player_match_stats: ${tables.player_match_stats} rows`);
  });

// F ------------------------------------------------------------------------------------------------------------------
test("F1, F2: the Europe summary is the one its published matches give", { skip }, async () => {
  const { summarizeEuropeMatches } = await import("../../../dashboard/shared/europe-pool.js");
  await owner.query("UPDATE core.match_coverage SET team_stats='error' WHERE season_id=2025 AND match_id=3");
  await owner.query("DELETE FROM core.team_match_stats WHERE season_id=2025 AND match_id=2 AND team_id=4");
  const pool = (await ask(`/api/clubs/europe?season=${S}`)).body.data;
  const { matches } = (await ask(`/api/clubs/europe/matches?season=${S}&league=l_3FJFUl`)).body.data;
  assert.equal(matches.length, 5);
  assert.ok(matches.some((m) => !m.stats.length) && matches.some((m) => !m.coverage.teamStatsReliable));
  const { status, body, statements } = await ask(`/api/clubs/europe/summary?season=${S}`);
  assert.equal(status, 200);
  assert.deepEqual(body.data, JSON.parse(JSON.stringify(summarizeEuropeMatches({ ...pool, matches }))));
  // What leaves the base is what the summary keeps: no opponent's figures, no logo of a league, no referee.
  const { sql } = one(statements, /AS records|\) records/);
  assert.doesNotMatch(sql, /row_to_json\(f\)|to_json\(th\)|to_json\(ta\)/);
});

// The summary counts the goals and the shots of its matches itself: api.match_scoring, which says the rule, reads them match by match.
test("F3: the summary's own goals and penalties are those of api.match_scoring, whatever the source gives", { skip }, async () => {
  const { summarizeEuropeMatches } = await import("../../../dashboard/shared/europe-pool.js");
  const [HOME, AWAY, THIRD] = [1, 2, 3];
  const goal = (team, own = false, period = "first_half") => [team, own, period];
  const shot = (team, outcome = "miss", { own = null, situation = "regular_play", period = "first_half" } = {}) => [team, outcome, own, situation, period];
  // 2-1: the away side's goal is a penalty, the home side's second one an own goal by the away side.
  const GOALS = [goal(HOME), goal(HOME, true), goal(AWAY)];
  const SHOTS = [shot(HOME, "goal"), shot(HOME), shot(HOME), shot(AWAY, "goal", { own: true }), shot(AWAY, "goal", { situation: "penalty" }), shot(AWAY)];
  const base = { score: [2, 1], goals: GOALS, shots: SHOTS, totals: [3, 2], events: "ok", shotsRead: "ok" };
  const NONE = [null, null, null, null], KNOWN = [1, 0, 0, 1], OWN = [1, null, 0, null];
  const cases = {
    "all of it": [{}, KNOWN],
    "a shoot-out": [{ goals: [...GOALS, goal(HOME, false, "penalties")], shots: [...SHOTS, shot(HOME, "goal", { situation: "penalty", period: "penalties" })] }, KNOWN],
    "a goal without its flag": [{ goals: [goal(HOME), goal(HOME, null), goal(AWAY)] }, NONE],
    "a goal missing": [{ goals: GOALS.slice(1) }, NONE],
    "a goal of a third club": [{ goals: [...GOALS, goal(THIRD)] }, NONE],
    "a goal of nobody": [{ goals: [...GOALS, goal(null)] }, NONE],
    "events not read": [{ events: "error" }, NONE],
    "no score": [{ score: [null, null] }, NONE],
    "shots not read": [{ shotsRead: "error" }, OWN],
    "a home shot missing": [{ shots: SHOTS.filter((_, i) => i !== 1) }, OWN],
    "an away shot missing": [{ shots: SHOTS.slice(0, -1) }, OWN],
    "a shot of a third club": [{ shots: [...SHOTS, shot(THIRD)] }, OWN],
    "a shot of nobody": [{ shots: [...SHOTS, shot(null)] }, OWN],
    "no shots in the statistics": [{ totals: [3, null] }, OWN],
    "a goal more among the shots": [{ shots: [shot(HOME, "goal"), shot(HOME, "goal"), ...SHOTS.slice(2)] }, OWN],
    "an own goal the shots do not know": [{ shots: [shot(HOME, "goal"), shot(HOME, "goal"), shot(HOME), shot(AWAY, "goal", { situation: "penalty" }), shot(AWAY)] }, OWN],
    "a home shot without a situation": [{ shots: [shot(HOME, "goal"), shot(HOME), shot(HOME, "miss", { situation: null }), ...SHOTS.slice(3)] }, [1, null, 0, 1]],
    "an own goal without a situation": [{ shots: SHOTS.map((s) => (s[2] ? shot(AWAY, "goal", { own: true, situation: null }) : s)) }, KNOWN],
    "neither goal nor shot": [{ score: [0, 0], goals: [], shots: [], totals: [0, 0] }, [0, 0, 0, 0]],
  };
  await owner.query("BEGIN; SET LOCAL search_path=api; SET LOCAL session_replication_role=replica");
  try {
    const handle = createHandler({
      clock: () => context.now,
      read: async (sql, values, { plan = [] } = {}) => {
        await owner.query(["SAVEPOINT one", ...plan.map((name) => `SET LOCAL ${PLANNER_SETTINGS[name]}`)].join(";"));
        const { rows } = await owner.query(sql, values);
        await owner.query("ROLLBACK TO SAVEPOINT one");
        return rows;
      },
    });
    const data = async (path) => (await (await handle(new Request("https://api.test" + path))).json()).data;
    const seen = {};
    for (const [name, [change, expected]] of Object.entries(cases)) {
      const { score, goals, shots, totals, events, shotsRead } = { ...base, ...change };
      await owner.query("DELETE FROM core.match_events WHERE match_id=1; DELETE FROM core.shots WHERE match_id=1");
      await owner.query("UPDATE core.matches SET home_score=$1,away_score=$2 WHERE id=1", score);
      await owner.query("UPDATE core.match_coverage SET events=$1,shots=$2,team_stats='ok' WHERE match_id=1", [events, shotsRead]);
      for (const [i, team] of [HOME, AWAY].entries())
        await owner.query("UPDATE core.team_match_stats SET total_shots=$1,npxg=1.2,xg=2,xgot=1.5 WHERE match_id=1 AND period='all' AND team_id=$2", [totals[i], team]);
      for (const [i, row] of goals.entries())
        await owner.query("INSERT INTO core.match_events(season_id,match_id,seq,event_type,minute,team_id,is_own_goal,period) VALUES (2025,1,$1,'goal',10,$2,$3,$4)", [i + 1, ...row]);
      for (const [i, row] of shots.entries())
        await owner.query("INSERT INTO core.shots(season_id,match_id,shot_no,minute,team_id,outcome,is_own_goal,situation,period) VALUES (2025,1,$1,10,$2,$3,$4,$5,$6)", [i + 1, ...row]);
      const pool = await data(`/api/clubs/europe?season=${S}`), { matches } = await data(`/api/clubs/europe/matches?season=${S}&league=l_3FJFUl`);
      const { home, away } = matches.find((m) => m.id === "m_aaaaa1");
      assert.deepEqual([home.ownGoalsFor, home.penaltyAttempts, away.ownGoalsFor, away.penaltyAttempts], expected, name);
      const summary = await data(`/api/clubs/europe/summary?season=${S}`);
      assert.deepEqual(summary, JSON.parse(JSON.stringify(summarizeEuropeMatches({ ...pool, matches }))), name);
      seen[name] = JSON.stringify(summary.teams ?? summary);
    }
    // The summary tells an unknown own goal and an unknown penalty from a known one: none of the comparisons above is of nothing.
    assert.equal(new Set([seen["all of it"], seen["events not read"], seen["shots not read"]]).size, 3);
  } finally {
    await owner.query("ROLLBACK");
  }
});

// agg.match_xpts_v3 reads one match at a time: the summary works the same law out from the shots it has already read.
test("F5: the summary's expected points are those of agg.match_xpts_v3, whatever the shots give", { skip }, async () => {
  const { summarizeEuropeMatches } = await import("../../../dashboard/shared/europe-pool.js");
  const [HOME, AWAY, THIRD] = [1, 2, 3];
  const shot = (team, xg, minute = 10, { period = "first_half", added = null, own = false } = {}) => [team, xg, minute, period, added, own];
  const SHOTS = [shot(HOME, 0.4), shot(HOME, 0.3, 30), shot(AWAY, 0.2, 40)];
  const cases = {
    "shots apart": [SHOTS],
    "two shots of one minute": [[shot(HOME, 0.4), shot(HOME, 0.3), shot(AWAY, 0.2, 40)]],
    "one minute, with and without its added time": [[shot(HOME, 0.4), shot(HOME, 0.3, 10, { added: 0 }), shot(HOME, 0.1, 10, { added: 2 }), shot(AWAY, 0.2, 40)]],
    "one minute of each half": [[shot(HOME, 0.4, 48), shot(HOME, 0.3, 48, { period: "second_half" }), shot(AWAY, 0.2, 40)]],
    "shots without a minute": [[shot(HOME, 0.4, null), shot(HOME, 0.3, null), shot(AWAY, 0.2, 40)]],
    "a certain goal": [[...SHOTS, shot(AWAY, 1, 60)]],
    "an own goal": [[...SHOTS, shot(AWAY, 0.9, 60, { own: true })]],
    "a shoot-out": [[...SHOTS, shot(HOME, 0.76, 120, { period: "penalties" })]],
    "a shot without its xG": [[...SHOTS, shot(HOME, null, 70)]],
    "a shot of a third club": [[...SHOTS, shot(THIRD, 0.5, 70)]],
    "an away side without a shot, with xG": [SHOTS.slice(0, 2)],
    "an away side without a shot nor xG": [SHOTS.slice(0, 2), [0.7, 0]],
    "no shot, xG on both sides": [[]],
    "no shot, no xG": [[], [0, 0]],
    "one xG unknown": [SHOTS, [0.7, null]],
  };
  await owner.query("BEGIN; SET LOCAL search_path=api; SET LOCAL session_replication_role=replica");
  try {
    const handle = createHandler({
      clock: () => context.now,
      read: async (sql, values, { plan = [] } = {}) => {
        await owner.query(["SAVEPOINT one", ...plan.map((name) => `SET LOCAL ${PLANNER_SETTINGS[name]}`)].join(";"));
        const { rows } = await owner.query(sql, values);
        await owner.query("ROLLBACK TO SAVEPOINT one");
        return rows;
      },
    });
    const data = async (path) => (await (await handle(new Request("https://api.test" + path))).json()).data;
    await owner.query("UPDATE core.matches SET home_score=2,away_score=1 WHERE id=1");
    await owner.query("UPDATE core.match_coverage SET shots='ok',team_stats='ok' WHERE match_id=1");
    const seen = {};
    for (const [name, [shots, xg = [0.7, 0.2]]] of Object.entries(cases)) {
      await owner.query("DELETE FROM core.shots WHERE match_id=1");
      for (const [i, team] of [HOME, AWAY].entries())
        await owner.query("UPDATE core.team_match_stats SET xg=$1 WHERE match_id=1 AND period='all' AND team_id=$2", [xg[i], team]);
      for (const [i, row] of shots.entries())
        await owner.query("INSERT INTO core.shots(season_id,match_id,shot_no,team_id,xg,minute,period,minute_added,is_own_goal,outcome) VALUES (2025,1,$1,$2,$3,$4,$5,$6,$7,'miss')", [i + 1, ...row]);
      const pool = await data(`/api/clubs/europe?season=${S}`), { matches } = await data(`/api/clubs/europe/matches?season=${S}&league=l_3FJFUl`);
      assert.equal("outcome" in matches.find((m) => m.id === "m_aaaaa1"), !xg.includes(null), name);
      const summary = await data(`/api/clubs/europe/summary?season=${S}`);
      assert.deepEqual(summary, JSON.parse(JSON.stringify(summarizeEuropeMatches({ ...pool, matches }))), name);
      seen[name] = summary.clubs.find((club) => club.id === "t_aaaaa1").domestic.xptsTotal;
    }
    // One minute is one chance, two halves are two, and shots say more than their total: the cases above are told apart.
    const told = ["shots apart", "two shots of one minute", "a certain goal", "no shot, xG on both sides", "no shot, no xG"].map((name) => seen[name]);
    assert.equal(new Set(told).size, told.length, JSON.stringify(seen));
    assert.equal(seen["one minute of each half"], seen["shots apart"]);
    assert.equal(seen["a shoot-out"], seen["shots apart"]);
  } finally {
    await owner.query("ROLLBACK");
  }
});

test("F4: the summary reads the season's statistics, goals and shots once, not once a match", { skip }, async () => {
  const { statements } = await ask(`/api/clubs/europe/summary?season=${S}`);
  const { loops, seasons, temp } = await touched(one(statements, /\) records/), BY_INDEX);
  assert.deepEqual([loops.team_match_stats, loops.match_events, loops.shots], [1, 1, 1]);
  assert.deepEqual(seasons, ["s2025"], "no other season's partition");
  assert.equal(temp, 0);
});

// H ------------------------------------------------------------------------------------------------------------------
test("H1-H2: a nation's players: the club of the latest club match, looked up once per player", { skip }, async () => {
  await owner.query("BEGIN");
  try {
    await owner.query(readFileSync(new URL("./read-10x-nation.sql", import.meta.url), "utf8"));
    // The careers of 2024/2025 are read by the club lookup alone: the nation played in 2025/2026.
    const careers = async () => Number((await reference("SELECT coalesce(idx_tup_fetch,0)+coalesce(seq_tup_read,0) n FROM pg_stat_xact_user_tables WHERE relname='player_match_stats_s2024'"))[0].n);
    const players = async () => {
      const before = await careers();
      const rows = await reference("SELECT player_id,club_id,matches,minutes,xg FROM api.nation_players(39000)");
      return { rows, read: (await careers()) - before };
    };
    const one = await players();
    assert.deepEqual(Object.fromEntries(one.rows.map((r) => [r.player_id, r.club_id])), {
      p_nat001: "t_natB02", // moved from A to B inside the season
      p_nat002: "t_natA01", // last played for a club the season before
      p_nat003: "t_natA01", // the calendar season's last match is later than the next season's first
      p_nat004: "t_natB02", // the recent matches have no kick-off time, an old one has
      p_nat005: null, // only ever played for his country
      p_nat006: "t_natB02", // the latest season has no kick-off time, and two seasons before it ends after the one between
    });
    assert.ok(one.read > 0);
    // Four more matches of the same edition: five times the appearances, the same careers.
    await owner.query(`INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
      SELECT 390100+i,39005,2025,'pitchapi','finished',39003,39000,0,0,date '2025-11-15'+i,timestamptz '2025-11-15 18:00Z'+i*interval '1 day' FROM generate_series(1,4) i`);
    await owner.query("INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,xg) SELECT 2025,390100+i,39000,39000+p,90,0.25 FROM generate_series(1,4) i,generate_series(1,6) p");
    const five = await players();
    assert.deepEqual(five.rows.map((r) => [r.player_id, r.club_id, r.matches, r.minutes, r.xg]),
      one.rows.map((r) => [r.player_id, r.club_id, 5, r.minutes + 360, 1]));
    assert.equal(five.read, one.read);
  } finally {
    await owner.query("ROLLBACK");
  }
});

// I, J ---------------------------------------------------------------------------------------------------------------
test("I1, I2: the fixtures' forecast clock is the joined view's", { skip }, async () => {
  const both = async () => (await reference("SELECT (SELECT max(computed_at)::text FROM api.match_forecast_log) joined,(SELECT max(computed_at)::text FROM api.match_forecast_log_times) lean"))[0];
  await owner.query("BEGIN");
  try {
    await owner.query(`INSERT INTO agg.match_forecast_log(match_id,season_id,kickoff_at,home_win,draw,away_win,home_goals,away_goals,home_elo,away_elo,home_form,away_form,rho,model_version,first_computed_at,computed_at)
      SELECT id,season_id,'2026-01-10Z',0.4,0.3,0.3,1,1,1500,1500,0,0,0,'essai',now(),timestamptz '2026-01-01 10:00:00.123456Z'+id*interval '1 us' FROM core.matches WHERE id IN(300901,300902)`);
    assert.ok((await both()).joined, "a forecast to read");
    assert.equal((await both()).lean, (await both()).joined);
    await owner.query("DELETE FROM agg.match_forecast_log");
    assert.deepEqual(await both(), { joined: null, lean: null });
  } finally {
    await owner.query("ROLLBACK");
  }
});
test("J1, J2: the competitions and their seasons, read for those asked", { skip }, async () => {
  await owner.query("BEGIN");
  try {
    await owner.query(`INSERT INTO core.competitions(id,name,kind) VALUES (3950,'Archives seules','league'),(3951,'Les deux','league'),(3952,'Sans saison','league');
      INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,archive_key) VALUES (39500,3950,2025,'2025','arch-a'),(39510,3951,2024,'2024',NULL),(39511,3951,2025,'2025 b',NULL),(39512,3951,2023,'x','arch-b')`);
    const former = `SELECT coalesce(cp.provider_key,'l_v'||lpad(c.id::text,7,'0')) id,c.name,c.country_code country,c.kind::text kind,lg.source_url image_url,
        (SELECT array_agg(s.native_label ORDER BY s.season_id DESC,s.id DESC) FROM core.competition_seasons s WHERE s.competition_id=c.id AND s.archive_key IS NULL AND s.cup_key IS NULL) seasons
      FROM core.competitions c LEFT JOIN core.assets lg ON lg.id=c.logo_asset_id
      LEFT JOIN core.provider_ids cp ON cp.entity_type='competition' AND cp.provider='pitchapi' AND cp.entity_id=c.id AND cp.is_current
      WHERE NOT EXISTS(SELECT FROM core.competition_seasons s WHERE s.competition_id=c.id AND (s.archive_key IS NOT NULL OR s.cup_key IS NOT NULL))
        OR EXISTS(SELECT FROM core.competition_seasons s WHERE s.competition_id=c.id AND s.archive_key IS NULL AND s.cup_key IS NULL) ORDER BY 1`;
    const rows = await reference("SELECT * FROM api.competitions ORDER BY 1");
    assert.deepEqual(rows, await reference(former));
    const seasons = Object.fromEntries(rows.map((r) => [r.name, r.seasons]));
    assert.equal(seasons["Archives seules"], undefined);
    assert.deepEqual([seasons["Les deux"], seasons["Sans saison"]], [["2025 b", "2024"], null]);
  } finally {
    await owner.query("ROLLBACK");
  }
  const { tables } = await touched({ sql: "SELECT * FROM api.competitions c WHERE c.id IN (SELECT 'l_wideAA')", values: [] }, ["enable_seqscan=off"]);
  assert.ok(tables.competition_seasons <= 2, `competition_seasons: ${tables.competition_seasons} rows`);
});

// docs/audits/2026-12-26/FAILURE_MODES_QUICK_READS.md ----------------------------------------------------------------
test("QR1: a match's grades name its players, one merged into another included, from its own season alone", { skip }, async () => {
  const path = "/api/rankings/match?match=m_aaaaa1", named = ({ body }) => body.grades.map((g) => [g.playerId, g.name, g.imageUrl, g.team, g.goals, g.grade]);
  const { body, statements } = await ask(path);
  const wanted = await reference(`SELECT g.player_id,a.player_name,a.image_url,a.team,a.goals FROM api.match_grades g
    LEFT JOIN api.player_appearances a ON a.season_id=2025 AND a.match_id=1 AND a.player_id=api.internal_id('player',g.player_id) WHERE g.edition_season=2025 AND g.match_key=1`);
  const key = (r) => Object.values(r).join("|");
  assert.ok(wanted.length >= 4);
  assert.deepEqual(body.grades.map((g) => key([g.playerId, g.name, g.imageUrl, g.team, g.goals])).sort(), wanted.map(key).sort());
  assert.deepEqual((await touched(one(statements, /api\.player_appearances/))).seasons, ["s2025"]);
  // The grade of a player since merged into p_aaaab1, not computed again yet: it keeps its own id, with p_aaaab1's appearance.
  await owner.query("INSERT INTO core.players(id,name,merged_into) VALUES (990001,'Fusionné',101); INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi','p_fusion',990001); UPDATE agg.player_match_grades SET player_id=990001 WHERE season_id=2025 AND match_id=1 AND player_id=101");
  try {
    const merged = named(await ask(path)), before = named({ body });
    assert.deepEqual(merged, before.map((row) => (row[0] === "p_aaaab1" ? ["p_fusion", ...row.slice(1)] : row)));
  } finally {
    await owner.query("UPDATE agg.player_match_grades SET player_id=101 WHERE player_id=990001; DELETE FROM core.provider_ids WHERE provider_key='p_fusion'; DELETE FROM core.players WHERE id=990001");
  }
});

test("QR2: a performance reads its own match, not the season's", { skip }, async () => {
  const path = `/api/read/performance?season=${S}&leagues=all&appearance=m_aaaaa1:p_aaaab1`;
  const { status, body, statements } = await ask(path);
  assert.equal(status, 200);
  const [match] = await reference("SELECT id,day::text AS day,home_name,away_name,score_home,score_away FROM api.fixtures WHERE id='m_aaaaa1'");
  assert.deepEqual([body.data.match.id, body.data.match.home.name, body.data.match.away.name], [match.id, match.home_name, match.away_name]);
  assert.equal(body.data.row.matchId, match.id);
  const { tables } = await touched(one(statements, /profile_counts/), BY_INDEX);
  const [{ n }] = await reference("SELECT count(*)::int n FROM core.matches WHERE season_id=2025");
  assert.ok(n > 500 && tables.matches < 100, `${tables.matches} matches read of the season's ${n}`);
});
