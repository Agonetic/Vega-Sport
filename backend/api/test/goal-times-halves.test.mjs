// Reads where the half decides, not the minute alone (backend/vega/panna/FAILURE_MODES.md, PN-135 and PN-139): a club's
// goals per quarter-hour (`goalTimes`) and the length of a match decided on penalties. Rows written after the seed.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { get, skip } from "./context.mjs";

const SHOOT = "(SELECT entity_id FROM core.provider_ids WHERE entity_type='match' AND provider_key='m_shoot1')";
let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  const goals = [["first_half", 48], ["second_half", 45], ["second_half", 48], [null, 46], [null, 50], ["extra_time", 118], ["penalties", 120], ["penalties", 120]];
  for (const [n, [period, minute]] of goals.entries())
    await owner.query(
      `INSERT INTO core.shots(season_id, match_id, team_id, shot_no, provider_shot_key, period, minute, player_id, xg, outcome, is_own_goal)
       VALUES (2025, 1, 1, $1, $2, $3, $4, 101, 0.1, 'goal', false)`,
      [20 + n, `g${n}`, period, minute],
    );
});
after(() => owner?.end());

test("a first-half 48' counts before the break, a second-half 45' after it, a kick nowhere", { skip }, async () => {
  const { body } = await get("/api/read/clubs?season=2025/2026&leagues=all&analysis=1&sort=points&direction=desc");
  const club = body.data.clubs.find((c) => c.id === "t_aaaaa1");
  // The seed's goals at 11' and 21'; then 48' (1st) and 46' (unknown); 45' and 48' (2nd) and 50' (unknown); 118'.
  assert.deepEqual(club.goalTimes.for, [1, 1, 2, 3, 0, 1]);
  assert.equal(club.goalTimes.observed, 8);
});

test("a shoot-out alone is no extra time; an event at 106' or later is", { skip }, async () => {
  const live = async () => (await get("/api/forecasts/live?match=m_shoot1")).body;
  const event = (minute) => owner.query(
    `INSERT INTO core.match_events(season_id, match_id, team_id, seq, event_type, minute)
     SELECT season_id, id, home_team_id, 90, 'yellow_card', $1 FROM core.matches WHERE id=${SHOOT}
     ON CONFLICT (season_id, match_id, seq) DO UPDATE SET minute=excluded.minute`, [minute]);
  await owner.query("UPDATE core.matches SET home_score_et=NULL, away_score_et=NULL WHERE id=" + SHOOT);
  await event(88);
  const straight = await live();
  assert.deepEqual([straight.points.length, "extraTime" in straight, straight.penalties], [91, false, [4, 3]]);
  assert.deepEqual([straight.points.at(-1).home, straight.points.at(-1).draw, straight.points.at(-1).away], [0, 1, 0]);
  await event(107);
  const extra = await live();
  assert.deepEqual([extra.points.length, extra.extraTime, extra.penalties], [121, true, [4, 3]]);
});
