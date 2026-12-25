/**
 * Red before code: docs/audits/2026-12-23/FAILURE_MODES_DIRECTORY_SEARCH.md, whose items name the tests.
 * A text searched in the directory with a venue, role, result or period, against a plain statement over the appearances whose
 * texts are compared here, in every state of the prepared facts; then what its statement reads.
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

async function ask(query) {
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
const STATES = {
  none: () => owner.query("DELETE FROM agg.dated_player_state"),
  all: () => prepare(finished),
  corrected: () => owner.query("INSERT INTO ops.dated_player_pending(season_id,match_id) VALUES (2025,300200),(2025,300201) ON CONFLICT DO NOTHING"),
  half: () => prepare(finished.filter((_, i) => i % 2)),
};
let current;
async function reach(state) {
  if (state !== current) await STATES[state]();
  current = state;
}

const HOME = "a.team_id=a.home_team_id";
const FILTERS = [
  ["venue=home", HOME],
  ["role=sub&minutes=0", "a.starter=false"],
  ["result=win", `CASE WHEN ${HOME} THEN a.home_score>a.away_score WHEN a.team_id=a.away_team_id THEN a.away_score>a.home_score END`],
  ["from=2025-07-10&to=2025-07-12&minutes=0", "a.date BETWEEN '2025-07-10' AND '2025-07-12'"],
];
// Name, accents and case, alias, club, part of a club, competition, everyone, no name, signs, an accent alone, nobody. Then, from the seed's
// first player with two clubs at home, texts across his fields (A10).
const TEXTS = ["egal 7", "ÉGAL 3", "reserviste", "club large 31005", "31012", "ligue large b", "large", "joueur", "7", "la", "·", "%", "_", "\\", "\u0301", "zzzz"];
const fold = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Every player of the selection in the default order, with his text, from the plain appearances. */
const plain = async (where, minutes) => (await owner.query(`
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
async function everyPage(query) {
  const players = [];
  for (let page = 1, total = 1; players.length < total; page += 1) {
    const answer = await ask(`${query}&whole=1&page=${page}`);
    if (!answer.players.length) return players;
    total = answer.total;
    players.push(...answer.players);
  }
  return players;
}
const bare = ({ statements: _, ...answer }) => answer;

test("A1-A7, A9: the players whose text holds the search, for every filter, whatever is prepared", { skip }, async () => {
  const first = {}, [, name, one, two, league] = (await plain(HOME, true)).map((r) => r.text.match(/^(.+?) (Club large \d+) · (Club large \d+).*? (Ligue large \w)/)).find(Boolean);
  const across = [`${name} ${one}`, `${one} · ${two}`, `${name.slice(-1)} ${one} · ${two.slice(0, 6)}`, `${two.slice(-3)} ${league}`, `${name} ${one} · ${two} ${league}`,
    `${one}  ${two}`, `${name.slice(-1)} club`, "large large", "· club large"], texts = [...TEXTS, ...across];
  for (const [filter, where] of FILTERS) {
    const everyone = await plain(where, !filter.includes("minutes=0"));
    first[filter] = Object.fromEntries(texts.map((text) => [text, { wanted: everyone.filter((r) => fold(r.text).includes(fold(text))) }]));
  }
  const counts = Object.fromEntries(texts.map((text) => [text, FILTERS.map(([f]) => first[f][text].wanted.length)]));
  // The seed must exercise what each text is for.
  for (const text of ["egal 7", "ÉGAL 3", "reserviste", "club large 31005", "31012", "ligue large b", "large", "joueur", "·", ...across.slice(0, 3), across[6], across[8]])
    assert.ok(counts[text][0] > 0, `${text}: ${counts[text]}`);
  assert.deepEqual([counts["%"], counts._, counts.zzzz].flat().filter(Boolean), []);
  // Each text under each filter in two of the four states: every text and every filter meets all four.
  for (const [s, state] of Object.keys(STATES).entries()) {
    await reach(state);
    for (const [f, [filter]] of FILTERS.entries())
      await Promise.all(texts.filter((_, t) => (s + f + t) % 2 === 0).map(async (text) => {
        const name = `${filter}, ${text}, ${state}`, kept = first[filter][text], answer = bare(await ask(`${filter}&limit=${LIMIT}&q=${encodeURIComponent(text)}`));
        assert.equal(answer.total, kept.wanted.length, name);
        assert.deepEqual(answer.players.map((p) => [p.id, p.matches]), kept.wanted.slice(0, LIMIT).map((r) => [r.id, r.matches]), name);
        kept.answer ??= answer;
        assert.deepEqual(answer, kept.answer, `${name}: every field of the page`);
      }));
  }
});

test("A2, A3: a player's text is that of the matches kept, his numbers those of all of them", { skip }, async () => {
  await reach("half");
  const clubs = (await owner.query(`SELECT k.public_id id,array_agg(DISTINCT a.team_id) FILTER(WHERE ${HOME}) home,array_agg(DISTINCT a.team_id) FILTER(WHERE NOT ${HOME}) away
    FROM api.player_appearances a JOIN api.player_keys k USING(player_id) WHERE a.season_id=2025 AND a.minutes>0 GROUP BY 1`)).rows;
  const several = clubs.find((r) => r.home?.length > 1), elsewhere = clubs.find((r) => r.home && r.away?.some((t) => !r.home.includes(t)));
  assert.ok(several && elsewhere, "the seed has both cases");
  const everyone = await everyPage("venue=home&minutes=0");
  for (const club of several.home) {
    const found = (await everyPage(`venue=home&minutes=0&q=${club}`)).find((p) => p.id === several.id);
    assert.equal(found?.matches, everyone.find((p) => p.id === several.id).matches, "every home match, whatever the club");
  }
  const away = elsewhere.away.find((t) => !elsewhere.home.includes(t));
  assert.equal((await everyPage(`venue=home&minutes=0&q=${away}`)).some((p) => p.id === elsewhere.id), false, "a club of his away matches only");
  assert.equal((await everyPage(`venue=away&minutes=0&q=${away}`)).some((p) => p.id === elsewhere.id), true);
});

test("A8: with any other condition, the search keeps from its answer the players whose text matches", { skip }, async () => {
  await reach("half");
  const AWAY = "a.team_id=a.away_team_id", SINCE = "a.date>='2025-07-05'", WIN = FILTERS[2][1];
  for (const [more, where] of [["venue=home&group=O", HOME], ["result=win&pos=D", WIN], ["role=starter&sort=goals&basis=total", "a.starter"], ["venue=home&sort=score", HOME], ["result=win&ranking=goals", WIN], ["venue=home&sort=name&minutes=0", HOME],
    ["venue=away&smin=20", AWAY], ["from=2025-07-05&stats=goals:1", SINCE], ["venue=home&leagues=l_wideAA,l_wideBB", HOME],
    ["from=2025-07-05&league=l_wideBB", `${SINCE} AND a.competition_season_id=31001`], ["venue=home&teams=t_w31005,t_w31006", HOME], ["venue=home&gmin=60", HOME]]) {
    const texts = new Map((await plain(where, false)).map((r) => [r.id, fold(r.text)])), all = await everyPage(more);
    await Promise.all(["egal 7", "31005", "al", "ligue large b"].map(async (text) => {
      const everyone = all.filter((p) => texts.get(p.id).includes(text)), name = `${more}, ${text}`;
      const page = await ask(`${more}&limit=5&page=2&q=${text}`);
      assert.deepEqual([page.total, page.players], [everyone.length, everyone.slice(5, 10)], `${name}: second page, every field`);
      // The whole answer costs a statement per page: for one text that few players hold.
      if (text === "egal 7") assert.deepEqual(await everyPage(`${more}&q=${text}`), everyone, `${name}: whole`);
    }));
  }
});

// The season's rows (no condition on the matches): docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, part B.
const ROWS = [["minutes=0", false], ["minutes=1", true]], identity = (players) => players.map((p) => [p.id, p.matches]);
test("2026-12-25 B1-B3: one word on the season's rows: the players whose text holds it, on every page", { skip }, async () => {
  const words = ["egal", "reserviste", "31005", "31012", "31039", "ligue", "large", "joueur", "banc", "33003", "7", "la", "b", "%", "_", "zzzz"], benched = [];
  for (const [minutes, played] of ROWS) {
    const everyone = await plain("TRUE", played);
    for (const word of words) {
      const wanted = identity(everyone.filter((r) => fold(r.text).includes(word))), last = Math.max(1, Math.ceil(wanted.length / LIMIT));
      for (const page of new Set([1, 2, last])) {
        const answer = await ask(`${minutes}&limit=${LIMIT}&page=${page}&q=${encodeURIComponent(word)}`);
        assert.ok(answer.statements.some((s) => /players:rollup/.test(s.sql)), "the season's rows");
        assert.deepEqual([answer.total, identity(answer.players)], [wanted.length, wanted.slice((page - 1) * LIMIT, page * LIMIT)], `${minutes}, ${word}, page ${page}`);
      }
      if (!played && /^310/.test(word)) benched.push(...everyone.filter((r) => r.matches === 0 && r.text.startsWith("Banc") && r.text.includes(word)));
    }
  }
  assert.ok(benched.length > 0, "a club found by a player who did not play for it");
});
test("2026-12-25 B4: one word with an order, a position, a club or a threshold: the same players as the list without it", { skip }, async () => {
  const texts = new Map((await plain("TRUE", false)).map((r) => [r.id, fold(r.text)]));
  for (const more of ["sort=goals&basis=total", "sort=score", "ranking=goals", "sort=name&minutes=0", "group=O", "stats=goals:1", "gmin=60", "teams=t_w31005,t_w31006"]) {
    const all = await everyPage(more);
    for (const word of ["egal", "31005", "la", "banc"]) {
      const everyone = all.filter((p) => texts.get(p.id).includes(word)), page = await ask(`${more}&limit=20&page=2&q=${word}`);
      assert.deepEqual([page.total, page.players], [everyone.length, everyone.slice(20, 40)], `${more}, ${word}: every field`);
    }
  }
});
test("2026-12-25 B7, B8: a text in chosen leagues, and a deep page: the same players as the whole list without them", { skip }, async () => {
  const LEAGUES = "leagues=l_wideAA,l_wideBB", ONE = "league=l_wideBB";
  for (const [scope, where] of [[LEAGUES, "a.competition_season_id IN(31000,31001)"], [ONE, "a.competition_season_id=31001"]]) {
    const texts = new Map((await plain(where, false)).map((r) => [r.id, fold(r.text)]));
    for (const more of ["minutes=0", "ranking=grade", "gmin=50", "group=O&ranking=goals&basis=total", "sort=score", "pos=D&sort=name&direction=asc", "ranking=clinical", "teams=t_w31005,t_w31006&minutes=0"]) {
      const all = await everyPage(`${scope}&${more}`);
      for (const text of ["egal 7", "31005", "la", "club large 31012", "banc", "zzzz"]) {
        const wanted = all.filter((p) => texts.get(p.id).includes(text)), name = `${scope}, ${more}, ${text}`;
        const page = await ask(`${scope}&${more}&limit=20&page=2&q=${encodeURIComponent(text)}`);
        assert.deepEqual([page.total, page.players], [wanted.length, wanted.slice(20, 40)], `${name}: second page, every field`);
        if (text === "egal 7") assert.deepEqual(await everyPage(`${scope}&${more}&q=${encodeURIComponent(text)}`), wanted, `${name}: whole`);
      }
    }
  }
  for (const more of ["pos=D", "sort=goals&basis=total", "ranking=grade", "venue=home", "sort=matches&direction=asc"]) {
    const all = await everyPage(more), deep = await ask(`${more}&limit=100&page=7`);
    assert.ok(all.length > 650, `${more}: ${all.length} players`);
    assert.deepEqual([deep.total, deep.players], [all.length, all.slice(600, 700)], `${more}: page 7`);
  }
});
test("2026-12-25 C1, C2: clubs asked with a condition: their players, with all the matches kept", { skip }, async () => {
  const CLUBS = "(31005,31006)";
  for (const state of ["half", "all"]) {
    await reach(state);
    for (const [filter, where] of FILTERS) {
      const theirs = new Set((await owner.query(`SELECT DISTINCT k.public_id id FROM api.player_appearances a JOIN api.player_keys k USING(player_id)
        WHERE a.season_id=2025 AND a.status='finished' AND a.minutes>0 AND a.team_id IN${CLUBS} AND ${where}`)).rows.map((r) => r.id));
      const wanted = (await plain(where, !filter.includes("minutes=0"))).filter((r) => theirs.has(r.id));
      assert.ok(wanted.length > 20 || filter.startsWith("from"), `${filter}: ${wanted.length}`);
      const answer = await ask(`${filter}&limit=${LIMIT}&teams=t_w31005,t_w31006`);
      assert.deepEqual([answer.total, identity(answer.players)], [wanted.length, wanted.slice(0, LIMIT).map((r) => [r.id, r.matches])], `${filter}, ${state}`);
      assert.deepEqual(identity(await everyPage(`${filter}&teams=t_w31005,t_w31006`)), wanted.map((r) => [r.id, r.matches]), `${filter}, ${state}, whole`);
    }
  }
});

/** The real statement's plan, on an eighth of production's memory: its nodes, and what it wrote to disk. */
async function plan(query, memory = "512kB", statement = /facts AS/, before = "") {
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
const cte = (nodes, name) => nodes.find((n) => n["Subplan Name"] === `CTE ${name}`);
const scans = (nodes, relation) => nodes.filter((n) => n["Relation Name"]?.startsWith(relation) && n["Actual Loops"]);

for (const [text, clubs] of [["egal 7", false], ["club large 31005", true]])
  test(`B1-B3: ${text}: the details of the players who can match alone, no disk`, { skip }, async () => {
    await reach("all");
    await vacuum(owner, "agg.dated_player_facts");
    const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&q=${encodeURIComponent(text)}`), season = Number((await owner.query("SELECT count(*) n FROM api.player_appearances a WHERE season_id=2025 AND " + HOME)).rows[0].n);
    assert.equal(temp, 0, "B2");
    const facts = cte(nodes, "facts");
    assert.ok(facts["Actual Rows"] > 0 && facts["Actual Rows"] < season / 8, `B1: ${facts["Actual Rows"]} of ${season} appearances kept`);
    assert.equal(scans(nodes, "dated_player_facts").length, clubs ? 2 : 1, "B3: a second read only when a club or a competition matches");
  });

test("B4: two letters: the page's appearances alone are read whole, the season's from the index", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&q=la`), reads = scans(nodes, "dated_player_facts");
  assert.equal(temp, 0);
  assert.equal(cte(nodes, "facts"), undefined, "the season's appearances are not copied");
  assert.ok(reads.length >= 2 && reads.length <= 4, `${reads.length} reads`);
  const whole = reads.filter((n) => n["Node Type"] !== "Index Only Scan");
  assert.ok(whole.reduce((sum, n) => sum + n["Actual Rows"] * n["Actual Loops"], 0) <= LIMIT * 30, "only the page's appearances are read whole");
});

const rowsOf = (nodes, relation) => scans(nodes, relation).reduce((sum, n) => sum + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)), 0);
test("2026-12-25 B5: one word reads the rows of the players who have it, not the season's", { skip }, async () => {
  const season = Number((await owner.query("SELECT count(*) n FROM api.player_list_editions WHERE season_id=2025")).rows[0].n);
  for (const word of ["33003", "31012", "zzzz"]) {
    const { nodes, temp } = await plan(`minutes=0&limit=${LIMIT}&q=${word}`, "4MB", /players:rollup/), reads = scans(nodes, "player_list_editions").filter((n) => n["Node Type"] !== "Index Only Scan");
    const read = reads.reduce((sum, n) => sum + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)), 0);
    assert.equal(temp, 0, word);
    assert.ok(read < season / 4, `${word}: ${read} rows of the ${season} of the season`);
  }
});
test("2026-12-25 B6: a word hundreds have, in an order that ties them: the players found are read as a list, never once per tied player", { skip }, async () => {
  for (const order of ["sort=goals&direction=asc", "sort=matches&direction=asc"]) {
    const { nodes } = await plan(`minutes=1&limit=${LIMIT}&q=ligue&basis=total&${order}`, "4MB", /players:rollup/), found = nodes.filter((n) => n["CTE Name"] === "filtered");
    assert.ok(found.some((n) => n["Actual Rows"] > 1000), "hundreds of players found");
    assert.ok(found.every((n) => n["Actual Loops"] <= 1), `${order}: the list read ${Math.max(...found.map((n) => n["Actual Loops"]))} times`);
  }
});
// What the planner knows of a season that has just begun, or of a table not analyzed yet: nothing.
const UNKNOWN = ["editions", "teams", "positions"].map((name) => `SELECT pg_clear_relation_stats('agg','player_list_${name}');
  SELECT pg_clear_attribute_stats('agg','player_list_${name}',attname,false) FROM pg_attribute WHERE attrelid='agg.player_list_${name}'::regclass AND attnum>0 AND NOT attisdropped`).join(";");
test("2026-12-25 B7: a text in chosen leagues, whatever the planner expects: the leagues' rows read a few times, never once per player found", { skip }, async () => {
  const league = Number((await owner.query("SELECT count(*) n FROM api.player_list_editions WHERE competition_season_id IN(31000,31001)")).rows[0].n);
  for (const query of ["leagues=l_wideAA,l_wideBB&q=la", "leagues=l_wideAA,l_wideBB&q=egal&group=O&ranking=goals", "leagues=l_wideAA,l_wideBB&q=egal&gmin=20"]) for (const known of ["", UNKNOWN]) {
    const { nodes, temp } = await plan(`${query}&limit=${LIMIT}`, "4MB", /players:rollup/, known), name = `${query}, ${known ? "nothing known" : "known"}`;
    const most = Math.max(...nodes.map((n) => n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0) + (n["Rows Removed by Join Filter"] ?? 0))));
    assert.equal(temp, 0, name);
    assert.ok(most < league * 10, `${name}: a step of ${most} rows for the ${league} of the leagues`);
    // Without nested loops, a joined view is read whole: every season's matches, every player's name and photo.
    for (const table of ["matches", "players", "assets"]) assert.ok(rowsOf(nodes, table) <= 2 * LIMIT, `${name}: ${rowsOf(nodes, table)} rows of ${table}`);
  }
});
test("2026-12-25 B8: a deep page with a position and a grade: the list read once, not once per player before it", { skip }, async () => {
  for (const known of ["", UNKNOWN]) {
    const { nodes } = await plan("pos=D&gmin=20&limit=100&page=6", "4MB", /players:rollup/, known), found = nodes.filter((n) => n["CTE Name"] === "filtered" || n["CTE Name"] === "page_prefix");
    assert.ok(found.some((n) => n["Actual Rows"] >= 500), "hundreds of players before the page");
    assert.ok(found.every((n) => n["Actual Loops"] <= 1), `the list read ${Math.max(...found.map((n) => n["Actual Loops"]))} times`);
  }
});
test("2026-12-25 C3: clubs asked with a condition: the appearances of their players alone", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&teams=t_w31005`), season = Number((await owner.query("SELECT count(*) n FROM api.player_appearances a WHERE season_id=2025 AND " + HOME)).rows[0].n);
  assert.equal(temp, 0);
  assert.ok(cte(nodes, "facts")["Actual Rows"] < season / 4, `${cte(nodes, "facts")["Actual Rows"]} of ${season} appearances kept`);
});
test("2026-12-25 C4: a page of the whole selection keeps its players' appearances alone", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes } = await plan("from=2025-07-05&to=2025-09-20&whole=1&page=1", "4MB"), kept = cte(nodes, "page_facts");
  assert.ok(kept, "the page's appearances are kept apart");
  assert.equal(cte(nodes, "facts"), undefined, "the season's are not copied");
});
