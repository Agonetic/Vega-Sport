-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.goal_figures AS
  SELECT match_id, season_id, player_id, xg, body_part FROM core.goal_figures;
GRANT SELECT ON api.goal_figures TO vega_read;
