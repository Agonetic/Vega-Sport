-- Offline upgrade of 235-237. Keep old evidence immutable. The new
-- constraints bind all subsequent writes, without inventing a historical
-- goalkeeper mean or a producer receipt for an existing report.
SET LOCAL lock_timeout = '3s';

ALTER TABLE ml_shadow.goalkeeper_profiles
  ADD COLUMN prior_mean double precision;
ALTER TABLE ml_shadow.goalkeeper_profiles
  ALTER COLUMN prior_mean SET DEFAULT 0.0,
  ADD CHECK (prior_mean IS NOT NULL AND abs(prior_mean) < 'Infinity'
             AND prior_precision < 'Infinity') NOT VALID,
  ADD CHECK ((prior_version <> 'gk_fisher_eb_v3_1_dev' AND prior_id <> 'v31_dev_919') OR
         (prior_version='gk_fisher_eb_v3_1_dev' AND prior_id='v31_dev_919'
          AND prior_precision=1::float8 / 0.023257::float8 AND prior_mean=-0.015453::float8
          AND penalty_policy='exclude_penalties')) NOT VALID,
  ADD CHECK (effective_information < 'Infinity' AND abs(theta_eb) < 'Infinity' AND posterior_sd < 'Infinity'
         AND (effective_information=0 OR (theta_raw IS NOT NULL AND abs(theta_raw) < 'Infinity'
              AND abs(theta_eb - (theta_raw * effective_information + prior_precision * prior_mean)
                                 / (effective_information + prior_precision)) < 1e-12))) NOT VALID;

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

DROP INDEX ml_shadow.player_contributions_metric_idx;
-- A2 has its own unique split/player key. Overlapping the general metric
-- index here can scan the entire split for each player before autoanalyze.
CREATE INDEX player_contributions_metric_idx
  ON ml_shadow.player_contributions (release_id, snapshot_id, metric_id, role_group)
  WHERE metric_id <> 'atomic_receiving_contribution';

CREATE OR REPLACE FUNCTION ml_shadow.guard_lem_replay_only()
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

-- Keep the existing document CHECK valid on restore for legacy reports.
-- The version constraint below admits only v3 on new inserts.
CREATE OR REPLACE FUNCTION ml_shadow.m3_document(
  obj jsonb, kind text, badge text, mode text, release uuid, cap bytea, at_utc date
) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  ds jsonb := obj->'dimensions';
  provenance jsonb := obj->'provenance';
  cutoff text := obj->>'decision_cutoff';
  factual jsonb := ds->'factual_forecast';
  rep jsonb := ds->'club_repertoire'->'metric_values';
  vintage text := ds->'adaptation_burden'->'metric_values'->>'lem_v5_snapshot_used';
  expected jsonb;
  names text[];
  name text;
  entry jsonb;
  reasons jsonb;
BEGIN
  names := CASE WHEN kind='signing'
    THEN ARRAY['portable_quality','immediate_fit','teammate_redistribution','unlocked_plans','adaptation_burden']
    ELSE ARRAY['factual_forecast','club_repertoire','tactical_intervention','hold_counterfactual'] END;
  IF (jsonb_typeof(obj)='object' AND jsonb_typeof(ds)='object' AND ds ?& names AND ds - names = '{}'
      AND jsonb_typeof(obj->'decision_cutoff')='string'
      AND jsonb_typeof(provenance)='object' AND jsonb_typeof(provenance->'model_release_sha256')='string'
      AND provenance->>'model_release_sha256' ~ '^[0-9a-f]{64}$'
      AND provenance - 'model_release_sha256' = jsonb_build_object(
        'model_release_id',release,'capability_manifest_sha256',encode(cap,'hex'))) IS NOT TRUE THEN RETURN false; END IF;
  FOREACH name IN ARRAY names LOOP
    entry := ds->name;
    IF (jsonb_typeof(entry)='object'
      AND entry - ARRAY['status','metric_values','uncertainty','support_counts','reason_codes','evidence_release_id']='{}'
      AND entry->>'evidence_release_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (entry->>'evidence_release_id'=release::text OR (name='factual_forecast' AND mode<>'UNAVAILABLE')
           OR (name='adaptation_burden' AND vintage IS NOT NULL))
      AND ml_shadow.m3_dimension(name,entry->>'status',entry->'metric_values',entry->'uncertainty',
                                entry->'support_counts',entry->'reason_codes')) IS NOT TRUE THEN RETURN false; END IF;
  END LOOP;
  IF obj->>'schema_version' NOT IN ('vega-tactic-rl-v3.1-shadow-v2','vega-tactic-rl-v3.1-shadow-v3')
     OR obj->>'schema_version' IS NULL THEN RETURN false; END IF;
  expected := jsonb_build_object('schema_version',obj->>'schema_version','request_type',kind,
    'decision_cutoff',cutoff,'decision_status',badge,'dimensions',ds,'provenance',provenance);
  IF kind='signing' THEN
    RETURN cutoff=to_char(at_utc,'YYYY-MM-DD') AND mode='UNAVAILABLE'
      AND badge=ds->'portable_quality'->>'status'
      AND ds#>'{portable_quality,support_counts,observed_minutes}'=ds#>'{immediate_fit,support_counts,observed_minutes}'
      AND (vintage IS NULL OR (vintage::date < at_utc AND to_char(vintage::date,'YYYY-MM-DD')=vintage))
      AND obj=expected || '{"euro_conversion_policy":"PROHIBITED_UNTIL_CAUSAL_CERTIFICATION"}'::jsonb;
  END IF;
  IF mode='UNAVAILABLE' THEN
    reasons := CASE WHEN kind='halftime' THEN '["inconsistent_period1_or_missing_live_anchor"]'::jsonb
                    ELSE '["matchnet_anchor_issue_missing"]'::jsonb END;
  ELSE
    reasons := jsonb_build_array(CASE WHEN cutoff='T60' THEN 'realized_regime_is_not_observed_intervention'
                           ELSE 'action_outcome_ll_gate_failed' END,'intervention_effect_not_identified');
  END IF;
  RETURN badge='ABSTAIN' AND (
      (kind='prematch' AND cutoff IN ('J2','T60') AND mode IN ('UNAVAILABLE','EXACT_17X17_GRID'))
      OR (kind='halftime' AND cutoff='first-half-whistle' AND mode IN ('UNAVAILABLE','HALFTIME_LIVEWP_PROJECTED_GRID')))
    AND ((mode='UNAVAILABLE' AND factual->>'status'='UNAVAILABLE')
         OR (factual->>'status'='SUPPORTED' AND factual#>>'{uncertainty,anchor_mode}'=mode))
    AND (rep='{}' OR (kind='halftime' AND mode='HALFTIME_LIVEWP_PROJECTED_GRID' AND at_utc>DATE '2025-06-30'))
    AND obj=expected || jsonb_build_object('anchor_mode',mode,'normal_management_forecast',factual->'metric_values',
       'hold_forecast','{}'::jsonb,'recommended_adjustment',NULL,'abstain_reasons',reasons,
       'anchor_disclosure',jsonb_build_object('anchor_mode',mode,'probability_perspective','home',
                                              'hold_forecast_available',false,'profile',rep));
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION ml_shadow.m3_numbers, ml_shadow.m3_dimension, ml_shadow.m3_document FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.m3_numbers, ml_shadow.m3_dimension, ml_shadow.m3_document TO vega_ml_writer;

-- Independent producer receipts. Only the release administrator can admit
-- an offline result. No input state, raw events, or suppressed predictions
-- are needed here. Writers can neither mint a pin nor replace one on retry.
CREATE TABLE ml_shadow.decision_engine_receipts (
  input_sha256 bytea PRIMARY KEY CHECK (octet_length(input_sha256)=32),
  engine_result_sha256 bytea NOT NULL,
  artifact bytea NOT NULL CHECK (octet_length(artifact) BETWEEN 1 AND 65536),
  CHECK (sha256(artifact)=engine_result_sha256),
  CHECK (convert_from(artifact,'UTF8') IS JSON OBJECT WITH UNIQUE KEYS),
  CHECK ((convert_from(artifact,'UTF8')::jsonb - 'result' =
          jsonb_build_object('input_sha256', encode(input_sha256,'hex'))
          AND jsonb_typeof(convert_from(artifact,'UTF8')::jsonb->'result')='object') IS TRUE)
);
CREATE TRIGGER reject_decision_engine_receipts_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.decision_engine_receipts
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();
REVOKE ALL ON ml_shadow.decision_engine_receipts FROM PUBLIC, vega_read, vega_collect, vega_calc,
  vega_ml_writer, vega_ml_inference, vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;
GRANT SELECT, INSERT ON ml_shadow.decision_engine_receipts TO vega_ml_release_admin;
GRANT SELECT ON ml_shadow.decision_engine_receipts TO vega_ml_writer;
-- Inference rehashes the canonical cached result. It cannot read offline
-- artifacts, including those for decisions that have never been admitted.
GRANT SELECT (input_sha256,engine_result_sha256) ON ml_shadow.decision_engine_receipts TO vega_ml_inference;

ALTER TABLE ml_shadow.decision_reports
  DROP CONSTRAINT decision_reports_schema_version_check,
  ADD COLUMN input_envelope bytea,
  ADD COLUMN engine_result_sha256 bytea,
  ADD CHECK (schema_version = 'vega-tactic-rl-v3.1-shadow-v3'
             AND input_envelope IS NOT NULL AND octet_length(input_envelope) BETWEEN 1 AND 65536
             AND engine_result_sha256 IS NOT NULL AND octet_length(engine_result_sha256)=32
             AND sha256(input_envelope)=input_sha256
             AND sha256(convert_to(schema_version,'UTF8') || input_sha256)=request_sha256
             AND sha256(request_sha256 || input_sha256 || engine_result_sha256)=report_sha256) NOT VALID;
DROP TRIGGER check_m3_sources ON ml_shadow.decision_reports;
CREATE OR REPLACE FUNCTION ml_shadow.check_m3_sources() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ds jsonb := NEW.result_json->'dimensions';
  fc jsonb := ds->'factual_forecast';
  src uuid;
  metrics jsonb := fc->'metric_values';
  support jsonb := fc->'support_counts';
  proof jsonb := fc->'uncertainty';
  envelope jsonb;
  ident jsonb;
  e jsonb;
  pq jsonb := ds->'portable_quality';
  fit jsonb := ds->'immediate_fit';
  eligible boolean;
BEGIN
  src := (fc->>'evidence_release_id')::uuid;
  IF (convert_from(NEW.input_envelope,'UTF8') IS JSON OBJECT WITH UNIQUE KEYS) IS NOT TRUE THEN
    RAISE EXCEPTION 'Invalid M3 input envelope' USING ERRCODE='check_violation';
  END IF;
  envelope := convert_from(NEW.input_envelope,'UTF8')::jsonb;
  ident := envelope->'identity';
  e := envelope->'evidence';
  IF (jsonb_typeof(ident)='object' AND jsonb_typeof(e)='object'
      AND envelope - 'identity' - 'evidence' = '{}'
      AND ident @> jsonb_build_object('request_type',NEW.request_type,'decision_cutoff',NEW.result_json->'decision_cutoff',
        'm3_release_sha256',NEW.result_json#>'{provenance,model_release_sha256}',
        'capability_manifest_sha256',encode(NEW.capability_manifest_sha256,'hex'),
        'match_id',NEW.match_id,'season_id',NEW.season_id,'acting_team_id',NEW.acting_team_id,
        'player_id',NEW.player_id,'destination_team_id',NEW.destination_team_id,
        'incumbent_player_id',NEW.incumbent_player_id,'event_revision',NEW.event_revision)
      AND (ident->>'decision_at')::timestamptz=NEW.decision_at
      AND e @> jsonb_build_object('model_release_id',NEW.model_release_id,'input_snapshot_id',NEW.input_snapshot_id)
      AND e->>'source_sha256' ~ '^[0-9a-f]{64}$'
      AND EXISTS (
        SELECT FROM ml_shadow.decision_engine_receipts a
        WHERE a.input_sha256=NEW.input_sha256 AND a.engine_result_sha256=NEW.engine_result_sha256
          AND convert_from(a.artifact,'UTF8')::jsonb->'result'=NEW.result_json
      )) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unverified M3 input or engine result' USING ERRCODE='check_violation';
  END IF;
  IF NEW.request_type='signing' THEN
    eligible := (e->>'destination_profile_available')::boolean AND (e->>'has_projection')::boolean
      AND e->'observed_minutes'>='180'::jsonb AND e->'n_train_transfers'>='100'::jsonb;
    IF (pq#>'{support_counts,observed_minutes}'=e->'observed_minutes'
        AND fit#>'{support_counts,observed_minutes}'=e->'observed_minutes'
        AND fit#>'{support_counts,n_train_transfers}'=e->'n_train_transfers'
        AND pq->'metric_values'=e->'portable_profile'
        AND jsonb_typeof(e->'recent_minutes')='number' AND jsonb_typeof(e->'historical_minutes')='number'
        AND (e->>'recent_minutes')::float8>=0 AND (e->>'historical_minutes')::float8>=0
        AND (e->>'recent_minutes')::float8+(e->>'historical_minutes')::float8=(e->>'observed_minutes')::float8
        AND jsonb_typeof(e->'destination_profile_available')='boolean' AND jsonb_typeof(e->'has_projection')='boolean'
        AND CASE WHEN eligible THEN fit->>'status'='EXPLORATORY'
              AND (fit->'metric_values') - 'conditional_min_minutes'=e->'conditional_production'
            ELSE fit->>'status'='INSUFFICIENT_EVIDENCE' AND e->'conditional_production'='null' END
       ) IS NOT TRUE THEN
      RAISE EXCEPTION 'Inconsistent M3 signing evidence' USING ERRCODE='check_violation';
    END IF;
  ELSIF NEW.anchor_mode='EXACT_17X17_GRID' AND
    (ident->>'anchor_issue_id'=NEW.anchor_issue_id::text AND ident->'anchor_issue_sha256'=proof->'record_sha256'
     AND e->'grid_sha256'=proof->'grid_sha256' AND e->>'m2_release_id'=src::text) IS NOT TRUE THEN
    RAISE EXCEPTION 'Inconsistent M3 prematch evidence' USING ERRCODE='check_violation';
  ELSIF NEW.anchor_mode='HALFTIME_LIVEWP_PROJECTED_GRID' AND
    (e->'input_state_sha256'=proof->'input_state_sha256' AND e->>'m1_release_id'=src::text
      AND (ds#>>'{club_repertoire,status}'<>'SUPPORTED'
           OR e->'repertoire_model_sha256'=ds#>'{club_repertoire,uncertainty,weights_sha256}')) IS NOT TRUE THEN
    RAISE EXCEPTION 'Inconsistent M3 halftime evidence' USING ERRCODE='check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT FROM ml_shadow.model_releases r
    WHERE r.release_id=NEW.model_release_id AND r.program='m3_tacticrl'
      AND r.git_sha IN (
        '8696b4a911d1450dfb351b8b88213b8badf9390e',
        '5f18d3cc3544d7ac92a4ca49c1e632de0fcaee86'
      )
      AND encode(r.manifest_sha256,'hex')=NEW.result_json#>>'{provenance,model_release_sha256}'
      AND ml_shadow.release_permitted(r.release_id,'retrospective_research')
  ) THEN RAISE EXCEPTION 'Unverified M3 release' USING ERRCODE='check_violation'; END IF;
  IF NEW.anchor_mode='EXACT_17X17_GRID' AND NOT EXISTS (
    SELECT FROM ml_shadow.forecast_issues i
      JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
      JOIN ml_shadow.model_releases r ON r.release_id=i.release_id
      JOIN ml_shadow.fixture_schedule_revisions s ON s.match_id=i.match_id AND s.season_id=i.season_id
        AND s.schedule_revision=o.schedule_revision
    WHERE i.issue_id=NEW.anchor_issue_id AND i.release_id=src AND i.match_id=NEW.match_id
      AND i.season_id=NEW.season_id AND i.input_snapshot_id=NEW.input_snapshot_id
      AND NEW.acting_team_id IN (s.home_team_id,s.away_team_id)
      AND i.system_id='matchnet_v51' AND r.program='m2_matchnet' AND i.is_canonical_primary
      AND encode(r.manifest_sha256,'hex')=ident->>'m2_release_sha256'
      AND encode(i.filter_state_sha256,'hex')=ident->>'m2_state_sha256'
      AND i.horizon=NEW.result_json->>'decision_cutoff' AND o.target_issue_at=NEW.decision_at
      AND i.issued_at<=NEW.decision_at AND i.grid_rows=17
      AND (i.horizon='J2' OR (i.home_xi_status='confirmed' AND i.away_xi_status='confirmed' AND i.fallback_code IS NULL))
      AND encode(sha256(i.grid_payload),'hex')=proof->>'grid_sha256'
      AND encode(i.record_sha256,'hex')=proof->>'record_sha256'
      AND abs(i.p_home-(metrics->>'p_win')::float8)<1e-9 AND abs(i.p_draw-(metrics->>'p_draw')::float8)<1e-9
      AND abs(i.p_away-(metrics->>'p_loss')::float8)<1e-9 AND abs(i.p_btts-(metrics->>'p_btts')::float8)<1e-9
      AND abs(i.p_over_25-(metrics->>'p_over_2_5')::float8)<1e-9
      AND ml_shadow.release_permitted(src,'prospective_shadow')
  ) THEN RAISE EXCEPTION 'Unverified MatchNet anchor' USING ERRCODE='check_violation'; END IF;
  IF NEW.anchor_mode='HALFTIME_LIVEWP_PROJECTED_GRID' AND NOT EXISTS (
    SELECT FROM ml_shadow.live_probability_checkpoints cp JOIN ml_shadow.model_releases r USING(release_id)
    WHERE cp.release_id=src AND cp.match_id=NEW.match_id AND cp.season_id=NEW.season_id
      AND cp.arm='4' AND cp.checkpoint_id='45m_HT' AND cp.event_revision=NEW.event_revision::int
      AND encode(r.manifest_sha256,'hex')=ident->>'m1_release_sha256'
      AND cp.checkpoint_at=NEW.decision_at AND cp.period_id=1 AND cp.coverage_status='ok'
      AND cp.home_score=(support->>'home_score_ht')::int AND cp.away_score=(support->>'away_score_ht')::int
      AND encode(cp.input_state_sha256,'hex')=proof->>'input_state_sha256'
      AND abs(cp.p_home-(metrics->>'p_win')::float8)<=1e-6 AND abs(cp.p_draw-(metrics->>'p_draw')::float8)<=1e-6
      AND abs(cp.p_away-(metrics->>'p_loss')::float8)<=1e-6
      AND r.program='m1_lem' AND r.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'
      AND ml_shadow.release_permitted(src,'retrospective_research')
  ) THEN RAISE EXCEPTION 'Unverified halftime anchor' USING ERRCODE='check_violation'; END IF;
  IF ds#>>'{club_repertoire,status}'='SUPPORTED' AND NOT EXISTS (
    SELECT FROM ml_shadow.release_artifacts a
    WHERE a.release_id=NEW.model_release_id AND a.artifact_name='repertoire_m3'
      AND a.regime='research_replay' AND a.available_after<=NEW.decision_at
      AND encode(a.sha256,'hex')=ds#>>'{club_repertoire,uncertainty,weights_sha256}'
  ) THEN RAISE EXCEPTION 'Unverified M=3 parameters' USING ERRCODE='check_violation'; END IF;
  IF ds#>'{adaptation_burden,metric_values}' ? 'lem_v5_snapshot_used' AND NOT EXISTS (
    SELECT FROM ml_shadow.model_releases r
    WHERE r.release_id=(ds#>>'{adaptation_burden,evidence_release_id}')::uuid
      AND r.program='m1_lem' AND r.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'
      AND ml_shadow.release_permitted(r.release_id,'historical_asof')
  ) THEN RAISE EXCEPTION 'Unverified Family A release' USING ERRCODE='check_violation'; END IF;
  RETURN NEW;
EXCEPTION WHEN data_exception THEN
  RAISE EXCEPTION 'Malformed M3 evidence' USING ERRCODE='check_violation';
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_m3_sources FROM PUBLIC;
CREATE TRIGGER check_m3_sources BEFORE INSERT ON ml_shadow.decision_reports
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_m3_sources();

-- Old profiles may contain raw Atomic values or unauthenticated signing
-- claims. Preserve the rows and their validator for the owner only. Rebuild
-- current profiles from the verified sources, never promote legacy claims.
ALTER TABLE ml_shadow.scouting_profiles RENAME TO scouting_profiles_legacy;
ALTER TABLE ml_shadow.scouting_profiles_legacy RENAME CONSTRAINT scouting_profiles_pkey TO scouting_profiles_legacy_pkey;
ALTER INDEX ml_shadow.scouting_profiles_role_idx RENAME TO scouting_profiles_legacy_role_idx;
ALTER TABLE ml_shadow.scouting_profiles_legacy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ml_shadow.scouting_profiles_legacy FROM PUBLIC, vega_read, vega_collect, vega_calc,
  vega_ml_writer, vega_ml_inference, vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;
ALTER FUNCTION ml_shadow.scouting_dimensions_valid(jsonb) RENAME TO scouting_dimensions_legacy;
REVOKE ALL ON FUNCTION ml_shadow.scouting_dimensions_legacy(jsonb) FROM PUBLIC, vega_ml_writer;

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

-- Invoker rights. Recheck release eligibility on every insert, including a retry.
CREATE OR REPLACE FUNCTION ml_shadow.check_score_sources()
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
      -- Normal writers use the restrictive policy below. The table owner
      -- and BYPASSRLS sessions still need an explicit check.
      AND CASE WHEN row_security_active(TG_RELID) THEN true
               ELSE ml_shadow.release_permitted(r.release_id,'retrospective_research') END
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
-- Resolve the eligible release set once per statement, even for a 50k
-- player batch. WITH CHECK runs before ON CONFLICT can discard a duplicate.
-- SELECT remains available to the writer for provenance reconciliation.
CREATE POLICY atomic_release_gate ON ml_shadow.scouting_atomic_contributions
  AS RESTRICTIVE FOR INSERT TO PUBLIC WITH CHECK (
    atomic_release_id IN (
      SELECT r.release_id FROM ml_shadow.model_releases r
      WHERE r.program='m1_lem' AND r.model_version='vega-lem-v5.1'
        AND r.git_sha='e510585ea656d7a96c18cb42b9f7124a1f6bd1db'
        AND ml_shadow.release_permitted(r.release_id,'retrospective_research')
    )
  );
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

REVOKE ALL ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles,
  ml_shadow.player_market_context FROM PUBLIC, vega_read, vega_collect, vega_calc,
  vega_ml_writer, vega_ml_inference, vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;

GRANT SELECT, INSERT ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles,
  ml_shadow.player_market_context TO vega_ml_writer;
GRANT SELECT ON ml_shadow.player_ability_candidates, ml_shadow.scouting_profiles
  TO vega_ml_inference, vega_ml_evaluator;
GRANT SELECT ON ml_shadow.player_market_context TO vega_ml_evaluator;
