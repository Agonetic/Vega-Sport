-- vega:online
-- Agonetic post-shot trajectory metadata & xGOT sidecar (Opta F24 qualifiers 120/121/122/117/108/133
-- + optional continuous video-tracked swerve amplitude in meters).
-- Strictly additive & zero-lock: brand-new table in agg.* (no FK onto live core.* tables),
-- plus backward-compatible trailing columns on api.match_shots and api.match_shot_rows.
SET LOCAL lock_timeout = '3s';

CREATE TABLE agg.shot_trajectories (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  shot_no smallint NOT NULL,
  curve_label text CHECK (curve_label IS NULL OR curve_label IN ('swerve_left', 'swerve_right', 'swerve_moving', 'straight')),
  vertical_label text CHECK (vertical_label IS NULL OR vertical_label IN ('lob', 'dipping', 'rising', 'flat')),
  technique text CHECK (technique IS NULL OR technique IN ('standard', 'volley', 'half_volley', 'overhead', 'diving_header')),
  is_deflected boolean NOT NULL DEFAULT false,
  swerve_signed_m real CHECK (swerve_signed_m IS NULL OR (swerve_signed_m >= -15.0 AND swerve_signed_m <= 15.0)),
  agonetic_xgot real CHECK (agonetic_xgot IS NULL OR (agonetic_xgot >= 0.0 AND agonetic_xgot <= 1.0)),
  source text NOT NULL DEFAULT 'opta_qualifiers' CHECK (source IN ('opta_qualifiers', 'video_tracking', 'vlm_hybrid')),
  model_version text NOT NULL DEFAULT 'postshot-xgot-v1',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season_id, match_id, shot_no)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON agg.shot_trajectories TO vega_calc;

-- Guard unprotected match_id against removed archive matches (141_archive_removal_guards.sql, §24)
-- without adding a locking FK on core.matches, keeping this migration strictly -- vega:online.
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON agg.shot_trajectories FOR EACH ROW
  WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE OR REPLACE VIEW api.match_shots AS
SELECT s.season_id, s.match_id, s.shot_no, coalesce(s.provider_shot_key, s.shot_no::text) AS id,
  s.team_id, s.player_id, p.name AS player_name, s.keeper_id, k.name AS keeper_name,
  s.outcome::text AS type, s.body_part::text AS shot_type, s.situation::text AS situation,
  s.period::text AS period, s.x::numeric::float8 AS x, s.y::numeric::float8 AS y,
  s.xg::numeric::float8 AS xg, s.xgot::numeric::float8 AS xgot,
  s.minute::float8 AS minute, s.minute_added::float8 AS minute_added,
  s.goal_crossed_y::numeric::float8 AS goal_crossed_y, s.goal_crossed_z::numeric::float8 AS goal_crossed_z,
  s.blocked_x::numeric::float8 AS blocked_x, s.blocked_y::numeric::float8 AS blocked_y,
  (s.outcome = 'goal') AS is_goal, s.is_own_goal, s.is_on_target, s.is_blocked, s.is_inside_box AS inside_box,
  CASE WHEN s.team_id IS NOT NULL THEN coalesce(
    (SELECT tk.provider_key FROM core.provider_ids tk
      WHERE tk.entity_type = 'team' AND tk.entity_id = s.team_id AND tk.provider = 'pitchapi' AND tk.is_current),
    't_v' || lpad(s.team_id::text, 7, '0')) END AS team_public_id,
  CASE WHEN s.player_id IS NOT NULL THEN coalesce(
    (SELECT pk.provider_key FROM core.provider_ids pk
      WHERE pk.entity_type = 'player' AND pk.entity_id = s.player_id AND pk.provider = 'pitchapi' AND pk.is_current),
    'p_v' || lpad(s.player_id::text, 7, '0')) END AS player_public_id,
  CASE WHEN s.keeper_id IS NOT NULL THEN coalesce(
    (SELECT kk.provider_key FROM core.provider_ids kk
      WHERE kk.entity_type = 'player' AND kk.entity_id = s.keeper_id AND kk.provider = 'pitchapi' AND kk.is_current),
    'p_v' || lpad(s.keeper_id::text, 7, '0')) END AS keeper_public_id,
  st.curve_label,
  st.vertical_label,
  st.technique AS shot_technique,
  st.is_deflected,
  st.swerve_signed_m::numeric::float8 AS swerve_signed_m,
  st.agonetic_xgot::numeric::float8 AS agonetic_xgot
FROM core.shots s
LEFT JOIN core.players p ON p.id = s.player_id
LEFT JOIN core.players k ON k.id = s.keeper_id
LEFT JOIN agg.shot_trajectories st
  ON st.season_id = s.season_id AND st.match_id = s.match_id AND st.shot_no = s.shot_no;

CREATE OR REPLACE VIEW api.match_shot_rows AS
SELECT s.season_id, s.match_id, s.shot_no, s.provider_shot_key AS id, s.period::text AS period, s.minute, s.minute_added,
  api.public_id('team', s.team_id) AS team_id,
  api.public_id('player', s.player_id) AS player_id, p.name AS player_name, pa.source_url AS player_image_url,
  api.public_id('player', s.keeper_id) AS keeper_id, k.name AS keeper_name, ka.source_url AS keeper_image_url,
  s.x, s.y, s.xg, s.xgot, s.is_on_target, s.goal_crossed_y, s.goal_crossed_z, s.is_inside_box,
  s.outcome::text AS outcome, s.situation::text AS situation, s.body_part::text AS body_part,
  s.is_blocked, s.blocked_x, s.blocked_y, s.is_own_goal, s.is_saved_off_line, v.xg AS vega_xg,
  st.curve_label,
  st.vertical_label,
  st.technique AS shot_technique,
  st.is_deflected,
  st.swerve_signed_m::numeric::float8 AS swerve_signed_m,
  st.agonetic_xgot::numeric::float8 AS agonetic_xgot
FROM core.shots s
LEFT JOIN agg.shot_xg v ON v.season_id = s.season_id AND v.match_id = s.match_id AND v.shot_no = s.shot_no
LEFT JOIN core.players p ON p.id = s.player_id LEFT JOIN core.assets pa ON pa.id = p.photo_asset_id
LEFT JOIN core.players k ON k.id = s.keeper_id LEFT JOIN core.assets ka ON ka.id = k.photo_asset_id
LEFT JOIN agg.shot_trajectories st
  ON st.season_id = s.season_id AND st.match_id = s.match_id AND st.shot_no = s.shot_no;

GRANT SELECT ON api.match_shots, api.match_shot_rows TO vega_read;
