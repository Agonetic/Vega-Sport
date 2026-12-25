-- The women's clubs in the clubs' power ranking (test of the whole site, 25 Dec 2026): their Elo is measured among
-- themselves, no match joins it to the men's, and Chelsea Women stood 39th, behind Real Betis. vega/power.py says which
-- clubs they are and ranks them apart; the reads leave them out of the men's ranking and of the clubs « of comparable level ».
-- Until the next Elo pass no club is marked: the reads answer as before.
--
-- Not online: the column takes an exclusive lock on agg.team_power, a few thousand rows an Elo pass writes whole.
SET LOCAL lock_timeout = '3s';

ALTER TABLE agg.team_power ADD COLUMN women boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW api.power_clubs AS
SELECT se.label AS season, p.scope, p.rank,
  coalesce(tk.provider_key, 't_v' || lpad(p.team_id::text, 7, '0')) AS team_id,
  t.name, cr.source_url AS image_url, t.country_code AS country,
  p.elo::numeric::float8 AS elo, p.elo_change::numeric::float8 AS elo_change, p.matches,
  p.last_match_at, r.finished_at AS computed_at, r.method_version,
  p.elo_start::numeric::float8 AS elo_start, p.elo_peak::numeric::float8 AS elo_peak, p.elo_low::numeric::float8 AS elo_low,
  p.wins, p.draws, p.losses, p.result_sum::numeric::float8 AS result_sum, p.expected_sum::numeric::float8 AS expected_sum,
  p.season_id, p.team_id AS team_key, p.provisional, p.women
FROM agg.team_power p
JOIN core.seasons se ON se.id = p.season_id
JOIN core.teams t ON t.id = p.team_id
LEFT JOIN core.provider_ids tk ON tk.entity_type = 'team' AND tk.provider = 'pitchapi' AND tk.entity_id = p.team_id AND tk.is_current
LEFT JOIN core.assets cr ON cr.id = t.crest_asset_id
JOIN agg.power_runs r ON r.id = p.run_id;

CREATE OR REPLACE VIEW api.power_clubs_keys AS
SELECT p.season_id, p.scope, p.team_id AS team_key, p.rank, p.provisional, p.run_id, p.women
FROM agg.team_power p;
