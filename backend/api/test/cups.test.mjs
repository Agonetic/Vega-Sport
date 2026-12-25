// Contract tests of the cup reads: what main's source projections answer, written as
// typed rows by the cups adapter (test/seed.py), must come back unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createHandler } from "../src/handler.mjs";
import { context, get, skip } from "./context.mjs";
import { forecastOf, tableRow, withForecast } from "../src/routes/cups.mjs";

// The very bodies the seed wrote (backend/tests/cup_samples.py).
const samples = JSON.parse(
  spawnSync("python3", ["-c", "import json,sys;sys.path.insert(0,sys.argv[1]);from cup_samples import SAMPLES;print(json.dumps(SAMPLES))",
    fileURLToPath(new URL("../../tests", import.meta.url))], { encoding: "utf8" }).stdout,
);
// Exact compatibility for all existing match fields, alongside optional FK metadata.
const withoutMatchSides = (body) => ({ ...body, matches: body.matches.map(({ sides, ...match }) => match) });
const sample = (kind, competition, season) => samples.find(([k, c, s]) => k === kind && c === competition && s === season)[3];

// The cups by their Agonetic id, found through the index (as the site does).
async function cupId(key, format) {
  const { cups } = (await get("/api/cups/index")).body;
  return cups.find((c) => c.key === key && c.format === format)?.id;
}

test("the cup index lists each cup by its Agonetic id, never by its source", { skip }, async () => {
  const { response, body } = await get("/api/cups/index");
  assert.equal(response.status, 200);
  for (const cup of body.cups) {
    assert.match(cup.id, /^l_v\d{7}$/);
    assert.ok(["matches-v1", "rounds-v1", "results-v1", "table-v1"].includes(cup.format));
    assert.ok(cup.seasons.length > 0 && cup.source.name);
  }
  const euro = body.cups.find((c) => c.key === "euro");
  assert.deepEqual([euro.name, euro.format, euro.seasons], ["Euro 2028", "matches-v1", ["2024", "2028"]]);
});

test("cup editions round-trip main's source projections", { skip }, async () => {
  const euro = await cupId("euro", "matches-v1");
  const germany = await cupId("germany-cup", "rounds-v1");
  const nations = await cupId("nations-league", "results-v1");
  assert.ok(euro && germany && nations);
  const edition = (id, season) => get(`/api/cups/edition?competition=${id}&season=${encodeURIComponent(season)}`);
  assert.deepEqual(withoutMatchSides((await edition(euro, "2024")).body), sample("open-cups", "euro", "2024"));
  assert.deepEqual(withoutMatchSides((await edition(euro, "2028")).body), sample("open-cups", "euro", "2028")); // no score yet
  const germanySource = sample("openligadb", "germany-cup", "2025/2026").source;
  assert.deepEqual(withoutMatchSides((await edition(germany, "2025/2026")).body), {
    competition: "germany-cup", season: "2025/2026", source: germanySource,
    matches: [{
      key: "openliga:80173", date: "2026-02-10", home: "Hertha BSC", away: "SC Freiburg", homeId: "54", awayId: "112",
      score: [1, 1], penalties: [4, 5], periods: { ft: [0, 0], ht: [0, 0], et: [1, 1], p: [4, 5] },
      notes: ["après prolongation", "tirs au but 4 – 5"], status: "finished",
      roundName: "Quarter-finals", round: "Quarts de finale", group: null,
    }, {
      key: "openliga:81581", date: "2026-05-23", home: "FC Bayern München", away: "VfB Stuttgart", homeId: "40", awayId: "16",
      score: [3, 0], penalties: null, periods: { ft: [3, 0], ht: [0, 0] }, notes: [], status: "finished",
      roundName: "Final", round: "Finale", group: null,
    }],
  });
  assert.deepEqual((await edition(nations, "2026/2027")).body, sample("nations-results", "nations-league", "2026/2027"));
  const afcon = await cupId("afcon", "results-v1");
  assert.deepEqual((await edition(afcon, "2023")).body, sample("nations-results", "afcon", "2023"));
  // A match the source cancels comes back canceled, without a score (FAILURE_MODES.md §19, 19f).
  const worldCup = await cupId("world-cup-history", "matches-v1");
  assert.deepEqual(withoutMatchSides((await edition(worldCup, "1938")).body), sample("open-cups", "world-cup-history", "1938"));
  assert.equal((await edition(euro, "1990")).response.status, 404);
  assert.equal((await get("/api/cups/edition?competition=euro&season=2024")).response.status, 400);
  assert.equal((await get(`/api/cups/edition?competition=${euro}`)).response.status, 400);
  for (const legacy of ["/api/open-cups?competition=euro&season=2024", "/api/openligadb?competition=germany-cup&season=2025/2026", "/api/nations-results?season=2026/2027"])
    assert.equal((await get(legacy)).response.status, 404);
});

test("cup snapshots: editions with their worker times, native cups, standings", { skip }, async () => {
  const euro = await cupId("euro", "matches-v1");
  const snapshot = (await get(`/api/cup-snapshot?kind=edition&competition=${euro}&season=2024`)).body;
  assert.deepEqual(withoutMatchSides(snapshot), { ...sample("open-cups", "euro", "2024"), worker: { checkedAt: "2025-09-20T08:00:00.000Z", updatedAt: "2025-09-20T08:00:00.000Z" } });
  const nations = await cupId("nations-league", "results-v1");
  assert.equal((await get(`/api/cup-snapshot?kind=edition&competition=${nations}&season=2026/2027`)).body.matches.length, 1);
  const native = (await get("/api/cup-snapshot?kind=native&competition=l_3FJFUl&season=2025/2026")).body;
  assert.equal(native.matches.length, 6);
  assert.deepEqual(native.matches[0], {
    id: "m_aaaaa1", season: "2025/2026", date: "2025-09-01", time_utc: "2025-09-01T19:00:00Z", status: "finished",
    home_team: { id: "t_aaaaa1", name: "Olympique Été", image_url: "https://img.example/t1.png" },
    away_team: { id: "t_aaaaa2", name: "Racing Club", image_url: null },
    league: { id: "l_3FJFUl", name: "Ligue 1", image_url: "https://img.example/l1.png", season: "2025/2026" }, score_home: 2, score_away: 0,
  });
  assert.deepEqual(native.rounds, { m_aaaaa1: { name: "1", playoff: false } });
  const standings = (await get("/api/cup-snapshot?kind=standings&competition=l_3FJFUl&season=2025/2026")).body;
  assert.deepEqual([standings.competition, standings.source, standings.tables[0].rows.length], ["Ligue 1", "Vega", 4]);
  assert.equal((await get("/api/cup-snapshot?kind=native&competition=l_zzzzzz&season=2025/2026")).response.status, 404);
  for (const kind of ["open-cups", "openligadb", "nations-results", "other"])
    assert.equal((await get(`/api/cup-snapshot?kind=${kind}&competition=${euro}&season=2024`)).response.status, 400);
});

// kind=native named the league and the season by the values api.fixtures computes: the planner read every match of the
// base before it kept one, for a label no edition has as for a real one. The league's editions are read first, as
// /api/fixtures reads them, their rounds through api.matchday_rounds (180). Expected: the same rows for every league and label of the base and for
// labels no edition has; on a base large enough for the planner to choose, the edition's matches read and no other, no
// temp block, none at all for an unknown label.
const NATIVE_BEFORE = `SELECT f.*,r.name AS round,r.playoff,(SELECT p.published_at FROM api.publication p LIMIT 1) AS published_at
     FROM api.fixtures f LEFT JOIN api.match_rounds r ON r.match_id=f.match_id
     WHERE f.league_id=$1 AND (f.season=$2 OR f.native_season=$2)`;
const parity = (sql) => `WITH before AS MATERIALIZED (${NATIVE_BEFORE}), after AS MATERIALIZED (${sql})
  SELECT (SELECT count(*) FROM (SELECT * FROM before EXCEPT ALL SELECT * FROM after) x)::int AS missing,
    (SELECT count(*) FROM (SELECT * FROM after EXCEPT ALL SELECT * FROM before) y)::int AS added,
    (SELECT count(*) FROM after)::int AS rows`;
/** The statement a native snapshot sends, with its values, and the answer's status. */
async function nativeStatement(competition, season) {
  const sent = [];
  const handle = createHandler({ read: (sql, values = [], options) => (sent.push({ sql, values }), context.reader.read(sql, values, options)), clock: () => context.now });
  const { status } = await handle(new Request(`https://api.test/api/cup-snapshot?kind=native&competition=${competition}&season=${encodeURIComponent(season)}`));
  const [found] = sent.filter(({ sql }) => /FROM api\.fixtures/.test(sql));
  assert.ok(found, `${competition} ${season}: ${status}`);
  assert.deepEqual(found.values, [competition, season]);
  return { ...found, status };
}

test("a native snapshot answers the same rows for every league and label of the base, and for unknown ones", { skip }, async () => {
  const editions = await context.reader.read(
    `SELECT DISTINCT e.league_id, l.label FROM api.edition_keys e CROSS JOIN LATERAL (VALUES (e.season),(e.native_label)) l(label)
     WHERE l.label IS NOT NULL AND e.league_id ~ '^l_(?:[A-Za-z0-9]{6}|v[0-9]{7})$'`);
  assert.ok(editions.length >= 5, `${editions.length} labels in the seed`);
  let compared = 0;
  for (const [competition, season] of [...editions.map((e) => [e.league_id, e.label]), ["l_3FJFUl", "2025 A1"], ["l_3FJFUl", "1999/2000"], ["l_zzzzzz", "2025/2026"]]) {
    const { sql, values, status } = await nativeStatement(competition, season);
    assert.match(sql, /ORDER BY f\.day NULLS LAST,f\.id$/, "in the same order");
    const [{ missing, added, rows }] = await context.reader.read(parity(sql), values);
    assert.deepEqual([missing, added], [0, 0], `${competition} ${season}`);
    assert.equal(status, rows ? 200 : 404, `${competition} ${season}`);
    compared += rows;
  }
  assert.ok(compared >= 6, `${compared} matches compared`);
});

test("a native snapshot reads its edition's matches and no other", { skip }, async () => {
  const client = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await client.connect();
  const plan = async (sql, values) => {
    const { rows: [row] } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON) ${sql}`, values);
    let temp = 0, matches = 0;
    (function walk(node) {
      temp += node["Temp Written Blocks"] || 0;
      if (node.Schema === "core" && node["Relation Name"] === "matches")
        matches = Math.max(matches, ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0)) * (node["Actual Loops"] || 0));
      for (const child of node.Plans || []) walk(child);
    })(row["QUERY PLAN"][0].Plan);
    return { temp, matches };
  };
  try {
    // 20 leagues, 5 seasons, 60 matches each, in a transaction that is never committed.
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("INSERT INTO core.seasons(id,label) SELECT y, y||'/'||(y+1) FROM generate_series(2021,2025) y ON CONFLICT DO NOTHING");
    await client.query("INSERT INTO core.competitions(id,name) SELECT 90000+c, 'Ligue '||c FROM generate_series(1,20) c");
    await client.query("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) SELECT 'competition','pitchapi','l_s'||lpad(c::text,5,'0'),90000+c FROM generate_series(1,20) c");
    await client.query("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) SELECT 90000+c*10+y-2021, 90000+c, y, y::text FROM generate_series(1,20) c, generate_series(2021,2025) y");
    await client.query("INSERT INTO core.rounds(id,competition_season_id,name) SELECT cs.id*10, cs.id, 'Tour' FROM core.competition_seasons cs WHERE cs.id>90000");
    await client.query(`INSERT INTO core.matches(id,competition_season_id,season_id,match_date,status,home_team_id,away_team_id,source,round_id)
      SELECT (cs.id-90000)*1000+9000000+k, cs.id, cs.season_id, make_date(cs.season_id,8,1)+k, 'finished', 1+k%4, 1+(k+1)%4, 'pitchapi', cs.id*10
      FROM core.competition_seasons cs, generate_series(1,60) k WHERE cs.id>90000`);
    await client.query("ANALYZE core.matches, core.competition_seasons, core.competitions, core.seasons, core.rounds, core.provider_ids");
    await client.query("SET LOCAL ROLE vega_read");
    const { sql } = await nativeStatement("l_3FJFUl", "2025/2026");
    for (const [values, expected] of [[["l_s00007", "2023/2024"], 60], [["l_s00007", "2023"], 60], [["l_s00007", "2023 A1"], 0], [["l_zzzzzz", "2023/2024"], 0]]) {
      const { rows: [{ missing, added, rows }] } = await client.query(parity(sql), values);
      assert.deepEqual([missing, added, rows], [0, 0, expected], values.join(" "));
      const { temp, matches } = await plan(sql, values);
      assert.equal(temp, 0, values.join(" "));
      assert.ok(matches <= expected, `${values.join(" ")}: ${matches} rows of core.matches read for ${expected} answered`);
    }
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});

test("cup editions stay out of the PitchAPI-era reads", { skip }, async () => {
  const manifest = (await get("/api/dashboard/manifest")).body;
  assert.deepEqual(manifest.competitions.map((c) => c.id), ["l_3FJFUl"]);
  assert.deepEqual((await get("/api/fixtures?season=2023/2024")).body.data.matches, []);
});

// The source's CSV lines (quoted fields allowed), as main served them from its catalogue.
const csv = (name) => {
  const [head, ...lines] = readFileSync(new URL(`../../tests/fixtures/open_matchday/${name}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const split = (line) => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => m[2] ?? m[1]);
  const keys = split(head);
  return lines.map((line) => Object.fromEntries(split(line).map((v, i) => [keys[i], v])));
};

test("open-matchday catalogue and tables, as main's", { skip }, async () => {
  const index = (await get("/api/cup-index?kind=supplemental")).body;
  assert.equal(index.meta.source_generated_at_utc, "2026-11-09T05:30:38Z");
  assert.deepEqual(index.competitions.map((c) => [c.folder, c.name, c.season, c.tables.results.rows, c.tables.fixtures.rows, c.country_code]), [
    ["AUT_CUP_ofb-cup", "OFB Cup", "2026/2027", 7, 4, "AUT"], ["ENG_1_premier-league", "Premier League", "2026/2027", 5, 3, "ENG"],
  ]);
  // The source's line stays byte for byte; beside it, each side's own FK (VI-30, FAILURE_MODES_VI30.md V10).
  const line = ({ sides, ...rest }) => rest;
  for (const folder of ["ENG_1_premier-league", "AUT_CUP_ofb-cup"]) {
    const results = (await get(`/api/cup-table?competition=${folder}&season=2026%2F2027&kind=results`)).body;
    // Not kept: the local kick-off time, the goal minutes (no side) and the row's sub-source.
    assert.deepEqual(results.map(line), csv(`${folder}.results_2627.csv`).map((r) => ({ ...r, time: "", goal_minutes: "", source: "" })), folder);
    const fixtures = (await get(`/api/cup-table?competition=${folder}&season=2026%2F2027&kind=fixtures`)).body;
    assert.deepEqual(fixtures.map(line), csv(`${folder}.fixtures_2627.csv`).map((r) => ({ ...r, time: "" })), folder);
    for (const r of [...results, ...fixtures]) assert.ok(r.sides?.home?.id && r.sides?.away?.id, `${folder}: ${r.home} – ${r.away}`);
  }
  assert.equal((await get("/api/cup-index?kind=worker")).response.status, 404);
  assert.equal((await get("/api/cup-table?competition=XYZ_1_none&season=2026%2F2027&kind=results")).response.status, 404);
  assert.equal((await get("/api/cup-table?competition=bad&season=2026%2F2027&kind=results")).response.status, 400);
});

// docs/audits/2026-12-25/FAILURE_MODES_AWARDED_TIE_AND_IRISH_COPY.md, A (the numbers in the name), written before the code.
test("A1-A6: a cup tie awarded with its score is a result, wherever the table is read", { skip }, async () => {
  const folder = "AUT_CUP_ofb-cup", season = "2026%2F2027";
  const owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  const table = async (kind) => (await get(`/api/cup-table?competition=${folder}&season=${season}&kind=${kind}`)).body;
  const pairs = (rows) => rows.map((r) => `${r.home} – ${r.away}`);
  const read = async () => {
    const [results, fixtures] = [await table("results"), await table("fixtures")];
    const entry = (await get("/api/cup-index?kind=supplemental")).body.competitions.find((c) => c.folder === folder);
    const edition = (await get(`/api/cups/edition?competition=${entry.competition_id}&season=${season}`)).body;
    assert.deepEqual([entry.tables.results.rows, entry.tables.fixtures.rows], [results.length, fixtures.length], "A2");
    assert.deepEqual([edition.results, edition.fixtures], [results, fixtures], "A3");
    return { results, fixtures };
  };
  const before = await read();
  const [first, second, third, fourth] = before.fixtures;
  const set = async (row, status, home, away) => assert.equal((await owner.query(
    `UPDATE core.matches SET status=$3, home_score=$4, away_score=$5 WHERE home_team_name=$1 AND away_team_name=$2
       AND competition_season_id=(SELECT id FROM core.competition_seasons WHERE cup_key='open-matchday:AUT_CUP_ofb-cup:2026/2027')`,
    [row.home, row.away, status, home, away])).rowCount, 1);
  try {
    await owner.query(
      `INSERT INTO agg.match_forecasts(match_id,season_id,home_win,draw,away_win,home_goals,away_goals,likely_home,likely_away,home_elo,away_elo,model_id)
       SELECT m.id, m.season_id, 0.6, 0.25, 0.15, 1.8, 0.9, 2, 0, 1700, 1500, (SELECT max(id) FROM agg.forecast_models)
       FROM core.matches m WHERE m.home_team_name=$1 AND m.away_team_name=$2 ON CONFLICT DO NOTHING`, [first.home, first.away]);
    await set(first, "awarded", 3, 0);
    await set(second, "awarded", null, null);
    await set(third, "postponed", null, null);
    await set(fourth, "canceled", null, null);
    const after = await read();
    const awarded = after.results.find((r) => r.home === first.home && r.away === first.away);
    assert.ok(awarded, "A1: with the results");
    assert.deepEqual([awarded.ft_home, awarded.ft_away, awarded.ft_result, awarded.status], ["3", "0", "H", "awarded"], "A1 A4");
    assert.equal("forecast" in awarded, false, "A5");
    assert.deepEqual(after.results.filter((r) => r !== awarded), before.results, "A4: the others are unchanged");
    assert.deepEqual(pairs(after.fixtures), pairs([second, third, fourth]), "A1 A6");
  } finally {
    await owner.query("DELETE FROM agg.match_forecasts f USING core.matches m WHERE m.id=f.match_id AND m.home_team_name=$1 AND m.away_team_name=$2", [first.home, first.away]);
    for (const row of [first, second, third, fourth]) await set(row, "not_started", null, null);
    await owner.end();
  }
  assert.deepEqual(await read(), before);
});

// Every competition has its predictions (VI-19, 17 Nov 2026): a match still to play carries the model's forecast when
// it has one (the worker forecasts every match between two rated teams, whatever the source); a played match never.
test("a fixture carries its forecast, a played match none", () => {
  const f = { match_key: 7, home_win: 0.541236, draw: 0.25, away_win: 0.208764 };
  assert.deepEqual(forecastOf(f), { home: 0.5412, draw: 0.25, away: 0.2088 });
  assert.equal(forecastOf(undefined), null);
  const fixture = tableRow({ status: "not_started", gw: "15", home: "Aldershot", away: "Yeovil", date: "2026-11-21", match_id: 7 }, f);
  assert.deepEqual(fixture.forecast, { home: 0.5412, draw: 0.25, away: 0.2088 });
  const played = tableRow({ status: "finished", gw: "14", home: "Aldershot", away: "Yeovil", date: "2026-11-14", home_score: 1, away_score: 0, match_id: 7 }, f);
  assert.equal("forecast" in played, false);
  assert.equal("forecast" in tableRow({ status: "not_started", gw: "15", home: "A", away: "B", date: "" }), false);
  // A cup source's match (OpenLigaDB, OpenFootball): the same field, only before kick-off.
  assert.deepEqual(withForecast({ key: "openliga:1", status: "scheduled" }, f), { key: "openliga:1", status: "scheduled", forecast: { home: 0.5412, draw: 0.25, away: 0.2088 } });
  assert.deepEqual(withForecast({ key: "openliga:1", status: "finished" }, f), { key: "openliga:1", status: "finished" });
  assert.deepEqual(withForecast({ team1: "A", team2: "B" }, undefined), { team1: "A", team2: "B" });
});
