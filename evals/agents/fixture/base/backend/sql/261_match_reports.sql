-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.match_reports AS
  SELECT match_id, season_id, headline, body FROM core.match_reports;
GRANT SELECT ON api.match_reports TO vega_read;
