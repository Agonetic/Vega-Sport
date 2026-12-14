-- Vega-TacticRL v3.1 (historical 8696b4a and Point 1 5f18d3c) isolated ml_shadow serving & caching
-- tables (Phase 3 / PRs 20-21 of the Vega-Prediction production integration architecture —
-- GPT-6.3 Astra §14.2-§14.6, §24, §25 Gate F).
--
-- Offline migration (references pre-existing ml_shadow.model_releases, ml_shadow.input_snapshots,
-- and ml_shadow.forecast_issues). Declares SET LOCAL lock_timeout = '3s' per Rule M1.
-- All 4 tables are strictly immutable (append-only roles + defensive BEFORE UPDATE OR DELETE
-- triggers), enforce evidence states and capability abstentions at the schema level, guard
-- match_id against archive removals, and have ZERO vega_read exposure.
SET LOCAL lock_timeout = '3s';

-- A finite set of typed leaf objects, shared by the embedded document and
-- normalized dimensions. Both missing and extra keys fail. JSON null is
-- distinct from SQL NULL. All CHECK calls below require an explicit TRUE.
CREATE FUNCTION ml_shadow.m3_numbers(obj jsonb, names text[], signed_values boolean DEFAULT false)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT CASE WHEN jsonb_typeof(obj) = 'object' THEN
    obj ?& names AND obj - names = '{}'::jsonb AND NOT EXISTS (
      SELECT FROM jsonb_each(obj) e WHERE jsonb_typeof(e.value) <> 'number'
        OR (NOT signed_values AND e.value < '0'::jsonb)
    ) ELSE false END
$$;

CREATE FUNCTION ml_shadow.m3_dimension(
  name text, badge text, v jsonb, u jsonb, c jsonb, reasons jsonb
) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  pred jsonb;
  context_keys CONSTANT text[] := ARRAY['same_league_move','n_same_role_regulars_pre','incumbent_pre_mins_10m'];
  mins numeric;
  w numeric;
  d numeric;
  l numeric;
  field text;
BEGIN
  IF jsonb_typeof(v) <> 'object' OR jsonb_typeof(u) <> 'object' OR jsonb_typeof(c) <> 'object'
     OR jsonb_typeof(reasons) <> 'array'
     OR (u <> '{}' AND NOT (name IN ('factual_forecast','club_repertoire') AND badge = 'SUPPORTED'))
  THEN RETURN false; END IF;
  IF name = 'portable_quality' THEN
    IF NOT ml_shadow.m3_numbers(c, ARRAY['observed_minutes']) THEN RETURN false; END IF;
    mins := (c->>'observed_minutes')::numeric;
    IF mins < 180 THEN
      RETURN badge = 'INSUFFICIENT_EVIDENCE' AND v = '{}' AND reasons = '["insufficient_prior_minutes"]';
    END IF;
    RETURN badge = CASE WHEN mins >= 450 THEN 'SUPPORTED' ELSE 'EXPLORATORY' END
      AND reasons = '[]' AND (
        (ml_shadow.m3_numbers(v,ARRAY['portable_quality_score','observed_minutes'])
          AND v->'observed_minutes' = c->'observed_minutes')
        OR (ml_shadow.m3_numbers(v,ARRAY['prior_cum_mins','reliability_weight','prior_shots_xg_p90',
                                          'prior_prog_passes_p90','prior_def_actions_p90'])
          AND v->'prior_cum_mins' = c->'observed_minutes' AND v->'reliability_weight' <= '1'::jsonb)
      );
  ELSIF name = 'immediate_fit' THEN
    RETURN ml_shadow.m3_numbers(c, ARRAY['observed_minutes','n_train_transfers'])
      AND c->>'n_train_transfers' ~ '^(0|[1-9][0-9]{0,9})$' AND c->'n_train_transfers' <= '2147483647'::jsonb AND (
        (badge = 'INSUFFICIENT_EVIDENCE' AND v = '{}' AND reasons = '["insufficient_conditional_evidence"]')
        OR (badge = 'EXPLORATORY' AND reasons = '["conditional_on_ge_180_minutes_next_ten"]'
          AND c->'observed_minutes' >= '180'::jsonb AND c->'n_train_transfers' >= '100'::jsonb
          AND ml_shadow.m3_numbers(v, ARRAY['conditional_min_minutes','cond_shots_xg_p90',
                                             'cond_prog_passes_p90','cond_def_actions_p90'])
          AND v->'conditional_min_minutes' = '180'::jsonb)
      );
  ELSIF name = 'adaptation_burden' AND badge = 'EXPLORATORY' THEN
    IF reasons <> '[]' THEN RETURN false; END IF;
    IF v ?| context_keys THEN
      IF (jsonb_typeof(v->'same_league_move') = 'boolean'
          AND jsonb_typeof(v->'n_same_role_regulars_pre') = 'number'
          AND v->>'n_same_role_regulars_pre' ~ '^(0|[1-9][0-9]{0,9})$'
          AND jsonb_typeof(v->'incumbent_pre_mins_10m') = 'number'
          AND v->'incumbent_pre_mins_10m' >= '0'::jsonb) IS NOT TRUE THEN RETURN false; END IF;
      v := v - context_keys;
      IF v = '{}' THEN RETURN c = '{}'; END IF;
    END IF;
    RETURN v->>'lem_v5_transport_status' = 'DESCRIPTIVE_ONLY'
      AND v->>'lem_v5_snapshot_used' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND v->>'lem_v5_snapshot_used' <> '2026-03-31'
      AND ml_shadow.m3_numbers(v - 'lem_v5_snapshot_used' - 'lem_v5_transport_status',
            ARRAY['lem_v5_transport_value','lem_v5_adaptation_delta','lem_v5_state_tv_overlap',
                  'lem_v5_sparse_state_exposure'], true)
      AND v->'lem_v5_state_tv_overlap' BETWEEN '0'::jsonb AND '1'::jsonb
      AND v->'lem_v5_sparse_state_exposure' BETWEEN '0'::jsonb AND '1'::jsonb
      AND ml_shadow.m3_numbers(c,ARRAY['lem_v5_player_n_actions','club_actions_excluding_player'])
      AND c->>'lem_v5_player_n_actions' ~ '^[1-9][0-9]{1,9}$'
      AND c->>'club_actions_excluding_player' ~ '^[1-9][0-9]{1,9}$'
      AND c->'lem_v5_player_n_actions' >= '50'::jsonb AND c->'club_actions_excluding_player' >= '50'::jsonb;
  ELSIF name = 'club_repertoire' AND badge = 'SUPPORTED' THEN
    pred := v->'expected_2h_buildup_given_pass';
    IF ml_shadow.m3_numbers(pred,ARRAY['buildup_short_central','buildup_wide_left',
          'buildup_wide_right','buildup_direct_long']) IS NOT TRUE THEN RETURN false; END IF;
    RETURN reasons = '[]' AND v - 'expected_2h_buildup_given_pass' =
          '{"opponent_style_in_forecast":false,"m_regimes":3}'
      AND u - 'weights_sha256' = '{}' AND jsonb_typeof(u->'weights_sha256')='string'
      AND u->>'weights_sha256' ~ '^[0-9a-f]{64}$'
      AND abs((SELECT sum(value::numeric) FROM jsonb_each_text(pred)) - 1) < 1e-10
      AND ml_shadow.m3_numbers(c,ARRAY['prior_n_matches','prior_opp_n_matches'])
      AND c->>'prior_n_matches' ~ '^[1-9][0-9]{0,9}$' AND c->>'prior_opp_n_matches' ~ '^[1-9][0-9]{0,9}$'
      AND c->'prior_n_matches' >= '5'::jsonb AND c->'prior_opp_n_matches' >= '5'::jsonb;
  ELSIF name = 'factual_forecast' AND badge = 'SUPPORTED' THEN
    IF NOT ml_shadow.m3_numbers(v,ARRAY['p_win','p_draw','p_loss','p_0_0','p_1_1','p_btts','p_over_2_5',
        'exp_pts_home','exp_pts_away','exp_goals_home','exp_goals_away','exp_rem_goals_home','exp_rem_goals_away'])
        OR reasons <> '[]' THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['p_win','p_draw','p_loss','p_0_0','p_1_1','p_btts','p_over_2_5'] LOOP
      IF v->field > '1.000000000001'::jsonb THEN RETURN false; END IF;
    END LOOP;
    w := (v->>'p_win')::numeric;
    d := (v->>'p_draw')::numeric;
    l := (v->>'p_loss')::numeric;
    IF abs(w+d+l-1) >= 1e-9 OR abs(3*w+d-(v->>'exp_pts_home')::numeric) >= 1e-9
       OR abs(3*l+d-(v->>'exp_pts_away')::numeric) >= 1e-9 THEN RETURN false; END IF;
    IF u->>'anchor_mode' = 'EXACT_17X17_GRID' THEN
      RETURN c = '{"grid_dim":17}' AND u - 'anchor_mode' - 'grid_sha256' - 'record_sha256' = '{}'
        AND jsonb_typeof(u->'grid_sha256') = 'string' AND u->>'grid_sha256' ~ '^[0-9a-f]{64}$'
        AND jsonb_typeof(u->'record_sha256') = 'string' AND u->>'record_sha256' ~ '^[0-9a-f]{64}$'
        AND v->'exp_goals_home' = v->'exp_rem_goals_home' AND v->'exp_goals_away' = v->'exp_rem_goals_away';
    END IF;
    IF NOT ml_shadow.m3_numbers(c,ARRAY['home_score_ht','away_score_ht']) THEN RETURN false; END IF;
    RETURN u->>'anchor_mode' = 'HALFTIME_LIVEWP_PROJECTED_GRID'
      AND jsonb_typeof(u->'input_state_sha256') = 'string' AND u->>'input_state_sha256' ~ '^[0-9a-f]{64}$'
      AND ml_shadow.m3_numbers(u - 'anchor_mode' - 'input_state_sha256',ARRAY['projection_kl'])
      AND c->>'home_score_ht' ~ '^(0|[1-9][0-9]{0,4})$' AND c->>'away_score_ht' ~ '^(0|[1-9][0-9]{0,4})$'
      AND abs((v->>'exp_goals_home')::numeric-(v->>'exp_rem_goals_home')::numeric-(c->>'home_score_ht')::numeric)<1e-9
      AND abs((v->>'exp_goals_away')::numeric-(v->>'exp_rem_goals_away')::numeric-(c->>'away_score_ht')::numeric)<1e-9;
  END IF;
  RETURN v = '{}' AND c = '{}' AND CASE name
    WHEN 'adaptation_burden' THEN badge='INSUFFICIENT_EVIDENCE' AND reasons='["no_eligible_destination_evidence"]'
    WHEN 'teammate_redistribution' THEN badge='UNAVAILABLE' AND reasons='["redistribution_unidentified_v31"]'
    WHEN 'unlocked_plans' THEN badge='UNAVAILABLE' AND reasons='["unlocked_plans_revoked_v31"]'
    WHEN 'club_repertoire' THEN badge='UNAVAILABLE' AND reasons='["no_eligible_repertoire"]'
    WHEN 'factual_forecast' THEN badge='UNAVAILABLE' AND reasons='["no_coherent_anchor"]'
    WHEN 'tactical_intervention' THEN badge='ABSTAIN' AND reasons='["intervention_effect_not_identified"]'
    WHEN 'hold_counterfactual' THEN badge='UNAVAILABLE' AND reasons='["hold_counterfactual_unidentified"]'
    ELSE false END;
END $$;

CREATE FUNCTION ml_shadow.m3_document(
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
  expected := jsonb_build_object('schema_version','vega-tactic-rl-v3.1-shadow-v3','request_type',kind,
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

-- ---------------------------------------------------------------------------
-- 1. Content-Addressed Decision Reports (prematch / halftime / signing)
-- ---------------------------------------------------------------------------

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

CREATE TABLE ml_shadow.decision_reports (
  report_id uuid PRIMARY KEY,
  request_type text NOT NULL CHECK (request_type IN ('prematch', 'halftime', 'signing')),
  model_release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  capability_manifest_sha256 bytea NOT NULL CHECK (octet_length(capability_manifest_sha256) = 32),
  input_snapshot_id uuid REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  match_id integer,
  season_id smallint,
  acting_team_id integer,
  player_id integer,
  destination_team_id integer,
  incumbent_player_id integer,
  decision_at timestamptz NOT NULL CHECK (isfinite(decision_at)),
  anchor_issue_id uuid REFERENCES ml_shadow.forecast_issues(issue_id) ON DELETE RESTRICT,
  anchor_mode text NOT NULL CHECK (anchor_mode IN (
    'EXACT_17X17_GRID',
    'HALFTIME_LIVEWP_PROJECTED_GRID',
    'UNAVAILABLE'
  )),
  event_revision text,
  request_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(request_sha256) = 32),
  input_sha256 bytea NOT NULL CHECK (octet_length(input_sha256) = 32),
  report_sha256 bytea NOT NULL CHECK (octet_length(report_sha256) = 32),
  decision_status text NOT NULL,
  schema_version text NOT NULL CHECK (schema_version = 'vega-tactic-rl-v3.1-shadow-v3'),
  result_json jsonb NOT NULL,
  input_envelope bytea NOT NULL CHECK (octet_length(input_envelope) BETWEEN 1 AND 65536),
  engine_result_sha256 bytea NOT NULL CHECK (octet_length(engine_result_sha256)=32),
  CHECK (sha256(input_envelope)=input_sha256),
  CHECK (sha256(convert_to(schema_version,'UTF8') || input_sha256)=request_sha256),
  CHECK (sha256(request_sha256 || input_sha256 || engine_result_sha256)=report_sha256),
  generated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (capability_manifest_sha256 = decode('fdb796ae312a07444174d8f8dd5296e032726dfa88dd33c069d96df28b789f25','hex')),
  CHECK (ml_shadow.m3_document(result_json,request_type,decision_status,anchor_mode,model_release_id,
                              capability_manifest_sha256,(decision_at AT TIME ZONE 'UTC')::date) IS TRUE),
  CHECK ((anchor_issue_id IS NOT NULL) = (anchor_mode = 'EXACT_17X17_GRID')),
  CHECK ((CASE WHEN request_type='halftime' THEN event_revision ~ '^(0|[1-9][0-9]{0,9})$'
           AND event_revision::numeric <= 2147483647 ELSE event_revision IS NULL END) IS TRUE),
  CHECK ((CASE WHEN request_type='signing' THEN
      player_id>0 AND destination_team_id>0 AND (incumbent_player_id IS NULL OR incumbent_player_id>0)
      AND num_nonnulls(match_id,season_id,acting_team_id)=0
    ELSE match_id>0 AND season_id>0 AND acting_team_id>0
      AND num_nonnulls(player_id,destination_team_id,incumbent_player_id)=0 END) IS TRUE)
);

CREATE INDEX decision_reports_archive_idx ON ml_shadow.decision_reports (match_id)
  WHERE match_id IS NOT NULL;

CREATE INDEX decision_reports_match_idx
  ON ml_shadow.decision_reports (request_type, match_id, decision_at DESC)
  WHERE match_id IS NOT NULL;

CREATE INDEX decision_reports_signing_idx
  ON ml_shadow.decision_reports (request_type, player_id, destination_team_id, decision_at DESC)
  WHERE player_id IS NOT NULL;

CREATE INDEX decision_reports_release_idx
  ON ml_shadow.decision_reports (model_release_id, generated_at DESC);

CREATE TRIGGER archive_removed_match_id
  BEFORE INSERT OR UPDATE OF match_id ON ml_shadow.decision_reports
  FOR EACH ROW WHEN (NEW.match_id IS NOT NULL)
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');

CREATE TRIGGER reject_decision_reports_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.decision_reports
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 2. Independently Qualified Decision Dimensions (Schema-Enforced Evidence States)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.decision_dimensions (
  report_id uuid NOT NULL REFERENCES ml_shadow.decision_reports(report_id) ON DELETE RESTRICT,
  dimension text NOT NULL CHECK (btrim(dimension) <> ''),
  status text NOT NULL CHECK (status IN (
    'SUPPORTED',
    'EXPLORATORY',
    'INSUFFICIENT_EVIDENCE',
    'UNAVAILABLE',
    'ABSTAIN'
  )),
  metric_values jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metric_values) = 'object'),
  uncertainty jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(uncertainty) = 'object'),
  support_counts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(support_counts) = 'object'),
  reason_codes text[] NOT NULL DEFAULT '{}',
  evidence_release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  PRIMARY KEY (report_id, dimension),
  CHECK (ml_shadow.m3_dimension(dimension,status,metric_values,uncertainty,support_counts,to_jsonb(reason_codes)) IS TRUE)
);

-- Prevent a valid dimension being grafted onto a different document.
CREATE FUNCTION ml_shadow.check_m3_child() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM ml_shadow.decision_reports r WHERE r.report_id=NEW.report_id
      AND r.result_json->'dimensions'->NEW.dimension = (to_jsonb(NEW) - 'report_id' - 'dimension')
  ) THEN RAISE EXCEPTION 'Dimension differs from report' USING ERRCODE='check_violation'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_m3_child FROM PUBLIC;
CREATE TRIGGER check_m3_child BEFORE INSERT ON ml_shadow.decision_dimensions
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_m3_child();

CREATE INDEX decision_dimensions_status_idx
  ON ml_shadow.decision_dimensions (dimension, status);

CREATE TRIGGER reject_decision_dimensions_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.decision_dimensions
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 3. Conditional Club Repertoire Profiles (M=3, opponent style disabled)
-- ---------------------------------------------------------------------------

CREATE TABLE ml_shadow.repertoire_profiles (
  report_id uuid NOT NULL REFERENCES ml_shadow.decision_reports(report_id) ON DELETE RESTRICT,
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  team_id integer NOT NULL CHECK (team_id>0),
  competition_scope text NOT NULL CHECK (competition_scope IN ('EPL','Ligue_1','Primeira_Liga','UCL')),
  context_bucket text NOT NULL CHECK (context_bucket IN ('level_ht','home_leads_ht','away_leads_ht')),
  opportunity_type text NOT NULL CHECK (opportunity_type='buildup_given_pass'),
  choice_category text NOT NULL CHECK (choice_category IN
    ('buildup_short_central','buildup_wide_left','buildup_wide_right','buildup_direct_long')),
  conditional_probability double precision NOT NULL CHECK (
    conditional_probability >= 0.0 AND conditional_probability <= 1.0
  ),
  effective_exposure double precision NOT NULL CHECK (effective_exposure >= 5 AND effective_exposure < 'Infinity'),
  uncertainty jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (uncertainty = '{}'::jsonb),
  -- Both v3.1 releases disable opponent style in repertoire forecasts.
  opponent_style_in_forecast boolean NOT NULL DEFAULT false CHECK (opponent_style_in_forecast = false),
  PRIMARY KEY (
    release_id,
    snapshot_id,
    team_id,
    competition_scope,
    context_bucket,
    opportunity_type,
    choice_category
  )
);

CREATE INDEX repertoire_profiles_team_idx
  ON ml_shadow.repertoire_profiles (release_id, team_id, competition_scope, context_bucket);

-- A profile is a projection of the fitted report, never a second probability source.
CREATE FUNCTION ml_shadow.check_m3_profile() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM ml_shadow.decision_reports r
      JOIN ml_shadow.decision_dimensions rep ON rep.report_id=r.report_id AND rep.dimension='club_repertoire'
      JOIN ml_shadow.decision_dimensions fc ON fc.report_id=r.report_id AND fc.dimension='factual_forecast'
    WHERE r.report_id=NEW.report_id AND r.model_release_id=NEW.release_id AND r.input_snapshot_id=NEW.snapshot_id
      AND r.acting_team_id=NEW.team_id AND r.anchor_mode='HALFTIME_LIVEWP_PROJECTED_GRID'
      AND rep.status='SUPPORTED' AND fc.status='SUPPORTED'
      AND NEW.conditional_probability=(rep.metric_values->'expected_2h_buildup_given_pass'->>NEW.choice_category)::float8
      AND NEW.effective_exposure=(rep.support_counts->>'prior_n_matches')::integer
      AND NEW.context_bucket=CASE
        WHEN fc.support_counts->'home_score_ht'=fc.support_counts->'away_score_ht' THEN 'level_ht'
        WHEN fc.support_counts->'home_score_ht'>fc.support_counts->'away_score_ht' THEN 'home_leads_ht'
        ELSE 'away_leads_ht' END
      AND ml_shadow.release_permitted(r.model_release_id,'retrospective_research')
      AND ml_shadow.release_permitted(fc.evidence_release_id,'retrospective_research')
  ) THEN RAISE EXCEPTION 'Profile differs from fitted report' USING ERRCODE='check_violation'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.check_m3_profile FROM PUBLIC;
CREATE TRIGGER check_m3_profile BEFORE INSERT ON ml_shadow.repertoire_profiles
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_m3_profile();

CREATE TRIGGER reject_repertoire_profiles_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.repertoire_profiles
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- ---------------------------------------------------------------------------
-- 4. Least-Privilege Grants (ZERO vega_read access; append-only vega_ml_writer)
-- ---------------------------------------------------------------------------

REVOKE ALL ON
  ml_shadow.decision_reports,
  ml_shadow.decision_dimensions,
  ml_shadow.repertoire_profiles
FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_writer, vega_ml_inference,
     vega_ml_evaluator, vega_ml_release_admin, vega_ml_observation_collector;

GRANT SELECT, INSERT ON
  ml_shadow.decision_reports,
  ml_shadow.decision_dimensions,
  ml_shadow.repertoire_profiles
TO vega_ml_writer;

GRANT SELECT ON
  ml_shadow.decision_reports,
  ml_shadow.decision_dimensions,
  ml_shadow.repertoire_profiles
TO vega_ml_inference;

-- No SECURITY DEFINER or odds-capable evaluator path. Use the same invoker
-- rights as the worker for ledger, checkpoint and release evidence.
CREATE FUNCTION ml_shadow.check_m3_sources() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
