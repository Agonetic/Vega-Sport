/**
 * Red before code: docs/audits/2026-12-23/FAILURE_MODES_DIRECTORY_FILTERS.md, whose items name the tests.
 * The directory filtered by venue, role, result or period, against a plain statement over the appearances, in every state
 * of the prepared facts; then what its statement reads.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";
import { context, skip, vacuum } from "./context.mjs";
import { createReader, PLANNER_SETTINGS } from "../src/db.mjs";
import { createHandler } from "../src/handler.mjs";

const S = encodeURIComponent("2025/2026"), LIMIT = 20;
let owner, reader, finished;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const statement of readFileSync(new URL("./read-10x.sql", import.meta.url), "utf8").split(/;\s*\n/).filter((s) => s.trim()))
    await owner.query(statement);
  // Grades that tie, and one player in five without any; photos for everyone.
  await owner.query(`INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,run_id)
    SELECT 2025,match_id,player_id,2025,team_id,'winger',minutes_played,(player_id%7)/4.0-0.5,0,(SELECT min(id) FROM agg.power_runs)
    FROM core.player_match_stats WHERE season_id=2025 AND match_id BETWEEN 300001 AND 301200 AND player_id%5>0`);
  await owner.query("INSERT INTO core.assets(id,kind,source_url) SELECT 900000+i,'photo','https://img.example/'||i FROM generate_series(1,3000) i");
  await owner.query("UPDATE core.players SET photo_asset_id=870000+id WHERE id BETWEEN 30001 AND 33000");
  // A2: a match whose home club is unknown, an appearance without a club, another for a club that did not play.
  await owner.query("UPDATE core.matches SET home_team_id=NULL WHERE season_id=2025 AND id=300100");
  for (const [match, club] of [[300110, "NULL"], [300120, "(SELECT max(id) FROM core.teams)"]])
    for (const table of ["core.player_match_stats", "core.lineup_players"])
      await owner.query(`UPDATE ${table} SET team_id=${club} WHERE season_id=2025 AND match_id=${match} AND player_id=30001+(${match}*26+1)%3000`);
  finished = (await owner.query("SELECT id FROM core.matches WHERE season_id=2025 AND status='finished' ORDER BY id")).rows.map((r) => r.id);
  // Only now, or each foreign key check of the rows above plans again. From here each batch is planned for its own matches: the plan
  // PostgreSQL keeps after a few calls expects ten of them, and a season took 30 s to rebuild instead of 2.5.
  await owner.query("SET plan_cache_mode=force_custom_plan");
  reader = createReader(process.env.VEGA_V2_API_NODE_TEST_DSN, { role: "vega_read", max: 1 });
});
after(() => Promise.all([owner?.end(), reader?.end()]));

async function ask(query) {
  const statements = [];
  const read = (sql, values, options) => (statements.push({ sql, values, options }), reader.read(sql, values, options));
  const response = await createHandler({ read, clock: () => context.now, versions: { strict: true } })(new Request(`https://api.test/api/read/players?season=${S}&${query}`));
  const body = await response.json();
  assert.equal(response.status, 200, query + " " + JSON.stringify(body).slice(0, 300));
  return { players: body.data.players, teams: body.data.teams, total: body.pagination.total, statements };
}
const STATES = {
  none: () => owner.query("DELETE FROM agg.dated_player_state"),
  half: () => prepare(finished.filter((_, i) => i % 2)),
  all: () => prepare(finished),
  // Changed since they were prepared: these matches are read live again.
  corrected: () => owner.query(`UPDATE core.player_match_stats SET minutes_played=minutes_played WHERE season_id=2025 AND match_id=300200;
    INSERT INTO ops.dated_player_pending(season_id,match_id) VALUES (2025,300200),(2025,300201) ON CONFLICT DO NOTHING`),
};
// A state costs seconds to reach on a default configuration: once, for every test that reads it.
let current;
async function reach(state) {
  if (state === current) return;
  await STATES[state]();
  current = state;
}
async function prepare(matches) {
  await owner.query("DELETE FROM agg.dated_player_state");
  for (let i = 0; i < matches.length; i += 128)
    await owner.query("SELECT agg.refresh_dated_player_facts(2025::smallint,$1::int[])", [matches.slice(i, i + 128)]);
}
const HOME = "a.team_id=a.home_team_id", AWAY = "a.team_id=a.away_team_id", BOTH = `(${HOME} OR ${AWAY})`;
const own = `CASE WHEN ${HOME} THEN a.home_score ELSE a.away_score END`, other = `CASE WHEN ${HOME} THEN a.away_score ELSE a.home_score END`;
const FILTERS = [
  ["venue=home", HOME],
  ["venue=away", AWAY],
  ["role=starter", "a.starter"],
  ["role=sub", "a.starter=false"],
  ["result=win", `${BOTH} AND ${own}>${other}`],
  ["result=draw", `${BOTH} AND ${own}=${other}`],
  ["result=loss", `${BOTH} AND ${own}<${other}`],
  ["venue=home&result=win&role=starter", `${HOME} AND ${own}>${other} AND a.starter`],
  ["from=2025-07-05", "a.date>='2025-07-05'"],
  ["from=2025-07-10&to=2025-07-12", "a.date BETWEEN '2025-07-10' AND '2025-07-12'"],
  ["from=2025-07-05&venue=away", `a.date>='2025-07-05' AND ${AWAY}`],
];
const LEAGUES = "&leagues=l_wideAA,l_wideBB", IN_LEAGUES = " AND a.competition_season_id IN(31000,31001)";
const FOLD = `regexp_replace(normalize(lower(k.name),NFD),'[̀-ͯ]','','g')`;
const NUMBERS = {
  grade: ["", "round((100/(1+power(10,-(x.zm)/nullif(x.zn,0)/4.0)))::numeric,12)"],
  goals: ["&sort=goals&basis=total", "x.goals"],
  xg: ["&sort=xg", "round((x.xg/nullif(x.xgn,0))::numeric,12)"],
};
const plain = async (where, number) => (await owner.query(`
  SELECT k.public_id id,x.matches,x.minutes,(${NUMBERS[number][1]})::text number FROM (
    SELECT a.player_id,count(*) FILTER(WHERE a.minutes>0)::int matches,sum(a.minutes) FILTER(WHERE a.minutes>0)::float8 minutes,
      sum(a.minutes*a.grade_z) FILTER(WHERE a.minutes>=20 AND a.grade_z IS NOT NULL) zm,sum(a.minutes) FILTER(WHERE a.minutes>=20 AND a.grade_z IS NOT NULL) zn,
      sum(a.goals) FILTER(WHERE a.minutes>0) goals,sum(a.xg::numeric) FILTER(WHERE a.minutes>0) xg,count(a.xg) FILTER(WHERE a.minutes>0) xgn
    FROM api.player_appearances a WHERE a.season_id=2025 AND a.status='finished' AND ${where} GROUP BY a.player_id
  ) x JOIN api.player_keys k ON k.player_id=x.player_id
  WHERE x.matches>0 AND x.minutes/x.matches>=1 ORDER BY ${NUMBERS[number][1]} DESC NULLS LAST,${FOLD},k.name COLLATE "C",k.public_id`)).rows;
const seen = ({ players }) => players.map((p) => p.id);

test("A1-A3: the plain statement's players for every filter, whatever is prepared", { skip }, async () => {
  const wanted = {}, first = {};
  for (const [filter, where] of FILTERS) {
    wanted[filter] = await plain(where, "grade");
    assert.ok(wanted[filter].length > 5 * LIMIT, `${filter}: enough players: ${wanted[filter].length}`);
  }
  for (const state of Object.keys(STATES)) {
    await reach(state);
    for (const [filter] of FILTERS) {
      const { statements: _, ...answer } = await ask(`${filter}&limit=${LIMIT}&page=2`), name = `${filter}, ${state}`;
      const rows = wanted[filter].slice(LIMIT, 2 * LIMIT);
      assert.equal(answer.total, wanted[filter].length, name);
      assert.deepEqual(seen(answer), rows.map((r) => r.id), name);
      assert.deepEqual(answer.players.map((p) => p.matches), rows.map((r) => r.matches), name);
      first[filter] ??= answer;
      assert.deepEqual(answer, first[filter], `${name}: every field of the page`);
    }
  }
});

for (const number of ["grade", "goals", "xg"])
  test(`A4, A5: home matches by ${number}: the pages end to end are the whole list`, { skip }, async () => {
    await reach("half");
    const wanted = (await plain(HOME, number)).map((r) => r.id), pages = [], [sort] = NUMBERS[number];
    for (let page = 1; page <= Math.ceil(wanted.length / 100); page++) pages.push(...seen(await ask(`venue=home${sort}&limit=100&page=${page}`)));
    assert.deepEqual(pages, wanted);
    const past = await ask(`venue=home${sort}&limit=100&page=${Math.ceil(wanted.length / 100) + 1}`);
    assert.deepEqual([past.players, past.total], [[], wanted.length]);
  });

test("A6, A7: named leagues and the whole season agree, short period or long", { skip }, async () => {
  await reach("half");
  for (const [filter, where] of FILTERS) {
    const wanted = await plain(where + IN_LEAGUES, "goals");
    const answer = await ask(`${filter}${LEAGUES}&sort=goals&basis=total&limit=${LIMIT}`);
    assert.equal(answer.total, wanted.length, filter);
    assert.deepEqual(seen(answer), wanted.slice(0, LIMIT).map((r) => r.id), filter);
  }
});

// A8. The role a player held most in the kept matches: by group (AM and A are one), then alone; ties go to the first league,
// then to the earliest match. Without any, his latest match's.
test("A8: a position with these filters, whatever is prepared: the role held in the matches kept", { skip }, async () => {
  // Three players without any known position, one of them placed by his latest match on the bench.
  const [lost] = (await owner.query("SELECT array_agg(player_id) ids FROM (SELECT player_id FROM core.lineup_players WHERE season_id=2025 AND match_id>300000 GROUP BY 1 ORDER BY 1 LIMIT 3) q")).rows;
  for (const table of ["core.lineup_players", "core.player_match_stats"])
    await owner.query(`UPDATE ${table} SET position_id=NULL WHERE season_id=2025 AND match_id>300000 AND player_id=ANY($1)`, [lost.ids]);
  const filters = ["venue=home", "role=starter&result=win", "from=2025-07-05"], first = {};
  current = null; // the appearances have changed
  for (const state of Object.keys(STATES)) {
    await reach(state);
    for (const filter of filters)
      for (const group of ["G", "D", "M", "O"]) {
        const { statements: _, ...answer } = await ask(`${filter}&group=${group}&minutes=0&limit=${LIMIT}`), name = `${filter} ${group}`;
        first[name] ??= answer;
        assert.deepEqual(answer, first[name], `${name} ${state}`);
      }
  }
  for (const filter of filters) {
    const everyone = await ask(`${filter}&minutes=0&limit=1`), totals = [];
    for (const group of ["G", "D", "M", "O"]) {
      // The reference: the whole selection, which works every player's role out as it did.
      const whole = await ask(`${filter}&group=${group}&minutes=0&whole=1&detail=profile`), page = first[`${filter} ${group}`];
      assert.equal(page.total, whole.total, `${filter} ${group}`);
      assert.deepEqual(seen(page), seen(whole).slice(0, LIMIT), `${filter} ${group}`);
      totals.push(page.total);
    }
    assert.ok(totals.filter((n) => n > LIMIT).length >= 3, String(totals));
    assert.ok(totals.reduce((a, b) => a + b, 0) <= everyone.total, "nobody holds two groups");
  }
});

/** The statement as it ran, with 512 kB of memory: rows read by table, temporary blocks, and the nodes on the facts. */
async function plan({ sql, values, options }, memory = "512kB") {
  await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0; SET LOCAL enable_seqscan=off; SET LOCAL work_mem='" + memory + "'");
  try {
    for (const name of options?.plan ?? []) await owner.query(`SET LOCAL ${PLANNER_SETTINGS[name]}`);
    const { rows: [row] } = await owner.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, values);
    const root = row["QUERY PLAN"][0].Plan, tables = {}, facts = [];
    (function walk(node) {
      const name = node["Relation Name"];
      if (name) tables[name] = (tables[name] ?? 0) + node["Actual Loops"] * (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0));
      if (name === "dated_player_facts") facts.push(node);
      for (const child of node.Plans ?? []) walk(child);
    })(root);
    return { tables, facts, temp: (root["Temp Read Blocks"] ?? 0) + (root["Temp Written Blocks"] ?? 0) };
  } finally {
    await owner.query("ROLLBACK");
  }
}
test("B1, B3: home matches of one position: no disk, the index alone", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { statements } = await ask(`venue=home&group=D&limit=${LIMIT}`);
  const { facts, temp } = await plan(statements.find((s) => /dated_player_facts/.test(s.sql)), "2MB");
  assert.equal(temp, 0, "temporary blocks");
  for (const node of facts.filter((n) => n["Actual Rows"] * n["Actual Loops"] > 5000)) assert.equal(node["Node Type"], "Index Only Scan");
});
for (const [filter, where] of FILTERS.filter(([f]) => ["venue=home", "role=starter", "result=win", "from=2025-07-05"].includes(f)))
  test(`B1-B3: ${filter}: no disk, the page's players alone, the index alone`, { skip }, async () => {
    await reach("all");
    await vacuum(owner, "agg.dated_player_facts");
    const { statements } = await ask(`${filter}&limit=${LIMIT}`);
    const { tables, facts, temp } = await plan(statements.find((s) => /dated_player_facts/.test(s.sql)));
    assert.equal(temp, 0, "temporary blocks");
    // Joined here, a table is read whole. By the functions of 257 it is not in this plan: the next test bounds those. The
    // players tied with the page's last one are ordered by name: theirs are read too.
    const wanted = await plain(where, "grade"), read = wanted.filter((r, i) => i < LIMIT || r.number === wanted[LIMIT - 1].number).length;
    assert.ok(read < wanted.length / 2, "ties do not make the page's players the season's");
    assert.ok((tables.player_level ?? 0) <= 2 * LIMIT, `player_level: ${tables.player_level} rows for ${LIMIT} players`);
    for (const table of ["players", "assets"]) assert.ok((tables[table] ?? 0) <= 2 * read + 4 * LIMIT, `${table}: ${tables[table]} rows for ${read} players`);
    const widest = facts.sort((a, b) => b["Actual Rows"] * b["Actual Loops"] - a["Actual Rows"] * a["Actual Loops"])[0];
    assert.equal(widest["Node Type"], "Index Only Scan");
    assert.equal(widest["Heap Fetches"], 0);
  });

const hidden = async () => (await owner.query("SELECT relpages-relallvisible n FROM pg_class WHERE oid='agg.dated_player_facts'::regclass")).rows[0].n;
const rewrite = (matches) => owner.query("UPDATE agg.dated_player_facts SET minutes=minutes WHERE match_id IN (SELECT match_id FROM agg.dated_player_facts GROUP BY 1 ORDER BY 1 DESC LIMIT $1)", [matches]);
test("D1: a few dead rows do not keep their pages out of the index-only read", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const passes = async () => {
    await rewrite(2);
    for (let i = 0; i < 2; i += 1) await owner.query("VACUUM (ANALYZE) agg.dated_player_facts");
    return hidden();
  };
  // The table's own setting (275), which the automatic VACUUM reads too.
  assert.equal(await passes(), 0);
  // Without it they stay out, however often it passes.
  await owner.query("ALTER TABLE agg.dated_player_facts SET (vacuum_index_cleanup=auto)");
  try {
    assert.ok(await passes() > 0, "VACUUM alone leaves them out");
  } finally {
    await owner.query("ALTER TABLE agg.dated_player_facts SET (vacuum_index_cleanup=on)");
  }
});

test("D2, D3: another session's snapshot is waited for, and named when it stays", { skip }, async () => {
  const other = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await other.connect();
  try {
    await other.query("BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT 1 FROM core.players LIMIT 1");
    await rewrite(20);
    await assert.rejects(vacuum(owner, "agg.dated_player_facts", { within: 200 }), /agg\.dated_player_facts: \d+ pages/);
    const waiting = vacuum(owner, "agg.dated_player_facts");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await other.query("COMMIT");
    await waiting;
    assert.equal(await hidden(), 0);
  } finally {
    await other.end();
  }
});

test("B2: names, clubs and scores by id: the views' own rows, without reading them whole, nested loops or not", { skip }, async () => {
  const players = (await owner.query("SELECT array_agg(id) ids FROM (SELECT id FROM core.players WHERE id>30000 ORDER BY id*7%2999 LIMIT 20) q")).rows[0].ids;
  const clubs = (await owner.query("SELECT array_agg(id) ids FROM core.teams WHERE id BETWEEN 31001 AND 31020")).rows[0].ids;
  for (const [call, view, where, ids] of [
    ["api.player_keys_of($1)", "api.player_keys", "player_id=ANY($1)", players],
    ["api.team_keys_of($1)", "api.team_keys", "team_id=ANY($1)", clubs],
    ["api.player_levels_of(2025::smallint,$1)", "api.player_levels", "season_id=2025 AND player_key=ANY($1)", players],
    ["api.power_players_of(2025::smallint,$1)", "api.power_players", "season_id=2025 AND player_key=ANY($1)", players],
  ]) {
    await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL enable_nestloop=off");
    try {
      const rows = async (sql) => (await owner.query(sql, [ids])).rows.map((r) => JSON.stringify(r)).sort();
      const wanted = await rows(`SELECT * FROM ${view} WHERE ${where}`);
      assert.ok(wanted.length >= 18, `${view}: ${wanted.length} rows`);
      assert.deepEqual(await rows(`SELECT * FROM ${call}`), wanted, call);
      const { rows: [row] } = await owner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM ${call}`, [ids]);
      const { "Shared Hit Blocks": hit, "Shared Read Blocks": read } = row["QUERY PLAN"][0].Plan;
      assert.ok(hit + read <= 25 * ids.length, `${call}: ${hit + read} blocks for ${ids.length} ids`);
      assert.deepEqual((await owner.query(`SELECT * FROM ${call}`, [[]])).rows, []);
    } finally {
      await owner.query("ROLLBACK");
    }
  }
});

test("C1, C2: one unique key that carries six columns, and a refresh that leaves unchanged rows alone", { skip }, async () => {
  const { rows } = await owner.query(`SELECT i.indisprimary,i.indisunique,i.indnkeyatts::int keys,array_agg(a.attname::text ORDER BY k.n) columns
    FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY k(att,n) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.att
    WHERE i.indrelid='agg.dated_player_facts'::regclass GROUP BY i.indexrelid,1,2,3`);
  assert.deepEqual(rows, [{ indisprimary: true, indisunique: true, keys: 3, columns: ["season_id", "match_id", "player_id", "team_id", "position_number", "starter", "has_stats", "minutes", "grade_z"] }]);
  await STATES.all();
  const versions = async () => (await owner.query("SELECT match_id,player_id,xmin::text,grade_z FROM agg.dated_player_facts WHERE season_id=2025 ORDER BY 1,2")).rows;
  const before = await versions();
  await STATES.all();
  assert.deepEqual(await versions(), before);
  await owner.query("UPDATE agg.player_match_grades SET z=1.75 WHERE season_id=2025 AND match_id=300200 AND player_id=(SELECT min(player_id) FROM agg.player_match_grades WHERE season_id=2025 AND match_id=300200)");
  await prepare([300200]);
  const changed = (await versions()).filter((r, i) => r.xmin !== before[i].xmin);
  assert.deepEqual(changed.map((r) => [r.match_id, r.grade_z]), [[300200, 1.75]]);
});
