// The goals of a club's matches without a shot (docs/calculs/09-audit-2026-11/FAILURE_MODES.md, section 94).
// Written before the change to match-record.mjs and actors.mjs.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { get, skip } from "./context.mjs";

const club = "/api/read/club?season=2025/2026&leagues=all&team=t_aaaaa1";
const matchOf = (body, id) => body.data.matches.find((m) => m.id === id);
let owner, saved;

before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  // m_aaaaa3 has no shot. Its goals, in the order of the match: the club's in added time, an own goal credited to the
  // club, and a shoot-out kick filed as a goal.
  saved = (await owner.query("SELECT id, home_team_id, away_team_id FROM core.matches WHERE id = 3")).rows[0];
  await owner.query("DELETE FROM core.shots WHERE season_id = 2025 AND match_id = 3");
  await owner.query("DELETE FROM core.match_events WHERE season_id = 2025 AND match_id = 3 AND event_type = 'goal'");
  await owner.query(
    `INSERT INTO core.match_events(season_id, match_id, team_id, seq, event_type, minute, minute_added, period, is_own_goal) VALUES
       (2025, 3, 1, 901, 'goal', 48, NULL, 'first_half', false),
       (2025, 3, 1, 902, 'goal', 60, 2, 'second_half', true),
       (2025, 3, 1, 903, 'goal', 120, NULL, 'penalties', false)`,
  );
});
after(async () => owner?.end());

test("94a 94d 94h a match without a shot carries its goals, each with the side credited", { skip }, async () => {
  assert.ok([saved.home_team_id, saved.away_team_id].includes(1), "the club plays the match");
  const { body } = await get(`${club}&include=appearances,shots`);
  const match = matchOf(body, "m_aaaaa3");
  assert.deepEqual(match.shots, []);
  assert.deepEqual(match.goals, [
    { minute: 48, minuteAdded: null, period: "first_half", teamId: "t_aaaaa1" },
    { minute: 60, minuteAdded: 2, period: "second_half", teamId: "t_aaaaa1" },
  ]);
});

test("94e 94l a match with shots carries none", { skip }, async () => {
  const match = matchOf((await get(`${club}&include=shots`)).body, "m_aaaaa1");
  assert.ok(match.shots.length > 0);
  assert.equal("goals" in match, false);
});

test("94l no other read carries them", { skip }, async () => {
  const scope = "season=2025/2026&leagues=all";
  for (const path of [
    club, `${club}&include=appearances`, `${club}&detail=summary`, `${club}&detail=preview`,
    `/api/read/player?${scope}&player=p_aaaab1&include=shots`,
    "/api/read/league?season=2025/2026&league=l_3FJFUl&detail=summary",
  ]) {
    const { response, body } = await get(path);
    assert.equal(response.status, 200, path);
    assert.ok(body.data.matches.every((m) => !("goals" in m)), path);
  }
});

test("94i a match without a shot nor a goal event carries none", { skip }, async () => {
  await owner.query("BEGIN");
  await owner.query("DELETE FROM core.match_events WHERE season_id = 2025 AND match_id = 3 AND event_type = 'goal'");
  await owner.query("COMMIT");
  const match = matchOf((await get(`${club}&include=shots`)).body, "m_aaaaa3");
  assert.equal("goals" in match, false);
});
