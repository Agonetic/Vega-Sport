// FAILURE_MODES § 63.4, R12: the shot map's periods read the same in the shots family's spelling (FirstHalf…) and in
// the base's (first_half…), which a match without a summary version carries (backend/api/src/match-record.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import {
  shotGoal,
  shotPeriods,
  shotsOf,
  shotTrajectoryPath,
  shotTrajectorySvgD,
  shotTrajectoryTagKeys,
} from "../dashboard/frontend/src/services/match-shots.js";

const shots = (first, second, kicks) => [
  { id: "a", period: first },
  { id: "b", period: first },
  { id: "c", period: second },
  { id: "k1", period: kicks },
  { id: "k2", period: kicks },
];
const CHOICES = [["all", "Match"], ["FirstHalf", "1re mi-temps"], ["SecondHalf", "2e mi-temps"], ["Penalties", "Tirs au but"]];

for (const [label, spelling] of [
  ["the shots family", ["FirstHalf", "SecondHalf", "Penalties"]],
  ["the base", ["first_half", "second_half", "penalties"]],
]) {
  test(`R12 periods in ${label}'s spelling`, () => {
    const list = shots(...spelling);
    assert.deepEqual(shotPeriods(list), CHOICES);
    assert.deepEqual(shotsOf(list, "all").map((s) => s.id), ["a", "b", "c"]);
    assert.deepEqual(shotsOf(list, "FirstHalf").map((s) => s.id), ["a", "b"]);
    assert.deepEqual(shotsOf(list, "Penalties").map((s) => s.id), ["k1", "k2"]);
  });
}

test("R12 no period: no choice, every shot in « Match »", () => {
  const list = [{ id: "a" }, { id: "b", period: null }];
  assert.deepEqual(shotPeriods(list), []);
  assert.deepEqual(shotsOf(list, "all").map((s) => s.id), ["a", "b"]);
});

test("R20 the goal crossing in both spellings (§ 63.7)", () => {
  assert.deepEqual(shotGoal({ goalY: 33.1, goalZ: 0.4 }), { y: 33.1, z: 0.4 });
  assert.deepEqual(shotGoal({ goalCrossedY: 35, goalCrossedZ: 1.2 }), { y: 35, z: 1.2 });
  assert.equal(shotGoal({ goalY: null, goalCrossedZ: 1 }), null);
  assert.equal(shotGoal({}), null);
});

test("shotTrajectoryPath renders Magnus Bézier curves, waves, and straight fallbacks", () => {
  // swerve_left (Opta 120) from (80, 34) -> (105, 34): ball bulges right (y < 34) and curves left onto goal.
  const left = shotTrajectoryPath({ x: 80, y: 34, goalCrossedY: 34, curveLabel: "swerve_left" });
  assert.equal(left.kind, "curve");
  assert.equal(left.measured, true);
  assert.ok(left.swerveM > 0);
  assert.equal(left.control[0], 92.5);
  assert.ok(left.control[1] < 34, "swerve_left control point bulges right of chord (smaller y)");
  assert.match(shotTrajectorySvgD(left), /^M 80 34 Q 92\.5 [0-9.]+ 105 34$/);

  // swerve_right (Opta 121) is the exact mirror (bulges left, y > 34).
  const right = shotTrajectoryPath({ x: 80, y: 34, goalCrossedY: 34, curveLabel: "swerve_right" });
  assert.equal(right.kind, "curve");
  assert.ok(right.swerveM < 0);
  assert.ok(right.control[1] > 34);

  // Continuous video-measured swerveSignedM overrides schematic amplitude directly.
  const measured = shotTrajectoryPath({ x: 80, y: 34, goalCrossedY: 34, swerveSignedM: 1.4 });
  assert.equal(measured.kind, "curve");
  assert.equal(measured.control[1], 31.2); // 34 - 2 * 1.4

  // #534 acting_ltr SVG orientation:
  // - home (attacking left): (x, y) -> (105 - x, y): swerve_left bulges UP (attacker's right, y < 34)
  // - away (attacking right): (x, y) -> (x, 68 - y): swerve_left bulges DOWN (attacker's right, svg_y > 34)
  const flipHome = (x, y) => [105 - x, y];
  const leftHome = shotTrajectoryPath(
    { x: 80, y: 34, goalCrossedY: 34, swerveSignedM: 1.4 },
    { flip: flipHome },
  );
  assert.deepEqual(leftHome.start, [25, 34]);
  assert.deepEqual(leftHome.end, [0, 34]);
  assert.deepEqual(leftHome.control, [12.5, 31.2]);

  const flipAway = (x, y) => [x, 68 - y];
  const leftAway = shotTrajectoryPath(
    { x: 80, y: 34, goalCrossedY: 34, swerveSignedM: 1.4 },
    { flip: flipAway },
  );
  assert.deepEqual(leftAway.start, [80, 34]);
  assert.deepEqual(leftAway.end, [105, 34]);
  assert.deepEqual(leftAway.control, [92.5, 36.8]);

  // Knuckleball (Opta 122) emits cubic S-wave; straight emits line.
  const wave = shotTrajectoryPath({ x: 80, y: 34, goalCrossedY: 34, curveLabel: "swerve_moving" });
  assert.equal(wave.kind, "wave");
  assert.match(shotTrajectorySvgD(wave), /^M 80 34 C /);

  const flat = shotTrajectoryPath({ x: 80, y: 34, goalCrossedY: 34, curveLabel: "straight" });
  assert.equal(flat.kind, "line");
  assert.equal(shotTrajectorySvgD(flat), "M 80 34 L 105 34");
});

test("shotTrajectoryTagKeys handles camelCase and snake_case payloads", () => {
  assert.deepEqual(
    shotTrajectoryTagKeys({ curveLabel: "swerve_left", verticalLabel: "lob", isDeflected: true }),
    ["home.shotCurveLeft", "home.shotLob", "home.shotDeflected"],
  );
  assert.deepEqual(
    shotTrajectoryTagKeys({ curve_label: "swerve_right", is_deflected: false }),
    ["home.shotCurveRight"],
  );
  assert.deepEqual(shotTrajectoryTagKeys({ curveLabel: "straight" }), []);
});
