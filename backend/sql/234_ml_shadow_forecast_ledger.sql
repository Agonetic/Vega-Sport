-- Immutable 2027 H1 prospective forecast ledger and separately permissioned outcome/benchmark
-- evaluation tables (Phase 1 / PR 6 of the Vega-Prediction production integration architecture —
-- GPT-6.3 Astra §12.1–§12.7, §18.4, §24).
--
-- Intentionally omits `-- vega:online` because foreign keys reference pre-existing tables in
-- `ml_shadow` (`model_releases`, `input_snapshots` from 232). Declares `SET LOCAL lock_timeout`
-- per Rule M1. Enforces database-level immutability (roles + defensive triggers) and strict
-- ZERO-ODDS / evaluator privilege separation: `vega_ml_inference` and `vega_ml_writer` receive
-- ZERO privileges on outcomes, bookmaker odds, external benchmark predictions, or evaluations;
-- `vega_read` receives ZERO privileges on `ml_shadow`.
SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Prospective Forecast Ledger (append-only, immutable)
-- ---------------------------------------------------------------------------

-- A team sheet makes a claim about a provider key. Only the independent
-- player registry can establish it. 008 permits retired aliases and enforces
-- uniqueness in both directions for current links.
CREATE VIEW ml_shadow.current_opta_players AS
SELECT p.entity_id AS canonical_id, p.provider_key, p.updated_at AS valid_from
FROM core.provider_ids p JOIN core.players v ON v.id=p.entity_id
WHERE p.entity_type='player' AND p.provider='opta' AND p.is_current
  AND v.id>0 AND v.merged_into IS NULL AND isfinite(p.updated_at)
  AND p.provider_key ~ '^[a-z0-9]{20,25}$';

-- One version of each link per identity digest. A changed link needs a
-- different digest. Keep the time we bound it separate from its effective
-- date so a late registration cannot validate an earlier signed receipt.
CREATE TABLE ml_shadow.opta_identity_mappings (
  identity_map_sha256 bytea NOT NULL CHECK (octet_length(identity_map_sha256)=32),
  entity_type text NOT NULL DEFAULT 'player' CHECK (entity_type='player'),
  canonical_id integer NOT NULL CHECK (canonical_id>0),
  provider_key text NOT NULL CHECK (provider_key ~ '^[a-z0-9]{20,25}$'),
  valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
  valid_until timestamptz CHECK (isfinite(valid_until) AND valid_until>valid_from),
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(bound_at)),
  PRIMARY KEY (identity_map_sha256,entity_type,canonical_id),
  UNIQUE (identity_map_sha256,entity_type,provider_key)
);
CREATE TRIGGER reject_opta_identity_mappings_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.opta_identity_mappings
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();
REVOKE ALL ON ml_shadow.opta_identity_mappings, ml_shadow.current_opta_players FROM PUBLIC, vega_read;
GRANT SELECT ON ml_shadow.current_opta_players TO vega_ml_inference, vega_ml_writer;
GRANT SELECT ON ml_shadow.opta_identity_mappings TO vega_ml_writer;

-- The writer may request canonical IDs only. Neither provider keys nor
-- effective dates come from the writer or the observation collector.
CREATE FUNCTION ml_shadow.bind_opta_players(map_sha bytea, players integer[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO ml_shadow.opta_identity_mappings (identity_map_sha256,canonical_id,provider_key,valid_from)
    SELECT map_sha,p.canonical_id,p.provider_key,p.valid_from
    FROM ml_shadow.current_opta_players p WHERE p.canonical_id=ANY(players)
    ORDER BY p.canonical_id
    ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION ml_shadow.bind_opta_players(bytea,integer[]) FROM PUBLIC, vega_read;
GRANT EXECUTE ON FUNCTION ml_shadow.bind_opta_players(bytea,integer[]) TO vega_ml_writer;

CREATE TABLE ml_shadow.forecast_experiments (
  experiment_id uuid PRIMARY KEY,
  eligible_universe_sha256 bytea NOT NULL CHECK (octet_length(eligible_universe_sha256) = 32),
  protocol_sha256 bytea NOT NULL CHECK (octet_length(protocol_sha256) = 32),
  challenger_release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  incumbent_release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  CHECK (challenger_release_id <> incumbent_release_id),
  -- The scheduler, receipt keys and evaluator use this exact ordered pair.
  challenger_system_id text NOT NULL CHECK (challenger_system_id = 'matchnet_v51'),
  incumbent_system_id text NOT NULL CHECK (incumbent_system_id = 'incumbent_forecast_v4'),
  first_eligible_kickoff timestamptz NOT NULL CHECK (isfinite(first_eligible_kickoff)),
  last_eligible_kickoff_exclusive timestamptz NOT NULL CHECK (isfinite(last_eligible_kickoff_exclusive)),
  CHECK (first_eligible_kickoff < last_eligible_kickoff_exclusive),
  horizon_offsets jsonb NOT NULL CHECK (horizon_offsets = '{"J2_hours":48,"T60_minutes":60}'::jsonb),
  -- Mixed calendar units can compare equal to zero yet move a deadline across DST.
  issuance_tolerance interval NOT NULL CHECK (
    issuance_tolerance >= interval '0 seconds' AND issuance_tolerance <= interval '10 minutes'
    AND extract(year FROM issuance_tolerance) = 0 AND extract(month FROM issuance_tolerance) = 0
    AND extract(day FROM issuance_tolerance) = 0
  ),
  eligibility_rule_sha256 bytea NOT NULL CHECK (octet_length(eligibility_rule_sha256) = 32),
  registered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER reject_forecast_experiments_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_experiments
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Both registry transition and gate recording take FOR UPDATE on the release.
-- Re-read the evidence after acquiring the locks, including any parent revocations.
-- A transaction-wide snapshot could otherwise miss a newly recorded failed gate.
CREATE FUNCTION ml_shadow.require_forecast_releases(ids uuid[])
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
    RAISE EXCEPTION 'Forecast admission requires READ COMMITTED' USING ERRCODE = 'check_violation';
  END IF;
  -- release_ancestors includes the seeds and deduplicates shared ancestors.
  -- Take one ordered set of locks. The next statement gets a fresh snapshot
  -- even when the blocker only added a gate and never updated the release.
  PERFORM 1 FROM ml_shadow.model_releases r
    WHERE r.release_id = ANY(ARRAY(SELECT id FROM ml_shadow.release_ancestors(ids)))
    ORDER BY r.release_id FOR SHARE;
  -- Migration 232 enforces status/use compatibility, mandatory A/B/C/D and
  -- manifest-specific gates, valid evidence scope, no failures and active parents.
  IF EXISTS (SELECT FROM unnest(ids) r(id)
             WHERE NOT ml_shadow.release_permitted(r.id, 'prospective_shadow')) THEN
    RAISE EXCEPTION 'Inadmissible prospective release' USING ERRCODE = 'check_violation';
  END IF;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.require_forecast_releases FROM PUBLIC;

CREATE FUNCTION ml_shadow.register_forecast_experiment(
  experiment uuid, universe_hash bytea, protocol_hash bytea, challenger uuid, incumbent uuid,
  first_kickoff timestamptz, last_exclusive timestamptz, offsets jsonb, tolerance interval, rule_hash bytea,
  challenger_system text DEFAULT 'matchnet_v51', incumbent_system text DEFAULT 'incumbent_forecast_v4'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM ml_shadow.require_forecast_releases(ARRAY[challenger, incumbent]);
  INSERT INTO ml_shadow.forecast_experiments (
    experiment_id, eligible_universe_sha256, protocol_sha256, challenger_release_id, incumbent_release_id,
    challenger_system_id, incumbent_system_id, first_eligible_kickoff, last_eligible_kickoff_exclusive,
    horizon_offsets, issuance_tolerance, eligibility_rule_sha256, registered_at
  ) VALUES (
    experiment, universe_hash, protocol_hash, challenger, incumbent, challenger_system, incumbent_system,
    first_kickoff, last_exclusive, offsets, tolerance, rule_hash, clock_timestamp()
  );
  RETURN experiment;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.register_forecast_experiment FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.register_forecast_experiment TO vega_ml_release_admin;

CREATE TABLE ml_shadow.forecast_opportunities (
  opportunity_id uuid PRIMARY KEY,
  experiment_id uuid NOT NULL REFERENCES ml_shadow.forecast_experiments(experiment_id) ON DELETE RESTRICT,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  competition_id integer NOT NULL,
  universe text NOT NULL CHECK (universe IN (
    'men',
    'women',
    'international_men',
    'international_women'
  )),
  schedule_revision integer NOT NULL CHECK (schedule_revision >= 1),
  scheduled_kickoff_at timestamptz NOT NULL,
  horizon text NOT NULL CHECK (horizon IN ('J2', 'T60')),
  opportunity_kind text NOT NULL DEFAULT 'primary' CHECK (opportunity_kind IN (
    'primary',
    'supplemental_confirmed_xi'
  )),
  target_issue_at timestamptz NOT NULL,
  window_open_at timestamptz NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  eligibility_rule_sha256 bytea NOT NULL CHECK (octet_length(eligibility_rule_sha256) = 32),
  schedule_snapshot_sha256 bytea NOT NULL CHECK (octet_length(schedule_snapshot_sha256) = 32),
  parent_opportunity_id uuid REFERENCES ml_shadow.forecast_opportunities(opportunity_id) ON DELETE RESTRICT,
  UNIQUE (experiment_id, season_id, match_id, schedule_revision, horizon, opportunity_kind),
  CHECK (isfinite(window_open_at) AND window_open_at <= target_issue_at AND target_issue_at <= scheduled_kickoff_at),
  CHECK (opportunity_kind <> 'primary' OR target_issue_at = scheduled_kickoff_at -
         CASE horizon WHEN 'J2' THEN interval '48 hours' WHEN 'T60' THEN interval '60 minutes' END)
);

CREATE FUNCTION ml_shadow.check_forecast_opportunity()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  experiment ml_shadow.forecast_experiments%ROWTYPE;
BEGIN
  SELECT * INTO experiment FROM ml_shadow.forecast_experiments WHERE experiment_id = NEW.experiment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown forecast experiment' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.scheduled_kickoff_at < experiment.first_eligible_kickoff
     OR NEW.scheduled_kickoff_at >= experiment.last_eligible_kickoff_exclusive
     OR NEW.eligibility_rule_sha256 <> experiment.eligibility_rule_sha256
     OR (NEW.opportunity_kind = 'primary'
         AND NEW.window_open_at <> NEW.target_issue_at - experiment.issuance_tolerance) THEN
    RAISE EXCEPTION 'Opportunity outside frozen forecast protocol' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.opportunity_kind <> 'primary' OR NEW.parent_opportunity_id IS NOT NULL) AND NOT EXISTS (
    SELECT FROM ml_shadow.forecast_opportunities p
    WHERE p.opportunity_id = NEW.parent_opportunity_id AND p.opportunity_kind = 'primary'
      AND (p.experiment_id,p.season_id,p.match_id,p.horizon,p.competition_id,p.universe)
          = (NEW.experiment_id,NEW.season_id,NEW.match_id,NEW.horizon,NEW.competition_id,NEW.universe)
      AND CASE WHEN NEW.opportunity_kind = 'primary' THEN p.schedule_revision < NEW.schedule_revision
               ELSE p.horizon = 'T60' AND p.schedule_revision = NEW.schedule_revision
                    AND p.scheduled_kickoff_at = NEW.scheduled_kickoff_at
                    AND p.schedule_snapshot_sha256 = NEW.schedule_snapshot_sha256
                    AND NEW.window_open_at >= p.target_issue_at END
  ) THEN
    RAISE EXCEPTION 'Invalid parent forecast opportunity' USING ERRCODE = 'check_violation';
  END IF;
  NEW.registered_at := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_forecast_opportunity FROM PUBLIC;
CREATE TRIGGER check_forecast_opportunity BEFORE INSERT ON ml_shadow.forecast_opportunities
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_forecast_opportunity();

CREATE INDEX forecast_opportunities_due_idx
  ON ml_shadow.forecast_opportunities (experiment_id, horizon, target_issue_at, opportunity_id);

CREATE INDEX forecast_opportunities_match_idx
  ON ml_shadow.forecast_opportunities (season_id, match_id, schedule_revision DESC, horizon);
CREATE INDEX forecast_opportunities_archive_idx ON ml_shadow.forecast_opportunities (match_id);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.forecast_opportunities
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_forecast_opportunities_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_opportunities
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Validate the native row-major grid itself. PostgreSQL 18's bytea-to-bigint
-- cast is big endian. Reverse each binary64 word, then reconstruct its value
-- from the 11-bit exponent and 52-bit fraction (including subnormal values).
CREATE FUNCTION ml_shadow.valid_forecast_grid(
  payload bytea, n smallint, p_home float8, p_draw float8, p_away float8,
  p_over float8, p_btts float8, expected_home float8, expected_away float8
) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  bits bigint;
  exponent integer;
  p float8;
  h integer;
  a integer;
  home float8 := 0;
  draw float8 := 0;
  away float8 := 0;
  over25 float8 := 0;
  btts float8 := 0;
  home_goals float8 := 0;
  away_goals float8 := 0;
  epsilon CONSTANT float8 := 1e-9;
BEGIN
  IF n NOT IN (11,17) OR octet_length(payload) <> n::integer * n * 8 THEN
    RETURN false;
  END IF;
  FOR i IN 0..n*n-1 LOOP
    bits := reverse(substr(payload, 8*i+1, 8))::bigint;
    IF bits IN (0, x'8000000000000000'::bigint) THEN CONTINUE; END IF;
    -- Positive binary64 words sort by value. +1 is the last admissible
    -- word, so this also excludes both infinities and every NaN encoding.
    IF bits < 0 OR bits > x'3ff0000000000000'::bigint THEN RETURN false; END IF;
    exponent := bits >> 52;
    p := (bits & x'000fffffffffffff'::bigint)::float8 / 4503599627370496::float8;
    IF exponent <> 0 THEN p := p + 1; END IF;
    p := p * power(2::float8, greatest(1,exponent) - 1023);
    h := i / n;
    a := i % n;
    IF h > a THEN home := home + p;
    ELSIF h = a THEN draw := draw + p;
    ELSE away := away + p;
    END IF;
    IF h+a >= 3 THEN over25 := over25 + p; END IF;
    IF h > 0 AND a > 0 THEN btts := btts + p; END IF;
    home_goals := home_goals + h*p;
    away_goals := away_goals + a*p;
  END LOOP;
  RETURN abs(home + draw + away - 1) <= epsilon
     AND abs(home - p_home) <= epsilon AND abs(draw - p_draw) <= epsilon AND abs(away - p_away) <= epsilon
     AND abs(over25 - p_over) <= epsilon AND abs(btts - p_btts) <= epsilon
     AND abs(home_goals - expected_home) <= epsilon AND abs(away_goals - expected_away) <= epsilon;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.valid_forecast_grid FROM PUBLIC;

-- A well-formed distribution on the wrong native support cannot be settled.
-- Use the same rule for owner loads, ordinary admission and signed recovery.
CREATE FUNCTION ml_shadow.valid_forecast_support(system_id text, n smallint, m smallint, policy text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT (system_id = 'matchnet_v51' AND n = 17 AND m = 17 AND policy = 'truncate_and_renormalize')
      OR (system_id = 'incumbent_forecast_v4' AND n = 11 AND m = 11 AND policy = 'tail_bin_lumped')
$$;
REVOKE ALL ON FUNCTION ml_shadow.valid_forecast_support FROM PUBLIC;

CREATE TABLE ml_shadow.forecast_issues (
  issue_id uuid PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES ml_shadow.forecast_opportunities(opportunity_id) ON DELETE RESTRICT,
  -- Derived from the immutable opportunity, never taken from the writer.
  experiment_id uuid NOT NULL,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  horizon text NOT NULL,
  is_canonical_primary boolean NOT NULL,
  system_id text NOT NULL CHECK (btrim(system_id) <> ''),
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  input_snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  issued_at timestamptz NOT NULL,
  computed_at timestamptz NOT NULL,
  latest_observation_at timestamptz NOT NULL,
  latest_available_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL CHECK (recorded_at = issued_at),
  filter_state_sha256 bytea NOT NULL CHECK (octet_length(filter_state_sha256) = 32),
  filter_state_uri text NOT NULL CHECK (btrim(filter_state_uri) <> ''),
  calibration_sha256 bytea NOT NULL CHECK (octet_length(calibration_sha256) = 32),
  feature_vector_sha256 bytea NOT NULL CHECK (octet_length(feature_vector_sha256) = 32),
  input_manifest_sha256 bytea NOT NULL CHECK (octet_length(input_manifest_sha256) = 32),
  home_xi_status text NOT NULL CHECK (home_xi_status IN (
    'excluded_j2',
    'confirmed',
    'fallback_missing',
    'probable',
    'unconfirmed',
    'unavailable'
  )),
  away_xi_status text NOT NULL CHECK (away_xi_status IN (
    'excluded_j2',
    'confirmed',
    'fallback_missing',
    'probable',
    'unconfirmed',
    'unavailable'
  )),
  home_xi_published_at timestamptz,
  away_xi_published_at timestamptz,
  home_xi_received_at timestamptz,
  away_xi_received_at timestamptz,
  home_xi_observation_id bigint REFERENCES ml_shadow.lineup_observations(observation_id) ON DELETE RESTRICT,
  away_xi_observation_id bigint REFERENCES ml_shadow.lineup_observations(observation_id) ON DELETE RESTRICT,
  CHECK ((home_xi_status = 'confirmed') = (home_xi_observation_id IS NOT NULL)),
  CHECK ((away_xi_status = 'confirmed') = (away_xi_observation_id IS NOT NULL)),
  lineup_snapshot_sha256 bytea NOT NULL CHECK (octet_length(lineup_snapshot_sha256) = 32),
  fallback_code text,
  fallback_model_id text,
  coverage_flags integer NOT NULL DEFAULT 0 CHECK (coverage_flags >= 0),
  missing_sources text[] NOT NULL DEFAULT '{}'::text[],
  grid_payload bytea NOT NULL,
  grid_sha256 bytea NOT NULL CHECK (octet_length(grid_sha256) = 32),
  grid_format text NOT NULL CHECK (grid_format = 'float64_le'),
  grid_rows smallint NOT NULL CHECK (grid_rows IN (11, 17)),
  grid_cols smallint NOT NULL CHECK (grid_cols IN (11, 17) AND grid_cols = grid_rows),
  tail_policy text NOT NULL CHECK (tail_policy IN ('truncate_and_renormalize', 'tail_bin_lumped')),
  axis_order text NOT NULL CHECK (axis_order = 'row_major_home_away'),
  p_home double precision NOT NULL CHECK (p_home >= 0.0 AND p_home <= 1.0),
  p_draw double precision NOT NULL CHECK (p_draw >= 0.0 AND p_draw <= 1.0),
  p_away double precision NOT NULL CHECK (p_away >= 0.0 AND p_away <= 1.0),
  p_over_25 double precision NOT NULL CHECK (p_over_25 >= 0.0 AND p_over_25 <= 1.0),
  p_btts double precision NOT NULL CHECK (p_btts >= 0.0 AND p_btts <= 1.0),
  expected_home_goals double precision NOT NULL CHECK (expected_home_goals >= 0.0),
  expected_away_goals double precision NOT NULL CHECK (expected_away_goals >= 0.0),
  record_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(record_sha256) = 32),
  idempotency_key text NOT NULL UNIQUE CHECK (btrim(idempotency_key) <> ''),
  writer_version text NOT NULL CHECK (btrim(writer_version) <> ''),
  UNIQUE (opportunity_id, system_id),
  CONSTRAINT forecast_issues_native_support
    CHECK (ml_shadow.valid_forecast_support(system_id, grid_rows, grid_cols, tail_policy)),
  CHECK (octet_length(grid_payload) = grid_rows * grid_cols * 8),
  CHECK (grid_sha256 = sha256(grid_payload)),
  CHECK (abs((p_home + p_draw + p_away) - 1.0) <= 1e-9),
  CHECK (ml_shadow.valid_forecast_grid(grid_payload,grid_rows,p_home,p_draw,p_away,p_over_25,p_btts,
                                       expected_home_goals,expected_away_goals)),
  CHECK (isfinite(issued_at) AND isfinite(computed_at) AND computed_at <= issued_at
         AND isfinite(latest_observation_at) AND latest_observation_at <= issued_at
         AND isfinite(latest_available_at) AND latest_available_at <= issued_at),
  CHECK (home_xi_received_at IS NULL OR home_xi_received_at <= issued_at),
  CHECK (away_xi_received_at IS NULL OR away_xi_received_at <= issued_at),
  CHECK (home_xi_published_at IS NULL OR (home_xi_received_at IS NOT NULL AND home_xi_published_at <= home_xi_received_at)),
  CHECK (away_xi_published_at IS NULL OR (away_xi_received_at IS NOT NULL AND away_xi_published_at <= away_xi_received_at)),
  CHECK (CASE WHEN horizon = 'J2' THEN
           home_xi_status = 'excluded_j2' AND away_xi_status = 'excluded_j2'
           AND home_xi_received_at IS NULL AND away_xi_received_at IS NULL
         ELSE home_xi_status <> 'excluded_j2' AND away_xi_status <> 'excluded_j2' END)
);

-- Schedule revision, opportunity and release are deliberately absent. A unique
-- index arbitrates concurrent inserts even if the two opportunities differ.
CREATE UNIQUE INDEX forecast_issues_one_primary_idx
  ON ml_shadow.forecast_issues (experiment_id, season_id, match_id, horizon, system_id)
  WHERE is_canonical_primary;
CREATE INDEX forecast_issues_archive_idx ON ml_shadow.forecast_issues (match_id);
CREATE INDEX forecast_issues_digest_idx ON ml_shadow.forecast_issues (recorded_at, issue_id);

CREATE INDEX forecast_issues_system_issued_idx
  ON ml_shadow.forecast_issues (system_id, issued_at DESC, issue_id);

CREATE INDEX forecast_issues_release_idx
  ON ml_shadow.forecast_issues (release_id, recorded_at DESC);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.forecast_issues
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_forecast_issues_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_issues
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.forecast_attempts (
  attempt_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES ml_shadow.forecast_opportunities(opportunity_id) ON DELETE RESTRICT,
  system_id text NOT NULL CHECK (btrim(system_id) <> ''),
  release_id uuid REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  worker_id text NOT NULL CHECK (btrim(worker_id) <> ''),
  attempt_no integer NOT NULL CHECK (attempt_no >= 1),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  outcome text NOT NULL CHECK (outcome IN (
    'issued',
    'duplicate_noop',
    'fallback_issued',
    'skipped',
    'failed'
  )),
  error_code text,
  issue_id uuid REFERENCES ml_shadow.forecast_issues(issue_id) ON DELETE RESTRICT,
  CHECK (finished_at >= started_at)
);

CREATE INDEX forecast_attempts_opportunity_idx
  ON ml_shadow.forecast_attempts (opportunity_id, system_id, started_at DESC, attempt_id DESC);
CREATE INDEX forecast_attempts_digest_idx ON ml_shadow.forecast_attempts (started_at);

CREATE TRIGGER reject_forecast_attempts_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_attempts
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.forecast_opportunity_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES ml_shadow.forecast_opportunities(opportunity_id) ON DELETE RESTRICT,
  system_id text CHECK (btrim(system_id) <> ''), -- NULL applies to both systems.
  event_type text NOT NULL CHECK (event_type IN (
    'registered',
    'missed',
    'closed',
    'postponed',
    'cancelled',
    'superseded_schedule',
    'replaced_by',
    'late_confirmed_xi_received',
    'non_exact_kickoff_excluded'
  )),
  replacement_opportunity_id uuid REFERENCES ml_shadow.forecast_opportunities(opportunity_id) ON DELETE RESTRICT,
  reason_code text NOT NULL CHECK (btrim(reason_code) <> ''),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence_sha256 bytea NOT NULL CHECK (octet_length(evidence_sha256) = 32)
);

CREATE INDEX forecast_opportunity_events_opp_idx
  ON ml_shadow.forecast_opportunity_events (opportunity_id, recorded_at DESC, event_id DESC);
CREATE INDEX forecast_opportunity_events_digest_idx ON ml_shadow.forecast_opportunity_events (recorded_at);

CREATE TRIGGER reject_forecast_opportunity_events_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_opportunity_events
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Serialize terminal events with both issuers of this opportunity. A plain
-- NOT EXISTS check alone can miss an uncommitted miss or cancellation.
CREATE FUNCTION ml_shadow.check_forecast_event()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.system_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM ml_shadow.forecast_opportunities o
    JOIN ml_shadow.forecast_experiments e USING (experiment_id)
    WHERE o.opportunity_id = NEW.opportunity_id
      AND NEW.system_id IN (e.challenger_system_id, e.incumbent_system_id)
  ) THEN
    RAISE EXCEPTION 'Unknown forecast system' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.event_type NOT IN ('registered','late_confirmed_xi_received') THEN
    IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
      RAISE EXCEPTION 'Closing opportunities requires READ COMMITTED' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.opportunity_id::text, 234));
    IF NEW.event_type = 'missed' AND EXISTS (
      SELECT FROM ml_shadow.forecast_issues i WHERE i.opportunity_id = NEW.opportunity_id
        AND (NEW.system_id IS NULL OR i.system_id = NEW.system_id)
    ) THEN
      RAISE EXCEPTION 'An issued forecast cannot be missed' USING ERRCODE = 'check_violation';
    END IF;
    NEW.recorded_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_forecast_event FROM PUBLIC;
CREATE TRIGGER check_forecast_event BEFORE INSERT ON ml_shadow.forecast_opportunity_events
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_forecast_event();

-- Both admission overloads must take the same lock as terminal events. Read
-- the partner in a subsequent statement so a wait sees the winning commit.
CREATE FUNCTION ml_shadow.lock_forecast_opportunity(target_opportunity uuid)
RETURNS ml_shadow.forecast_opportunities LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o ml_shadow.forecast_opportunities%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
    RAISE EXCEPTION 'Forecast admission requires READ COMMITTED' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(target_opportunity::text, 234));
  SELECT * INTO STRICT o FROM ml_shadow.forecast_opportunities WHERE opportunity_id = target_opportunity;
  RETURN o;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.lock_forecast_opportunity FROM PUBLIC;

-- Run before archive_removed_match_id so the archive guard sees the real match.
-- Derive the entire uniqueness key, including primary status, even on owner loads.
CREATE FUNCTION ml_shadow.apply_forecast_scope()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog
SET TimeZone = 'UTC' SET bytea_output = 'hex' SET extra_float_digits = 3 AS $$
DECLARE
  o ml_shadow.forecast_opportunities%ROWTYPE;
  schedule ml_shadow.fixture_schedule_revisions%ROWTYPE;
  xi record;
  observation ml_shadow.lineup_observations%ROWTYPE;
  matchnet boolean;
  map_sha bytea;
  map_cutoff timestamptz;
  evidence text;
  squad integer[];
  players integer[] := '{}';
  provider_ids text[] := '{}';
BEGIN
  -- Both admissions already hold the same transaction advisory lock. Serialize
  -- direct owner loads too, without allocating an advisory lock per COPY row.
  IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
    RAISE EXCEPTION 'Forecast admission requires READ COMMITTED' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO STRICT o FROM ml_shadow.forecast_opportunities
    WHERE opportunity_id = NEW.opportunity_id FOR NO KEY UPDATE;
  NEW.experiment_id := o.experiment_id;
  NEW.season_id := o.season_id;
  NEW.match_id := o.match_id;
  NEW.horizon := o.horizon;
  NEW.is_canonical_primary := o.opportunity_kind = 'primary';
  IF NEW.issued_at < o.window_open_at OR NEW.issued_at >
     (CASE WHEN NEW.is_canonical_primary THEN o.target_issue_at ELSE o.scheduled_kickoff_at END) THEN
    RAISE EXCEPTION 'Outside forecast issuance window' USING ERRCODE = 'check_violation';
  END IF;
  -- Both admissions insert here with their own trusted publication stamp.
  -- Resolve the latest revision at that stamp BEFORE comparing IDs, so a
  -- withdrawal hides an earlier confirmation, even with identical clocks.
  IF o.opportunity_kind = 'supplemental_confirmed_xi'
     AND (NEW.home_xi_status,NEW.away_xi_status) IS DISTINCT FROM ('confirmed','confirmed') THEN
    RAISE EXCEPTION 'Supplemental forecast requires both confirmed XIs' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.home_xi_status = 'confirmed' OR NEW.away_xi_status = 'confirmed' THEN
    matchnet := NEW.system_id = 'matchnet_v51' OR EXISTS (
      SELECT FROM ml_shadow.model_releases r WHERE r.release_id = NEW.release_id AND r.program = 'm2_matchnet'
    );
    -- A partial observation is only evidence for an explicit missing-XI
    -- fallback. It must never qualify as a confirmed MatchNet prediction.
    IF matchnet
       AND (NEW.home_xi_status,NEW.away_xi_status) IS DISTINCT FROM ('confirmed','confirmed')
       AND (NEW.fallback_code IS DISTINCT FROM 'MISSING_CONFIRMED_XI'
            OR 'fallback_missing' NOT IN (NEW.home_xi_status,NEW.away_xi_status)) THEN
      RAISE EXCEPTION 'MatchNet requires both confirmed XIs' USING ERRCODE = 'check_violation';
    END IF;
    IF matchnet THEN
      SELECT s.identity_map_sha256,
             least(s.observation_cutoff,NEW.latest_observation_at,NEW.latest_available_at,NEW.issued_at)
        INTO STRICT map_sha,map_cutoff
      FROM ml_shadow.input_snapshots s WHERE s.snapshot_id=NEW.input_snapshot_id;
    END IF;
    SELECT * INTO STRICT schedule FROM ml_shadow.fixture_schedule_revisions
      WHERE season_id=o.season_id AND match_id=o.match_id AND schedule_revision=o.schedule_revision;
    -- ml_ledger.confirmed_lineup_digest: UTC cutoff and ordered home/away
    -- observation IDs plus their immutable provider payload hashes.
    evidence := 'vega:xi:v1|' || to_char(NEW.latest_available_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
    FOR xi IN SELECT * FROM (VALUES
      (1,'home',schedule.home_team_id,NEW.home_xi_status,NEW.home_xi_observation_id,
       NEW.home_xi_published_at,NEW.home_xi_received_at),
      (2,'away',schedule.away_team_id,NEW.away_xi_status,NEW.away_xi_observation_id,
       NEW.away_xi_published_at,NEW.away_xi_received_at)
    ) AS sides(ord,side,team,status,id,published,received) ORDER BY ord LOOP
      IF xi.status <> 'confirmed' THEN
        evidence := evidence || '|-';
        CONTINUE;
      END IF;
      SELECT * INTO observation FROM ml_shadow.lineup_observations l
        WHERE l.season_id=o.season_id AND l.match_id=o.match_id AND l.team_id=xi.team
          AND l.db_recorded_at <= NEW.issued_at
        ORDER BY l.source_revision DESC LIMIT 1;
      IF NOT FOUND OR observation.observation_id IS DISTINCT FROM xi.id
         OR observation.confirmation_status <> 'confirmed' OR observation.side IS DISTINCT FROM xi.side
         OR cardinality(observation.starter_ids) <> 11 OR xi.published IS NULL
         OR observation.provider_published_at IS DISTINCT FROM xi.published
         OR observation.collector_received_at IS DISTINCT FROM xi.received
         OR greatest(observation.db_recorded_at,xi.received) > NEW.latest_available_at THEN
        RAISE EXCEPTION 'Missing, changed, withdrawn or late confirmed XI' USING ERRCODE = 'check_violation';
      END IF;
      IF matchnet THEN
        IF observation.source NOT IN ('opta','opta_f9')
           OR array_ndims(observation.starter_ids) <> 1 OR array_ndims(observation.bench_ids) > 1 THEN
          RAISE EXCEPTION 'Invalid MatchNet XI source or squad' USING ERRCODE = 'check_violation';
        END IF;
        squad := observation.starter_ids || observation.bench_ids;
        -- Both 234 and 238 insert here. Probe by the snapshot digest and
        -- canonical IDs, then compare the key at that exact JSON member.
        -- A set comparison alone would accept a permutation of the keys.
        IF (SELECT count(*) FROM jsonb_object_keys(observation.source_player_ids)) <> cardinality(squad)
           OR (SELECT count(*) FROM ml_shadow.opta_identity_mappings m
               WHERE m.identity_map_sha256=map_sha AND m.entity_type='player'
                 AND m.canonical_id=ANY(squad)
                 AND observation.source_player_ids -> m.canonical_id::text = to_jsonb(m.provider_key)
                 AND m.valid_from<=least(map_cutoff,xi.published,xi.received)
                 AND (m.valid_until IS NULL OR NEW.issued_at<m.valid_until)
                 AND m.bound_at<=NEW.issued_at
                 -- Use 008's key and current-player indexes to detect a
                 -- retirement or reassignment known by the trusted stamp.
                 -- Changes after a signed publication cannot invalidate it.
                 AND NOT EXISTS (
                   SELECT FROM core.provider_ids k
                   WHERE k.entity_type='player' AND k.provider='opta' AND k.provider_key=m.provider_key
                     AND k.updated_at<=NEW.issued_at
                     AND (NOT k.is_current OR k.entity_id<>m.canonical_id OR k.updated_at>m.valid_from)
                 )
                 AND NOT EXISTS (
                   SELECT FROM core.provider_ids p
                   WHERE p.entity_type='player' AND p.provider='opta' AND p.entity_id=m.canonical_id
                     AND p.is_current AND p.updated_at<=NEW.issued_at AND p.provider_key<>m.provider_key
                 )) <> cardinality(squad) THEN
          RAISE EXCEPTION 'Invalid MatchNet XI identity binding' USING ERRCODE = 'check_violation';
        END IF;
        players := players || squad;
        provider_ids := provider_ids || ARRAY(SELECT value FROM jsonb_each_text(observation.source_player_ids));
      END IF;
      evidence := evidence || '|' || observation.observation_id || ':' || encode(observation.payload_sha256,'hex');
    END LOOP;
    -- The primary key probe returns each live canonical player at most once.
    -- Counting both sheets together rejects NULLs, duplicates and bench overlap.
    IF matchnet AND (
         (SELECT count(*) FROM ml_shadow.input_players p
          WHERE p.id = ANY(players) AND p.id > 0 AND p.merged_into IS NULL) <> cardinality(players)
         OR (SELECT count(DISTINCT id) FROM unnest(provider_ids) AS p(id)) <> cardinality(players)
       ) THEN
      RAISE EXCEPTION 'Overlapping or unmapped MatchNet XI squads' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.lineup_snapshot_sha256 IS DISTINCT FROM sha256(convert_to(evidence,'UTF8')) THEN
      RAISE EXCEPTION 'Confirmed XI evidence digest mismatch' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Match ml_settlement._validate_pair exactly, including microseconds. A
  -- claimed digest alone cannot stand in for the partner's confirmed XI IDs.
  IF NEW.is_canonical_primary AND EXISTS (
    SELECT FROM ml_shadow.forecast_issues i
    WHERE i.opportunity_id = NEW.opportunity_id AND i.is_canonical_primary AND i.system_id <> NEW.system_id
      AND (i.latest_observation_at, i.latest_available_at, i.lineup_snapshot_sha256,
           i.home_xi_observation_id, i.away_xi_observation_id) IS DISTINCT FROM
          (NEW.latest_observation_at, NEW.latest_available_at, NEW.lineup_snapshot_sha256,
           NEW.home_xi_observation_id, NEW.away_xi_observation_id)
  ) THEN
    RAISE EXCEPTION 'Unequal evidence cutoffs for paired primary issues' USING ERRCODE = 'check_violation';
  END IF;
  -- The runner cannot prehash a timestamp it does not yet know. The digest
  -- covers every stored field except itself, using the PostgreSQL 18 jsonb
  -- text representation with the settings above, encoded as UTF-8.
  NEW.record_sha256 := sha256(convert_to((to_jsonb(NEW) - 'record_sha256')::text, 'UTF8'));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.apply_forecast_scope FROM PUBLIC;
CREATE TRIGGER apply_forecast_scope BEFORE INSERT ON ml_shadow.forecast_issues
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.apply_forecast_scope();

-- The caller supplies the completed prediction as a typed row, leaving the
-- clocks, record_sha256 and derived scope NULL. Use the function in FROM
-- once to retrieve the immutable row, including its timestamp and digest.
CREATE FUNCTION ml_shadow.admit_forecast_issue(candidate ml_shadow.forecast_issues)
RETURNS ml_shadow.forecast_issues LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  o ml_shadow.forecast_opportunities%ROWTYPE;
  e ml_shadow.forecast_experiments%ROWTYPE;
  schedule ml_shadow.fixture_schedule_revisions%ROWTYPE;
BEGIN
  IF num_nonnulls(candidate.issued_at, candidate.recorded_at, candidate.record_sha256, candidate.experiment_id,
                  candidate.season_id, candidate.match_id, candidate.horizon, candidate.is_canonical_primary) <> 0 THEN
    RAISE EXCEPTION 'Database owns forecast timestamps, digest and scope' USING ERRCODE = 'check_violation';
  END IF;
  o := ml_shadow.lock_forecast_opportunity(candidate.opportunity_id);
  SELECT * INTO STRICT e FROM ml_shadow.forecast_experiments WHERE experiment_id = o.experiment_id;
  IF (candidate.system_id, candidate.release_id) IS DISTINCT FROM (e.challenger_system_id, e.challenger_release_id)
     AND (candidate.system_id, candidate.release_id) IS DISTINCT FROM (e.incumbent_system_id, e.incumbent_release_id) THEN
    RAISE EXCEPTION 'System and release do not match frozen experiment' USING ERRCODE = 'check_violation';
  END IF;
  IF ml_shadow.valid_forecast_support(candidate.system_id, candidate.grid_rows, candidate.grid_cols,
                                      candidate.tail_policy) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unexpected native support or tail policy' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM ml_shadow.require_forecast_releases(ARRAY[candidate.release_id]);
  IF EXISTS (
    SELECT FROM ml_shadow.forecast_opportunity_events ev
    WHERE ev.opportunity_id = o.opportunity_id AND (ev.system_id IS NULL OR ev.system_id = candidate.system_id)
      AND ev.event_type NOT IN ('registered','late_confirmed_xi_received')
  ) THEN
    RAISE EXCEPTION 'Forecast opportunity closed for this system' USING ERRCODE = 'check_violation';
  END IF;

  -- Sample the wall clock after any wait for a competing writer or release
  -- decision. Never use transaction/statement start or the model's compute time.
  candidate.issued_at := clock_timestamp();
  candidate.recorded_at := candidate.issued_at;
  candidate.coverage_flags := coalesce(candidate.coverage_flags, 0);
  candidate.missing_sources := coalesce(candidate.missing_sources, '{}'::text[]);

  -- Select the latest revision *before* checking its status. A cancellation,
  -- imprecise kickoff or withdrawal must not fall through to an older row.
  SELECT * INTO schedule FROM ml_shadow.fixture_schedule_revisions
    WHERE season_id = o.season_id AND match_id = o.match_id
    ORDER BY schedule_revision DESC LIMIT 1;
  IF NOT FOUND OR schedule.schedule_revision <> o.schedule_revision OR schedule.status <> 'not_started'
     OR schedule.kickoff_precision <> 'exact' OR schedule.scheduled_kickoff_at <> o.scheduled_kickoff_at
     OR schedule.schedule_hash <> o.schedule_snapshot_sha256
     OR greatest(schedule.observed_at, schedule.received_at, schedule.db_recorded_at) > candidate.issued_at THEN
    RAISE EXCEPTION 'Missing, changed or inactive forecast schedule' USING ERRCODE = 'check_violation';
  END IF;

  -- The snapshot header addresses the source inventory. Its forecast_input
  -- entry separately pins the archived model input and the opportunity/release
  -- it was prepared for. The two manifest digests need not be identical.
  IF NOT EXISTS (
    SELECT FROM ml_shadow.input_snapshots s JOIN ml_shadow.snapshot_sources src USING (snapshot_id)
    WHERE s.snapshot_id = candidate.input_snapshot_id AND isfinite(s.as_of) AND isfinite(s.observation_cutoff)
      AND s.as_of <= candidate.issued_at AND s.observation_cutoff <= candidate.issued_at
      AND src.source_kind = 'forecast_input' AND src.missing_reason IS NULL
      AND src.source_revision = o.opportunity_id::text || '/' || candidate.release_id::text
      AND src.content_sha256 = candidate.input_manifest_sha256
  ) OR EXISTS (
    SELECT FROM ml_shadow.snapshot_sources src WHERE src.snapshot_id = candidate.input_snapshot_id
      AND greatest(src.latest_event_at,src.latest_published_at,src.latest_received_at) > candidate.issued_at
  ) THEN
    RAISE EXCEPTION 'Missing, unbound or future input snapshot' USING ERRCODE = 'check_violation';
  END IF;

  -- The shared trigger checks the partner and XI under the opportunity lock.
  INSERT INTO ml_shadow.forecast_issues SELECT candidate.* RETURNING * INTO candidate;
  -- An insert can itself wait (e.g. on an uncommitted unique key). Fail
  -- closed if the deadline elapsed while waiting for the insert to finish.
  IF clock_timestamp() > (CASE WHEN candidate.is_canonical_primary THEN o.target_issue_at ELSE o.scheduled_kickoff_at END) THEN
    RAISE EXCEPTION 'Outside forecast issuance window' USING ERRCODE = 'check_violation';
  END IF;
  RETURN candidate;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.admit_forecast_issue(ml_shadow.forecast_issues) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.admit_forecast_issue(ml_shadow.forecast_issues) TO vega_ml_writer;

-- ---------------------------------------------------------------------------
-- 2. Separately Permissioned Outcomes, Benchmarks & Evaluations (vega_ml_evaluator ONLY)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.match_outcomes (
  outcome_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  outcome_revision integer NOT NULL CHECK (outcome_revision >= 1),
  source text NOT NULL CHECK (btrim(source) <> ''),
  status text NOT NULL CHECK (status IN ('finished', 'postponed', 'cancelled', 'abandoned', 'awarded')),
  home_goals_90 smallint CHECK (home_goals_90 IS NULL OR home_goals_90 >= 0),
  away_goals_90 smallint CHECK (away_goals_90 IS NULL OR away_goals_90 >= 0),
  regulation_complete boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source_hash bytea NOT NULL CHECK (octet_length(source_hash) = 32),
  UNIQUE (season_id, match_id, outcome_revision),
  CHECK (
    NOT regulation_complete
    OR (status = 'finished' AND home_goals_90 IS NOT NULL AND away_goals_90 IS NOT NULL)
  )
);

CREATE INDEX match_outcomes_latest_idx
  ON ml_shadow.match_outcomes (season_id, match_id, outcome_revision DESC);
CREATE INDEX match_outcomes_archive_idx ON ml_shadow.match_outcomes (match_id);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.match_outcomes
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_match_outcomes_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.match_outcomes
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.forecast_benchmark_odds (
  benchmark_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  horizon text NOT NULL CHECK (horizon IN ('J2', 'T60', 'closing')),
  bookmaker text NOT NULL CHECK (btrim(bookmaker) <> ''),
  captured_at timestamptz NOT NULL,
  odds_home double precision NOT NULL CHECK (odds_home > 1.0),
  odds_draw double precision NOT NULL CHECK (odds_draw > 1.0),
  odds_away double precision NOT NULL CHECK (odds_away > 1.0),
  p_home_novig double precision NOT NULL CHECK (p_home_novig > 0.0 AND p_home_novig < 1.0),
  p_draw_novig double precision NOT NULL CHECK (p_draw_novig > 0.0 AND p_draw_novig < 1.0),
  p_away_novig double precision NOT NULL CHECK (p_away_novig > 0.0 AND p_away_novig < 1.0),
  overround double precision NOT NULL CHECK (overround > 0.0),
  source_hash bytea NOT NULL CHECK (octet_length(source_hash) = 32),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (season_id, match_id, horizon, bookmaker, captured_at),
  CHECK (abs((p_home_novig + p_draw_novig + p_away_novig) - 1.0) <= 1e-6)
);

CREATE INDEX forecast_benchmark_odds_match_idx
  ON ml_shadow.forecast_benchmark_odds (season_id, match_id, horizon, captured_at DESC);
CREATE INDEX forecast_benchmark_odds_archive_idx ON ml_shadow.forecast_benchmark_odds (match_id);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.forecast_benchmark_odds
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_forecast_benchmark_odds_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_benchmark_odds
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.forecast_benchmark_predictions (
  prediction_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  horizon text NOT NULL CHECK (horizon IN ('J2', 'T60', 'closing')),
  provider text NOT NULL CHECK (btrim(provider) <> ''),
  captured_at timestamptz NOT NULL,
  p_home double precision NOT NULL CHECK (p_home > 0.0 AND p_home < 1.0),
  p_draw double precision NOT NULL CHECK (p_draw > 0.0 AND p_draw < 1.0),
  p_away double precision NOT NULL CHECK (p_away > 0.0 AND p_away < 1.0),
  p_over_25 double precision CHECK (p_over_25 IS NULL OR (p_over_25 > 0.0 AND p_over_25 < 1.0)),
  p_btts double precision CHECK (p_btts IS NULL OR (p_btts > 0.0 AND p_btts < 1.0)),
  source_hash bytea NOT NULL CHECK (octet_length(source_hash) = 32),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (season_id, match_id, horizon, provider, captured_at),
  CHECK (abs((p_home + p_draw + p_away) - 1.0) <= 1e-6)
);

CREATE INDEX forecast_benchmark_predictions_match_idx
  ON ml_shadow.forecast_benchmark_predictions (season_id, match_id, horizon, captured_at DESC);
CREATE INDEX forecast_benchmark_predictions_archive_idx ON ml_shadow.forecast_benchmark_predictions (match_id);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.forecast_benchmark_predictions
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_forecast_benchmark_predictions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_benchmark_predictions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.forecast_evaluations (
  evaluation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id uuid NOT NULL REFERENCES ml_shadow.forecast_issues(issue_id) ON DELETE RESTRICT,
  outcome_id bigint NOT NULL REFERENCES ml_shadow.match_outcomes(outcome_id) ON DELETE RESTRICT,
  horizon text NOT NULL,
  system_id text NOT NULL,
  evaluation_version text NOT NULL CHECK (btrim(evaluation_version) <> ''),
  included_in_primary boolean NOT NULL,
  inclusion_reason text NOT NULL CHECK (btrim(inclusion_reason) <> ''),
  ll_1x2 double precision CHECK (ll_1x2 IS NULL OR ll_1x2 >= 0.0),
  ll_score_common_11 double precision CHECK (ll_score_common_11 IS NULL OR ll_score_common_11 >= 0.0),
  ll_score_native double precision CHECK (ll_score_native IS NULL OR ll_score_native >= 0.0),
  ll_ou25 double precision CHECK (ll_ou25 IS NULL OR ll_ou25 >= 0.0),
  ll_btts double precision CHECK (ll_btts IS NULL OR ll_btts >= 0.0),
  brier_1x2 double precision CHECK (brier_1x2 IS NULL OR (brier_1x2 >= 0.0 AND brier_1x2 <= 2.0)),
  evaluated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issue_id, outcome_id, evaluation_version)
);

CREATE INDEX forecast_evaluations_version_idx
  ON ml_shadow.forecast_evaluations (evaluation_version, evaluated_at DESC, evaluation_id);

-- A regulation result is shared across systems and horizons. Derive those
-- dimensions from the issue and check both parts of the outcome fixture key.
CREATE FUNCTION ml_shadow.check_forecast_evaluation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  scope record;
BEGIN
  SELECT i.horizon, i.system_id, i.is_canonical_primary, m.regulation_complete INTO scope
    FROM ml_shadow.forecast_issues i
    JOIN ml_shadow.match_outcomes m USING (season_id, match_id)
    WHERE i.issue_id = NEW.issue_id AND m.outcome_id = NEW.outcome_id;
  IF NOT FOUND OR (NEW.horizon IS NOT NULL AND NEW.horizon <> scope.horizon)
     OR (NEW.system_id IS NOT NULL AND NEW.system_id <> scope.system_id)
     OR (NEW.included_in_primary AND NOT (scope.is_canonical_primary AND scope.regulation_complete)) THEN
    RAISE EXCEPTION 'Inconsistent forecast settlement' USING ERRCODE = 'check_violation';
  END IF;
  NEW.horizon := scope.horizon;
  NEW.system_id := scope.system_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_forecast_evaluation FROM PUBLIC;
CREATE TRIGGER check_forecast_evaluation BEFORE INSERT ON ml_shadow.forecast_evaluations
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_forecast_evaluation();

CREATE TRIGGER reject_forecast_evaluations_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_evaluations
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 3. Strict Least-Privilege & ZERO-ODDS Role Separation
-- ---------------------------------------------------------------------------

REVOKE ALL ON
  ml_shadow.forecast_experiments,
  ml_shadow.forecast_opportunities,
  ml_shadow.forecast_issues,
  ml_shadow.forecast_attempts,
  ml_shadow.forecast_opportunity_events,
  ml_shadow.match_outcomes,
  ml_shadow.forecast_benchmark_odds,
  ml_shadow.forecast_benchmark_predictions,
  ml_shadow.forecast_evaluations
FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_inference, vega_ml_writer,
     vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;

REVOKE ALL ON SEQUENCE
  ml_shadow.forecast_attempts_attempt_id_seq,
  ml_shadow.forecast_opportunity_events_event_id_seq,
  ml_shadow.match_outcomes_outcome_id_seq,
  ml_shadow.forecast_benchmark_odds_benchmark_id_seq,
  ml_shadow.forecast_benchmark_predictions_prediction_id_seq,
  ml_shadow.forecast_evaluations_evaluation_id_seq
FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_inference, vega_ml_writer,
     vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;

-- Identity defaults work without direct access to the underlying sequences.
-- Only the definer functions above may register experiments and insert issues.
GRANT SELECT ON ml_shadow.forecast_experiments TO vega_ml_release_admin;
GRANT INSERT ON
  ml_shadow.forecast_opportunities,
  ml_shadow.forecast_attempts
TO vega_ml_writer;
GRANT INSERT (opportunity_id, system_id, event_type, replacement_opportunity_id, reason_code, evidence_sha256)
  ON ml_shadow.forecast_opportunity_events TO vega_ml_writer;

GRANT SELECT ON
  ml_shadow.forecast_experiments,
  ml_shadow.forecast_opportunities,
  ml_shadow.forecast_issues,
  ml_shadow.forecast_attempts,
  ml_shadow.forecast_opportunity_events
TO vega_ml_inference, vega_ml_writer, vega_ml_evaluator;

GRANT SELECT, INSERT ON
  ml_shadow.match_outcomes,
  ml_shadow.forecast_benchmark_odds,
  ml_shadow.forecast_benchmark_predictions,
  ml_shadow.forecast_evaluations
TO vega_ml_evaluator;
