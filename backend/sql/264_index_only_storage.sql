-- Four tables the home page and the player directory read by their indexes alone. A row rewritten unmarks its page, and the page is
-- read too until VACUUM marks it again (docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md, C).
--
-- 2 % of the first two (218) is several days of matches: three and twelve rows a page, so a page read for almost every row corrected.
-- They now wait for 500 rows, whatever their size (autovacuum_vacuum_max_threshold, PostgreSQL 18), as does the third, which the home
-- of every competition reads whole for the season. The fourth had the default, 20 %: 10,000 rows, corrected or only added.
--
-- vacuum_index_cleanup: when the dead rows hold on fewer than 2 % of the pages, VACUUM leaves them to the next one to spare the indexes,
-- and those pages stay unmarked. The indexes here are small (12 to 25 MB, and about 250 MB for the fourth once every season is prepared).
--
-- Not `vega:online`: ALTER TABLE on existing tables. The lock (SHARE UPDATE EXCLUSIVE) lets reads and writes go on.
SET LOCAL lock_timeout = '3s';

ALTER TABLE agg.player_season_stats SET (autovacuum_vacuum_max_threshold = 500, vacuum_index_cleanup = on);
ALTER TABLE agg.player_list_editions SET (autovacuum_vacuum_max_threshold = 500, vacuum_index_cleanup = on);
ALTER TABLE agg.player_grade_editions SET (autovacuum_vacuum_max_threshold = 500, vacuum_index_cleanup = on);
ALTER TABLE agg.dated_player_facts SET (autovacuum_vacuum_max_threshold = 10000, autovacuum_vacuum_insert_threshold = 10000,
  autovacuum_vacuum_insert_scale_factor = 0, vacuum_index_cleanup = on);
