-- vega:online
SET LOCAL lock_timeout = '3s';

-- The best price of each outcome, over the last odds of every bookmaker.
CREATE OR REPLACE FUNCTION api.best_odds(season smallint, match text)
RETURNS TABLE (outcome text, bookmaker text, price numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog ROWS 3 AS $$
  SELECT DISTINCT ON (p.outcome) p.outcome, p.bookmaker, p.price
  FROM core.bookmaker_prices p
  WHERE p.season_id = season AND p.match_id = match
  ORDER BY p.outcome, p.price DESC, p.bookmaker
$$;

REVOKE ALL ON FUNCTION api.best_odds(smallint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.best_odds(smallint, text) TO vega_read;
