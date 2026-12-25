export function normalizeShots(payload) {
  return (payload.periods || [])
    .flatMap((p) =>
      (p.shots || []).map((s) => ({ ...s, period: p.period ?? null })),
    )
    .map((s) => ({
      id: s.id,
      period: s.period,
      goalY: s.goal_crossed_y,
      goalZ: s.goal_crossed_z,
      blockedX: s.blocked_x,
      blockedY: s.blocked_y,
      curveLabel: s.curve_label ?? null,
      verticalLabel: s.vertical_label ?? null,
      shotTechnique: s.shot_technique ?? null,
      isDeflected: Boolean(s.is_deflected),
      swerveSignedM: s.swerve_signed_m ?? null,
      agoneticXgot: s.agonetic_xgot ?? null,
      playerId: s.player?.id,
      playerName: s.player?.name,
      teamId: s.team_id,
      x: s.x,
      y: s.y,
      xg: s.expected_goals,
      xgot: s.expected_goals_on_target,
      vegaXg: s.expected_goals_vega,
      minute: s.minute,
      minuteAdded: s.minute_added,
      bodyPart: s.shot_type,
      situation: s.situation,
      isBlocked: s.is_blocked,
      type: s.is_own_goal ? "OwnGoal" : s.event_type,
      isGoal:
        typeof s.is_goal === "boolean"
          ? s.is_goal
          : ["Goal", "OwnGoal"].includes(s.event_type),
      isOwnGoal:
        typeof s.is_own_goal === "boolean"
          ? s.is_own_goal
          : s.event_type === "OwnGoal",
      isOnTarget: s.is_on_target,
    }));
}
