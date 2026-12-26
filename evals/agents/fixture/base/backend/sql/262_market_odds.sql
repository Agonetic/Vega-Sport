-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.market_odds AS
  SELECT match_id, season_id, home, draw, away, captured_at FROM core.market_odds;
GRANT SELECT ON api.market_odds TO vega_read;
