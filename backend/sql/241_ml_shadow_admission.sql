-- Offline upgrade of the 232/234/238 contracts. Never rewrite a signed row
-- or infer missing XI IDs on historical records. NOT VALID applies the new
-- constraints on every future write while preserving the original evidence.
SET LOCAL lock_timeout = '3s';

-- Immutable edges. UNION visits each UUID once even for diamonds and terminates on
-- cycles. Keep missing IDs in the result so the caller can reject broken edges.
CREATE OR REPLACE FUNCTION ml_shadow.release_ancestors(parents uuid[])
RETURNS TABLE(id uuid) LANGUAGE sql STABLE ROWS 8 SET search_path = pg_catalog AS $$
  WITH RECURSIVE ancestors(id) AS (
    SELECT unnest(parents)
    UNION
    SELECT unnest(r.parent_release_ids)
    FROM ancestors a JOIN ml_shadow.model_releases r ON r.release_id = a.id
  )
  SELECT id FROM ancestors
$$;

-- Exact-use compatibility on EVERY edge. The pinned required_gates keys declare
-- the allowed uses. A grant proves the matching global/use-scoped passes (both
-- policy and passes are immutable). historical_asof and retrospective_research
-- each support their own lineage only. Neither implies the other or serving.
-- NULL is staging only: check integrity without requiring a grant. A failure at
-- ANY scope vetoes every use, including research, even after an earlier pass.
CREATE OR REPLACE FUNCTION ml_shadow.release_evidence(rid uuid, requested_use text)
RETURNS TABLE(passed text[], blocked boolean, invalid_parents boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT g.gate_name FROM ml_shadow.release_gate_results g
               WHERE g.release_id = rid AND g.result = 'pass' AND g.scope IN ('global', requested_use)),
         EXISTS (SELECT FROM ml_shadow.release_gate_results g WHERE g.release_id = rid AND g.result = 'fail'),
         EXISTS (
           SELECT FROM ml_shadow.release_ancestors(r.parent_release_ids) a
           LEFT JOIN ml_shadow.model_releases p ON p.release_id = a.id
           WHERE a.id = rid OR p.release_id IS NULL OR p.scientific_status IN ('deprecated','revoked')
              OR (requested_use IS NOT NULL AND
                  (p.required_gates ? requested_use AND requested_use = ANY(p.permitted_uses)) IS NOT TRUE)
              OR EXISTS (SELECT FROM ml_shadow.release_gate_results g
                         WHERE g.release_id = a.id AND g.result = 'fail')
         )
  FROM ml_shadow.model_releases r WHERE r.release_id = rid
$$;

CREATE OR REPLACE FUNCTION ml_shadow.release_permitted(rid uuid, requested_use text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM ml_shadow.model_releases r, ml_shadow.release_evidence(rid, requested_use) e
    WHERE r.release_id = rid AND r.scientific_status NOT IN ('deprecated','revoked')
      AND requested_use = ANY(r.permitted_uses) AND r.required_gates ? requested_use
      AND ARRAY(SELECT jsonb_array_elements_text(r.required_gates -> requested_use)) <@ e.passed
      AND NOT e.blocked AND NOT e.invalid_parents
  )
$$;

-- Gate writers and transitions take FOR UPDATE on their own release. Lock the
-- full immutable ancestry in UUID order, then check in a separate statement so
-- a concurrent decision committed while waiting is visible at READ COMMITTED.
CREATE OR REPLACE FUNCTION ml_shadow.assert_release_authorized(rid uuid, parents uuid[], uses text[])
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF cardinality(parents) > 0 THEN
    PERFORM 1 FROM ml_shadow.model_releases r
      WHERE r.release_id = ANY(ARRAY(SELECT id FROM ml_shadow.release_ancestors(parents)))
      ORDER BY r.release_id FOR SHARE;
    IF cardinality(uses) = 0 AND
       (SELECT invalid_parents FROM ml_shadow.release_evidence(rid, NULL)) THEN
      RAISE EXCEPTION 'Missing, cyclic, inactive or failed ancestor'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'release_parent_eligibility';
    END IF;
  END IF;
  IF EXISTS (SELECT FROM unnest(uses) u(name) WHERE NOT ml_shadow.release_permitted(rid, u.name)) THEN
    RAISE EXCEPTION 'Missing or failed scientific gates or ineligible ancestor' USING ERRCODE = 'check_violation';
  END IF;
END $$;

-- Run after the row checks so direct SQL cannot skip authorization, even on
-- initial registration without rights. Retirement must always remain possible.
CREATE OR REPLACE FUNCTION ml_shadow.check_authorization()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.scientific_status <> 'registered' OR cardinality(NEW.permitted_uses) <> 0 THEN
      RAISE EXCEPTION 'Register without permissions before recording gates' USING ERRCODE = 'check_violation';
    END IF;
    IF cardinality(NEW.parent_release_ids) <> (SELECT count(DISTINCT id) FROM unnest(NEW.parent_release_ids) p(id)) THEN
      RAISE EXCEPTION 'Duplicate or null parent release' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.scientific_status NOT IN ('deprecated','revoked') THEN
    PERFORM ml_shadow.assert_release_authorized(NEW.release_id, NEW.parent_release_ids, NEW.permitted_uses);
  END IF;
  RETURN NULL;
END $$;
-- The release administrator hashes the bundle and every constituent outside RDS. Compare its
-- observed metadata and digests against the exact, independently pinned UTF-8 manifest bytes.
-- Derive the entire inventory from those bytes. There is no separate artifact INSERT grant.
CREATE OR REPLACE FUNCTION ml_shadow.register_release(
  rid uuid, payload bytea, expected_sha256 bytea, observed jsonb, reason text, evidence bytea
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  doc text := convert_from(payload, 'UTF8');
  manifest jsonb;
  parents uuid[];
  item record;
  existing ml_shadow.model_releases%ROWTYPE;
BEGIN
  IF payload IS NULL OR sha256(payload) IS DISTINCT FROM expected_sha256
     OR doc IS NOT JSON OBJECT WITH UNIQUE KEYS THEN
    RAISE EXCEPTION 'Invalid manifest or untrusted digest' USING ERRCODE = 'check_violation';
  END IF;
  manifest := doc::jsonb;
  IF observed IS DISTINCT FROM manifest
     OR jsonb_typeof(manifest->'artifacts') IS DISTINCT FROM 'object' OR manifest->'artifacts' = '{}'::jsonb
     OR jsonb_typeof(manifest->'parent_release_ids') IS DISTINCT FROM 'array'
     OR NOT ml_shadow.valid_gate_policy(manifest->'required_gates')
     OR (manifest->>'trained_through') !~ 'T.*(Z|[+]00:00)$'
     OR (manifest->>'frozen_at') !~ 'T.*(Z|[+]00:00)$' THEN
    RAISE EXCEPTION 'Invalid manifest metadata, policy or artifact inventory' USING ERRCODE = 'check_violation';
  END IF;

  parents := ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(manifest->'parent_release_ids'));

  INSERT INTO ml_shadow.model_releases (
    release_id, program, model_version, git_sha, schema_version, trained_through, frozen_at,
    manifest_sha256, manifest_payload, required_gates, artifact_uri, artifact_sha256,
    feature_schema_sha256, registry_sha256, runtime_digest, parent_release_ids, scientific_status, permitted_uses
  ) VALUES (
    rid, manifest->>'program', manifest->>'model_version', manifest->>'git_sha', manifest->>'schema_version',
    (manifest->>'trained_through')::timestamptz, (manifest->>'frozen_at')::timestamptz,
    expected_sha256, payload, manifest->'required_gates', manifest->>'artifact_uri',
    decode(manifest->>'artifact_sha256','hex'), decode(manifest->>'feature_schema_sha256','hex'),
    decode(manifest->>'registry_sha256','hex'), manifest->>'runtime_digest', parents, 'registered', '{}'
  ) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO existing FROM ml_shadow.model_releases r WHERE r.release_id = rid FOR UPDATE;
    IF NOT FOUND OR existing.manifest_payload IS DISTINCT FROM payload THEN
      RAISE EXCEPTION 'Conflicting release id or manifest digest' USING ERRCODE = 'unique_violation';
    END IF;
    IF existing.scientific_status IN ('deprecated','revoked') THEN
      RAISE EXCEPTION 'Inactive release' USING ERRCODE = 'check_violation';
    END IF;
    -- ON CONFLICT DO NOTHING does not run the AFTER INSERT trigger.
    PERFORM ml_shadow.assert_release_authorized(rid, existing.parent_release_ids, existing.permitted_uses);
    RETURN false;
  END IF;

  FOR item IN SELECT * FROM jsonb_each(manifest->'artifacts') LOOP
    IF (item.value->>'available_after') !~ 'T.*(Z|[+]00:00)$' THEN
      RAISE EXCEPTION 'Artifact requires a UTC timestamp' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO ml_shadow.release_artifacts (
      release_id, artifact_name, object_uri, object_version, sha256, row_count, schema_sha256,
      regime, available_after, minimum_date, maximum_date
    ) VALUES (
      rid, item.key, item.value->>'object_uri', item.value->>'object_version',
      decode(item.value->>'sha256','hex'), (item.value->>'row_count')::bigint,
      decode(item.value->>'schema_sha256','hex'), item.value->>'regime',
      (item.value->>'available_after')::timestamptz, (item.value->>'minimum_date')::date,
      (item.value->>'maximum_date')::date
    );
  END LOOP;
  INSERT INTO ml_shadow.release_events(release_id,event_type,reason,evidence_sha256,scientific_status,permitted_uses)
    VALUES (rid,'admitted',reason,evidence,'registered','{}');
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION ml_shadow.register_release(uuid,bytea,bytea,jsonb,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.register_release(uuid,bytea,bytea,jsonb,text,bytea) TO vega_ml_release_admin;

-- Serialize evaluations and transitions on the release row. Each mutation includes its event.
CREATE OR REPLACE FUNCTION ml_shadow.record_gate_result(
  rid uuid, gate text, gate_scope text, outcome text, metric_name text, evidence bytea, evaluated timestamptz,
  cutoff double precision, measured double precision, lo double precision, hi double precision, cohort integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  release ml_shadow.model_releases%ROWTYPE;
  previous ml_shadow.release_gate_results%ROWTYPE;
BEGIN
  SELECT * INTO STRICT release FROM ml_shadow.model_releases WHERE release_id = rid FOR UPDATE;
  IF release.scientific_status IN ('deprecated','revoked') OR evaluated < release.frozen_at
     OR EXISTS (SELECT FROM ml_shadow.release_artifacts WHERE release_id = rid AND available_after > evaluated) THEN
    RAISE EXCEPTION 'Inactive release or premature evidence' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO previous FROM ml_shadow.release_gate_results
    WHERE release_id = rid AND gate_name = gate AND scope = gate_scope;
  IF FOUND THEN
    IF (previous.result, previous.metric, previous.evidence_sha256, previous.evaluated_at, previous.threshold,
        previous.estimate, previous.ci_low, previous.ci_high, previous.cohort_n)
       IS DISTINCT FROM (outcome, metric_name, evidence, evaluated, cutoff, measured, lo, hi, cohort) THEN
      RAISE EXCEPTION 'Conflicting immutable gate result' USING ERRCODE = 'unique_violation';
    END IF;
    RETURN false;
  END IF;
  -- Never suppress a negative observation. Its immutable row and gate_recorded
  -- event invalidate subsequent checks without rewriting any descendant.
  IF outcome = 'pass' THEN
    PERFORM ml_shadow.assert_release_authorized(rid, release.parent_release_ids, '{}');
  END IF;
  INSERT INTO ml_shadow.release_gate_results (
    release_id,gate_name,scope,result,metric,evidence_sha256,evaluated_at,threshold,estimate,ci_low,ci_high,cohort_n
  ) VALUES (rid,gate,gate_scope,outcome,metric_name,evidence,evaluated,cutoff,measured,lo,hi,cohort);
  INSERT INTO ml_shadow.release_events(release_id,event_type,reason,evidence_sha256,scientific_status,permitted_uses)
    VALUES (rid,'gate_recorded',gate || ':' || gate_scope || '=' || outcome,evidence,
            release.scientific_status,release.permitted_uses);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION ml_shadow.record_gate_result FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.record_gate_result TO vega_ml_release_admin;

CREATE OR REPLACE FUNCTION ml_shadow.transition_release(
  rid uuid, status text, uses text[], reason text, evidence bytea, requested_event text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  prior ml_shadow.model_releases%ROWTYPE;
  event text;
BEGIN
  SELECT * INTO STRICT prior FROM ml_shadow.model_releases WHERE release_id = rid FOR UPDATE;
  IF (prior.scientific_status, prior.permitted_uses) IS NOT DISTINCT FROM (status, uses) THEN
    IF status NOT IN ('revoked','deprecated') THEN
      PERFORM ml_shadow.assert_release_authorized(rid, prior.parent_release_ids, uses);
    END IF;
    RETURN false;
  END IF;
  event := CASE WHEN status IN ('revoked','deprecated') THEN status
                WHEN prior.scientific_status = status THEN 'permissions_changed'
                ELSE 'status_changed' END;
  IF requested_event IS NOT NULL AND requested_event <> event THEN
    RAISE EXCEPTION 'Event does not describe transition' USING ERRCODE = 'check_violation';
  END IF;
  -- The AFTER UPDATE trigger locks and checks the new authorization.
  UPDATE ml_shadow.model_releases SET scientific_status = status, permitted_uses = uses
    WHERE release_id = rid AND (scientific_status, permitted_uses) IS DISTINCT FROM (status, uses);
  INSERT INTO ml_shadow.release_events(release_id,event_type,reason,evidence_sha256,scientific_status,permitted_uses)
    VALUES (rid,event,reason,evidence,status,uses);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION ml_shadow.transition_release(uuid,text,text[],text,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.transition_release(uuid,text,text[],text,bytea,text) TO vega_ml_release_admin;

REVOKE ALL ON FUNCTION ml_shadow.release_ancestors(uuid[]),
  ml_shadow.assert_release_authorized(uuid,uuid[],text[]) FROM PUBLIC, vega_read;
GRANT EXECUTE ON FUNCTION ml_shadow.release_permitted(uuid,text), ml_shadow.release_evidence(uuid,text),
                          ml_shadow.release_ancestors(uuid[])
  TO vega_ml_release_admin, vega_ml_writer, vega_ml_inference, vega_ml_evaluator;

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
-- Serialize BEFORE the collector stamps a revision. The provider lock (233)
-- orders F9 fetches, the opportunity lock (234) orders submissions, and this
-- fixture lock covers all collectors, including direct observation inserts.
CREATE OR REPLACE FUNCTION ml_shadow.stamp_observation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Keep transaction lock counts bounded on historical bulk imports.
  IF TG_TABLE_NAME='lineup_observations' THEN
    PERFORM pg_advisory_xact_lock(242, NEW.match_id & 511);
  END IF;
  NEW.db_recorded_at := clock_timestamp();
  RETURN NEW;
END $$;

-- Never reconstruct a retired link from the latest mutable provider row.
-- recorded_at orders changes even when an importer preserves updated_at.
-- The initial assignment may have a documented earlier effective date.
CREATE TABLE ml_shadow.opta_player_history (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  canonical_id integer NOT NULL,
  provider_key text NOT NULL,
  assigned boolean NOT NULL,
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX opta_player_at_stamp ON ml_shadow.opta_player_history
  (canonical_id, recorded_at DESC, event_id DESC);
REVOKE ALL ON ml_shadow.opta_player_history FROM PUBLIC, vega_read;
CREATE TRIGGER reject_opta_history_mutation
  BEFORE UPDATE OR DELETE OR TRUNCATE ON ml_shadow.opta_player_history
  FOR EACH STATEMENT EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE OR REPLACE FUNCTION ml_shadow.record_opta_player()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  retire boolean := TG_OP <> 'INSERT' AND OLD.entity_type='player' AND OLD.provider='opta' AND OLD.is_current;
  assign boolean := TG_OP <> 'DELETE' AND NEW.entity_type='player' AND NEW.provider='opta' AND NEW.is_current;
  stamp timestamptz;
BEGIN
  IF NOT retire AND NOT assign THEN RETURN NULL; END IF;
  IF retire AND assign AND (OLD.entity_id, OLD.provider_key, OLD.updated_at)
      IS NOT DISTINCT FROM (NEW.entity_id, NEW.provider_key, NEW.updated_at) THEN RETURN NULL; END IF;
  -- Writers lock both endpoints in canonical order. Readers wait before
  -- taking a new READ COMMITTED snapshot of the history.
  PERFORM pg_advisory_xact_lock(241, id & 511) FROM (
    SELECT OLD.entity_id AS id WHERE retire UNION SELECT NEW.entity_id WHERE assign
  ) ids ORDER BY (id & 511);
  stamp := clock_timestamp();
  IF retire THEN
    INSERT INTO ml_shadow.opta_player_history(canonical_id,provider_key,assigned,effective_at,recorded_at)
      VALUES (OLD.entity_id,OLD.provider_key,false,stamp,stamp);
  END IF;
  IF assign THEN
    INSERT INTO ml_shadow.opta_player_history(canonical_id,provider_key,assigned,effective_at,recorded_at)
      VALUES (NEW.entity_id,NEW.provider_key,true,
        CASE WHEN EXISTS (SELECT FROM ml_shadow.opta_player_history WHERE canonical_id=NEW.entity_id)
             THEN greatest(stamp,NEW.updated_at) ELSE NEW.updated_at END,stamp);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.record_opta_player() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.record_opta_player() TO CURRENT_USER;
CREATE TRIGGER track_opta_player AFTER INSERT OR UPDATE OR DELETE ON core.provider_ids
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.record_opta_player();
-- The trigger installation locks out registry writes until the seed commits.
INSERT INTO ml_shadow.opta_player_history(canonical_id,provider_key,assigned,effective_at)
  SELECT entity_id,provider_key,true,updated_at FROM core.provider_ids
  WHERE entity_type='player' AND provider='opta' AND is_current;

CREATE OR REPLACE FUNCTION ml_shadow.opta_player_at(player integer, stamp timestamptz)
RETURNS TABLE(provider_key text,valid_from timestamptz)
LANGUAGE sql STABLE ROWS 1 SET search_path = pg_catalog AS $$
  SELECT last_event.provider_key,last_event.effective_at
  FROM (
    SELECT h.provider_key,h.effective_at,h.assigned
    FROM ml_shadow.opta_player_history h
    WHERE h.canonical_id=player AND h.recorded_at<=stamp
    ORDER BY h.recorded_at DESC,h.event_id DESC LIMIT 1
  ) last_event
  WHERE last_event.assigned AND isfinite(last_event.effective_at) AND last_event.effective_at<=stamp
$$;
REVOKE ALL ON FUNCTION ml_shadow.opta_player_at(integer,timestamptz) FROM PUBLIC;

-- A team sheet makes a claim about a provider key. Only the independent
-- player registry can establish it. 008 permits retired aliases and enforces
-- uniqueness in both directions for current links.
CREATE VIEW ml_shadow.current_opta_players AS
SELECT p.entity_id AS canonical_id, p.provider_key, h.effective_at AS valid_from
FROM core.provider_ids p JOIN core.players v ON v.id=p.entity_id
JOIN LATERAL (
  SELECT assigned,provider_key,effective_at FROM ml_shadow.opta_player_history
  WHERE canonical_id=p.entity_id ORDER BY recorded_at DESC,event_id DESC LIMIT 1
) h ON h.assigned AND h.provider_key=p.provider_key
WHERE p.entity_type='player' AND p.provider='opta' AND p.is_current
  AND v.id>0 AND v.merged_into IS NULL AND isfinite(p.updated_at)
  AND p.provider_key ~ '^[a-z0-9]{20,25}$';

REVOKE ALL ON ml_shadow.opta_identity_mappings, ml_shadow.current_opta_players FROM PUBLIC, vega_read;
GRANT SELECT ON ml_shadow.current_opta_players TO vega_ml_inference, vega_ml_writer;
GRANT SELECT ON ml_shadow.opta_identity_mappings TO vega_ml_writer;

-- The writer may request canonical IDs only. Neither provider keys nor
-- effective dates come from the writer or the observation collector.
CREATE OR REPLACE FUNCTION ml_shadow.bind_opta_players(map_sha bytea, players integer[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO ml_shadow.opta_identity_mappings (identity_map_sha256,canonical_id,provider_key,valid_from)
    SELECT map_sha,p.canonical_id,p.provider_key,p.valid_from
    FROM ml_shadow.current_opta_players p WHERE p.canonical_id=ANY(players)
    ORDER BY p.canonical_id
    ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION ml_shadow.bind_opta_players(bytea,integer[]) FROM PUBLIC, vega_read;
GRANT EXECUTE ON FUNCTION ml_shadow.bind_opta_players(bytea,integer[]) TO vega_ml_writer;


-- Both registry transition and gate recording take FOR UPDATE on the release.
-- Re-read the evidence after acquiring the locks, including any parent revocations.
-- A transaction-wide snapshot could otherwise miss a newly recorded failed gate.
CREATE OR REPLACE FUNCTION ml_shadow.require_forecast_releases(ids uuid[])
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

-- A well-formed distribution on the wrong native support cannot be settled.
-- Use the same rule for owner loads, ordinary admission and signed recovery.
CREATE OR REPLACE FUNCTION ml_shadow.valid_forecast_support(system_id text, n smallint, m smallint, policy text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT (system_id = 'matchnet_v51' AND n = 17 AND m = 17 AND policy = 'truncate_and_renormalize')
      OR (system_id = 'incumbent_forecast_v4' AND n = 11 AND m = 11 AND policy = 'tail_bin_lumped')
$$;
REVOKE ALL ON FUNCTION ml_shadow.valid_forecast_support FROM PUBLIC;

ALTER TABLE ml_shadow.forecast_experiments
  ADD CONSTRAINT forecast_experiment_systems CHECK (
    challenger_system_id='matchnet_v51' AND incumbent_system_id='incumbent_forecast_v4') NOT VALID;
ALTER TABLE ml_shadow.forecast_issues
  ADD COLUMN home_xi_observation_id bigint REFERENCES ml_shadow.lineup_observations(observation_id) ON DELETE RESTRICT,
  ADD COLUMN away_xi_observation_id bigint REFERENCES ml_shadow.lineup_observations(observation_id) ON DELETE RESTRICT,
  ADD CONSTRAINT forecast_home_xi CHECK ((home_xi_status='confirmed')=(home_xi_observation_id IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT forecast_away_xi CHECK ((away_xi_status='confirmed')=(away_xi_observation_id IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT forecast_issues_native_support
    CHECK (ml_shadow.valid_forecast_support(system_id, grid_rows, grid_cols, tail_policy)) NOT VALID;

-- Both admission overloads must take the same lock as terminal events. Read
-- the partner in a subsequent statement so a wait sees the winning commit.
CREATE OR REPLACE FUNCTION ml_shadow.lock_forecast_opportunity(target_opportunity uuid)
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
CREATE OR REPLACE FUNCTION ml_shadow.apply_forecast_scope()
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
    PERFORM pg_advisory_xact_lock_shared(242, o.match_id & 511);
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
        PERFORM pg_advisory_xact_lock_shared(241,id & 511) FROM unnest(squad) id ORDER BY (id & 511);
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
                 AND EXISTS (
                   SELECT FROM ml_shadow.opta_player_at(m.canonical_id, NEW.issued_at) h
                   WHERE h.provider_key=m.provider_key AND h.valid_from<=m.valid_from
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

-- The caller supplies the completed prediction as a typed row, leaving the
-- clocks, record_sha256 and derived scope NULL. Use the function in FROM
-- once to retrieve the immutable row, including its timestamp and digest.
CREATE OR REPLACE FUNCTION ml_shadow.admit_forecast_issue(candidate ml_shadow.forecast_issues)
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

CREATE OR REPLACE FUNCTION ml_shadow.admit_forecast_issue(receipt bytea)
RETURNS TABLE(issue_id uuid, issued_at timestamptz, grid_sha256 bytea, record_sha256 bytea, inserted boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  envelope json := convert_from(receipt, 'UTF8')::json;
  -- json (not jsonb) retains the exact signed bytes of the nested document.
  wire bytea := convert_to((envelope->'record')::text, 'UTF8');
  doc jsonb := (envelope->'record')::jsonb;
  stamp timestamptz := (doc->>'issued_at')::timestamptz;
  candidate ml_shadow.forecast_issues%ROWTYPE;
  original ml_shadow.forecast_issues%ROWTYPE;
  o ml_shadow.forecast_opportunities%ROWTYPE;
  schedule ml_shadow.fixture_schedule_revisions%ROWTYPE;
  restored_snapshot boolean := false;
BEGIN
  IF stamp IS NULL OR NOT isfinite(stamp) OR stamp > clock_timestamp() OR NOT EXISTS (
    SELECT FROM ml_shadow.receipt_keys k WHERE k.key_id=envelope->>'key_id'
      AND k.valid_from <= stamp AND (k.valid_until IS NULL OR stamp < k.valid_until)
      AND sha256(public.hmac(wire,k.secret,'sha256'::text)) = sha256(decode(envelope->>'signature','hex'))
  ) THEN
    RAISE EXCEPTION 'Unauthenticated forecast receipt' USING ERRCODE='check_violation';
  END IF;
  candidate := jsonb_populate_record(NULL::ml_shadow.forecast_issues, doc->'candidate');
  IF ml_shadow.valid_forecast_support(candidate.system_id, candidate.grid_rows, candidate.grid_cols,
                                      candidate.tail_policy) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unexpected native support or tail policy' USING ERRCODE='check_violation';
  END IF;
  o := ml_shadow.lock_forecast_opportunity(candidate.opportunity_id);
  IF o.registered_at > stamp OR stamp < o.window_open_at
     OR stamp > (CASE WHEN o.opportunity_kind='primary' THEN o.target_issue_at ELSE o.scheduled_kickoff_at END)
     OR (doc->>'experiment_id',doc->>'fixture',doc->>'horizon',doc->>'opportunity_kind')
        IS DISTINCT FROM (o.experiment_id::text,o.season_id::text||'-'||o.match_id::text,o.horizon,o.opportunity_kind)
     OR NOT EXISTS (
       SELECT FROM ml_shadow.forecast_experiments e WHERE e.experiment_id=o.experiment_id AND e.registered_at<=stamp
         AND ((candidate.system_id,candidate.release_id)=(e.challenger_system_id,e.challenger_release_id)
           OR (candidate.system_id,candidate.release_id)=(e.incumbent_system_id,e.incumbent_release_id))
     ) THEN
    RAISE EXCEPTION 'Invalid frozen receipt scope or issuance window' USING ERRCODE='check_violation';
  END IF;
  SELECT * INTO original FROM ml_shadow.forecast_issues i
    WHERE i.opportunity_id=o.opportunity_id AND i.system_id=candidate.system_id;
  inserted := NOT FOUND;
  candidate.issued_at := stamp;
  candidate.recorded_at := stamp;
  IF NOT inserted THEN
    -- Compare every supplied prediction field, not just its idempotency key.
    candidate.experiment_id := o.experiment_id;
    candidate.season_id := o.season_id;
    candidate.match_id := o.match_id;
    candidate.horizon := o.horizon;
    candidate.is_canonical_primary := o.opportunity_kind='primary';
    candidate.record_sha256 := original.record_sha256;
    IF candidate IS DISTINCT FROM original
       OR EXISTS (SELECT FROM ml_shadow.forecast_receipt_mirrors m
                  WHERE m.issue_id=original.issue_id AND m.receipt_sha256<>sha256(receipt)) THEN
      RAISE EXCEPTION 'Divergent forecast receipt' USING ERRCODE='unique_violation';
    END IF;
    candidate := original;
  ELSE
    PERFORM ml_shadow.require_forecast_releases(ARRAY[candidate.release_id]);
    IF EXISTS (
      SELECT FROM ml_shadow.forecast_opportunity_events ev
      WHERE ev.opportunity_id=o.opportunity_id AND (ev.system_id IS NULL OR ev.system_id=candidate.system_id)
        AND ev.event_type NOT IN ('registered','late_confirmed_xi_received')
    ) THEN
      RAISE EXCEPTION 'Closed forecast opportunity' USING ERRCODE='check_violation';
    END IF;
    -- The archive time is authoritative. Revisions arriving during the outage
    -- cannot become evidence for a forecast already published.
    SELECT * INTO schedule FROM ml_shadow.fixture_schedule_revisions s
      WHERE s.season_id=o.season_id AND s.match_id=o.match_id AND s.db_recorded_at<=stamp
      ORDER BY s.schedule_revision DESC LIMIT 1;
    IF NOT FOUND OR schedule.schedule_revision<>o.schedule_revision OR schedule.status<>'not_started'
       OR schedule.kickoff_precision<>'exact' OR schedule.scheduled_kickoff_at<>o.scheduled_kickoff_at
       OR schedule.schedule_hash<>o.schedule_snapshot_sha256 OR greatest(schedule.observed_at,schedule.received_at)>stamp THEN
      RAISE EXCEPTION 'Stale forecast schedule' USING ERRCODE='check_violation';
    END IF;
    -- If the original database-stamped transaction lost its COMMIT, it
    -- lost both the issue and the binding. Restore only a missing snapshot
    -- from the signed inventory, and require the exact original row hash below.
    -- Independent publications always require a precommitted snapshot.
    IF doc->>'record_sha256' IS NOT NULL THEN
      INSERT INTO ml_shadow.input_snapshots (
        snapshot_id,as_of,observation_cutoff,identity_map_sha256,source_manifest_sha256,source_manifest_uri
      ) VALUES (
        candidate.input_snapshot_id,greatest(candidate.latest_observation_at,candidate.latest_available_at),
        candidate.latest_observation_at,decode(doc->>'identity_map_sha256','hex'),
        decode(doc->>'source_manifest_sha256','hex'),doc->>'source_manifest_uri'
      ) ON CONFLICT (snapshot_id) DO NOTHING;
      restored_snapshot := FOUND;
      IF restored_snapshot THEN
        INSERT INTO ml_shadow.snapshot_sources (
          snapshot_id,source_kind,source_revision,content_sha256,latest_event_at,latest_published_at,latest_received_at
        ) VALUES (
          candidate.input_snapshot_id,'forecast_input',o.opportunity_id::text||'/'||candidate.release_id::text,
          candidate.input_manifest_sha256,candidate.latest_observation_at,
          greatest(candidate.home_xi_published_at,candidate.away_xi_published_at),candidate.latest_available_at
        );
        -- A lost writer COMMIT also lost that transaction's identity pins.
        -- Reconstruct only from independently dated registry rows that were
        -- already effective at publication. Never copy a key from the sheet.
        -- The original record digest must still match below. A precommitted
        -- snapshot (including every native runner receipt) gets no such repair.
        IF (candidate.home_xi_status='confirmed' OR candidate.away_xi_status='confirmed')
           AND (candidate.system_id='matchnet_v51' OR EXISTS (
             SELECT FROM ml_shadow.model_releases r
             WHERE r.release_id=candidate.release_id AND r.program='m2_matchnet'
           )) THEN
          INSERT INTO ml_shadow.opta_identity_mappings
            (identity_map_sha256,canonical_id,provider_key,valid_from,bound_at)
          SELECT decode(doc->>'identity_map_sha256','hex'),p.canonical_id,h.provider_key,h.valid_from,stamp
          FROM (
            SELECT DISTINCT unnest(l.starter_ids || l.bench_ids) AS canonical_id
            FROM ml_shadow.lineup_observations l
            WHERE l.observation_id IN (candidate.home_xi_observation_id,candidate.away_xi_observation_id)
              AND l.season_id=o.season_id AND l.match_id=o.match_id AND l.db_recorded_at<=stamp
          ) p CROSS JOIN LATERAL ml_shadow.opta_player_at(p.canonical_id,stamp) h
          WHERE h.provider_key ~ '^[a-z0-9]{20,25}$'
          ORDER BY p.canonical_id
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;
    IF NOT EXISTS (
         SELECT FROM ml_shadow.input_snapshots s JOIN ml_shadow.snapshot_sources src USING(snapshot_id)
         WHERE s.snapshot_id=candidate.input_snapshot_id AND (restored_snapshot OR s.created_at<=stamp)
           AND isfinite(s.as_of) AND isfinite(s.observation_cutoff) AND s.as_of<=stamp AND s.observation_cutoff<=stamp
           AND s.identity_map_sha256=decode(doc->>'identity_map_sha256','hex')
           AND s.source_manifest_sha256=decode(doc->>'source_manifest_sha256','hex')
           AND s.source_manifest_uri=doc->>'source_manifest_uri'
           AND src.source_kind='forecast_input' AND src.missing_reason IS NULL
           AND src.source_revision=o.opportunity_id::text||'/'||candidate.release_id::text
           AND src.content_sha256=candidate.input_manifest_sha256
       ) OR EXISTS (
         SELECT FROM ml_shadow.snapshot_sources src WHERE src.snapshot_id=candidate.input_snapshot_id
           AND greatest(src.latest_event_at,src.latest_published_at,src.latest_received_at)>stamp
       ) THEN
      RAISE EXCEPTION 'Stale or unbound forecast input' USING ERRCODE='check_violation';
    END IF;
    -- Keep this INSERT under the same opportunity lock as live admission.
    -- 234's apply_forecast_scope checks each dated Opta pair at the signed stamp and
    -- compares both cutoffs, lineup digest and XI IDs with the other primary.
    -- A rejection rolls back any restored snapshot before a mirror can exist.
    INSERT INTO ml_shadow.forecast_issues AS i SELECT candidate.* RETURNING i.* INTO candidate;
  END IF;
  IF doc->>'record_sha256' IS NOT NULL AND decode(doc->>'record_sha256','hex')<>candidate.record_sha256 THEN
    RAISE EXCEPTION 'Restored forecast digest mismatch' USING ERRCODE='check_violation';
  END IF;
  INSERT INTO ml_shadow.forecast_receipt_mirrors VALUES (candidate.issue_id,sha256(receipt),envelope->>'key_id',clock_timestamp())
    ON CONFLICT ON CONSTRAINT forecast_receipt_mirrors_pkey DO NOTHING;
  IF NOT FOUND AND NOT EXISTS (
    SELECT FROM ml_shadow.forecast_receipt_mirrors m WHERE m.issue_id=candidate.issue_id
      AND m.receipt_sha256=sha256(receipt) AND m.key_id=envelope->>'key_id'
  ) THEN
    RAISE EXCEPTION 'Divergent forecast mirror' USING ERRCODE='unique_violation';
  END IF;
  RETURN QUERY SELECT candidate.issue_id,candidate.issued_at,candidate.grid_sha256,candidate.record_sha256,inserted;
END $$;
REVOKE ALL ON FUNCTION ml_shadow.admit_forecast_issue(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ml_shadow.admit_forecast_issue(bytea) TO vega_ml_receipt_verifier;
