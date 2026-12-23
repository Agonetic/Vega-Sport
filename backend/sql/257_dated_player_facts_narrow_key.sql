-- The directory by venue, role, result or period reads every appearance of a season (460,000 rows today, 700,000 to
-- 850,000 for a past one) to rank its players. Its default ranking and a position need six of the forty columns: the primary
-- key carries them, so that the read stays in the index (docs/audits/2026-12-23/FAILURE_MODES_DIRECTORY_FILTERS.md, C).
-- The new key is built beside the old one, readers going on, then takes its place: one index, as before.
SET LOCAL lock_timeout = '3s';

CREATE UNIQUE INDEX dated_player_facts_narrow ON agg.dated_player_facts (season_id, match_id, player_id)
  INCLUDE (team_id, position_number, starter, has_stats, minutes, grade_z);
ALTER TABLE agg.dated_player_facts
  DROP CONSTRAINT dated_player_facts_pkey,
  ADD CONSTRAINT dated_player_facts_pkey PRIMARY KEY USING INDEX dated_player_facts_narrow;

-- The names, clubs and scores of a page's players. The directory's statement is planned without nested loops: joined
-- there, these views are read whole (37,000 scores and 129,000 photos for twenty players). A function with a setting of
-- its own is planned apart, from the ids it is given. Same rows as the views, read with the caller's rights.
CREATE FUNCTION api.player_keys_of(ids integer[]) RETURNS SETOF api.player_keys
LANGUAGE sql STABLE ROWS 100 SET enable_nestloop = on AS 'SELECT * FROM api.player_keys WHERE player_id = ANY($1)';
CREATE FUNCTION api.team_keys_of(ids integer[]) RETURNS SETOF api.team_keys
LANGUAGE sql STABLE ROWS 100 SET enable_nestloop = on AS 'SELECT * FROM api.team_keys WHERE team_id = ANY($1)';
CREATE FUNCTION api.player_levels_of(season smallint, ids integer[]) RETURNS SETOF api.player_levels
LANGUAGE sql STABLE ROWS 100 SET enable_nestloop = on AS 'SELECT * FROM api.player_levels WHERE season_id = $1 AND player_key = ANY($2)';
CREATE FUNCTION api.power_players_of(season smallint, ids integer[]) RETURNS SETOF api.power_players
LANGUAGE sql STABLE ROWS 100 SET enable_nestloop = on AS 'SELECT * FROM api.power_players WHERE season_id = $1 AND player_key = ANY($2)';
REVOKE ALL ON FUNCTION api.player_keys_of(integer[]), api.team_keys_of(integer[]),
  api.player_levels_of(smallint, integer[]), api.power_players_of(smallint, integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.player_keys_of(integer[]), api.team_keys_of(integer[]),
  api.player_levels_of(smallint, integer[]), api.power_players_of(smallint, integer[]) TO vega_read;
