// Live forecasts for old and current match sheets, through the public read role.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { context, counting, skip } from "./context.mjs";

let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
});
after(() => owner?.end());

const missing = [null, null];
const goal = (side, minute, period) => [side, minute, period, "goal"];
const home = (minute, period) => goal(0, minute, period);
const away = (minute, period) => goal(1, minute, period);
const base = [home(15), away(44)];
const card = (minute, period) => [0, minute, period, "yellow_card"];

// A regular edition has no row in the public cup views. A match with no
// published pre-match forecast must still retain its two actual scores at 90.
async function play({ final, regular = missing, extra = missing, kicks = missing, events = [], shots = [] }) {
  const { rows: [m] } = await owner.query(
    `INSERT INTO core.matches(competition_season_id,season_id,status,source,match_date,
       home_team_id,away_team_id,home_score,away_score,home_score_90,away_score_90,
       home_score_et,away_score_et,home_penalty_score,away_penalty_score)
     SELECT competition_season_id,season_id,'finished','opta',match_date,home_team_id,away_team_id,
       $1,$2,$3,$4,$5,$6,$7,$8
     FROM core.matches WHERE id=api.internal_id('match','m_aaaaa1')
     RETURNING id,season_id,home_team_id,away_team_id`, [...final, ...regular, ...extra, ...kicks]);
  for (const [seq, [side, minute, period, kind]] of events.entries())
    await owner.query(`INSERT INTO core.match_events(season_id,match_id,team_id,seq,minute,period,event_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`, [m.season_id, m.id, side ? m.away_team_id : m.home_team_id, seq + 1, minute, period, kind]);
  for (const [i, [minute, period]] of shots.entries())
    await owner.query(`INSERT INTO core.shots(season_id,match_id,team_id,shot_no,minute,period,outcome)
       VALUES ($1,$2,$3,$4,$5,$6,'miss')`, [m.season_id, m.id, m.home_team_id, i + 1, minute, period]);
  return "m_v" + String(m.id).padStart(7, "0");
}

test("the read role sees the stored pair at 90 independently of the final score", { skip }, async () => {
  const id = await play({ final: [1, 2], regular: [0, 1], extra: [1, 2] });
  const [scores] = await context.reader.read("SELECT * FROM api.match_strengths WHERE match_key=api.internal_id('match',$1)", [id]);
  assert.deepEqual([scores.home_score_90, scores.away_score_90, scores.home_score_et, scores.away_score_et], [0, 1, 1, 2]);
});

const cases = [
  ["a direct shoot-out without event times", 90, { final: [0, 0], regular: [0, 0], kicks: [0, 3] }],
  ["a shoot-out goal and shots at 112 and 128 are not extra time", 90, {
    final: [0, 0], kicks: [2, 4], events: [home(112, "penalties")], shots: [[112, "penalties"], [128, "penalties"]],
  }],
  ["a second-half substitution at 108 does not prove extra time", 90, {
    final: [0, 0], events: [[0, 108, "second_half", "substitution"]], shots: [[112, "second_half"]],
  }],
  ["the return leg finishes 2–3 before direct kicks settle the tie", 90, {
    final: [2, 3], regular: [2, 3], kicks: [4, 5], events: [...base, home(60), away(73), away(117, "second_half")],
  }],
  ["the score at 90 settles an ambiguous goal and card in added time", 90, {
    final: [1, 1], regular: [1, 1], kicks: [5, 6], events: [home(20), away(97), card(107)],
  }],
  ["a partial pair at 90 still leaves the legacy 108th-minute winner", 120, {
    final: [2, 1], regular: [2, null], events: [...base, home(108)],
  }, [1, 1]],
  ["a goalless extra period can precede kicks after an uneven return leg", 120, {
    final: [2, 1], regular: [2, 1], extra: [2, 1], kicks: [3, 1], events: [...base, home(50)],
  }],
  ["the extra-time period on a shot proves play, unlike the kicks", 120, {
    final: [2, 1], kicks: [3, 1], events: [...base, home(50)], shots: [[100, "extra_time"], [125, "penalties"]],
  }],
  ["an extra-time card can be the only trace of a scoreless extension", 120, {
    final: [1, 1], events: [...base, card(101, "extra_time")],
  }],
  ["a late equaliser and a winner at the start of extra time stay on opposite sides of 90", 120, {
    final: [2, 1], regular: [1, 1], extra: [2, 1], events: [away(24, "first_half"), home(94, "second_half"), home(90, "extra_time")],
  }],
  ["the two regulation scores place an unmarked equaliser before a documented extra-time winner", 120, {
    final: [1, 2], regular: [1, 1], extra: [1, 2], events: [away(58), home(94), away(107, "extra_time")],
  }],
  ["the stored regulation pair puts the winner at the start of extra time even without a period", 120, {
    final: [2, 1], regular: [1, 1], events: [away(24, "first_half"), home(94, "second_half"), home(90)],
  }],
  ["a return leg with the score at 90 and only a shot to prove extra time", 120, {
    final: [2, 1], regular: [2, 1], kicks: [3, 1], events: [...base, home(50)],
    shots: [[99, "extra_time"], [122, "penalties"]],
  }],
  ["two unmarked goals on the same side separated by the score at 90", 120, {
    final: [1, 2], regular: [1, 1], events: [home(50), away(94), away(108)],
  }],
  ["the score at 90 alone does not extend a game if one side would lose a goal", 90, {
    final: [1, 0], regular: [0, 1], events: [home(30, "first_half")],
  }, [1, 0]],
  ["the score at 90 limits unmarked goals independently for each side", 120, {
    final: [2, 1], regular: [1, 1], events: [home(52), away(90), home(90)],
  }],
];

test("the banner keeps scoreless extra time without mistaking added minutes or kicks for it", { skip }, async (t) => {
  const ask = counting();
  for (const [name, evidence, wentOn] of [
    ["a card with a complete goal list", { events: [...base, card(101, "extra_time")] }, true],
    ["a card and no goals listed", { events: [card(101, "extra_time")] }, true],
    ["a shot and no goals listed", { shots: [[99, "extra_time"]] }, true],
    ["a stoppage-time card", { events: [card(102, "second_half")] }, false],
    ["a direct shoot-out", { shots: [[121, "penalties"]], kicks: [4, 3] }, false],
  ]) {
    await t.test(name, async () => {
      const id = await play({ final: [1, 1], regular: [1, 1], ...evidence });
      const answer = await ask("/api/matches/" + id + "/summary");
      assert.equal(answer.status, 200);
      assert.deepEqual([answer.body.data.match.extraTime, answer.body.data.match.penalties],
        [wentOn, evidence.kicks ?? null]);
    });
  }
});

test("a tied or incomplete kick count is not a finished decision on either route", { skip }, async () => {
  const ask = counting();
  for (const kicks of [[0, 0], [3, 3], [2, null]]) {
    const id = await play({ final: [1, 1], regular: [1, 1], events: base, kicks });
    const curve = await ask("/api/forecasts/live?match=" + id);
    const page = await ask("/api/matches/" + id + "/summary");
    assert.deepEqual([page.status, curve.status], [200, 200]);
    assert.deepEqual([page.body.data.match.penalties, curve.body.penalties], [null, undefined]);
  }
});

test("the public curve must reach both published scores, even when the final total alone fits", { skip }, async (t) => {
  const ask = counting();
  const cases = [
    ["an extra-time winner listed at kick-off", [1, 0], [0, 0], [home(0, "first_half")], false],
    ["one placeholder alongside a verified late goal", [1, 1], [0, 0], [home(0, "first_half"), away(110, "extra_time")], false],
    ["the right total credited to the wrong side at 90", [2, 1], [1, 1], [home(22), home(76), away(115, "extra_time")], false],
    ["a scored goal with no minute", [1, 0], [0, 0], [home(null, "extra_time")], false],
    ["a genuine first-minute goal followed by an equaliser and a winner", [2, 1], [1, 1], [
      home(0, "first_half"), away(93, "second_half"), home(110, "extra_time"),
    ], true],
    ["a goal at the restart of extra time", [1, 0], [0, 0], [home(90, "extra_time")], true],
  ];
  const ids = [];
  for (const [, final, regular, events] of cases)
    ids.push(await play({ final, regular, extra: final, events }));
  const group = await ask("/api/forecasts/live?matches=" + ids.join(","));
  assert.deepEqual([group.status, group.statements.length], [200, 2]);
  for (const [i, [name, final, regular, , supported]] of cases.entries()) {
    await t.test(name, async () => {
      const id = ids[i];
      const curve = await ask("/api/forecasts/live?match=" + id);
      assert.equal(curve.status, supported ? 200 : 404);
      assert.deepEqual(group.body.matches[id], supported ? curve.body : null);
      if (supported) {
        assert.deepEqual(curve.body.points[90].score, regular);
        assert.deepEqual(curve.body.points[120].score, final);
      }
      const summary = await ask("/api/matches/" + id + "/summary");
      assert.equal(summary.status, 200);
      const { home, away, regulation } = summary.body.data.match;
      assert.deepEqual([home.score, away.score, regulation], [...final, regular]);
    });
  }
});

test("single and grouped curves distinguish regulation, extra time and shoot-outs", { skip }, async (t) => {
  const ask = counting();
  const ids = [];
  for (const [, , record] of cases) ids.push(await play(record));
  const group = await ask("/api/forecasts/live?matches=" + ids.join(","));
  assert.deepEqual([group.status, group.statements.length], [200, 2]);
  for (const [i, [name, last, record, at90]] of cases.entries()) {
    await t.test(name, async () => {
      const result = await ask("/api/forecasts/live?match=" + ids[i]);
      assert.equal(result.status, 200);
      const curve = result.body;
      assert.deepEqual(group.body.matches[ids[i]], curve);
      assert.deepEqual([curve.points.length, curve.points.at(-1).minute, "extraTime" in curve],
        [last + 1, last, last === 120]);
      assert.deepEqual(curve.penalties, record.kicks ?? (last === 120 ? null : undefined));
      assert.deepEqual(curve.points[90].score, at90 ?? record.regular ?? record.final);
      assert.deepEqual(curve.points.at(-1).score, record.final);
      if (record.events?.some(([, minute, period]) => minute === 90 && period === "extra_time")) {
        assert.deepEqual(curve.points[91].score, record.final);
        assert.deepEqual(curve.events.map((e) => [e.minute, e.added]), [[24, 0], [90, 4], [91, 0]]);
      }
    });
  }
});
