-- Vega-LEM v5.1. Offline because the sidecars reference existing shadow tables.
-- Facts are append-only. Import counters and publication are controlled by the
-- database so inference cannot mistake a committed microbatch for a whole file.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ml_shadow.lem_import_runs (
  import_run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL,
  artifact_name text NOT NULL,
  regime text NOT NULL,
  source_artifact_sha256 bytea NOT NULL CHECK (octet_length(source_artifact_sha256) = 32),
  identity_map_sha256 bytea NOT NULL CHECK (octet_length(identity_map_sha256) = 32),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed','failed')),
  expected_rows bigint NOT NULL CHECK (expected_rows > 0),
  ingested_rows bigint NOT NULL DEFAULT 0 CHECK (ingested_rows >= 0),
  excluded_rows bigint NOT NULL DEFAULT 0 CHECK (excluded_rows >= 0),
  duplicate_rows bigint NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  writer_pid integer NOT NULL DEFAULT pg_backend_pid(),
  FOREIGN KEY (release_id,artifact_name) REFERENCES ml_shadow.release_artifacts(release_id,artifact_name),
  UNIQUE (release_id,artifact_name),
  CHECK ((artifact_name IN ('matchnet_bridge_shots_v5_1',
                            'chronological_player_club_reps_v5_1',
                            'chronological_player_club_reps_v5_1_contributions',
                            'chronological_player_club_reps_v5_1_neural',
                            'chronological_player_club_reps_v5_1_neural_contributions')
          AND regime = 'historical_asof')
      OR (artifact_name = 'matchnet_bridge_shots_v5_1_production_frozen' AND regime = 'production_frozen')),
  CHECK (ingested_rows + excluded_rows <= expected_rows),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  CHECK (status <> 'completed' OR (ingested_rows + excluded_rows = expected_rows AND duplicate_rows = 0))
);

-- The importer holds a session advisory lock over the short transactions. A
-- disconnected worker leaves a reusable, unpublished run with exact counters.
CREATE FUNCTION ml_shadow.begin_lem_import(
  rid uuid, artifact text, expected_regime text, digest bytea, map_digest bytea, expected bigint
) RETURNS ml_shadow.lem_import_runs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  run ml_shadow.lem_import_runs;
BEGIN
  -- Also guard the SQL entry point when another session holds the importer
  -- lock. A direct invocation must not take over a live worker's counters.
  IF NOT pg_try_advisory_xact_lock(hashtextextended(rid::text || ':' || artifact,235)) THEN
    RAISE EXCEPTION 'LEM import already active' USING ERRCODE='lock_not_available';
  END IF;
  IF NOT EXISTS (
    SELECT FROM ml_shadow.model_releases r
    JOIN ml_shadow.release_artifacts a ON a.release_id=r.release_id
    JOIN ml_shadow.release_artifacts m ON m.release_id=r.release_id
    WHERE r.release_id=rid AND r.program='m1_lem' AND r.model_version='vega-lem-v5.1'
      AND r.schema_version='5.1' AND r.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'
      AND a.artifact_name=artifact AND a.sha256=digest AND a.row_count=expected AND a.regime=expected_regime
      AND m.artifact_name='lem_identity_snapshot_v5_1' AND m.regime='historical_asof' AND m.sha256=map_digest
      AND ml_shadow.release_permitted(rid, CASE WHEN a.regime='historical_asof'
                                               THEN 'historical_asof' ELSE 'completed_match_serving' END)
  ) THEN
    RAISE EXCEPTION 'Unapproved LEM release, artifact or identity map' USING ERRCODE='check_violation';
  END IF;
  INSERT INTO ml_shadow.lem_import_runs
    (release_id,artifact_name,regime,source_artifact_sha256,identity_map_sha256,expected_rows)
  VALUES (rid,artifact,expected_regime,digest,map_digest,expected)
  ON CONFLICT (release_id,artifact_name) DO NOTHING RETURNING * INTO run;
  IF NOT FOUND THEN
    SELECT * INTO STRICT run FROM ml_shadow.lem_import_runs
      WHERE release_id=rid AND artifact_name=artifact;
    IF run.status <> 'completed' THEN
      UPDATE ml_shadow.lem_import_runs SET status='in_progress', writer_pid=pg_backend_pid(), duplicate_rows=0
        WHERE import_run_id=run.import_run_id RETURNING * INTO run;
    END IF;
  END IF;
  RETURN run;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.begin_lem_import FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.begin_lem_import TO vega_ml_writer;

-- Count only physical inserts. The AFTER STATEMENT transition relation is
-- bounded by the COPY microbatch. A missing optional identity is diagnostic,
-- whereas an unresolved match or a missing clock excludes the whole shot.
CREATE FUNCTION ml_shadow.account_lem_batch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  run ml_shadow.lem_import_runs;
  ingested bigint := 0;
  excluded bigint := 0;
  invalid boolean;
BEGIN
  IF TG_RELID NOT IN ('ml_shadow.shot_predictions'::regclass, 'ml_shadow.ingestion_exclusions'::regclass,
                      'ml_shadow.representation_snapshots'::regclass, 'ml_shadow.representation_contributions'::regclass) THEN
    RAISE EXCEPTION 'Unexpected LEM target';
  END IF;
  SELECT * INTO run FROM ml_shadow.lem_import_runs
    WHERE import_run_id=(SELECT import_run_id FROM added WHERE import_run_id IS NOT NULL LIMIT 1)
    FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME IN ('representation_snapshots','representation_contributions') THEN
    SELECT count(*), bool_or((import_run_id,release_id,artifact_sha256,
           'chronological_player_club_reps_v5_1' || CASE family WHEN 'B' THEN '_neural' ELSE '' END ||
           CASE TG_TABLE_NAME WHEN 'representation_contributions' THEN '_contributions' ELSE '' END)
           IS DISTINCT FROM (run.import_run_id,run.release_id,run.source_artifact_sha256,run.artifact_name))
      INTO ingested,invalid FROM added;
  ELSIF run.artifact_name NOT IN ('matchnet_bridge_shots_v5_1','matchnet_bridge_shots_v5_1_production_frozen') THEN
    RAISE EXCEPTION 'Invalid LEM import target' USING ERRCODE='check_violation';
  ELSIF TG_TABLE_NAME='shot_predictions' THEN
    SELECT count(*), bool_or((import_run_id,release_id,regime,identity_map_sha256,source_artifact_sha256)
           IS DISTINCT FROM (run.import_run_id,run.release_id,run.regime,run.identity_map_sha256,run.source_artifact_sha256))
      INTO ingested,invalid FROM added;
  ELSE
    SELECT count(*) FILTER (WHERE exclusion_reason IN ('UNRESOLVED_MATCH_ID','missing_verified_match_end')),
           bool_or((import_run_id,release_id,artifact_name,source_artifact_sha256)
           IS DISTINCT FROM (run.import_run_id,run.release_id,run.artifact_name,run.source_artifact_sha256))
      INTO excluded,invalid FROM added;
  END IF;
  IF invalid OR run.status <> 'in_progress' OR run.writer_pid <> pg_backend_pid() THEN
    RAISE EXCEPTION 'Invalid or closed LEM import' USING ERRCODE='check_violation';
  END IF;
  IF ingested + excluded > 0 THEN
    UPDATE ml_shadow.lem_import_runs SET ingested_rows=ingested_rows+ingested, excluded_rows=excluded_rows+excluded
      WHERE import_run_id=run.import_run_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.account_lem_batch FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.account_lem_batch TO vega_ml_writer;

CREATE FUNCTION ml_shadow.finish_lem_import(
  run_id uuid, success boolean, digest bytea, map_digest bytea,
  streamed bigint, admitted bigint, dropped bigint, duplicates bigint
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  run ml_shadow.lem_import_runs;
BEGIN
  SELECT * INTO STRICT run FROM ml_shadow.lem_import_runs WHERE import_run_id=run_id FOR UPDATE;
  IF run.status <> 'in_progress' OR run.writer_pid <> pg_backend_pid() THEN
    RAISE EXCEPTION 'Inactive LEM import' USING ERRCODE='check_violation';
  END IF;
  IF success THEN
    -- Serialize the final eligibility check with release/gate/parent changes.
    PERFORM 1 FROM ml_shadow.model_releases WHERE release_id=run.release_id FOR SHARE;
    PERFORM 1 FROM ml_shadow.model_releases WHERE release_id IN
      (SELECT unnest(parent_release_ids) FROM ml_shadow.model_releases WHERE release_id=run.release_id)
      ORDER BY release_id FOR SHARE;
    IF (digest,map_digest,streamed,admitted,dropped,duplicates)
       IS DISTINCT FROM (run.source_artifact_sha256,run.identity_map_sha256,run.expected_rows,
                         run.ingested_rows,run.excluded_rows,0::bigint)
       OR NOT ml_shadow.release_permitted(run.release_id, CASE WHEN run.regime='historical_asof'
                                              THEN 'historical_asof' ELSE 'completed_match_serving' END) THEN
      RAISE EXCEPTION 'LEM reconciliation failed' USING ERRCODE='check_violation';
    END IF;
  END IF;
  UPDATE ml_shadow.lem_import_runs SET status=CASE WHEN success THEN 'completed' ELSE 'failed' END,
    completed_at=CASE WHEN success THEN clock_timestamp() END, duplicate_rows=duplicates
    WHERE import_run_id=run_id;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.finish_lem_import FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.finish_lem_import TO vega_ml_writer;

-- ---------------------------------------------------------------------------
-- 1. Shot Predictions Sidecar (independent v4 xG & nested v5 PSxG; no realized goals)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.shot_predictions (
  import_run_id uuid NOT NULL REFERENCES ml_shadow.lem_import_runs(import_run_id),
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  regime text NOT NULL CHECK (regime IN (
    'historical_asof',
    'production_frozen'
  )),
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  event_key text NOT NULL CHECK (btrim(event_key) <> ''),
  shot_no smallint CHECK (shot_no IS NULL OR shot_no >= 0),
  team_id integer,
  shooter_id integer,
  goalkeeper_id integer,
  period_id smallint NOT NULL CHECK (period_id >= 1),
  event_at timestamptz,
  has_valid_gm102 boolean NOT NULL,
  is_on_target boolean NOT NULL,
  is_penalty boolean NOT NULL,
  xg double precision NOT NULL CHECK (xg >= 0.0 AND xg <= 1.0),
  psxg double precision CHECK (psxg IS NULL OR (psxg >= 0.0 AND psxg <= 1.0)),
  xg_recipe text NOT NULL CHECK (btrim(xg_recipe) <> ''),
  psxg_recipe text NOT NULL CHECK (btrim(psxg_recipe) <> ''),
  fit_end date NOT NULL,
  match_final_at timestamptz NOT NULL CHECK (isfinite(match_final_at)),
  source_receipt_at timestamptz NOT NULL CHECK (isfinite(source_receipt_at)),
  available_at timestamptz GENERATED ALWAYS AS (greatest(match_final_at,source_receipt_at)) STORED NOT NULL,
  CHECK ((regime='historical_asof' AND xg_recipe='rolling_geometry_EB_51:xg'
          AND psxg_recipe='rolling_geometry_EB_51:psxg')
      OR (regime='production_frozen' AND xg_recipe='v4_stack_xg' AND psxg_recipe='v5_nested_stack_psxg')),
  identity_map_sha256 bytea NOT NULL CHECK (octet_length(identity_map_sha256) = 32),
  source_artifact_sha256 bytea NOT NULL CHECK (octet_length(source_artifact_sha256) = 32),
  quality_flags integer NOT NULL DEFAULT 0 CHECK (quality_flags >= 0),
  PRIMARY KEY (season_id, match_id, event_key, release_id, regime),
  -- Invalid post-shot goalmouth placements must remain NULL (Vega-LEM v5.1 contract).
  CHECK (has_valid_gm102 OR psxg IS NULL)
);

CREATE INDEX shot_predictions_archive_idx ON ml_shadow.shot_predictions (match_id);
CREATE INDEX shot_predictions_release_match_idx
  ON ml_shadow.shot_predictions (release_id, regime, season_id, match_id);

CREATE INDEX shot_predictions_goalkeeper_idx
  ON ml_shadow.shot_predictions (release_id, regime, goalkeeper_id, season_id)
  WHERE goalkeeper_id IS NOT NULL;

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.shot_predictions
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_shot_predictions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.shot_predictions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 2. Gate A Ingestion Exclusions Audit (unresolved identities & coverage drops)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.ingestion_exclusions (
  exclusion_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_run_id uuid REFERENCES ml_shadow.lem_import_runs(import_run_id),
  CHECK (import_run_id IS NOT NULL OR artifact_name NOT IN
         ('matchnet_bridge_shots_v5_1','matchnet_bridge_shots_v5_1_production_frozen')),
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  artifact_name text NOT NULL CHECK (btrim(artifact_name) <> ''),
  source_key text NOT NULL CHECK (btrim(source_key) <> ''),
  exclusion_reason text NOT NULL CHECK (btrim(exclusion_reason) <> ''),
  raw_entity_kind text NOT NULL CHECK (btrim(raw_entity_kind) <> ''),
  raw_entity_key text NOT NULL CHECK (btrim(raw_entity_key) <> ''),
  source_artifact_sha256 bytea NOT NULL CHECK (octet_length(source_artifact_sha256) = 32),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_id, artifact_name, source_key, exclusion_reason, raw_entity_kind, raw_entity_key)
);

CREATE INDEX ingestion_exclusions_release_idx
  ON ml_shadow.ingestion_exclusions (release_id, artifact_name, exclusion_reason);

CREATE TRIGGER reject_ingestion_exclusions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.ingestion_exclusions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TRIGGER account_shot_batch AFTER INSERT ON ml_shadow.shot_predictions
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION ml_shadow.account_lem_batch();
CREATE TRIGGER account_exclusion_batch AFTER INSERT ON ml_shadow.ingestion_exclusions
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION ml_shadow.account_lem_batch();

-- Keep the existing table names for consumers. Only the writer can examine
-- incomplete rows to recover a prior attempt. Revoke serving on release withdrawal.
ALTER TABLE ml_shadow.shot_predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ml_shadow.ingestion_exclusions ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_shots ON ml_shadow.shot_predictions TO vega_ml_writer USING (true);
CREATE POLICY writer_exclusions ON ml_shadow.ingestion_exclusions TO vega_ml_writer USING (true);
CREATE POLICY published_shots ON ml_shadow.shot_predictions FOR SELECT TO vega_ml_inference, vega_ml_evaluator
  USING (import_run_id IN (
    SELECT r.import_run_id FROM ml_shadow.lem_import_runs r WHERE r.status='completed'
      AND ml_shadow.release_permitted(r.release_id, CASE WHEN r.regime='historical_asof'
                                      THEN 'historical_asof' ELSE 'completed_match_serving' END)));
CREATE POLICY published_exclusions ON ml_shadow.ingestion_exclusions FOR SELECT TO vega_ml_inference, vega_ml_evaluator
  USING (import_run_id IS NULL OR import_run_id IN (
    SELECT r.import_run_id FROM ml_shadow.lem_import_runs r WHERE r.status='completed'
      AND ml_shadow.release_permitted(r.release_id, CASE WHEN r.regime='historical_asof'
                                      THEN 'historical_asof' ELSE 'completed_match_serving' END)));

-- ---------------------------------------------------------------------------
-- 3. Goalkeeper Fisher-EB Match Evidence & Frozen-Prior Profiles (Astra §13.2)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.goalkeeper_match_evidence (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  regime text NOT NULL CHECK (regime IN ('historical_asof','production_frozen')),
  universe text NOT NULL CHECK (universe IN ('men','women','international_men','international_women')),
  prior_version text NOT NULL CHECK (btrim(prior_version) <> ''),
  goalkeeper_id integer,
  eligible_shots integer NOT NULL CHECK (eligible_shots >= 0),
  unattributed_shots integer NOT NULL DEFAULT 0 CHECK (unattributed_shots >= 0),
  penalty_policy text NOT NULL CHECK (penalty_policy IN ('exclude_penalties', 'include_penalties')),
  score_sum double precision NOT NULL,
  fisher_information double precision NOT NULL CHECK (fisher_information >= 0.0),
  score_variance double precision NOT NULL CHECK (score_variance >= 0.0),
  as_of timestamptz NOT NULL,
  source_hash bytea NOT NULL CHECK (octet_length(source_hash) = 32),
  -- A single NULL-keeper row holds the unattributed match total for this cohort.
  UNIQUE NULLS NOT DISTINCT (release_id, regime, universe, prior_version, season_id, match_id, goalkeeper_id, penalty_policy),
  CHECK ((goalkeeper_id IS NOT NULL AND unattributed_shots=0)
      OR (goalkeeper_id IS NULL AND unattributed_shots>0 AND eligible_shots=0
          AND score_sum=0 AND fisher_information=0 AND score_variance=0))
);

CREATE INDEX goalkeeper_match_evidence_archive_idx ON ml_shadow.goalkeeper_match_evidence (match_id);
COMMENT ON COLUMN ml_shadow.goalkeeper_match_evidence.score_sum IS
  'Sum of realized goal minus PSxG. Negative scores mean fewer goals conceded than expected.';
CREATE INDEX goalkeeper_match_evidence_gk_idx
  ON ml_shadow.goalkeeper_match_evidence (release_id, regime, universe, prior_version, goalkeeper_id, as_of DESC);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.goalkeeper_match_evidence
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_goalkeeper_match_evidence_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.goalkeeper_match_evidence
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.goalkeeper_profiles (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  player_id integer NOT NULL,
  universe text NOT NULL CHECK (universe IN ('men', 'women', 'international_men', 'international_women')),
  role text NOT NULL DEFAULT 'goalkeeper' CHECK (role = 'goalkeeper'),
  eligible_shots integer NOT NULL CHECK (eligible_shots >= 0),
  effective_information double precision NOT NULL CHECK (effective_information >= 0.0),
  theta_raw double precision,
  theta_eb double precision NOT NULL,
  posterior_sd double precision NOT NULL CHECK (posterior_sd > 0.0),
  regime text NOT NULL CHECK (regime IN ('historical_asof','production_frozen')),
  prior_version text NOT NULL CHECK (btrim(prior_version) <> ''),
  prior_id text NOT NULL CHECK (btrim(prior_id) <> ''),
  prior_precision double precision NOT NULL CHECK (prior_precision > 0.0 AND prior_precision < 'Infinity'),
  -- PG18 has isfinite for temporal types. This also excludes float8 NaN and both infinities.
  prior_mean double precision NOT NULL DEFAULT 0.0 CHECK (abs(prior_mean) < 'Infinity'),
  CHECK ((prior_version <> 'gk_fisher_eb_v3_1_dev' AND prior_id <> 'v31_dev_919') OR
         (prior_version='gk_fisher_eb_v3_1_dev' AND prior_id='v31_dev_919'
          AND prior_precision=1::float8 / 0.023257::float8 AND prior_mean=-0.015453::float8
          AND penalty_policy='exclude_penalties')),
  penalty_policy text NOT NULL CHECK (penalty_policy IN ('exclude_penalties','include_penalties')),
  coverage_status text NOT NULL CHECK (coverage_status IN ('sufficient', 'low_information', 'unmeasured')),
  CHECK (effective_information < 'Infinity' AND abs(theta_eb) < 'Infinity' AND posterior_sd < 'Infinity'
         AND (effective_information=0 OR (theta_raw IS NOT NULL AND abs(theta_raw) < 'Infinity'
              AND abs(theta_eb - (theta_raw * effective_information + prior_precision * prior_mean)
                                 / (effective_information + prior_precision)) < 1e-12))),
  PRIMARY KEY (release_id, snapshot_id, player_id, universe, regime, prior_version)
);

CREATE INDEX goalkeeper_profiles_prior_idx
  ON ml_shadow.goalkeeper_profiles (release_id, regime, universe, prior_version);
COMMENT ON COLUMN ml_shadow.goalkeeper_profiles.theta_eb IS
  'Shrunken log-odds shift for conceding a goal. Negative favors the goalkeeper.';

-- A direct insert must respect the same population freeze as the batch builder.
CREATE FUNCTION ml_shadow.guard_keeper_prior() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  prior record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|',NEW.release_id,NEW.regime,NEW.universe,NEW.prior_version),235));
  SELECT prior_id,prior_precision,prior_mean,penalty_policy INTO prior
  FROM ml_shadow.goalkeeper_profiles
  WHERE release_id=NEW.release_id AND regime=NEW.regime AND universe=NEW.universe AND prior_version=NEW.prior_version LIMIT 1;
  IF FOUND AND prior IS DISTINCT FROM ROW(NEW.prior_id,NEW.prior_precision,NEW.prior_mean,NEW.penalty_policy) THEN
    RAISE EXCEPTION 'Frozen goalkeeper prior cannot change' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.guard_keeper_prior FROM PUBLIC;
CREATE TRIGGER guard_keeper_prior BEFORE INSERT ON ml_shadow.goalkeeper_profiles
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.guard_keeper_prior();

CREATE TRIGGER reject_goalkeeper_profiles_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.goalkeeper_profiles
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 4. Distinct Player Contribution Estimands (Astra §13.3 — never conflated)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.player_contributions (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  player_id integer NOT NULL,
  club_spell_id text NOT NULL CHECK (btrim(club_spell_id) <> ''),
  role_group text NOT NULL CHECK (btrim(role_group) <> ''),
  metric_id text NOT NULL CHECK (metric_id IN (
    'lem_vaep_spadl',
    'lem_vaep_opponent_adjusted',
    'atomic_receiving_contribution',
    'reception_opportunity',
    'conditional_receiving_execution'
  )),
  eligible_actions integer NOT NULL CHECK (eligible_actions >= 0),
  eligible_minutes double precision CHECK (eligible_minutes IS NULL OR eligible_minutes >= 0.0),
  raw_value double precision,
  shrunken_value double precision NOT NULL,
  posterior_se double precision CHECK (posterior_se IS NULL OR posterior_se >= 0.0),
  unit text NOT NULL CHECK (btrim(unit) <> ''),
  denominator_kind text NOT NULL CHECK (btrim(denominator_kind) <> ''),
  estimated_opportunity double precision,
  conditional_execution_residual double precision,
  competition_scope text NOT NULL CHECK (btrim(competition_scope) <> ''),
  fixture_set_sha256 bytea NOT NULL CHECK (octet_length(fixture_set_sha256) = 32),
  is_strict_asof boolean NOT NULL,
  evidence_status text NOT NULL CHECK (evidence_status IN (
    'supported',
    'descriptive_research_only',
    'exploratory',
    'withheld'
  )),
  research_arm text,
  research_split text,
  research_available_at timestamptz,
  research_regime text,
  CHECK (metric_id <> 'atomic_receiving_contribution' OR
         (NOT is_strict_asof AND evidence_status='descriptive_research_only'
          AND research_arm IS NOT DISTINCT FROM 'opp_adj__atomic_a2_split50'
          AND research_regime IS NOT DISTINCT FROM 'research_replay'
          AND research_split IS NOT NULL AND research_split IN ('dev','dev2','locked_test_v3')
          AND research_available_at >= CASE research_split
                WHEN 'dev' THEN timestamptz '2026-01-01 00:00Z'
                WHEN 'dev2' THEN timestamptz '2026-07-01 00:00Z'
                WHEN 'locked_test_v3' THEN timestamptz '2026-12-08 00:00Z' END
          AND research_available_at IS NOT NULL AND isfinite(research_available_at))),
  PRIMARY KEY (release_id, snapshot_id, player_id, club_spell_id, role_group, metric_id)
);

-- A2 has its own unique split/player key. Overlapping the general metric
-- index here can scan the entire split for each player before autoanalyze.
CREATE INDEX player_contributions_metric_idx
  ON ml_shadow.player_contributions (release_id, snapshot_id, metric_id, role_group)
  WHERE metric_id <> 'atomic_receiving_contribution';
CREATE UNIQUE INDEX player_contributions_a2_idx
  ON ml_shadow.player_contributions (release_id, snapshot_id, research_split, player_id)
  WHERE metric_id='atomic_receiving_contribution';

ALTER TABLE ml_shadow.player_contributions ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_metrics ON ml_shadow.player_contributions TO vega_ml_writer USING (true);
CREATE POLICY inference_metrics ON ml_shadow.player_contributions FOR SELECT TO vega_ml_inference
  USING (metric_id <> 'atomic_receiving_contribution');
CREATE POLICY evaluator_metrics ON ml_shadow.player_contributions FOR SELECT TO vega_ml_evaluator
  USING (metric_id <> 'atomic_receiving_contribution' OR
         ml_shadow.release_permitted(release_id,'retrospective_research'));

CREATE TRIGGER reject_player_contributions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.player_contributions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 5. Family A & Family B Representation Snapshots (Astra §13.4)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.representation_snapshots (
  import_run_id uuid NOT NULL REFERENCES ml_shadow.lem_import_runs(import_run_id),
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  family text NOT NULL CHECK (family IN ('A', 'B')),
  as_of_utc timestamptz NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('player', 'club_role')),
  entity_id integer NOT NULL,
  role_group text NOT NULL CHECK (btrim(role_group) <> ''),
  occupancy_vec double precision[] NOT NULL CHECK (array_length(occupancy_vec, 1) = 16),
  choice_vec double precision[] NOT NULL CHECK (array_length(choice_vec, 1) = 8),
  state_prob_vec double precision[] NOT NULL CHECK (array_length(state_prob_vec, 1) = 16),
  exec_vec double precision[] NOT NULL CHECK (array_length(exec_vec, 1) = 16),
  exec_per_100 double precision NOT NULL,
  n_actions_prior integer NOT NULL CHECK (n_actions_prior >= 0),
  posterior_se_bound double precision NOT NULL CHECK (posterior_se_bound >= 0.0),
  coverage_status text NOT NULL CHECK (btrim(coverage_status) <> ''),
  role_vintage date NOT NULL,
  encoder_version text NOT NULL CHECK (btrim(encoder_version) <> ''),
  encoder_train_end date,
  basis_fit_end date,
  baseline_fit_end date,
  latest_source_event_utc timestamptz NOT NULL,
  artifact_sha256 bytea NOT NULL CHECK (octet_length(artifact_sha256) = 32),
  contribution_sha256 bytea NOT NULL CHECK (octet_length(contribution_sha256) = 32),
  PRIMARY KEY (release_id, family, as_of_utc, entity_type, entity_id, role_group),
  CHECK (latest_source_event_utc <= as_of_utc),
  CHECK (role_vintage <= (as_of_utc AT TIME ZONE 'UTC')::date),
  CHECK (basis_fit_end IS NULL OR basis_fit_end < (as_of_utc AT TIME ZONE 'UTC')::date),
  CHECK (baseline_fit_end IS NULL OR baseline_fit_end < (as_of_utc AT TIME ZONE 'UTC')::date),
  CHECK (encoder_train_end IS NULL OR encoder_train_end < (as_of_utc AT TIME ZONE 'UTC')::date),
  -- Never backdate Family B neural hazard representations to pre-2026 Family A dates.
  CHECK (family <> 'B' OR (as_of_utc AT TIME ZONE 'UTC')::date >= DATE '2026-03-31')
);

CREATE INDEX representation_snapshots_lookup_idx
  ON ml_shadow.representation_snapshots (release_id, family, entity_type, entity_id, role_group, as_of_utc DESC);
CREATE UNIQUE INDEX representation_snapshots_player_idx
  ON ml_shadow.representation_snapshots (release_id, family, as_of_utc, entity_id)
  WHERE entity_type='player';

-- The generic archive probe also checks polymorphic entity IDs. Its predicate
-- should hit an empty index even when constraint exclusion is disabled.
CREATE INDEX representation_snapshots_archive_idx
  ON ml_shadow.representation_snapshots (entity_id) WHERE entity_type='match';

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ml_shadow.representation_snapshots
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');

CREATE TRIGGER reject_representation_snapshots_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.representation_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Unsmoothed (p,t,r,n) statistics. Choice and execution are signed residual
-- sums. Only occupancy is a count. Keep the two incompatible bases separate.
CREATE TABLE ml_shadow.representation_contributions (
  import_run_id uuid NOT NULL REFERENCES ml_shadow.lem_import_runs(import_run_id),
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  family text NOT NULL CHECK (family IN ('A','B')),
  as_of_date date NOT NULL,
  player_id integer NOT NULL,
  team_id integer NOT NULL,
  role_group text NOT NULL CHECK (btrim(role_group) <> ''),
  n_actions integer NOT NULL CHECK (n_actions > 0),
  occupancy_counts integer[] NOT NULL,
  choice_sums double precision[] NOT NULL,
  execution_sums double precision[] NOT NULL,
  artifact_sha256 bytea NOT NULL CHECK (octet_length(artifact_sha256) = 32),
  -- Preserve the release's floating-point summation order across identity maps and retries.
  source_row integer NOT NULL CHECK (source_row > 0),
  PRIMARY KEY (release_id,family,as_of_date,team_id,role_group,player_id),
  CHECK (family <> 'B' OR as_of_date >= DATE '2026-03-31'),
  CHECK (array_dims(occupancy_counts) IS NOT DISTINCT FROM '[1:16]'
         AND array_position(occupancy_counts,NULL) IS NULL AND 0 <= ALL(occupancy_counts)
         AND n_actions = occupancy_counts[1] + occupancy_counts[2] + occupancy_counts[3] + occupancy_counts[4]
                       + occupancy_counts[5] + occupancy_counts[6] + occupancy_counts[7] + occupancy_counts[8]
                       + occupancy_counts[9] + occupancy_counts[10] + occupancy_counts[11] + occupancy_counts[12]
                       + occupancy_counts[13] + occupancy_counts[14] + occupancy_counts[15] + occupancy_counts[16]),
  CHECK (array_dims(choice_sums) IS NOT DISTINCT FROM '[1:8]' AND array_position(choice_sums,NULL) IS NULL
         AND '-Infinity' < ALL(choice_sums) AND 'Infinity' > ALL(choice_sums)),
  CHECK (array_dims(execution_sums) IS NOT DISTINCT FROM '[1:16]' AND array_position(execution_sums,NULL) IS NULL
         AND '-Infinity' < ALL(execution_sums) AND 'Infinity' > ALL(execution_sums))
);

CREATE TRIGGER reject_representation_contributions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.representation_contributions
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TRIGGER account_profile_batch AFTER INSERT ON ml_shadow.representation_snapshots
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION ml_shadow.account_lem_batch();
CREATE TRIGGER account_contribution_batch AFTER INSERT ON ml_shadow.representation_contributions
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION ml_shadow.account_lem_batch();

-- A family is published as a pair. A partial import is visible only to its recovery writer.
ALTER TABLE ml_shadow.representation_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE ml_shadow.representation_contributions ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_profiles ON ml_shadow.representation_snapshots TO vega_ml_writer USING (true);
CREATE POLICY writer_parts ON ml_shadow.representation_contributions TO vega_ml_writer USING (true);
CREATE POLICY published_profiles ON ml_shadow.representation_snapshots FOR SELECT TO vega_ml_inference, vega_ml_evaluator
  USING (import_run_id IN (
    SELECT s.import_run_id FROM ml_shadow.lem_import_runs s JOIN ml_shadow.lem_import_runs c
      ON c.release_id=s.release_id AND c.artifact_name=s.artifact_name || '_contributions'
    WHERE s.status='completed' AND c.status='completed' AND ml_shadow.release_permitted(s.release_id,'historical_asof')));
CREATE POLICY published_parts ON ml_shadow.representation_contributions FOR SELECT TO vega_ml_inference, vega_ml_evaluator
  USING (import_run_id IN (
    SELECT c.import_run_id FROM ml_shadow.lem_import_runs s JOIN ml_shadow.lem_import_runs c
      ON c.release_id=s.release_id AND c.artifact_name=s.artifact_name || '_contributions'
    WHERE s.status='completed' AND c.status='completed' AND ml_shadow.release_permitted(s.release_id,'historical_asof')));

-- ---------------------------------------------------------------------------
-- 6. Offline Exact Similarity Neighbors for Tactical Atlas (PR 15)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.similarity_neighbors (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  family text NOT NULL CHECK (family IN ('A', 'B', 'embedding_1024', 'club_pca')),
  anchor_entity_kind text NOT NULL CHECK (anchor_entity_kind IN ('player', 'club_role', 'club')),
  anchor_entity_id integer NOT NULL,
  role_group text NOT NULL CHECK (btrim(role_group) <> ''),
  neighbor_rank smallint NOT NULL CHECK (neighbor_rank >= 1),
  neighbor_entity_id integer NOT NULL,
  cosine_similarity double precision NOT NULL CHECK (cosine_similarity >= -1.000001 AND cosine_similarity <= 1.000001),
  role_compatible boolean NOT NULL DEFAULT true,
  coverage_tier text NOT NULL CHECK (btrim(coverage_tier) <> ''),
  source_embedding_sha256 bytea NOT NULL CHECK (octet_length(source_embedding_sha256) = 32),
  PRIMARY KEY (release_id, snapshot_id, family, anchor_entity_kind, anchor_entity_id, role_group, neighbor_rank),
  CHECK (anchor_entity_id <> neighbor_entity_id),
  CHECK ((family IN ('A','B') AND anchor_entity_kind IN ('player','club_role'))
      OR (family='embedding_1024' AND anchor_entity_kind='player')
      OR (family='club_pca' AND anchor_entity_kind='club' AND role_group IN ('attack','defense')
          AND role_compatible))
);

CREATE INDEX similarity_neighbors_anchor_idx
  ON ml_shadow.similarity_neighbors (release_id, snapshot_id, family, anchor_entity_kind, anchor_entity_id, neighbor_rank);

CREATE TRIGGER reject_similarity_neighbors_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.similarity_neighbors
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 7. LiveWP v2.1 Checkpoints (v5.1 REPLAY_ONLY for all arms)
-- ---------------------------------------------------------------------------

-- 232 registers empty permissions, then admits uses through transition_release.
-- Do not allow the same frozen scorer to graduate via a new registry key,
-- a renamed constituent, or fresh gate evidence. Other M1 history uses remain valid.
CREATE FUNCTION ml_shadow.guard_lem_replay_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  scorers constant bytea[] := ARRAY[
    decode('f313640bf59b1c6b16bc2ebd9a968bb4308f3a8edccaa32ce30f831ac6831608','hex'),
    decode('be288d5afa0cebc83aa3d58d5a4381bd53c8a8842366f3bf3c032095c839bae2','hex')
  ];
BEGIN
  IF (NEW.program='m1_lem' AND (NEW.model_version='vega-lem-v5.1'
      OR NEW.model_version LIKE 'vega-lem-v5.1-%'
      OR NEW.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'))
     OR NEW.artifact_sha256=ANY(scorers) OR EXISTS (
       SELECT FROM ml_shadow.release_artifacts a WHERE a.release_id=NEW.release_id AND a.sha256=ANY(scorers)
     ) THEN
    RAISE EXCEPTION 'Vega-LEM v5.1 LiveWP is REPLAY_ONLY' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.guard_lem_replay_only FROM PUBLIC;
CREATE TRIGGER guard_lem_replay_only BEFORE INSERT OR UPDATE OF permitted_uses ON ml_shadow.model_releases
  FOR EACH ROW WHEN (NEW.permitted_uses && ARRAY['live_inference','public_serving'])
  EXECUTE FUNCTION ml_shadow.guard_lem_replay_only();

CREATE TABLE ml_shadow.live_probability_checkpoints (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  arm text NOT NULL CHECK (arm IN ('1', '4', '5')),
  checkpoint_id text NOT NULL CHECK (btrim(checkpoint_id) <> ''),
  event_revision integer NOT NULL CHECK (event_revision >= 0),
  serving_status text NOT NULL DEFAULT 'replay_only' CHECK (serving_status IN ('replay_only', 'shadow')),
  period_id smallint NOT NULL CHECK (period_id IN (1, 2)),
  checkpoint_at timestamptz NOT NULL CHECK (isfinite(checkpoint_at)),
  requested_match_minute double precision NOT NULL CHECK (requested_match_minute >= 0.0 AND requested_match_minute < 'Infinity'),
  last_event_seq integer NOT NULL CHECK (last_event_seq >= 0),
  latest_event_received_at timestamptz NOT NULL CHECK (isfinite(latest_event_received_at) AND latest_event_received_at <= checkpoint_at),
  input_state_sha256 bytea NOT NULL CHECK (octet_length(input_state_sha256) = 32),
  prematch_issue_id uuid REFERENCES ml_shadow.forecast_issues(issue_id) ON DELETE RESTRICT,
  home_score smallint NOT NULL CHECK (home_score >= 0),
  away_score smallint NOT NULL CHECK (away_score >= 0),
  red_cards_home smallint NOT NULL DEFAULT 0 CHECK (red_cards_home BETWEEN 0 AND 5),
  red_cards_away smallint NOT NULL DEFAULT 0 CHECK (red_cards_away BETWEEN 0 AND 5),
  active_xi_hash bytea NOT NULL CHECK (octet_length(active_xi_hash) = 32),
  p_home double precision NOT NULL CHECK (p_home >= 0.0 AND p_home <= 1.0),
  p_draw double precision NOT NULL CHECK (p_draw >= 0.0 AND p_draw <= 1.0),
  p_away double precision NOT NULL CHECK (p_away >= 0.0 AND p_away <= 1.0),
  remaining_home_rate double precision NOT NULL CHECK (remaining_home_rate >= 0.0 AND remaining_home_rate < 'Infinity'),
  remaining_away_rate double precision NOT NULL CHECK (remaining_away_rate >= 0.0 AND remaining_away_rate < 'Infinity'),
  coverage_status text NOT NULL CHECK (coverage_status IN ('ok', 'degraded', 'fallback_inplay')),
  fallback_reason text,
  PRIMARY KEY (release_id, season_id, match_id, arm, checkpoint_id, event_revision),
  CHECK (abs((p_home + p_draw + p_away) - 1.0) <= 1e-6)
);

CREATE INDEX live_probability_checkpoints_match_idx
  ON ml_shadow.live_probability_checkpoints (match_id, season_id, arm, checkpoint_at DESC);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.live_probability_checkpoints
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_live_probability_checkpoints_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.live_probability_checkpoints
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 8. Least-Privilege Grants (ZERO vega_read access; append-only vega_ml_writer)
-- ---------------------------------------------------------------------------

REVOKE ALL ON
  ml_shadow.lem_import_runs,
  ml_shadow.shot_predictions,
  ml_shadow.ingestion_exclusions,
  ml_shadow.goalkeeper_match_evidence,
  ml_shadow.goalkeeper_profiles,
  ml_shadow.player_contributions,
  ml_shadow.representation_snapshots,
  ml_shadow.representation_contributions,
  ml_shadow.similarity_neighbors,
  ml_shadow.live_probability_checkpoints
FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_release_admin,
     vega_ml_observation_collector, vega_ml_inference, vega_ml_writer, vega_ml_evaluator;
-- The receipt verifier is created later in 238 and inherits no table rights.
GRANT SELECT ON ml_shadow.lem_import_runs TO vega_ml_writer, vega_ml_inference, vega_ml_evaluator;

REVOKE ALL ON SEQUENCE
  ml_shadow.ingestion_exclusions_exclusion_id_seq
FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_release_admin,
     vega_ml_observation_collector, vega_ml_inference, vega_ml_writer, vega_ml_evaluator;

GRANT SELECT, INSERT ON
  ml_shadow.shot_predictions,
  ml_shadow.ingestion_exclusions,
  ml_shadow.goalkeeper_match_evidence,
  ml_shadow.goalkeeper_profiles,
  ml_shadow.player_contributions,
  ml_shadow.representation_snapshots,
  ml_shadow.representation_contributions,
  ml_shadow.similarity_neighbors,
  ml_shadow.live_probability_checkpoints
TO vega_ml_writer;

GRANT SELECT ON
  ml_shadow.shot_predictions,
  ml_shadow.ingestion_exclusions,
  ml_shadow.goalkeeper_match_evidence,
  ml_shadow.goalkeeper_profiles,
  ml_shadow.player_contributions,
  ml_shadow.representation_snapshots,
  ml_shadow.representation_contributions,
  ml_shadow.similarity_neighbors,
  ml_shadow.live_probability_checkpoints
TO vega_ml_inference, vega_ml_evaluator;
