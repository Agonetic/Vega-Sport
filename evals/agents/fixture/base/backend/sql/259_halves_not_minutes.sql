-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.match_halves AS
  SELECT match_id, season_id, half, home_goals, away_goals FROM core.match_halves;
GRANT SELECT ON api.match_halves TO vega_read;
