// A player's busiest metric isn't necessarily a strength. Never label an
// average or under-sampled result as a weakness. Missing shots, conflicting
// scopes or an incomplete feed must not turn into evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { buildCohorts } from "../dashboard/frontend/src/services/scouting.js";
import {
  duelProfile,
  alignedGames,
} from "../dashboard/frontend/src/services/duel-profile.js";

function player(id, values = {}, group = "O") {
  return {
    id,
    role: { group },
    minutes: 900,
    matches: 10,
    stats: Object.fromEntries(
      Object.entries({
        shots: 25,
        shotsOnTarget: 10,
        touchesBox: 40,
        xg: 3,
        npxg: 2.5,
        xa: 2,
        touches: 400,
        dribbles: 12,
        chancesCreated: 15,
        ...values,
      }).map(([k, sum]) => [k, { sum, minutes: 900, count: 10 }]),
    ),
    ratios: {},
  };
}
const peers = Array.from({ length: 40 }, (_, i) => player(String(i)));
const report = (p, min = 270) =>
  duelProfile(p, buildCohorts([...peers, p], min));

test("finishing profile distinguishes chance volume, shot accuracy and behaviour per touch", () => {
  const p = player("a", {
    shots: 50,
    shotsOnTarget: 10,
    xg: 9,
    npxg: 8,
    touchesBox: 75,
  });
  const r = report(p);
  assert.equal(r.style.id, "finishing");
  assert.deepEqual(r.style.values, [12.5, 3.75]);
  assert.equal(r.strong.key, "npxg");
  assert.equal(r.watch.key, "shotRate");
  assert.equal(r.watch.value, 20);
  assert.equal(r.watch.median, 40);
});
test("small and incomplete shooting samples cannot support a shot-rate comparison", () => {
  const p = player("b", { shots: 9, shotsOnTarget: 0 });
  assert.equal(report(p).watch, null);
  p.stats.shots.sum = 15;
  p.stats.shotsOnTarget.count = 8;
  assert.equal(report(p).watch, null);
});
test("neutral players, thin groups, high thresholds and keepers have no invented findings", () => {
  const playerA = player("a");
  for (const r of [
    report(playerA),
    report(playerA, 901),
    report(player("g", { goals: 20 }, "G")),
    duelProfile(playerA, buildCohorts([playerA], 270)),
  ]) {
    assert.equal(r.strong, null);
    assert.equal(r.watch, null);
    assert.equal(r.style, null);
  }
});
test("a lower-is-better metric is oriented once; tied zero medians cannot create fake weaknesses", () => {
  const p = player("a", { dispossessed: 30 });
  const r = duelProfile(
    p,
    buildCohorts(
      [p, ...peers.map((q) => player(q.id, { dispossessed: 5 }))],
      270,
    ),
  );
  assert.equal(r.watch.key, "dispossessed");
  assert.ok(r.watch.percentile < 10);
  assert.equal(r.strong, null);
});
test("game logs must belong to this player and agree with the scoped appearance total", () => {
  const profile = player("a");
  const rows = Array.from({ length: 10 }, (_, i) => ({
    playerId: "a",
    matchId: "m_" + i,
    minutes: 90,
  }));
  assert.deepEqual(alignedGames(profile, rows), rows);
  assert.equal(alignedGames(profile, [...rows.slice(1), rows[2]]).length, 0);
  assert.equal(alignedGames(profile, rows.slice(1)).length, 0);
  assert.equal(
    alignedGames(
      profile,
      rows.map((r) => ({ ...r, minutes: 85 })),
    ).length,
    0,
  );
  assert.equal(
    alignedGames(
      profile,
      rows.map((r) => ({ ...r, playerId: "b" })),
    ).length,
    0,
  );
});

// A full cohort can still have no measurements for one particular player.
test("unobserved traits are distinguishable from measured, average results", () => {
  const unknown = { ...player("missing"), stats: {} };
  assert.equal(report(unknown).measured, false);
  assert.equal(report(player("middle")).measured, true);
});
