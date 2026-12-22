/* The shot map's periods (FAILURE_MODES § 63, § 63.4). The shots family spells them FirstHalf, SecondHalf, ExtraTime,
 * Penalties; the season's record of a match (backend/api/src/match-record.mjs) carries the base's first_half,
 * second_half, extra_time, penalties. Both read the same here. */

/** The periods a shot can belong to, in the order of the match, and how the choice names them. */
export const SHOT_PERIODS = [
  ["FirstHalf", "1re mi-temps"],
  ["SecondHalf", "2e mi-temps"],
  ["ExtraTime", "Prolongation"],
  ["ExtraFirstHalf", "Prol. 1re mi-temps"],
  ["ExtraSecondHalf", "Prol. 2e mi-temps"],
  ["Penalties", "Tirs au but"],
];
export const SHOOTOUT = "Penalties";

const BASE = {
  first_half: "FirstHalf",
  second_half: "SecondHalf",
  extra_time: "ExtraTime",
  extra_first_half: "ExtraFirstHalf",
  extra_second_half: "ExtraSecondHalf",
  penalties: "Penalties",
};

/** A shot's period in the family's spelling, whichever it came in; null without one. */
export const shotPeriod = (shot) =>
  shot?.period ? BASE[shot.period] || shot.period : null;

/** The choice of periods: « Match » (every period but the shoot-out), then each period with a shot; none without periods. */
export function shotPeriods(shots) {
  const present = new Set((shots || []).map(shotPeriod).filter(Boolean));
  const periods = SHOT_PERIODS.filter(([key]) => present.has(key));
  return periods.length ? [["all", "Match"], ...periods] : [];
}

/** The shots of a period: « all » leaves the shoot-out out. */
export function shotsOf(shots, period) {
  return (shots || []).filter((s) =>
    period === "all" ? shotPeriod(s) !== SHOOTOUT : shotPeriod(s) === period,
  );
}

const finite = (value) => typeof value === "number" && Number.isFinite(value);

/** Where a shot crossed the goal line, { y, z } in metres: the family's goalY / goalZ or the record's
 * goalCrossedY / goalCrossedZ (§ 63.7); null without both. */
export function shotGoal(shot) {
  const y = finite(shot?.goalY) ? shot.goalY : shot?.goalCrossedY;
  const z = finite(shot?.goalZ) ? shot.goalZ : shot?.goalCrossedZ;
  return finite(y) && finite(z) ? { y, z } : null;
}

const CURVE_VALUES = new Set([
  "swerve_left",
  "swerve_right",
  "swerve_moving",
  "straight",
]);
const round3 = (v) => Math.round(v * 1000) / 1000;

/** Canonical post-shot lateral curve label, accepting camelCase or snake_case payloads. */
export function shotCurveLabel(shot) {
  const raw = shot?.curveLabel ?? shot?.curve_label ?? null;
  return typeof raw === "string" && CURVE_VALUES.has(raw) ? raw : null;
}

/** i18n keys for displaying a shot's post-shot trajectory qualifiers (curve / lob / deflected). */
export function shotTrajectoryTagKeys(shot) {
  const keys = [];
  const curve = shotCurveLabel(shot);
  if (curve === "swerve_left") keys.push("home.shotCurveLeft");
  else if (curve === "swerve_right") keys.push("home.shotCurveRight");
  else if (curve === "swerve_moving") keys.push("home.shotCurveMoving");
  const vertical = shot?.verticalLabel ?? shot?.vertical_label ?? null;
  if (vertical === "lob") keys.push("home.shotLob");
  if (shot?.isDeflected ?? shot?.is_deflected) keys.push("home.shotDeflected");
  return keys;
}

/**
 * Post-shot flight geometry in display pitch metres (105 × 68 m), computed in Opta's
 * canonical attacking-+x frame BEFORE `flip` so Magnus left/right curvature is preserved
 * identically for both home (180°-rotated) and away attacks:
 *   - `swerve_left` (Opta 120, swerveSignedM > 0): starts RIGHT of chord (-n_left) and curves LEFT.
 *   - `swerve_right` (Opta 121, swerveSignedM < 0): starts LEFT of chord (+n_left) and curves RIGHT.
 *   - `swerve_moving` (Opta 122): subtle symmetric cubic S-wave.
 *   - `straight` / unknown: straight segment.
 */
export function shotTrajectoryPath(shot, { flip = (x, y) => [x, y] } = {}) {
  if (!finite(shot?.x) || !finite(shot?.y)) return null;
  const x0 = shot.x;
  const y0 = shot.y;
  const blocked = Boolean(shot?.isBlocked ?? shot?.is_blocked);
  const bx = shot?.blockedX ?? shot?.blocked_x;
  const by = shot?.blockedY ?? shot?.blocked_y;
  const gy = finite(shot?.goalY)
    ? shot.goalY
    : (shot?.goalCrossedY ?? shot?.goal_crossed_y);

  let x1 = 105;
  let y1 = 34;
  let measured = false;
  if (blocked && finite(bx) && finite(by)) {
    x1 = bx;
    y1 = by;
    measured = true;
  } else if (finite(gy)) {
    x1 = 105;
    y1 = gy;
    measured = true;
  }

  const dx = x1 - x0;
  const dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  const start = flip(x0, y0);
  const end = flip(x1, y1);
  const curve = shotCurveLabel(shot);
  const rawSwerve = shot?.swerveSignedM ?? shot?.swerve_signed_m;
  const isDeflected = Boolean(shot?.isDeflected ?? shot?.is_deflected);

  if (chord < 2.0) {
    return {
      kind: "line",
      start,
      end,
      control: null,
      controls: null,
      measured,
      curve,
      isDeflected,
      swerveM: 0,
    };
  }

  const nLeftX = -dy / chord;
  const nLeftY = dx / chord;

  if (curve === "swerve_moving" && !finite(rawSwerve)) {
    const amp = Math.min(1.6, Math.max(0.55, chord * 0.055));
    const c1 = flip(x0 + dx / 3 + amp * nLeftX, y0 + dy / 3 + amp * nLeftY);
    const c2 = flip(
      x0 + (2 * dx) / 3 - amp * nLeftX,
      y0 + (2 * dy) / 3 - amp * nLeftY,
    );
    return {
      kind: "wave",
      start,
      end,
      control: null,
      controls: [c1, c2],
      measured,
      curve,
      isDeflected,
      swerveM: 0,
    };
  }

  let swerveM = 0;
  if (finite(rawSwerve)) {
    swerveM = Math.max(-4.5, Math.min(4.5, rawSwerve));
  } else if (curve === "swerve_left") {
    swerveM = Math.min(2.6, Math.max(0.75, chord * 0.095));
  } else if (curve === "swerve_right") {
    swerveM = -Math.min(2.6, Math.max(0.75, chord * 0.095));
  }

  if (Math.abs(swerveM) < 0.2) {
    return {
      kind: "line",
      start,
      end,
      control: null,
      controls: null,
      measured,
      curve,
      isDeflected,
      swerveM: 0,
    };
  }

  // Quadratic Bézier midpoint B(0.5) = M + 0.5*(C - M); bulge = -swerveM along n_left.
  const mx = 0.5 * (x0 + x1);
  const my = 0.5 * (y0 + y1);
  const bulgeLeft = -swerveM;
  const control = flip(
    mx + 2 * bulgeLeft * nLeftX,
    my + 2 * bulgeLeft * nLeftY,
  );
  return {
    kind: "curve",
    start,
    end,
    control,
    controls: null,
    measured,
    curve,
    isDeflected,
    swerveM: round3(swerveM),
  };
}

/** Format a `shotTrajectoryPath` geometry into an SVG `<path d="...">` string. */
export function shotTrajectorySvgD(geom, mapX = (x) => x, mapY = (y) => y) {
  if (!geom) return "";
  const fmt = (pt) => `${round3(mapX(pt[0]))} ${round3(mapY(pt[1]))}`;
  if (geom.kind === "curve" && geom.control) {
    return `M ${fmt(geom.start)} Q ${fmt(geom.control)} ${fmt(geom.end)}`;
  }
  if (geom.kind === "wave" && geom.controls?.length === 2) {
    return `M ${fmt(geom.start)} C ${fmt(geom.controls[0])} ${fmt(geom.controls[1])} ${fmt(geom.end)}`;
  }
  return `M ${fmt(geom.start)} L ${fmt(geom.end)}`;
}
