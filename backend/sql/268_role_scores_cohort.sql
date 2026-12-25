-- 25 Dec 2026 (audit of the calculations, « modeles »): a cohort's role scores are deleted before they are written again
-- (vega/models.py, _roles), about 5,500 times a day, and nothing led to them but the whole primary key, which starts with
-- the player: 3,563 blocks a time. The same index checks agg.cohorts' foreign key.
-- Not online: the index is built under a lock that holds back the table's writers (28 MB, under a second).
SET LOCAL lock_timeout = '3s';

CREATE INDEX IF NOT EXISTS player_role_scores_cohort ON agg.player_role_scores (cohort_id);
