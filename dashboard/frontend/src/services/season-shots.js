export function shotOutcome(s) {
  if (s.isOwnGoal) return "Contre son camp";
  if (s.isGoal) return "But";
  if (s.isBlocked || ["BlockedShot", "Blocked"].includes(s.type))
    return "Bloqué";
  if (s.type === "Post" || s.type === "post") return "Poteau";
  if (s.isOnTarget === true || s.type === "AttemptSaved")
    return "Cadré sans but";
  if (["miss", "Miss", "MissedShots", "MissedShot"].includes(s.type))
    return "Non cadré";
  return "Résultat inconnu";
}

const situations = new Map([
  ["regularplay", "regularPlay"],
  ["individualplay", "individual"],
  ["fastbreak", "fastBreak"],
  ["fromcorner", "corner"],
  ["setpiece", "setPiece"],
  ["throwinsetpiece", "throwIn"],
  ["freekick", "freeKick"],
  ["penalty", "penalty"],
]);
export function shotSituation(value) {
  return (
    situations.get(String(value).replaceAll("_", "").toLowerCase()) ?? "other"
  );
}

/** Match by fixture before comparing appearance xG with map xG. The two
 * series need not agree even when every attempt has coordinates and xG. */
export function matchedShotGames(rows, shots) {
  const byGame = new Map();
  for (const shot of shots) {
    if (shot.isOwnGoal || !shot.matchId) continue;
    if (!byGame.has(shot.matchId)) byGame.set(shot.matchId, []);
    byGame.get(shot.matchId).push(shot);
  }
  const games = [];
  for (const row of rows) {
    const attempts = byGame.get(row.matchId) || [];
    if (
      !row.matchId ||
      !Number.isFinite(row.xg) ||
      row.shots !== attempts.length ||
      !attempts.every((s) => Number.isFinite(s.xg))
    )
      continue;
    games.push({
      ...row,
      attempts,
      mapXg: attempts.reduce((sum, s) => sum + s.xg, 0),
    });
  }
  return games.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
export function shotPosition(s) {
  const frame = s.coordinateFrame ?? s.coordinate_frame;
  if (frame && frame !== "acting_ltr") return null;
  const length = Number(s.pitchLengthM ?? s.pitch_length_m ?? 105);
  const width = Number(s.pitchWidthM ?? s.pitch_width_m ?? 68);
  if (
    !(length > 0 && width > 0) ||
    !Number.isFinite(s.x) ||
    !Number.isFinite(s.y) ||
    s.x < 0 ||
    s.x > length ||
    s.y < 0 ||
    s.y > width
  )
    return null;
  const verified = frame === "acting_ltr";
  return {
    x: s.x / length,
    y: s.y / width,
    distance: verified ? Math.hypot(length - s.x, width / 2 - s.y) : null,
    approximate:
      (s.pitchLengthM == null && s.pitch_length_m == null) ||
      (s.pitchWidthM == null && s.pitch_width_m == null),
    verified,
  };
}

/**
 * What the strikes added to the chances: the sum of xGOT minus xG over the shots whose
 * two values are known. A shot off target or blocked is worth 0 after the strike; a shot
 * on target without an xGOT is left out, as is an own goal. Null without any such shot.
 */
export function strikeQuality(shots) {
  let value = 0,
    counted = 0,
    onTarget = 0;
  for (const shot of shots || []) {
    if (!shot || shot.isOwnGoal || !Number.isFinite(shot.xg)) continue;
    const framed = shot.isGoal === true || shot.isOnTarget === true;
    if (framed && !Number.isFinite(shot.xgot)) continue;
    const after = framed
      ? shot.xgot
      : Number.isFinite(shot.xgot)
        ? shot.xgot
        : 0;
    value += after - shot.xg;
    counted++;
    // The source also marks a blocked shot as on target, with an xGOT of 0: it never reached the goal.
    if (framed && !shot.isBlocked && after > 0) onTarget++;
  }
  return counted ? { value, shots: counted, onTarget } : null;
}
