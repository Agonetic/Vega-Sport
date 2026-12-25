-- 25 Dec 2026: the two deadlocks of 23 December (worker.log 18:34 and 18:41, 40P01 on ops.dirty_scopes and
-- ops.resource_versions). ops.dirty_editions held one row per edition behind a primary key, and an uncommitted insert of a
-- unique key makes every other writer of that key wait. The collector took it FIRST (the triggers of core.matches and
-- ops.family_state), then its rows of ops.dirty_scopes; the calculator cleared ops.dirty_scopes, then took the same key
-- LAST (the trigger of ops.resource_versions): a cycle. A mark is now a plain insert that waits for nobody, as
-- ops.version_deltas already is (189). It also keeps the mark of a transaction that meets an already committed one:
-- ON CONFLICT DO NOTHING left no row of its own, and a drain between the two forgot the edition.
-- Readers: ops.drain_dirty_editions() (196) and worker.publish() take the distinct editions; the view does it for the API.
-- Not online (M2): the worker and the backfill pause while the key is dropped; the table holds a few dozen rows.
SET LOCAL lock_timeout = '3s';

ALTER TABLE ops.dirty_editions DROP CONSTRAINT dirty_editions_pkey;
CREATE INDEX dirty_editions_edition_idx ON ops.dirty_editions (competition_season_id);

CREATE OR REPLACE VIEW api.dirty_editions AS
SELECT DISTINCT competition_season_id FROM ops.dirty_editions;
