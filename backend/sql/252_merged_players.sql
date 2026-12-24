-- vega:online
-- The players merged into another: a handful of rows, read from the partial index players_merged_into. A list of
-- 40,000 players leaves them out with one anti-join; asking api.player_keys for each player read 120,000 pages
-- (docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, B2).
SET LOCAL lock_timeout = '3s';

CREATE VIEW api.merged_players AS SELECT id AS player_id FROM core.players WHERE merged_into IS NOT NULL;
GRANT SELECT ON api.merged_players TO vega_read;
