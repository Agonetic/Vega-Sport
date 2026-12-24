// Plan failure modes: pressure is measured in the wrong direction, one game
// drives a tactical claim, peers are cherry-picked, totals are called rates,
// or unavailable and substituted players still appear as the main threat.
import test from "node:test";
import assert from "node:assert/strict";
import { gamePlan, oppositionThreats, qualityRange } from "../dashboard/frontend/src/server/opposition-plan.js";
import { firstThreat, liveAdjustment, planShown } from "../dashboard/frontend/src/services/match-plan.js";

function profile(id, n, stats) {
  return {
    id,
    forms: Array.from({ length: n }, (_, i) => ({
      side: "home",
      match: {
        id: id + i,
        home: { id },
        away: { id: "c" + i },
        stats: Object.entries(stats(i)).map(([key, [home, away]]) => ({ key, home, away })),
      },
    })),
  };
}
const history = (i) => ({
  own_half_passes: [200, 150],
  "matchstats.headers.tackles": [8, 8],
  interceptions: [4, 4],
  fouls: [3, 8],
  accurate_passes: [400, 200],
  long_balls_accurate: [20, 20],
  shots_inside_box: [9, 6],
  expected_goals_set_play: [0.3, 0.1],
});
const home = profile("a", 10, history);
const away = profile("b", 10, (i) => ({
  ...history(i),
  own_half_passes: [i < 5 ? 210 : 330, 90],
  long_balls_accurate: [i < 5 ? 80 : 40, 20],
  shots_inside_box: [10, i === 9 ? 0 : 14],
}));
test("pressing compares their PPDA proxy to what we face, box chances to what we create", () => {
  const { attack, defence } = gamePlan({ home, away });
  const press = attack.find((r) => r.key === "press");
  assert.equal(press.subject.median, 6);
  assert.equal(press.baseline.median, 10);
  assert.equal(press.delta, -1);
  assert.equal(press.strength, "strong");
  assert.equal(press.higher, false);
  const box = attack.find((r) => r.key === "box");
  assert.equal(box.subject.median, 14);
  assert.equal(box.baseline.median, 9);
  assert.equal(box.hits, 9);
  assert.equal(box.delta, 0.8);
  assert.equal(defence.find((r) => r.key === "box").baseline.median, 6);
  assert.equal(gamePlan({ home, away }, { side: "away" }).attack.find((r) => r.key === "press").delta, -1);
});
test("matched pressure uses separate comparable and other games, falls back when either is sparse", () => {
  const get = (limit) => gamePlan({ home, away }, { limit }).defence.find((r) => r.key === "long");
  const direct = get(10);
  assert.equal(direct.pressure, 10);
  assert.equal(direct.subject.median, 20);
  assert.equal(direct.baseline.median, 10);
  assert.equal(direct.subject.count, 5);
  assert.equal(direct.strength, "moderate");
  const short = get(5);
  assert.equal(short.pressure, null);
  assert.equal(short.baseline.median, 10);
});
test("no advice from flagged games, tiny samples, missing denominators or ties", () => {
  const invalid = profile("b", 10, (i) => ({
    ...history(i),
    long_balls_accurate: [null, 0],
    accurate_passes: [0, 0],
  }));
  for (const form of invalid.forms.slice(0, 8)) form.match.coverage = { teamStatsReliable: false };
  assert.deepEqual(gamePlan({ home, away: invalid }), { attack: [], defence: [] });
  assert.equal(
    gamePlan({ home, away }).attack.some((r) => r.key === "long"),
    false,
  );
  const flat = profile("b", 10, () => ({ shots_inside_box: [6, 9] }));
  assert.deepEqual(gamePlan({ home, away: flat }), { attack: [], defence: [] });
});
test("current totals stay on the proper side of each plan without entering the sample", () => {
  const live = { stats: [{ key: "shots_inside_box", home: 3, away: 11 }] };
  const { attack, defence } = planShown({ plan: gamePlan({ home, away }) }, { home, away }, { side: "home", live });
  // Each figure finds its match and its opponent again, from the right club's list.
  const box = attack.find((r) => r.key === "box");
  assert.deepEqual(box.subject.series.map((p) => p.match.id), away.forms.map((f) => f.match.id).reverse());
  assert.equal(box.baseline.series[0].match.id, "a9");
  assert.equal(box.baseline.series[0].opponent.id, "c9");
  assert.equal(attack.find((r) => r.key === "box").current, 3);
  assert.equal(defence.find((r) => r.key === "box").current, 11);
  assert.equal(defence.find((r) => r.key === "box").subject.count, 10);
});
test("player selection respects the window, team, minutes, absences and on-field changes", () => {
  const appearances = ["p", "q", "r"].flatMap((playerId, i) =>
    away.forms.map(({ match }, j) => ({
      playerId,
      matchId: match.id,
      teamId: "b",
      name: playerId,
      minutes: 90,
      xg: 0.6 - i / 10,
      xa: 0.2,
      goals: 1,
    })),
  );
  const input = { club: away, appearances, limit: 5 };
  const shown = ({ live, eligible, ...more } = {}) =>
    firstThreat(oppositionThreats({ ...input, ...more }), { ...input, live, eligible });
  const threat = shown();
  assert.equal(threat.id, "p");
  assert.equal(threat.minutes, 450);
  assert.equal(threat.goals, 5);
  assert.equal(threat.xg, 3);
  assert.equal(shown({ eligible: new Set(["q", "r"]) }).id, "q");
  const live = {
    lineup: { confirmed: true, starters: [{ player_id: "p" }, { player_id: "q" }] },
    events: [
      { type: "substitution", teamId: "b", player: "r", relatedPlayer: "p" },
      { type: "red_card", teamId: "b", player: "q" },
      { type: "red_card", teamId: "b", player: "r", cancelled: true },
    ],
  };
  assert.equal(shown({ live }).id, "r");
  assert.equal(shown({ live: {} }), null);
  assert.equal(shown({ limit: 1 }), null);
});
// A live response needs paired xG and attempts, enough shots, and a rate
// outside BOTH historical interquartile ranges for this direction.
test("shot selection adjusts only when the live rate clears both typical ranges", () => {
  const clubs = {
    home: profile("a", 10, (i) => ({ expected_goals: [i < 5 ? 1 : 1.2, 1], total_shots: [10, 10] })),
    away: profile("b", 10, () => ({ expected_goals: [1, 1.5], total_shots: [10, 10] })),
  };
  const adjust = (xg, shots, side = "home") =>
    liveAdjustment(qualityRange(clubs, { side }), {
      side,
      live: {
        stats: [
          { key: "expected_goals", home: xg, away: 0.1 },
          { key: "totalShots", home: shots, away: 5 },
        ],
      },
    });
  assert.equal(adjust(1, 3), null);
  assert.equal(adjust(0.7, 5), null);
  assert.equal(adjust(null, 5), null);
  assert.equal(adjust(1, 5).current, 0.2);
  assert.equal(adjust(1, 5).higher, true);
  assert.equal(adjust(1, 5, "away").higher, false);
  assert.equal(gamePlan(clubs).attack.find((r) => r.key === "quality").subject.median, 0.15);
});
// Territory must use BOTH teams' passes in the opposing half from the same
// game. Completed crosses are a direct comparison with crosses we concede.
test("territory and wide service compare the opponent's output with our usual opposition", () => {
  const local = (i) => ({ opposition_half_passes: [120, 80], accurate_crosses: [6, 2] });
  const a = profile("a", 10, local);
  const b = profile("b", 10, (i) => ({
    opposition_half_passes: i === 1 ? [100, null] : i === 0 ? [0, 0] : [140, 60],
    accurate_crosses: [8, 3],
  }));
  const { attack, defence } = gamePlan({ home: a, away: b });
  const tilt = attack.find((r) => r.key === "territory");
  assert.equal(tilt.subject.count, 8);
  assert.equal(tilt.subject.median, 70);
  assert.equal(tilt.baseline.median, 40);
  const width = defence.find((r) => r.key === "cross");
  assert.equal(width.subject.median, 8);
  assert.equal(width.baseline.median, 2);
  assert.equal(width.higher, true);
});
