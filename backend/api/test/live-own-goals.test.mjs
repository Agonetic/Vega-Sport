// An own goal left with its scorer's team no longer takes the match's timeline away (WORKLOG.md, 16 December 2026).
// A goal event's team is the side credited (132_match_scoring.sql). The events of a second source came with the team
// of the player who scored the own goal and no flag: each side's goals were no longer the score and
// /api/forecasts/live answered 404 for the match — 98 of the 972 matches played from August to 14 December 2026 in
// seven first divisions, every one with as many goal events as goals and an own-goal shot naming the goal to credit.
//   G1  such a match is drawn: the goal its own-goal shot names is credited to the other side, the last point is the
//       result, and the events answered keep their four keys;
//   G2  no shot names an own goal: 404 as before; G3 the goals named do not give the score: 404 as before;
//   G4  a match whose goals give its score asks nothing more; G5 neither does one whose goal events are not as many
//       as its goals (events missing or doubled: another fault);
//   G6  a match in play with such a goal is drawn too, and stays without points when nothing names the own goal;
//   G7  the statement binds the season, meets the shots through a lateral with a limit and names only relations the
//       route declares;
//   G8  on PostgreSQL: the statement names the goal left with its scorer's team, flagged or not, and neither the
//       team-mate's goal of the next minute nor a goal already credited; it reads one season's partitions and writes
//       no temporary block; the route answers the three matches alike;
//   G9  /api/matches/{id}/events gives a credited own goal with its scorer's team, flagged: the match page turns it
//       over itself, and once more would undo it (backend/vega/panna/FAILURE_MODES.md, PN-148).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHandler } from "../src/handler.mjs";
import { relationsOf } from "../src/data-versions.mjs";
import { creditOwnGoals, OWN_GOAL_SQL, RANKING_SPECS } from "../src/routes/rankings.mjs";
import { context, counting, skip } from "./context.mjs";

const MODEL = {
  has_forecast: true, home_base: 0.26, home_slope: 0.93, away_base: 0.32, away_slope: 0.91, rho: -0.03,
  has_model: true, version: "inplay-v3", fitted_at: new Date("2026-12-15T01:14:03Z"), matches: 95900,
  q1: 0.13, q2: 0.14, q3: 0.18, q4: 0.16, q5: 0.16, q6: 0.16, after_90: 0.07, down: 0.6, up: 1.7, ahead: 0.85, behind: 1.15,
  has_lineups: null, home_form: null, away_form: null, clock_minute: null,
};
const goal = (seq, minute, side, period = minute > 45 ? "second_half" : "first_half") => ({ seq, kind: "goal", minute, added: 0, side, period });
// Manchester City 3-3 Chelsea, 12 December 2026, as the base holds it: the sixth goal is a Chelsea player's own goal,
// left with Chelsea. The events give 2-4.
const CITY_CHELSEA = {
  match_key: 4242, season_id: 2026, status: "finished", neutral: false, home_score: 3, away_score: 3, home_elo: 1890, away_elo: 1820,
  home_score_et: null, away_score_et: null, home_penalty_score: null, away_penalty_score: null, ...MODEL,
  events: [goal(3, 19, "away"), goal(7, 51, "home"), goal(9, 61, "home"), goal(12, 74, "away"), goal(13, 77, "away"), goal(15, 83, "away")],
};

/** The route asked for a match the base holds as `row`, its own-goal statement answering `own` (the goals' seq). */
async function live(row, own = []) {
  const statements = [];
  const read = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes("FROM api.match_strengths")) return [row];
    if (sql === OWN_GOAL_SQL) return own.map((seq) => ({ seq }));
    return [{ v: "1" }];
  };
  const response = await createHandler({ read })(new Request("https://api.test/api/forecasts/live?match=m_0chCVz"));
  return { status: response.status, body: await response.json(), asked: statements.filter((s) => s.sql === OWN_GOAL_SQL) };
}

test("G1: the goal an own-goal shot names is credited to the other side and the match has its timeline", async () => {
  const { status, body, asked } = await live(CITY_CHELSEA, [15]);
  assert.equal(status, 200);
  assert.deepEqual(asked.map((s) => s.values), [[2026, 4242]], "one statement, bound to the match's season and key");
  assert.deepEqual(body.events.map((e) => [e.minute, e.side]), [[19, "away"], [51, "home"], [61, "home"], [74, "away"], [77, "away"], [83, "home"]]);
  assert.deepEqual(body.events.map((e) => Object.keys(e)), Array(6).fill(["minute", "added", "kind", "side"]), "the events answered as before");
  assert.equal(body.points.length, 91);
  assert.deepEqual([body.points[82].score, body.points[83].score, body.points[90].score], [[2, 3], [3, 3], [3, 3]]);
  const end = body.points[90];
  assert.deepEqual([end.home, end.draw, end.away], [0, 1, 0], "the last point is the result");
  // Chelsea led 3-2 until the 83rd: before the own goal the visitors are ahead, not the hosts.
  assert.ok(body.points[80].away > body.points[80].home, "the visitors ahead at the 80th");
});

test("G2: no shot names an own goal: no timeline, as before", async () => {
  const { status, asked } = await live(CITY_CHELSEA, []);
  assert.deepEqual([status, asked.length], [404, 1]);
});

test("G3: the goals named do not give the score: nothing is credited", async () => {
  // A home goal named: 1-5. Two away goals named: 4-2. Neither is 3-3.
  assert.equal((await live(CITY_CHELSEA, [7])).status, 404);
  assert.equal((await live(CITY_CHELSEA, [13, 15])).status, 404);
  assert.equal(creditOwnGoals([goal(1, 10, "home")], [1], 1, 0), null);
  // Two own goals, one each way, give the score only together.
  const two = [goal(1, 10, "home"), goal(2, 20, "away"), goal(3, 30, "home")];
  assert.deepEqual(creditOwnGoals(two, [1, 2], 2, 1).map((e) => e.side), ["away", "home", "home"]);
  assert.equal(creditOwnGoals(two, [], 2, 1), null);
  // A dismissal that shares a goal's place in the list is not a goal: it keeps its side.
  const red = { seq: 2, kind: "red", minute: 20, added: 0, side: "away" };
  assert.deepEqual(creditOwnGoals([goal(1, 10, "away"), red], [1, 2], 1, 0).map((e) => e.side), ["home", "away"]);
});

test("G4: a match whose goals give its score asks nothing more", async () => {
  const events = CITY_CHELSEA.events.map((e) => (e.seq === 15 ? { ...e, side: "home" } : e));
  const { status, body, asked } = await live({ ...CITY_CHELSEA, events }, [3]);
  assert.deepEqual([status, asked.length], [200, 0]);
  assert.deepEqual(body.events.map((e) => e.side), ["away", "home", "home", "away", "away", "home"]);
});

test("G5: goal events that are not as many as the goals are another fault: nothing more asked, no timeline", async () => {
  const missing = await live({ ...CITY_CHELSEA, events: CITY_CHELSEA.events.slice(0, 5) }, [13]);
  assert.deepEqual([missing.status, missing.asked.length], [404, 0]);
  const doubled = await live({ ...CITY_CHELSEA, events: [...CITY_CHELSEA.events, goal(16, 84, "away")] }, [15]);
  assert.deepEqual([doubled.status, doubled.asked.length], [404, 0]);
  // A match not started has no score: nothing asked.
  const coming = await live({ ...CITY_CHELSEA, status: "not_started", home_score: null, away_score: null, events: [] });
  assert.deepEqual([coming.status, coming.asked.length, coming.body.points.length], [200, 0, 1]);
});

test("G6: a match in play with an own goal left with its scorer's team is drawn; without a shot naming it, it waits", async () => {
  const playing = { ...CITY_CHELSEA, status: "in_play", home_score: 1, away_score: 0, clock_minute: 30, events: [goal(4, 22, "away")] };
  const named = await live(playing, [4]);
  assert.deepEqual([named.status, named.body.events.map((e) => e.side), named.body.points.length], [200, ["home"], 31]);
  assert.deepEqual(named.body.points[30].score, [1, 0]);
  const waiting = await live(playing, []);
  assert.deepEqual([waiting.status, waiting.body.points, waiting.body.events.map((e) => e.side)], [200, [], ["away"]]);
});

test("G7: the statement is bound to a season, meets the shots through a lateral with a limit, and the route declares it", () => {
  assert.match(OWN_GOAL_SQL, /x\.season_id=\$1::smallint AND x\.match_id=\$2::integer/);
  assert.match(OWN_GOAL_SQL, /e\.season_id=\$1::smallint AND e\.match_id=\$2::integer/);
  assert.match(OWN_GOAL_SQL, /JOIN LATERAL \(SELECT 1 FROM api\.match_shots x[\s\S]+LIMIT 1\) o ON true/);
  assert.doesNotMatch(OWN_GOAL_SQL, /EXISTS|\b(core|agg|ops)\./i);
  assert.match(OWN_GOAL_SQL, /x\.is_own_goal\s+AND x\.team_public_id=e\.team_id AND x\.player_public_id=e\.player_id/);
  const { reads } = RANKING_SPECS["/api/forecasts/live"];
  assert.deepEqual(relationsOf(OWN_GOAL_SQL).sort(), ["api.match_event_rows", "api.match_shots"]);
  assert.deepEqual(relationsOf(OWN_GOAL_SQL).filter((relation) => !reads.includes(relation)), []);
});

// ------------------------------------------------------------------------------------------------- on PostgreSQL
// Three matches of the seed's clubs 1 and 2 in its 2023 cup edition, each 2-2 with an own goal of club 2's player 103
// at the 55th and a goal of his team-mate 104 a minute later. m_owngl1 as a second source leaves it: the goal with
// club 2, no flag. m_owngl2 as the first source gives it: the goal with club 1, flagged. m_owngl3: flagged, and left
// with club 2 all the same. Each has the own-goal shot, which carries its scorer's club.
let owner;
const made = {};
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  const x = (sql, values = []) => owner.query(sql, values);
  const { rows: [{ id: edition }] } = await x("SELECT id FROM core.competition_seasons WHERE cup_key='openligadb:extra-time-test:2023/2024'");
  for (const [key, ownGoalTeam, flag] of [["m_owngl1", 2, false], ["m_owngl2", 1, true], ["m_owngl3", 2, true]]) {
    const { rows: [{ id }] } = await x(
      `INSERT INTO core.matches(competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
       VALUES ($1,2023,'pitchapi','finished',1,2,2,2,'2023-07-21','2023-07-21T19:00:00Z') RETURNING id`, [edition]);
    made[key] = id;
    await x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('match','pitchapi',$1,$2)", [key, id]);
    await x(
      `INSERT INTO core.match_events(season_id,match_id,team_id,seq,event_type,minute,period,player_id,is_own_goal) VALUES
         (2023,$1,1,1,'goal',10,'first_half',101,false), (2023,$1,$2,2,'goal',55,'second_half',103,$3),
         (2023,$1,2,3,'goal',56,'second_half',104,false), (2023,$1,2,4,'goal',70,'second_half',104,false),
         (2023,$1,2,5,'red_card',80,'second_half',103,NULL)`, [id, ownGoalTeam, flag]);
    await x(
      `INSERT INTO core.shots(season_id,match_id,team_id,shot_no,provider_shot_key,period,minute,player_id,xg,outcome,is_own_goal) VALUES
         (2023,$1,1,1,$2,'first_half',10,101,0.3,'goal',false), (2023,$1,2,2,$3,'second_half',55,103,NULL,'goal',true),
         (2023,$1,2,3,$4,'second_half',56,104,0.2,'goal',false), (2023,$1,2,4,$5,'second_half',70,104,0.2,'goal',false),
         (2023,$1,2,5,$6,'second_half',56,103,0.1,'miss',false)`,
      [id, `${key}-1`, `${key}-2`, `${key}-3`, `${key}-4`, `${key}-5`]);
  }
});
after(() => owner?.end());

const planNodes = (plan) => [plan, ...(plan.Plans || []).flatMap(planNodes)];

test("G8: on PostgreSQL, the statement names the goal left with its scorer's team only, in one season's partitions", { skip }, async () => {
  const named = async (key) => (await context.reader.read(OWN_GOAL_SQL, [2023, made[key]])).map((r) => r.seq);
  assert.deepEqual(await named("m_owngl1"), [2], "the goal left with its scorer's club, not his team-mate's of the next minute");
  assert.deepEqual(await named("m_owngl2"), [], "a goal already credited is not named");
  assert.deepEqual(await named("m_owngl3"), [2], "flagged and left with its scorer's club all the same");
  // The same match asked in another season, or another match: nothing.
  assert.deepEqual((await context.reader.read(OWN_GOAL_SQL, [2025, made.m_owngl1])).length, 0);

  const ask = counting();
  const second = await ask("/api/forecasts/live?match=m_owngl1");
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.events.map((e) => [e.minute, e.kind, e.side]),
    [[10, "goal", "home"], [55, "goal", "home"], [56, "goal", "away"], [70, "goal", "away"], [80, "red", "away"]]);
  assert.deepEqual([54, 55, 56, 90].map((minute) => second.body.points[minute].score), [[1, 0], [2, 0], [2, 1], [2, 2]]);
  assert.equal(second.statements.filter((sql) => sql === OWN_GOAL_SQL).length, 1);
  const first = await ask("/api/forecasts/live?match=m_owngl2");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.events.map((e) => e.side), ["home", "home", "away", "away", "away"]);
  assert.equal(first.statements.filter((sql) => sql === OWN_GOAL_SQL).length, 0, "a match whose goals give its score asks nothing more");
  const third = await ask("/api/forecasts/live?match=m_owngl3");
  assert.equal(third.status, 200);
  for (const other of [first, third])
    assert.deepEqual(other.body.points, second.body.points, "the three matches are drawn alike");
  // Without its own-goal shot the second source's match has no timeline, as before.
  await owner.query("UPDATE core.shots SET is_own_goal=false WHERE season_id=2023 AND match_id=$1 AND shot_no=2", [made.m_owngl1]);
  assert.equal((await ask("/api/forecasts/live?match=m_owngl1")).status, 404);
  await owner.query("UPDATE core.shots SET is_own_goal=true WHERE season_id=2023 AND match_id=$1 AND shot_no=2", [made.m_owngl1]);

  const [{ "QUERY PLAN": [{ Plan }] }] = await context.reader.read(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${OWN_GOAL_SQL}`, [2023, made.m_owngl1]);
  const nodes = planNodes(Plan);
  const scanned = nodes.filter((n) => n["Actual Loops"] > 0 && /^(shots|match_events)/.test(n["Relation Name"] || "")).map((n) => n["Relation Name"]);
  for (const table of ["shots", "match_events"])
    assert.equal(new Set(scanned.filter((name) => name.startsWith(table))).size, 1, `${table}: one partition scanned (${scanned})`);
  assert.equal(nodes.reduce((sum, n) => sum + (n["Temp Written Blocks"] || 0), 0), 0, "no temporary block written");
});

test("G9: the match's events give an own goal with its scorer's team, flagged, however the base credits it", { skip }, async () => {
  const ask = counting();
  for (const [key, flag] of [["m_owngl2", true], ["m_owngl1", false]]) {
    await owner.query("INSERT INTO core.match_coverage(season_id,match_id,events) VALUES (2023,$1,'ok') ON CONFLICT (season_id,match_id) DO UPDATE SET events='ok'", [made[key]]);
    const { status, body } = await ask(`/api/matches/${key}/events`);
    assert.equal(status, 200, key);
    const { rows: teams } = await owner.query("SELECT entity_id, api.public_id('team', entity_id) AS id FROM (VALUES (1),(2)) t(entity_id)");
    const club = new Map(teams.map((t) => [t.id, t.entity_id]));
    assert.deepEqual(body.data.events.map((e) => [e.minute, e.event_type, club.get(e.team_id), e.is_own_goal ?? null]),
      [[10, "goal", 1, false], [55, "goal", 2, flag], [56, "goal", 2, false], [70, "goal", 2, false], [80, "redcard", 2, null]], key);
  }
});
