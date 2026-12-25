-- GET /api/read/home (docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md, A3): the weekly grades' covering index, readable.
--
-- 201's player_match_grades_home_week is partial on a column that is NOT NULL (WHERE z IS NOT NULL). Since PostgreSQL 17 the
-- planner drops a condition the column's constraint already proves, so nothing is left to prove the index's predicate and the
-- index is never read: written with each grade, used by none. The same columns without the predicate serve the week's grades
-- from the index alone.
--
-- Not marked online: CREATE INDEX holds a SHARE lock on agg.player_match_grades; infra/aws/deploy.sh stops the collection
-- before the migration (same contract as 199 and 201).
SET LOCAL lock_timeout = '3s';

DROP INDEX agg.player_match_grades_home_week;
CREATE INDEX player_match_grades_match_z
  ON agg.player_match_grades (season_id, match_id, player_id)
  INCLUDE (z);
