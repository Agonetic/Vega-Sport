// Contract tests of the European club pool (it replaces main's public/demo/europe-clubs.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { get, skip } from "./context.mjs";

const CLUBS = ["t_aaaaa1", "t_aaaaa2", "t_aaaaa3", "t_aaaaa4"];

test("the pool: Top 7 leagues, UEFA cups, clubs with coefficient and Elo level", { skip }, async () => {
  const { response, body } = await get("/api/clubs/europe?season=2025/2026");
  assert.equal(response.status, 200);
  const pool = body.data;
  assert.deepEqual(pool.leagues.map((l) => l.country), ["ENG", "ESP", "GER", "ITA", "FRA", "POR", "NED"]);
  assert.deepEqual(pool.uefa.map((l) => l.id), ["l_0bfbkO", "l_38d9HA", "l_2WZ2tt"]);
  assert.equal(pool.season, "2025/2026");
  assert.equal(pool.generation, body.meta.generation);
  assert.equal(pool.level.kind, "elo");
  assert.deepEqual(pool.clubs.map((c) => c.id).sort(), CLUBS);
  assert.ok(pool.clubs.every((c) => c.leagueId === "l_3FJFUl"));
  assert.deepEqual(pool.clubs.map((c) => [c.id, c.country]).sort(), [["t_aaaaa1", "FRA"], ["t_aaaaa2", "FRA"], ["t_aaaaa3", null], ["t_aaaaa4", "FRA"]]);
  const one = pool.clubs.find((c) => c.id === "t_aaaaa1");
  assert.deepEqual([one.name, one.imageUrl, one.uefaCoefficient], ["Olympique Été", "https://img.example/t1.png", 30.5]);
  assert.equal(pool.clubs.find((c) => c.id === "t_aaaaa2").uefaCoefficient, null);
  // Elo only moves points between clubs: four clubs started at 1500.
  assert.equal(Math.round(pool.clubs.reduce((sum, c) => sum + c.level, 0)), 6000);
  assert.deepEqual(pool.clubs.map((c) => c.levelRank).sort(), [1, 2, 3, 4]);
  // `levels`: every club ranked in the season, the German cup sample's four clubs too (one Elo for every match, VI-21).
  assert.deepEqual(Object.keys(pool.levels).filter((id) => CLUBS.includes(id)).sort(), CLUBS);
  assert.equal(Object.keys(pool.levels).length, CLUBS.length + 4);
  for (const c of pool.clubs) assert.equal(pool.levels[c.id], c.level);
});

test("the women's clubs: named beside the levels, left out of the men's ranking", { skip }, async () => {
  const pool = async (path = "/api/clubs/europe") => (await get(`${path}?season=2025/2026`)).body.data;
  const ranking = async () => (await get("/api/rankings/power?kind=clubs&season=2025/2026")).body.rows.map((r) => r.teamId);
  const before = [await pool(), await ranking()];
  assert.deepEqual(before[0].women, []);
  const owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  const mark = (women) =>
    owner.query("UPDATE agg.team_power p SET women=$1 FROM core.provider_ids k WHERE k.entity_type='team' AND k.entity_id=p.team_id AND k.provider_key='t_aaaaa2'", [women]);
  try {
    await mark(true);
    for (const path of ["/api/clubs/europe", "/api/clubs/europe/summary"]) {
      const { women, levels } = await pool(path);
      assert.deepEqual(women, ["t_aaaaa2"], path);
      assert.deepEqual(levels, before[0].levels, path); // her Elo is still read, for an opponent's level
    }
    assert.deepEqual(await ranking(), before[1].filter((id) => id !== "t_aaaaa2"));
  } finally {
    await mark(false);
    await owner.end();
  }
});

test("the matches of one competition, in the demo's match shape", { skip }, async () => {
  const { body } = await get("/api/clubs/europe/matches?season=2025/2026&league=l_3FJFUl");
  const { matches } = body.data;
  assert.equal(matches.length, 5); // the not-started match is left out
  const first = matches[0];
  assert.deepEqual(Object.keys(first).sort(), ["away", "coverage", "date", "home", "id", "leagueId", "outcome", "stats", "status", "timeUtc"]);
  assert.deepEqual([first.id, first.leagueId, first.date, first.status], ["m_aaaaa1", "l_3FJFUl", "2025-09-01", "finished"]);
  // Each side's scoring (FAILURE_MODES §17): m1's events were read, its shot list does not match its
  // statistics; m3's goal is team 1's own goal, for team 3; m2 has no events.
  assert.deepEqual(first.home, { id: "t_aaaaa1", name: "Olympique Été", imageUrl: "https://img.example/t1.png", score: 2, ownGoalsFor: 0, penaltyAttempts: null });
  const sides = (id) => { const m = matches.find((x) => x.id === id); return [m.home.ownGoalsFor, m.home.penaltyAttempts, m.away.ownGoalsFor, m.away.penaltyAttempts]; };
  assert.deepEqual(sides("m_aaaaa3"), [0, null, 1, null]);
  assert.deepEqual(sides("m_aaaaa2"), [null, null, null, null]);
  assert.deepEqual(first.coverage, { teamStatsReliable: true });
  assert.equal(matches[1].coverage.teamStatsReliable, false);
  assert.deepEqual(first.stats.find((s) => s.key === "expected_goals"), { key: "expected_goals", home: 0.75, away: 1 });
  assert.deepEqual(first.stats.map((s) => s.key).sort(), ["BallPossesion", "ShotsOnTarget", "accurate_passes", "expected_goals", "passes", "total_shots"]);
  const cup = (await get("/api/clubs/europe/matches?season=2025/2026&league=l_0bfbkO")).body.data;
  assert.deepEqual(cup.matches, []);
});

test("pool reads reject what they do not serve", { skip }, async () => {
  assert.equal((await get("/api/clubs/europe/matches?season=2025/2026&league=l_aaaaaa")).response.status, 400);
  assert.equal((await get("/api/clubs/europe/matches?season=2025/2026")).response.status, 400);
  assert.equal((await get("/api/clubs/europe?season=2025")).response.status, 400);
  assert.equal((await get("/api/clubs/europe?season=2025/2026&league=l_3FJFUl")).response.status, 400);
});
