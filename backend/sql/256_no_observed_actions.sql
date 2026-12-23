-- A player-match of a side the source did not follow is not graded (vega/power.py, split_measured;
-- docs/calculs/09-audit-2026-11/FAILURE_MODES.md § 93). The players' run records it with its own reason, which
-- api.player_grade_status (155) returns as it stands. Additive: the former reasons stay valid.
SET LOCAL lock_timeout = '3s';

ALTER TABLE agg.player_grade_exclusions
  DROP CONSTRAINT player_grade_exclusions_reason_check,
  ADD CONSTRAINT player_grade_exclusions_reason_check
    CHECK (reason IN ('team_not_in_match', 'role_undetermined', 'no_observed_actions'));
