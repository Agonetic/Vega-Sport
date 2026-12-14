-- Offline. FKs reference the existing shadow registry and input snapshots.
-- Immutable historical challengers only. No public API or production score changes.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION ml_shadow.score_weights_valid(arm text, weights jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  names text[];
BEGIN
  IF jsonb_typeof(weights) <> 'object' THEN RETURN false; END IF;
  IF arm = 'gk_v5_fisher' THEN
    RETURN weights = '{"ledger":0.60,"distribution":0.20,"aerial":0.10,"depth":0.10}';
  END IF;
  names := CASE arm
    WHEN 'v11_incumbent' THEN ARRAY[]::text[]
    WHEN 'v12_a_lem' THEN ARRAY['lem']
    WHEN 'v12_b_pure_a0' THEN ARRAY['pure_a0']
    WHEN 'v12_c_joint' THEN ARRAY['lem','pure_a0']
    WHEN 'v12_d_atomic_research' THEN ARRAY['atomic_receiving_contribution']
  END;
  RETURN names IS NOT NULL AND weights ?& names AND weights - names = '{}' AND NOT EXISTS (
    SELECT FROM jsonb_each(weights) e WHERE jsonb_typeof(e.value)<>'number'
      OR e.value <= '0'::jsonb OR e.value > '1'::jsonb
  );
END $$;

-- A signing projection must carry a single complete #510 observation.
-- Non-signing profiles can still carry style and an unavailable fit badge.
CREATE FUNCTION ml_shadow.scouting_dimensions_valid(doc jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  k text;
  d jsonb;
  signing constant text[] := ARRAY['portable_quality','immediate_fit','teammate_redistribution',
                                    'unlocked_plans','adaptation_burden'];
BEGIN
  IF jsonb_typeof(doc) <> 'object' THEN RETURN false; END IF;
  FOR k,d IN SELECT * FROM jsonb_each(doc) LOOP
    IF k='style_cluster' THEN
      IF d <> '"deep_progressor"' THEN RETURN false; END IF;
    ELSIF k='conditional_output' THEN
      IF d IS DISTINCT FROM doc->'immediate_fit' THEN RETURN false; END IF;
    ELSIF k='conditional_fit_status' THEN
      IF d NOT IN ('"EXPLORATORY"', '"INSUFFICIENT_EVIDENCE"', '"UNAVAILABLE"')
         OR (doc ? 'immediate_fit' AND doc#>'{immediate_fit,status}' IS DISTINCT FROM d)
      THEN RETURN false; END IF;
    ELSIF k=ANY(signing) AND jsonb_typeof(d)='object' THEN
      IF (k<>'adaptation_burden' OR NOT (d->'metric_values' ? 'lem_v5_snapshot_used'))
         AND d->'evidence_release_id' IS DISTINCT FROM doc#>'{portable_quality,evidence_release_id}'
      THEN RETURN false; END IF;
      IF (d - ARRAY['status','metric_values','uncertainty','support_counts','reason_codes','evidence_release_id']='{}'
          AND jsonb_typeof(d->'status')='string'
          AND d->>'evidence_release_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND ml_shadow.m3_dimension(k,d->>'status',d->'metric_values',d->'uncertainty',
                                     d->'support_counts',d->'reason_codes')) IS NOT TRUE
      THEN RETURN false; END IF;
    ELSE RETURN false;
    END IF;
  END LOOP;
  IF NOT doc ?| signing THEN
    RETURN coalesce(doc->>'conditional_fit_status','UNAVAILABLE')='UNAVAILABLE';
  END IF;
  RETURN doc ?& signing AND doc#>'{portable_quality,support_counts,observed_minutes}' =
                            doc#>'{immediate_fit,support_counts,observed_minutes}';
END $$;

REVOKE ALL ON FUNCTION ml_shadow.score_weights_valid, ml_shadow.scouting_dimensions_valid FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.score_weights_valid, ml_shadow.scouting_dimensions_valid TO vega_ml_writer;

CREATE TABLE ml_shadow.player_ability_candidates (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  season_id smallint NOT NULL,
  player_id integer NOT NULL CHECK (player_id > 0),
  arm text NOT NULL,
  role_group text NOT NULL CHECK (role_group <> '' AND btrim(role_group) = role_group),
  as_of timestamptz NOT NULL CHECK (isfinite(as_of)),
  own_11 double precision NOT NULL CHECK (abs(own_11) < 'Infinity'),
  raw_signal_z double precision CHECK (abs(raw_signal_z) < 'Infinity'),
  expected_past_z double precision CHECK (abs(expected_past_z) < 'Infinity'),
  innovation_e double precision NOT NULL DEFAULT 0 CHECK (abs(innovation_e) < 'Infinity'),
  reliability_r double precision NOT NULL DEFAULT 0 CHECK (reliability_r BETWEEN 0 AND 1),
  scale_s double precision NOT NULL DEFAULT 1 CHECK (scale_s > 0 AND scale_s < 'Infinity'),
  gamma_r double precision NOT NULL DEFAULT 0 CHECK (abs(gamma_r) < 'Infinity'),
  own_12 double precision NOT NULL CHECK (abs(own_12) < 'Infinity'),
  uncertainty_sd double precision NOT NULL CHECK (uncertainty_sd >= 0 AND uncertainty_sd < 'Infinity'),
  effective_exposure double precision NOT NULL CHECK (effective_exposure >= 0 AND effective_exposure < 'Infinity'),
  prior_k double precision NOT NULL DEFAULT 120 CHECK (prior_k > 0 AND prior_k < 'Infinity'),
  fallback_reason text CHECK (fallback_reason IN ('zero_exposure','missing_challenger_signal','unmeasured')),
  component_weights jsonb NOT NULL DEFAULT '{}',
  -- Preserve the exact pinned bytes for replay, including the independent A0 digest in fit.
  fit bytea CHECK (octet_length(fit) BETWEEN 1 AND 8192),
  a0_release_id uuid REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  a0_state bytea CHECK (octet_length(a0_state) BETWEEN 1 AND 8192),
  gk_baseline jsonb,
  gk_release_id uuid REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  gk_universe text,
  gk_regime text,
  gk_prior_version text,
  gk_coverage text,
  PRIMARY KEY (release_id, snapshot_id, season_id, player_id, arm),
  CHECK (ml_shadow.score_weights_valid(arm,component_weights) IS TRUE),
  CHECK (fallback_reason IS NULL OR (innovation_e = 0 AND reliability_r = 0 AND own_12 = own_11)),
  CHECK ((arm IN ('v12_b_pure_a0','v12_c_joint')) = (a0_release_id IS NOT NULL)
     AND (a0_release_id IS NULL) = (a0_state IS NULL)),
  CHECK ((arm NOT IN ('v11_incumbent','gk_v5_fisher')) = (fit IS NOT NULL)),
  CHECK ((arm='gk_v5_fisher') = (gk_baseline IS NOT NULL)
     AND (arm='gk_v5_fisher' OR gk_release_id IS NULL)
     AND num_nonnulls(gk_release_id,gk_universe,gk_regime,gk_prior_version,gk_coverage) IN (0,5)),
  CHECK (arm='v11_incumbent' OR (arm='gk_v5_fisher' AND role_group='GK')
     OR (arm<>'gk_v5_fisher' AND lower(role_group) NOT IN ('gk','goalkeeper')))
);

CREATE INDEX player_ability_candidates_lookup_idx
  ON ml_shadow.player_ability_candidates (release_id, season_id, arm, role_group, as_of DESC);

CREATE TRIGGER reject_player_ability_candidates_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.player_ability_candidates
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Invoker rights. Recheck release eligibility on every insert, including a retry.
CREATE FUNCTION ml_shadow.check_score_sources()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  src bytea;
  suffix text := NEW.season_id::text || '/' || NEW.player_id::text;
  proof jsonb;
  state jsonb;
  common jsonb;
  required jsonb;
  schema_names CONSTANT text[] := ARRAY['appearances','matches_14d','minutes','rest_days','starts'];
  schema_hash CONSTANT bytea := sha256(convert_to('["appearances","matches_14d","minutes","rest_days","starts"]','UTF8'));
  folds int;
  held int;
  training jsonb;
  cutoff timestamptz;
  embargo timestamptz;
  g jsonb := NEW.gk_baseline;
  measured boolean;
  old_ledger float8;
  new_ledger float8;
  v float8;
  own float8;
  reason text;
BEGIN
  SELECT release_id,program,trained_through,frozen_at,feature_schema_sha256,parent_release_ids
    INTO r FROM ml_shadow.model_releases WHERE release_id=NEW.release_id;
  SELECT s.source_manifest_sha256 INTO src FROM ml_shadow.input_snapshots s
    WHERE s.snapshot_id=NEW.snapshot_id AND s.as_of=NEW.as_of AND s.observation_cutoff<=s.as_of
      AND NOT EXISTS (
        SELECT FROM ml_shadow.snapshot_sources x WHERE x.snapshot_id=s.snapshot_id
        AND greatest(x.latest_event_at,x.latest_published_at,x.latest_received_at)>s.observation_cutoff
      );
  IF (src IS NOT NULL AND r.program='score_v12_scouting' AND r.frozen_at<=NEW.as_of
      AND ml_shadow.release_permitted(NEW.release_id,'historical_asof')) IS NOT TRUE
  THEN RAISE EXCEPTION 'Invalid score release or snapshot' USING ERRCODE='check_violation'; END IF;

  IF NEW.arm='v11_incumbent' THEN
    IF (NEW.own_12=NEW.own_11 AND NEW.raw_signal_z IS NULL AND NEW.expected_past_z IS NULL
        AND NEW.innovation_e=0 AND NEW.reliability_r=0 AND NEW.gamma_r=0 AND NEW.scale_s=1
        AND NEW.fallback_reason IS NULL) IS NOT TRUE
    THEN RAISE EXCEPTION 'Altered incumbent' USING ERRCODE='check_violation'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.arm='gk_v5_fisher' THEN
    IF (ml_shadow.m3_numbers(g, ARRAY['ledger_elo','secondary_elo','centre','keeper_scale','tau',
                              'starts','minutes','covered_minutes'],true)
        AND (g->>'keeper_scale')::float8>0 AND (g->>'tau')::float8>0
        AND (g->>'covered_minutes')::float8 BETWEEN 0 AND (g->>'minutes')::float8
        AND NEW.expected_past_z IS NULL AND NEW.gamma_r=0 AND NEW.scale_s=1) IS NOT TRUE
    THEN RAISE EXCEPTION 'Invalid keeper baseline' USING ERRCODE='check_violation'; END IF;
    measured := (g->>'covered_minutes')::float8>0
                AND (g->>'covered_minutes')::float8>=0.5*(g->>'minutes')::float8;
    old_ledger := (g->>'ledger_elo')::float8;
    v := (old_ledger+(g->>'secondary_elo')::float8-(g->>'centre')::float8)*(g->>'keeper_scale')::float8;
    own := CASE WHEN measured THEN (g->>'tau')::float8*greatest(v,0)+least(v,0) ELSE 0 END
           + (g->>'starts')::float8;
    IF NEW.own_11 IS DISTINCT FROM own THEN
      RAISE EXCEPTION 'Wrong v11 baseline' USING ERRCODE='check_violation';
    END IF;
    IF NEW.gk_release_id IS NULL THEN
      IF NEW.raw_signal_z IS NOT NULL OR NEW.effective_exposure<>0 THEN
        RAISE EXCEPTION 'Unbound Fisher evidence' USING ERRCODE='check_violation';
      END IF;
      reason := 'missing_challenger_signal';
    ELSE
      IF NOT EXISTS (
        SELECT FROM ml_shadow.goalkeeper_profiles p JOIN ml_shadow.model_releases m USING (release_id)
        WHERE p.release_id=NEW.gk_release_id AND p.release_id=ANY(r.parent_release_ids)
          AND p.snapshot_id=NEW.snapshot_id AND p.player_id=NEW.player_id AND p.universe=NEW.gk_universe
          AND p.prior_version=NEW.gk_prior_version AND p.regime=NEW.gk_regime
          AND p.prior_version='gk_fisher_eb_v3_1_dev' -- immutable calibration enforced in 235
          AND p.theta_eb=NEW.raw_signal_z AND p.effective_information=NEW.effective_exposure
          AND p.coverage_status=NEW.gk_coverage AND m.program='m1_lem' AND m.model_version='vega-lem-v5.1'
          AND m.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db' AND m.frozen_at<=NEW.as_of
          AND ml_shadow.release_permitted(p.release_id, CASE p.regime
            WHEN 'historical_asof' THEN 'historical_asof'
            WHEN 'production_frozen' THEN 'completed_match_serving' END)
      ) THEN RAISE EXCEPTION 'Wrong Fisher profile' USING ERRCODE='check_violation'; END IF;
      IF NOT measured OR NEW.gk_coverage='unmeasured' OR NEW.effective_exposure=0 THEN
        reason := 'unmeasured';
      ELSE
        -- level._value's Elo ledger already fills the 60 percent save slot.
        new_ledger := 163::float8 * (0.56::float8 * -NEW.raw_signal_z);
        v := (new_ledger+(g->>'secondary_elo')::float8-(g->>'centre')::float8)*(g->>'keeper_scale')::float8;
        own := (g->>'tau')::float8*greatest(v,0)+least(v,0)+(g->>'starts')::float8;
        IF (NEW.innovation_e=new_ledger-old_ledger AND NEW.reliability_r=1 AND NEW.own_12=own) IS NOT TRUE
        THEN RAISE EXCEPTION 'Keeper must replace saves' USING ERRCODE='check_violation'; END IF;
      END IF;
    END IF;
    IF NEW.fallback_reason IS DISTINCT FROM reason THEN
      RAISE EXCEPTION 'Invalid keeper fallback' USING ERRCODE='check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT FROM ml_shadow.release_artifacts a
    WHERE a.release_id=r.release_id AND a.artifact_name='score_fold/' || suffix || '/' || NEW.arm
      AND a.sha256=sha256(NEW.fit) AND a.regime='historical_asof' AND a.available_after<=NEW.as_of
      AND (NEW.a0_release_id IS NULL OR a.schema_sha256=schema_hash)
  ) THEN RAISE EXCEPTION 'Missing held-out score artifact' USING ERRCODE='check_violation'; END IF;
  IF (convert_from(NEW.fit,'UTF8') IS JSON OBJECT WITH UNIQUE KEYS) IS NOT TRUE THEN
    RAISE EXCEPTION 'Malformed fit' USING ERRCODE='check_violation';
  END IF;
  proof := convert_from(NEW.fit,'UTF8')::jsonb;
  folds := (proof->>'fold_count')::int;
  held := (proof->>'fold_id')::int;
  training := proof->'training_folds';
  cutoff := (proof->>'training_cutoff')::timestamptz;
  embargo := (proof->>'embargo_end')::timestamptz;
  IF (folds BETWEEN 2 AND 128 AND held=NEW.player_id % folds
      AND jsonb_typeof(training)='array' AND jsonb_array_length(training) BETWEEN 1 AND folds-1
      AND (SELECT count(DISTINCT value) FROM jsonb_array_elements(training)
           WHERE jsonb_typeof(value)='number' AND value::text ~ '^[0-9]+$'
             AND value::text::int BETWEEN 0 AND folds-1 AND value::text::int<>held)=jsonb_array_length(training)
      AND cutoff=r.trained_through AND cutoff<embargo AND embargo<=NEW.as_of
      AND proof->>'training_cutoff' ~ '[+]00:00$' AND proof->>'embargo_end' ~ '[+]00:00$'
      AND proof->>'prediction_as_of' ~ '[+]00:00$' AND (proof->>'prediction_as_of')::timestamptz=NEW.as_of
  ) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid player split or chronology' USING ERRCODE='check_violation'; END IF;

  common := jsonb_build_object(
    'season_id',NEW.season_id,'player_id',NEW.player_id,'role_group',NEW.role_group,
    'training_cutoff',proof->'training_cutoff','prediction_as_of',proof->'prediction_as_of',
    'embargo_end',proof->'embargo_end','player_exclusion_policy','player_disjoint',
    'fold_count',folds,'fold_id',held,'training_folds',training,'source_snapshot_sha256',encode(src,'hex'));
  required := common || jsonb_build_object(
    'arm',NEW.arm,'raw_signal_z',NEW.raw_signal_z,'expected_past_z',NEW.expected_past_z,
    'gamma_r',NEW.gamma_r,'scale_s',NEW.scale_s,'prior_k',NEW.prior_k,'uncertainty_sd',NEW.uncertainty_sd,
    'effective_exposure',NEW.effective_exposure,'component_weights',NEW.component_weights);

  IF NEW.arm IN ('v12_b_pure_a0','v12_c_joint') THEN
    IF NOT EXISTS (
      SELECT FROM ml_shadow.model_releases m JOIN ml_shadow.release_artifacts a USING (release_id)
      WHERE m.release_id=NEW.a0_release_id AND m.release_id=ANY(r.parent_release_ids)
        AND m.program='m2_pure_a0' AND m.trained_through=cutoff AND m.frozen_at<=NEW.as_of
        AND m.feature_schema_sha256=schema_hash AND r.feature_schema_sha256=schema_hash
        AND a.artifact_name='pure_a0_state/' || suffix AND a.sha256=sha256(NEW.a0_state)
        AND a.schema_sha256=schema_hash AND a.regime='historical_asof' AND a.available_after<=NEW.as_of
        AND ml_shadow.release_permitted(m.release_id,'historical_asof')
    ) THEN RAISE EXCEPTION 'Unverified A0 parent' USING ERRCODE='check_violation'; END IF;
    IF (convert_from(NEW.a0_state,'UTF8') IS JSON OBJECT WITH UNIQUE KEYS) IS NOT TRUE THEN
      RAISE EXCEPTION 'Malformed A0 state' USING ERRCODE='check_violation';
    END IF;
    state := convert_from(NEW.a0_state,'UTF8')::jsonb;
    IF (state = common || jsonb_build_object('feature_schema',schema_names,
            'feature_schema_sha256',encode(schema_hash,'hex'),'features',state->'features',
            'raw_signal_z',state->'raw_signal_z')
        AND ml_shadow.m3_numbers(state->'features',schema_names)
        AND (state->'raw_signal_z'=proof->'raw_signal_z'
             OR (NEW.arm='v12_c_joint' AND jsonb_typeof(state->'raw_signal_z')='number'))
    ) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid A0 schema or state' USING ERRCODE='check_violation'; END IF;
    required := required || jsonb_build_object('a0_release_id',NEW.a0_release_id,
      'a0_state_sha256',encode(sha256(NEW.a0_state),'hex'),'feature_schema_sha256',encode(schema_hash,'hex'));
  END IF;
  IF proof IS DISTINCT FROM required THEN
    RAISE EXCEPTION 'Held-out prediction differs from score inputs' USING ERRCODE='check_violation';
  END IF;

  IF NEW.effective_exposure=0 THEN reason := 'zero_exposure';
  ELSIF NEW.raw_signal_z IS NULL OR NEW.expected_past_z IS NULL THEN reason := 'missing_challenger_signal';
  ELSIF (NEW.innovation_e=NEW.raw_signal_z-NEW.expected_past_z
        AND NEW.reliability_r=NEW.effective_exposure/(NEW.effective_exposure+NEW.prior_k)
        AND NEW.own_12=NEW.own_11+NEW.gamma_r*NEW.reliability_r*NEW.scale_s*NEW.innovation_e) IS NOT TRUE THEN
    RAISE EXCEPTION 'Invalid innovation' USING ERRCODE='check_violation';
  END IF;
  IF NEW.fallback_reason IS DISTINCT FROM reason THEN
    RAISE EXCEPTION 'Invalid fallback' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
EXCEPTION WHEN data_exception THEN
  RAISE EXCEPTION 'Invalid score evidence' USING ERRCODE='check_violation';
END $$;

REVOKE ALL ON FUNCTION ml_shadow.check_score_sources FROM PUBLIC;
CREATE TRIGGER check_score_sources BEFORE INSERT ON ml_shadow.player_ability_candidates
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_score_sources();

-- Keep the research-only ability arm out of the inference path as well.
ALTER TABLE ml_shadow.player_ability_candidates ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_ability ON ml_shadow.player_ability_candidates TO vega_ml_writer USING (true);
CREATE POLICY inference_ability ON ml_shadow.player_ability_candidates FOR SELECT TO vega_ml_inference
  USING (arm <> 'v12_d_atomic_research');
CREATE POLICY evaluator_ability ON ml_shadow.player_ability_candidates FOR SELECT TO vega_ml_evaluator
  USING (arm <> 'v12_d_atomic_research' OR ml_shadow.release_permitted(release_id,'retrospective_research'));

-- Split-level evidence has no season, club spell or as-of scouting interpretation.
CREATE TABLE ml_shadow.scouting_atomic_contributions (
  atomic_release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  atomic_snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  player_id integer NOT NULL CHECK (player_id > 0),
  research_split text NOT NULL CHECK (research_split IN ('dev','dev2','locked_test_v3')),
  role_group text NOT NULL,
  atomic_receiving_contribution double precision NOT NULL CHECK (abs(atomic_receiving_contribution) < 'Infinity'),
  source_artifact_sha256 bytea NOT NULL CHECK (octet_length(source_artifact_sha256)=32),
  PRIMARY KEY (atomic_release_id,atomic_snapshot_id,research_split,player_id)
);

CREATE FUNCTION ml_shadow.check_scouting_atomic_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    -- Resolve the unique source first. Metadata predicates must never turn
    -- this into a scan of all contributions for the same role and release.
    SELECT FROM (
      SELECT * FROM ml_shadow.player_contributions
      WHERE release_id=NEW.atomic_release_id AND snapshot_id=NEW.atomic_snapshot_id
        AND research_split=NEW.research_split AND player_id=NEW.player_id
        AND metric_id='atomic_receiving_contribution'
      LIMIT 1
    ) p
    JOIN ml_shadow.model_releases r USING (release_id)
    JOIN ml_shadow.input_snapshots s USING (snapshot_id)
    JOIN ml_shadow.release_artifacts a ON a.release_id=p.release_id AND a.artifact_name='atomic_a2_v5_1'
    JOIN ml_shadow.release_artifacts m ON m.release_id=p.release_id AND m.artifact_name='lem_identity_snapshot_v5_1'
    WHERE p.role_group=NEW.role_group AND p.club_spell_id='split:'||p.research_split
      AND p.research_arm='opp_adj__atomic_a2_split50' AND p.research_regime='research_replay'
      AND p.evidence_status='descriptive_research_only' AND NOT p.is_strict_asof
      AND p.unit='per_100_actions' AND p.denominator_kind='spadl_actions'
      AND p.shrunken_value=NEW.atomic_receiving_contribution AND p.fixture_set_sha256=NEW.source_artifact_sha256
      AND a.sha256=p.fixture_set_sha256 AND a.regime='research_replay'
      AND m.sha256=s.identity_map_sha256 AND m.regime='historical_asof' AND m.available_after<=s.observation_cutoff
      AND a.available_after<=p.research_available_at AND p.research_available_at<=s.observation_cutoff
      AND r.program='m1_lem' AND r.model_version='vega-lem-v5.1'
      AND r.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'
      AND ml_shadow.release_permitted(r.release_id,'retrospective_research')
  ) THEN RAISE EXCEPTION 'Unverified Atomic A2 evidence' USING ERRCODE='check_violation'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_scouting_atomic_source FROM PUBLIC;
CREATE TRIGGER check_scouting_atomic_source BEFORE INSERT ON ml_shadow.scouting_atomic_contributions
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_scouting_atomic_source();
CREATE TRIGGER reject_scouting_atomic_mutation BEFORE UPDATE OR DELETE ON ml_shadow.scouting_atomic_contributions
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();
ALTER TABLE ml_shadow.scouting_atomic_contributions ENABLE ROW LEVEL SECURITY;
CREATE POLICY writer_atomic ON ml_shadow.scouting_atomic_contributions TO vega_ml_writer USING (true);
CREATE POLICY evaluator_atomic ON ml_shadow.scouting_atomic_contributions FOR SELECT TO vega_ml_evaluator
  USING (ml_shadow.release_permitted(atomic_release_id,'retrospective_research'));
REVOKE ALL ON ml_shadow.scouting_atomic_contributions FROM PUBLIC, vega_read, vega_collect, vega_calc,
  vega_ml_writer, vega_ml_inference, vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;
GRANT SELECT, INSERT ON ml_shadow.scouting_atomic_contributions TO vega_ml_writer;
GRANT SELECT ON ml_shadow.scouting_atomic_contributions TO vega_ml_evaluator;

CREATE TABLE ml_shadow.scouting_profiles (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  season_id smallint NOT NULL,
  player_id integer NOT NULL,
  role_group text NOT NULL CHECK (btrim(role_group) <> ''),
  as_of timestamptz NOT NULL CHECK (isfinite(as_of)),
  ability_percentile double precision CHECK (
    ability_percentile IS NULL OR (ability_percentile >= 0.0 AND ability_percentile <= 100.0)
  ),
  ability_uncertainty_sd double precision CHECK (
    ability_uncertainty_sd IS NULL OR (ability_uncertainty_sd >= 0.0 AND ability_uncertainty_sd < 'Infinity')
  ),
  recent_minutes double precision NOT NULL CHECK (recent_minutes >= 0.0 AND recent_minutes < 'Infinity'),
  historical_minutes double precision NOT NULL CHECK (historical_minutes >= 0.0 AND historical_minutes < 'Infinity'),
  opp_adjusted_contribution double precision CHECK (abs(opp_adjusted_contribution) < 'Infinity'),
  evidence_coverage double precision NOT NULL CHECK (evidence_coverage >= 0.0 AND evidence_coverage <= 1.0),
  availability_ratio double precision CHECK (
    availability_ratio IS NULL OR (availability_ratio >= 0.0 AND availability_ratio <= 1.0)
  ),
  age_years double precision CHECK (age_years IS NULL OR (age_years > 0.0 AND age_years < 'Infinity')),
  dimensions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  signing_request_sha256 bytea REFERENCES ml_shadow.decision_reports(request_sha256) ON DELETE RESTRICT,
  -- Non-overlapping recent and earlier windows sum to cumulative pre-move
  -- exposure. Coverage saturates at the 450-minute portable support threshold.
  CONSTRAINT scouting_profiles_dimensions_json_check CHECK ((
    ml_shadow.scouting_dimensions_valid(dimensions_json)
    AND (signing_request_sha256 IS NOT NULL) = (dimensions_json ? 'portable_quality')
    AND (signing_request_sha256 IS NULL OR (
      recent_minutes + historical_minutes =
        (dimensions_json#>>'{portable_quality,support_counts,observed_minutes}')::float8
      AND evidence_coverage = least(1::float8,(recent_minutes + historical_minutes)/450::float8)
    ))
  ) IS TRUE),
  -- Astra §17.2: AI-generated recommended transfer fee is unsupported and prohibited.
  ai_recommended_fee_prohibited boolean NOT NULL DEFAULT true CHECK (ai_recommended_fee_prohibited = true),
  PRIMARY KEY (release_id, snapshot_id, season_id, player_id)
);

CREATE INDEX scouting_profiles_role_idx
  ON ml_shadow.scouting_profiles (release_id, season_id, role_group, ability_percentile DESC);

-- CHECKs qualify the document. The immutable engine receipt authenticates
-- the entire observation including every support count and the window split.
CREATE FUNCTION ml_shadow.check_scouting_signing() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM ml_shadow.decision_reports r
    JOIN ml_shadow.decision_engine_receipts a USING(input_sha256)
    JOIN ml_shadow.input_snapshots s ON s.snapshot_id=r.input_snapshot_id
    JOIN ml_shadow.model_releases m ON m.release_id=NEW.release_id
    WHERE r.request_sha256=NEW.signing_request_sha256 AND r.request_type='signing'
      AND r.player_id=NEW.player_id AND r.input_snapshot_id=NEW.snapshot_id AND r.decision_at=NEW.as_of
      AND s.as_of=NEW.as_of AND m.program='score_v12_scouting' AND m.frozen_at<=NEW.as_of
      AND ml_shadow.release_permitted(m.release_id,'historical_asof')
      AND ml_shadow.release_permitted(r.model_release_id,'retrospective_research')
      AND a.engine_result_sha256=r.engine_result_sha256
      AND convert_from(a.artifact,'UTF8')::jsonb->'result'=r.result_json
      AND (convert_from(r.input_envelope,'UTF8')::jsonb->'evidence') @>
           jsonb_build_object('recent_minutes',NEW.recent_minutes,'historical_minutes',NEW.historical_minutes)
      AND r.result_json->'dimensions' = NEW.dimensions_json - ARRAY['style_cluster','conditional_fit_status','conditional_output']
      AND (NOT (r.result_json#>'{dimensions,adaptation_burden,metric_values}' ? 'lem_v5_snapshot_used')
           OR ml_shadow.release_permitted((r.result_json#>>'{dimensions,adaptation_burden,evidence_release_id}')::uuid,
                                          'historical_asof'))
  ) THEN RAISE EXCEPTION 'Scouting dimensions differ from signing evidence' USING ERRCODE='check_violation'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_scouting_signing FROM PUBLIC;
CREATE TRIGGER check_scouting_signing BEFORE INSERT ON ml_shadow.scouting_profiles
  FOR EACH ROW WHEN (NEW.signing_request_sha256 IS NOT NULL)
  EXECUTE FUNCTION ml_shadow.check_scouting_signing();

CREATE TRIGGER reject_scouting_profiles_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.scouting_profiles
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 3. Separately Dated Observed Market Context (strict d-7 cutoff, Astra §17.1)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.player_market_context (
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  player_id integer NOT NULL,
  as_of_date date NOT NULL CHECK (isfinite(as_of_date)),
  valuation_as_of_date date CHECK (isfinite(valuation_as_of_date)),
  observed_market_value_eur bigint CHECK (
    observed_market_value_eur IS NULL OR observed_market_value_eur >= 0
  ),
  contract_expires_on date CHECK (isfinite(contract_expires_on)),
  source_name text NOT NULL CHECK (btrim(source_name) <> ''),
  source_coverage double precision NOT NULL CHECK (source_coverage >= 0.0 AND source_coverage <= 1.0),
  -- Strictly observed external valuations; never AI-estimated fair transfer fees.
  observed_only boolean NOT NULL DEFAULT true CHECK (observed_only = true),
  source_sha256 bytea NOT NULL CHECK (octet_length(source_sha256) = 32),
  PRIMARY KEY (snapshot_id, player_id, as_of_date, source_name),
  CHECK (observed_market_value_eur IS NULL OR valuation_as_of_date IS NOT NULL),
  -- Gate B strict d-7 valuation cutoff policy.
  CHECK (valuation_as_of_date IS NULL OR valuation_as_of_date <= (as_of_date - 7))
);

CREATE INDEX player_market_context_player_idx
  ON ml_shadow.player_market_context (player_id, as_of_date DESC);

CREATE TRIGGER reject_player_market_context_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.player_market_context
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 4. Least-Privilege Grants (ZERO vega_read access; append-only vega_ml_writer)
-- ---------------------------------------------------------------------------

REVOKE ALL ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles,
  ml_shadow.player_market_context FROM PUBLIC, vega_read, vega_collect, vega_calc,
  vega_ml_writer, vega_ml_inference, vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;

GRANT SELECT, INSERT ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles,
  ml_shadow.player_market_context TO vega_ml_writer;
GRANT SELECT ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles
  TO vega_ml_inference, vega_ml_evaluator;
GRANT SELECT ON ml_shadow.player_market_context TO vega_ml_evaluator;
