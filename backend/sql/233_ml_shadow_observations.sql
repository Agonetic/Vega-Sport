-- Append-only fixture schedule revision history and lineup publication/receipt timeline
-- (Phase 1 / PR 5 of the Vega-Prediction production integration architecture — Astra §12.4, §24).
--
-- All relation DDL targets new tables. Archive triggers guard live IDs without FKs.
-- vega:online
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vega_ml_observation_collector') THEN
    CREATE ROLE vega_ml_observation_collector NOLOGIN;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles r WHERE rolname = 'vega_ml_observation_collector'
      AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'Observation collector must be an isolated NOLOGIN role';
  END IF;
END $$;

-- now() is transaction start. A lease, lock wait or explicit INSERT value must
-- never backdate evidence across a cutoff. Stamp on the server at row insertion.
CREATE FUNCTION ml_shadow.stamp_observation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.db_recorded_at := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.stamp_observation() FROM PUBLIC, vega_read;

CREATE TABLE ml_shadow.fixture_schedule_revisions (
  revision_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  competition_season_id integer,
  schedule_revision integer NOT NULL CHECK (schedule_revision >= 1),
  source text NOT NULL CHECK (btrim(source) <> ''),
  status text NOT NULL CHECK (btrim(status) <> ''),
  match_date date,
  scheduled_kickoff_at timestamptz,
  kickoff_precision text NOT NULL CHECK (kickoff_precision IN ('exact', 'date_only', 'missing')),
  home_team_id integer,
  away_team_id integer,
  schedule_hash bytea NOT NULL CHECK (octet_length(schedule_hash) = 32),
  observed_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  db_recorded_at timestamptz NOT NULL DEFAULT now(),
  source_snapshot_id uuid,
  UNIQUE (season_id, match_id, schedule_revision),
  CHECK (
    (kickoff_precision = 'exact' AND scheduled_kickoff_at IS NOT NULL)
    OR (kickoff_precision = 'date_only' AND scheduled_kickoff_at IS NULL AND match_date IS NOT NULL)
    OR (kickoff_precision = 'missing' AND scheduled_kickoff_at IS NULL)
  )
);

-- The unique revision keys already support backward latest-revision scans.
-- Archive dependency discovery has no season predicate.
CREATE INDEX fixture_schedule_revisions_match_idx ON ml_shadow.fixture_schedule_revisions (match_id);
CREATE INDEX fixture_schedule_revisions_edition_idx ON ml_shadow.fixture_schedule_revisions (competition_season_id);

CREATE INDEX fixture_schedule_revisions_asof_idx
  ON ml_shadow.fixture_schedule_revisions (season_id, match_id, received_at DESC, schedule_revision DESC);

CREATE INDEX fixture_schedule_revisions_kickoff_idx
  ON ml_shadow.fixture_schedule_revisions (scheduled_kickoff_at, season_id, match_id)
  WHERE scheduled_kickoff_at IS NOT NULL;

CREATE TRIGGER stamp_schedule BEFORE INSERT ON ml_shadow.fixture_schedule_revisions
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.stamp_observation();

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.fixture_schedule_revisions
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER archive_removed_competition_season_id
  BEFORE INSERT OR UPDATE OF competition_season_id ON ml_shadow.fixture_schedule_revisions
  FOR EACH ROW WHEN (NEW.competition_season_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('edition', 'competition_season_id');

CREATE TRIGGER reject_fixture_schedule_revisions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.fixture_schedule_revisions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.lineup_observations (
  observation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  team_id integer NOT NULL,
  side text CHECK (side IN ('home', 'away')),
  source_revision integer NOT NULL CHECK (source_revision >= 1),
  source text NOT NULL DEFAULT 'pitchapi' CHECK (btrim(source) <> ''),
  provider_published_at timestamptz,
  collector_received_at timestamptz NOT NULL,
  db_recorded_at timestamptz NOT NULL DEFAULT now(),
  confirmation_status text NOT NULL CHECK (confirmation_status IN (
    'predicted',
    'probable',
    'unconfirmed',
    'confirmed',
    'withdrawn',
    'unavailable'
  )),
  starter_ids integer[] NOT NULL DEFAULT '{}'::integer[],
  bench_ids integer[] NOT NULL DEFAULT '{}'::integer[],
  -- Both maps use canonical player ID as key. Retain the actual provider key
  -- and observed position even when a player alias changes after this snapshot.
  source_player_ids jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(source_player_ids) = 'object'),
  positions jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(positions) = 'object'),
  payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256) = 32),
  source_snapshot_id uuid,
  UNIQUE (season_id, match_id, team_id, source_revision)
);

CREATE INDEX lineup_observations_asof_idx
  ON ml_shadow.lineup_observations (season_id, match_id, team_id, collector_received_at DESC, source_revision DESC);

CREATE INDEX lineup_observations_match_idx ON ml_shadow.lineup_observations (match_id);

CREATE TRIGGER stamp_lineup BEFORE INSERT ON ml_shadow.lineup_observations
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.stamp_observation();

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.lineup_observations
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_lineup_observations_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.lineup_observations
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

REVOKE ALL ON ml_shadow.fixture_schedule_revisions, ml_shadow.lineup_observations FROM PUBLIC, vega_read;
REVOKE ALL ON SEQUENCE
  ml_shadow.fixture_schedule_revisions_revision_id_seq,
  ml_shadow.lineup_observations_observation_id_seq
FROM PUBLIC, vega_read;

-- No group inheritance. The isolated collector receives no core access, and
-- the existing worker receives no registry, release or identity-sequence grants.
GRANT USAGE ON SCHEMA ml_shadow TO vega_collect, vega_ml_observation_collector;
GRANT SELECT, INSERT ON
  ml_shadow.fixture_schedule_revisions,
  ml_shadow.lineup_observations
TO vega_ml_observation_collector, vega_ml_writer, vega_collect;

GRANT SELECT ON
  ml_shadow.fixture_schedule_revisions,
  ml_shadow.lineup_observations
TO vega_ml_inference, vega_ml_evaluator;
