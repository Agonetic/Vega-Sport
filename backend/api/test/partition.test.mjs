// Contract tests of the season loader (partitionPage of relational-core.js on main); the
// packed format is read back with the site's own decoder.
import { after, before, describe, test } from "node:test";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { createHandler } from "../src/handler.mjs";
import assert from "node:assert/strict";
import { decodePartition } from "../../../dashboard/frontend/src/season_data.js";
import { context, get, skip } from "./context.mjs";

const BASE = "/api/seasons/partition?season=2025%2F2026&league=l_3FJFUl";

test("a league season in pages, in the cursor order of the fixtures", { skip }, async () => {
  const { response, body } = await get(BASE);
  assert.equal(response.status, 200);
  const { data, pagination } = body;
  assert.equal(pagination.nextCursor, null);
  assert.deepEqual(data.fixtures.map((f) => f.id), ["m_aaaaa1", "m_aaaaa2", "m_aaaaa3", "m_aaaaa4", "m_aaaaa5", "m_aaaaa6"]);
  assert.deepEqual([data.meta.currentSeason, data.meta.matchCount, data.meta.teamCount], ["2025/2026", 6, 4]);
  assert.deepEqual(data.competitions.map((c) => c.id), ["l_3FJFUl"]);
  assert.deepEqual(data.teams.map((t) => t.id), ["t_aaaaa1", "t_aaaaa2", "t_aaaaa3", "t_aaaaa4"]);
  // Collected matches only, each with its appearances.
  assert.ok(data.matches.length > 0 && data.matches.every((m) => m.players.every((id) => data.appearances.some((a) => a.id === id))));
  const seen = [];
  let cursor = null;
  do {
    const page = (await get(BASE + "&limit=2" + (cursor ? "&cursor=" + cursor : ""))).body;
    seen.push(...page.data.fixtures.map((f) => f.id));
    cursor = page.pagination.nextCursor;
  } while (cursor);
  assert.deepEqual(seen, data.fixtures.map((f) => f.id));
});

test("the packed columns decode to the same season", { skip }, async () => {
  const plain = (await get(BASE)).body.data;
  const packed = (await get(BASE + "&format=columns")).body.data;
  assert.equal(packed.format, "orion-packed-tables-v1");
  assert.deepEqual(JSON.parse(JSON.stringify(decodePartition(packed))), plain);
});

test("versions, validation and unknown partitions", { skip }, async () => {
  const manifest = (await get("/api/dashboard/manifest")).body;
  // The site turns its compact reads, its search, its ordered fixtures and its versioned
  // partitions on from these values (it loads whole seasons for any other storage); a season's
  // fixtures in one read and the match families' own routes (FAILURE_MODES_OPTIMISATIONS.md GH129-c, GH129-g).
  assert.equal(manifest.storage, "aws-relational");
  assert.deepEqual(
    Object.fromEntries(Object.entries(manifest.capabilities).filter(([, value]) => typeof value === "boolean")),
    { boundedSearch: true, fixturePaginationOrder: true, seasonFixtures: true, matchFamilyRoutes: true, versionedPartitions: true, playerGradeRanking: true, actorSummary: true, wholeSelection: true, roleGroups: true, playerProfiles: true, marketValues: true, playedLeague: true, playedClub: true, clubPreview: true, navSeasonFixtures: true, europePoolSummary: true, playerCohortFilters: true, playerScoreMin: true, liveForecastRates: true, resolvedMedia: false, boundedArchive: true },
  );
  const chunk = manifest.seasons.find((s) => s.id === "2025/2026").chunks.find((c) => c.leagueId === "l_3FJFUl");
  assert.match(chunk.sourceDigest, /^[a-f0-9]{16}$/);
  assert.equal((await get(BASE + "&v=" + chunk.sourceDigest)).response.status, 200);
  assert.equal((await get(BASE + "&v=" + "0".repeat(16))).response.status, 409);
  // A manifest served before the digest was shortened carried the whole hash: its first
  // 16 characters are the digest.
  assert.equal((await get(BASE + "&v=" + chunk.sourceDigest + "0".repeat(48))).response.status, 200);
  assert.equal((await get(BASE + "&v=" + "0".repeat(64))).response.status, 409);
  assert.equal((await get(BASE + "&v=" + chunk.sourceDigest + "00")).response.status, 400);
  assert.equal((await get(BASE + "&format=rows")).response.status, 400);
  assert.equal((await get("/api/seasons/partition?season=2025%2F2026&league=l_zzzzzz")).response.status, 404);
  const first = await get(BASE);
  assert.equal((await get(BASE, { "if-none-match": first.response.headers.get("etag") })).response.status, 304);
});

test("the seasons and leagues of players and clubs", { skip }, async () => {
  const { body } = await get("/api/scouting/routes?player=p_aaaab1,p_aaaab4&team=t_aaaaa2");
  assert.deepEqual(body, {
    routes: { p_aaaab1: { "2025/2026": ["l_3FJFUl"] }, p_aaaab4: { "2025/2026": ["l_3FJFUl"] } },
    clubRoutes: { t_aaaaa2: { "2025/2026": ["l_3FJFUl"] } },
  });
  assert.equal((await get("/api/scouting/routes")).response.status, 400);
  assert.equal((await get("/api/scouting/routes?player=x")).response.status, 400);
});

// Scouting spans every season. An appearance join can probe stats again for
// each lineup, read a player's details per fixture or load unrelated players.
// A key-only read must keep bench-only, stats-only and unplayed rows. Cup
// participation counts for players, while club routes exclude cup fixtures.
const legacy = `SELECT (SELECT coalesce(json_agg(r ORDER BY r.key,r.season,r.league_id),'[]'::json) FROM (
    SELECT DISTINCT a.player_id AS key,e.season,e.league_id FROM api.player_appearances a
    JOIN api.edition_keys e ON e.competition_season_id=a.competition_season_id
    WHERE a.player_id=ANY($1::int[])) r) players,
  (SELECT coalesce(json_agg(r ORDER BY r.key,r.season,r.league_id),'[]'::json) FROM (
    SELECT x.home_internal_id AS key,x.season,x.league_id FROM api.fixtures x WHERE x.home_internal_id=ANY($2::int[])
    UNION SELECT x.away_internal_id,x.season,x.league_id FROM api.fixtures x WHERE x.away_internal_id=ANY($2::int[])) r) teams`;

describe("scouting routes across seasons", { skip }, () => {
  let owner;
  before(async () => {
    owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
    await owner.connect();
    await owner.query(`
      INSERT INTO core.seasons(id,label) VALUES (2024,'2024/2025') ON CONFLICT DO NOTHING;
      SELECT core.ensure_season_partitions(2024);
      INSERT INTO core.competitions(id,name,kind) VALUES (8900,'Cup','league');
      INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,cup_key)
        VALUES (8900,1,2024,'2024/2025',NULL),(8901,8900,2024,'2024/2025','open-cups:test:2024');
      INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id)
        VALUES (8901,8901,2024,'pitchapi','finished',1,2),(8902,8900,2024,'pitchapi','not_started',2,1);
      INSERT INTO core.lineup_players(season_id,match_id,player_id,is_starter) VALUES (2024,8901,101,false);
      INSERT INTO core.player_match_stats(season_id,match_id,player_id) VALUES (2024,8901,102);
      INSERT INTO core.players(id,name) SELECT 50000+i,'Player '||i FROM generate_series(0,1999) i;
      INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key)
        SELECT 'player','pitchapi',50000+i,'p_scout'||i FROM generate_series(0,7) i;
      INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id)
        SELECT 50000+i,CASE WHEN i<2000 THEN 8900 ELSE 1 END,CASE WHEN i<2000 THEN 2024 ELSE 2025 END,
          'pitchapi','finished',3,4 FROM generate_series(0,3999) i;
      INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
        SELECT m.season_id,m.id,3,50000+((m.id*10+j)%2000),90
        FROM core.matches m CROSS JOIN generate_series(0,9) j WHERE m.id BETWEEN 50000 AND 53999;
      INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter)
        SELECT season_id,match_id,team_id,player_id,true FROM core.player_match_stats WHERE match_id BETWEEN 50000 AND 53999;
      ANALYZE core.matches,core.players,core.player_match_stats,core.lineup_players;
    `);
  });
  after(() => owner?.end());

  const versions = async () => (await owner.query(`
    SELECT 'stats' kind,xmin::text,max(updated_at),count(*) FROM core.player_match_stats GROUP BY xmin
    UNION ALL SELECT 'lineup',xmin::text,max(updated_at),count(*) FROM core.lineup_players GROUP BY xmin
    UNION ALL SELECT 'match',xmin::text,max(updated_at),count(*) FROM core.matches GROUP BY xmin ORDER BY 1,2`)).rows;
  const walk = n => [n, ...(n.Plans || []).flatMap(walk)];
  const eight = Array.from({ length: 8 }, (_, i) => "p_scout" + i).join(",");
  for (const [label, search] of [
    ["mixed", "player=p_aaaab1,p_aaaab2,p_aaaab2,p_zzzzzz&team=t_aaaaa1,t_aaaaa2"],
    ["players", "player=" + eight],
    ["clubs", "team=t_aaaaa2"],
    ["unknown", "player=p_zzzzzz&team=t_zzzzzz"],
  ]) {
    test("ordered results and bounded participation probes for " + label, async () => {
      const beforeRead = await versions();
      const calls = [];
      const handle = createHandler({
        read: async (sql, values) => {
          calls.push({ sql, values });
          return context.reader.read(sql, values);
        },
      });
      const url = "https://api.test/api/scouting/routes?" + search;
      const first = await handle(new Request(url));
      assert.equal(first.status, 200);
      const body = await first.json();
      assert.equal(calls.length, 2);
      const { sql, values } = calls[1];
      if (label === "mixed") {
        for (const id of ["p_aaaab1", "p_aaaab2"]) assert.deepEqual(body.routes[id]["2024/2025"], ["l_v0008900"]);
        for (const id of ["t_aaaaa1", "t_aaaaa2"]) assert.deepEqual(body.clubRoutes[id]["2024/2025"], ["l_3FJFUl"]);
        assert.equal(body.routes.p_zzzzzz, undefined);
      } else if (label === "players") {
        assert.equal(Object.keys(body.routes).length, 8);
        assert.deepEqual(body.routes.p_scout0, { "2024/2025": ["l_3FJFUl"], "2025/2026": ["l_3FJFUl"] });
      } else if (label === "unknown") {
        assert.deepEqual(body, { routes: {}, clubRoutes: {} });
      }
      const compare = await context.reader.read(`WITH old_rows AS (SELECT to_jsonb(x) FROM (${legacy}) x),
        new_rows AS (SELECT to_jsonb(x) FROM (${sql}) x)
        (TABLE old_rows EXCEPT ALL TABLE new_rows) UNION ALL (TABLE new_rows EXCEPT ALL TABLE old_rows)`, values);
      assert.deepEqual(compare, []);
      const again = await handle(new Request(url, { headers: { "if-none-match": first.headers.get("etag") } }));
      assert.equal(again.status, 304);
      assert.equal(calls.length, 3);
      assert.deepEqual(await versions(), beforeRead);
      const [report] = await context.reader.read("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, values);
      const [plan] = report["QUERY PLAN"];
      if (process.env.VEGA_PLAN_DIR) writeFileSync(process.env.VEGA_PLAN_DIR + "/scouting-" + label + ".json", JSON.stringify(plan));
      assert.equal(plan.Plan["Temp Written Blocks"], 0);
      const scans = walk(plan.Plan).filter(n => n["Actual Loops"] && n["Relation Name"]);
      if (!values[0].length) assert.ok(!scans.some(n => /^(player_match_stats|lineup_players)/.test(n["Relation Name"])));
      if (!values[1].length && !values[0].length) assert.equal(scans.length, 0);
      const scanned = re => scans.filter(n => re.test(n["Relation Name"])).reduce((count, n) =>
        count + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] || 0)), 0);
      assert.equal(scanned(/^(players|player_match_grades|match_zeros)$/), 0);
      for (const re of [/^player_match_stats/, /^lineup_players/]) {
        const expected = label === "clubs" ? 0 : label === "players" ? 160 : 10;
        assert.ok(scanned(re) <= expected, re + " visited " + scanned(re));
      }
      assert.ok(scanned(/^matches$/) < 400, "match lookups must scale with requested actors");
    });
  }
});
