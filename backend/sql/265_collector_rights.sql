-- vega:online
-- A new table of core or ops is the collector's to read and write at once: 017_roles sets it by default. Where a migration
-- meant less (018, 189, 192, 240, 246, 262), its GRANT added to that default instead of replacing it. From here on the
-- collector has on these tables what those files say, which is all its code asks for; it still reads every one of them. The
-- journal of the migrations is written by the migrator alone, the counters and the editions to do by functions that run as
-- their owner. Rights only: no table is locked and no row is touched. backend/ci/db_guardrails.py (M6) refuses the next one.
SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, DELETE ON ops.schema_migrations, ops.version_totals, ops.version_deltas,
  ops.opta_source_calendars FROM vega_collect;
REVOKE INSERT, UPDATE ON ops.dirty_editions FROM vega_collect;
REVOKE DELETE ON ops.source_runs, ops.rate_bucket, core.market_odds FROM vega_collect;
REVOKE UPDATE, DELETE ON ops.native_identity_evidence, ops.native_identity_candidates, ops.native_squad_snapshots,
  ops.native_squad_memberships FROM vega_collect;

-- Revoking a right on a table takes away the columns 240 and 246 granted too. `recorded_at` of a calendar stays the base's.
GRANT INSERT (asset_sha256, published_at, through_day, days, calendar_sha256, competitions)
  ON ops.opta_source_calendars TO vega_collect;
GRANT UPDATE (candidate_ids, reason, updated_at) ON ops.native_identity_candidates TO vega_collect;
GRANT UPDATE (evaluated_at) ON ops.native_squad_snapshots TO vega_collect;
GRANT UPDATE (player_id, team_id, candidate_tm_key, decision, reason, lineup_confirmed, tm_confirmed)
  ON ops.native_squad_memberships TO vega_collect;
