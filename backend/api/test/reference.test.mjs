// Contract tests of /api/standings and /api/matchdays (support and catalogue reads of
// aws-app.js on main) on the seed of test/seed.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { get, skip } from "./context.mjs";

test("standings: Agonetic's table when no official one is published", { skip }, async () => {
  const { response, body } = await get("/api/standings?competition=l_3FJFUl");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("etag"), /^W\/"support-v1-/);
  assert.deepEqual(Object.keys(body).sort(), ["competition", "fetchedAt", "season", "source", "tables"]);
  assert.deepEqual([body.competition, body.season, body.source, body.fetchedAt], ["Ligue 1", "2025/2026", "Vega", "2025-09-20T11:00:00.000Z"]);
  assert.equal(body.tables.length, 1);
  assert.equal(body.tables[0].name, "Ligue 1");
  assert.deepEqual(body.tables[0].rows.map((r) => [r.id, r.position, r.points]), [
    ["t_aaaaa1", 1, 4], ["t_aaaaa3", 2, 4], ["t_aaaaa2", 3, 3], ["t_aaaaa4", 4, 2],
  ]);
  assert.deepEqual(body.tables[0].rows[0], {
    id: "t_aaaaa1", uefaId: "52747", imageUrl: "https://img.example/t1.png", name: "Olympique Été", wins: 1, draws: 1,
    losses: 1, played: 3, points: 4, goalsFor: 2, goalsAgainst: 1, difference: 1, position: 1,
  });
  assert.deepEqual((await get("/api/standings?competition=l_3FJFUl&season=2025/2026")).body, body);
  const again = await get("/api/standings?competition=l_3FJFUl", { "if-none-match": response.headers.get("etag") });
  assert.equal(again.response.status, 304);
  assert.equal((await get("/api/standings?competition=l_3FJFUl&season=2019/2020")).response.status, 404);
  assert.equal((await get("/api/standings?competition=bad")).response.status, 400);
  assert.equal((await get("/api/standings")).response.status, 400);
});

test("matchdays: round of each match", { skip }, async () => {
  const { response, body } = await get("/api/matchdays?competition=l_3FJFUl&season=2025/2026");
  assert.equal(response.status, 200);
  assert.deepEqual(body, { matches: { m_aaaaa1: { name: "1", playoff: false } } });
  assert.equal((await get("/api/matchdays?competition=l_3FJFUl")).response.status, 400); // both are required
  assert.equal((await get("/api/matchdays?competition=l_3FJFUl&season=2024/2025")).response.status, 404);
});

// Failure modes D1, D7: docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md. Cyprus, eight clubs: a double round-robin, then two groups.
test("standings: a league that splits, from its matches", { skip }, async () => {
  const db = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await db.connect();
  try {
    await db.query(`INSERT INTO core.countries(code) VALUES ('CYP') ON CONFLICT DO NOTHING;
      INSERT INTO core.competitions(id,name,country_code,kind) VALUES (286,'Cyprus First','CYP','league');
      INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) VALUES (9286,286,2025,'2025-2026');
      INSERT INTO core.teams(id,name) SELECT 92860+g,'Cyprus '||g FROM generate_series(1,8) g;`);
    const n = 8, games = [];
    for (let leg = 0; leg < 2; leg += 1)
      for (let r = 0; r < n - 1; r += 1) {
        const order = [0, ...Array.from({ length: n - 1 }, (_, i) => 1 + ((i + r) % (n - 1)))];
        for (let i = 0; i < n / 2; i += 1) games.push([leg * (n - 1) + r, leg ? order[n - 1 - i] : order[i], leg ? order[i] : order[n - 1 - i]]);
      }
    for (const [h, a] of [[0, 1], [2, 3], [4, 5], [0, 2], [1, 4], [3, 5]]) games.push([15, h, a]);
    games.push([16, 6, 7]);
    // The lower number wins, at home and away.
    for (const [week, h, a] of games)
      await db.query(
        `INSERT INTO core.matches(competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date)
         VALUES (9286,2025,'opta','finished',$1,$2,$3,$4,date '2025-08-01'+$5::int)`,
        [92861 + h, 92861 + a, h < a ? 2 : 0, h < a ? 0 : 2, week * 2],
      );
    await db.query("SELECT ops.refresh_editions()");
  } finally {
    await db.end();
  }
  const { response, body } = await get("/api/standings?competition=l_v0000286&season=2025-2026");
  assert.equal(response.status, 200);
  assert.deepEqual([body.source, body.format, body.season, body.competition], ["Vega", "split", "2025-2026", "Cyprus First"]);
  assert.deepEqual(body.tables.map((t) => [t.stage, t.name, t.rows.length]), [["playoffs", "Championship Round", 6], ["playoffs", "Relegation Round", 2], ["regular", "", 8]]);
  assert.deepEqual(Object.keys(body.tables[0].rows[0]).sort(), ["difference", "draws", "goalsAgainst", "goalsFor", "id", "imageUrl", "losses", "name", "played", "points", "position", "uefaId", "wins"]);
  assert.deepEqual(body.tables[0].rows.map((r) => r.name), ["Cyprus 1", "Cyprus 2", "Cyprus 3", "Cyprus 4", "Cyprus 5", "Cyprus 6"]);
  assert.deepEqual(body.tables[1].rows.map((r) => [r.position, r.name]), [[7, "Cyprus 7"], [8, "Cyprus 8"]]);
  assert.equal((await get("/api/standings?competition=l_v0000286&season=2019-2020")).response.status, 404);
  assert.equal((await get("/api/standings?competition=l_v0000286")).body.season, "2025-2026");
});
