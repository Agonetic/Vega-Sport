// A read where the half decides, not the minute alone (backend/vega/panna/FAILURE_MODES.md, PN-135 and PN-139): the
// length of a match decided on penalties. Rows written after the seed.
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
});
after(() => owner?.end());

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
