-- Isolated ml_shadow schema, dedicated least-privilege roles, and shared release/provenance
-- registry (Phase 0 / PR 3 of the Vega-Prediction production integration architecture).
--
-- All six tables, their indexes, triggers and FK targets are new. Existing football relations
-- have only privilege changes. The two archive discovery functions retain their caller ACLs.
-- Deploy offline. PostgreSQL 18 takes AccessShareLock on existing core relations while
-- resolving the reference views and applying the explicit grants and revocations.
SET LOCAL lock_timeout = '3s';

CREATE SCHEMA IF NOT EXISTS ml_shadow;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vega_ml_writer') THEN
    CREATE ROLE vega_ml_writer NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vega_ml_inference') THEN
    CREATE ROLE vega_ml_inference NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vega_ml_evaluator') THEN
    CREATE ROLE vega_ml_evaluator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vega_ml_release_admin') THEN
    CREATE ROLE vega_ml_release_admin NOLOGIN;
  END IF;
  -- Roles are cluster-wide. Refuse an existing login or inherited role that would widen the grants below.
  IF EXISTS (
    SELECT FROM pg_roles r
    WHERE r.rolname IN ('vega_ml_writer','vega_ml_inference','vega_ml_evaluator','vega_ml_release_admin')
      AND (r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'ML group roles must be isolated NOLOGIN roles';
  END IF;
END $$;

REVOKE ALL ON SCHEMA ml_shadow FROM PUBLIC, vega_read;

-- Defensive immutability trigger function: blocks UPDATE and DELETE even for privileged owners
-- unless explicitly bypassed during emergency maintenance.
CREATE FUNCTION ml_shadow.reject_immutable_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'ML_SHADOW_IMMUTABLE: % on %.% is forbidden', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- Provenance guard for ml_shadow.model_releases: DELETE is always forbidden, and UPDATE may only
-- change scientific_status and permitted_uses (all content-addressed provenance stays immutable).
CREATE FUNCTION ml_shadow.guard_model_releases_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ML_SHADOW_IMMUTABLE: DELETE on ml_shadow.model_releases is forbidden'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.release_id IS DISTINCT FROM OLD.release_id
     OR NEW.program IS DISTINCT FROM OLD.program
     OR NEW.model_version IS DISTINCT FROM OLD.model_version
     OR NEW.git_sha IS DISTINCT FROM OLD.git_sha
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.trained_through IS DISTINCT FROM OLD.trained_through
     OR NEW.frozen_at IS DISTINCT FROM OLD.frozen_at
     OR NEW.manifest_sha256 IS DISTINCT FROM OLD.manifest_sha256
     OR NEW.manifest_payload IS DISTINCT FROM OLD.manifest_payload
     OR NEW.required_gates IS DISTINCT FROM OLD.required_gates
     OR NEW.artifact_uri IS DISTINCT FROM OLD.artifact_uri
     OR NEW.artifact_sha256 IS DISTINCT FROM OLD.artifact_sha256
     OR NEW.feature_schema_sha256 IS DISTINCT FROM OLD.feature_schema_sha256
     OR NEW.registry_sha256 IS DISTINCT FROM OLD.registry_sha256
     OR NEW.runtime_digest IS DISTINCT FROM OLD.runtime_digest
     OR NEW.parent_release_ids IS DISTINCT FROM OLD.parent_release_ids
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'ML_SHADOW_IMMUTABLE: provenance columns of ml_shadow.model_releases cannot be modified'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.scientific_status = 'revoked'
     OR (OLD.scientific_status = 'deprecated' AND NEW.scientific_status <> 'revoked') THEN
    RAISE EXCEPTION 'Cannot reactivate an inactive release' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- A pinned manifest can require extra gates. An omitted use can never be enabled.
CREATE FUNCTION ml_shadow.valid_gate_policy(policy jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  rule record;
BEGIN
  IF jsonb_typeof(policy) IS DISTINCT FROM 'object' OR policy = '{}'::jsonb THEN
    RETURN false;
  END IF;
  FOR rule IN SELECT * FROM jsonb_each(policy) LOOP
    IF rule.key NOT IN ('retrospective_research','historical_asof','completed_match_serving',
                        'prospective_shadow','live_inference','public_serving')
       OR jsonb_typeof(rule.value) <> 'array' THEN
      RETURN false;
    END IF;
    IF NOT rule.value @> '["gate_a"]'::jsonb
       OR (rule.key IN ('prospective_shadow','live_inference','public_serving')
           AND NOT rule.value @> '["gate_b","gate_c","gate_d"]'::jsonb)
       OR EXISTS (SELECT FROM jsonb_array_elements(rule.value) g
                  WHERE jsonb_typeof(g) <> 'string' OR btrim(g #>> '{}') = '') THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE TABLE ml_shadow.model_releases (
  release_id uuid PRIMARY KEY,
  program text NOT NULL CHECK (btrim(program) <> ''),
  model_version text NOT NULL CHECK (btrim(model_version) <> ''),
  git_sha text NOT NULL CHECK (git_sha ~ '^[0-9a-f]{40}$'),
  schema_version text NOT NULL CHECK (btrim(schema_version) <> ''),
  trained_through timestamptz NOT NULL,
  frozen_at timestamptz NOT NULL,
  CHECK (isfinite(trained_through) AND trained_through <= frozen_at AND frozen_at <= clock_timestamp()),
  manifest_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(manifest_sha256) = 32),
  manifest_payload bytea NOT NULL CHECK (sha256(manifest_payload) = manifest_sha256),
  required_gates jsonb NOT NULL CHECK (ml_shadow.valid_gate_policy(required_gates)),
  artifact_uri text NOT NULL CHECK (btrim(artifact_uri) <> ''),
  artifact_sha256 bytea NOT NULL CHECK (octet_length(artifact_sha256) = 32),
  feature_schema_sha256 bytea NOT NULL CHECK (octet_length(feature_schema_sha256) = 32),
  registry_sha256 bytea NOT NULL CHECK (octet_length(registry_sha256) = 32),
  runtime_digest text NOT NULL CHECK (runtime_digest ~ '^sha256:[0-9a-f]{64}$'),
  parent_release_ids uuid[] NOT NULL,
  scientific_status text NOT NULL CHECK (scientific_status IN (
    'registered',
    'retrospective_only',
    'shadow_admitted',
    'prospective_active',
    'promoted',
    'deprecated',
    'revoked'
  )),
  permitted_uses text[] NOT NULL CHECK (
    coalesce(array_ndims(permitted_uses), 1) = 1
    AND permitted_uses <@ ARRAY[
      'retrospective_research',
      'historical_asof',
      'completed_match_serving',
      'prospective_shadow',
      'live_inference',
      'public_serving'
    ]::text[]
  ),
  -- The empty registered state is a staging area while scientific evidence is collected.
  CONSTRAINT release_use_compatibility CHECK (
    (cardinality(permitted_uses) > 0 OR scientific_status IN ('registered','deprecated','revoked'))
    AND CASE scientific_status
      WHEN 'registered' THEN permitted_uses <@ ARRAY['retrospective_research']
      WHEN 'retrospective_only' THEN permitted_uses <@ ARRAY['retrospective_research','historical_asof']
      WHEN 'shadow_admitted' THEN NOT permitted_uses && ARRAY['live_inference','public_serving']
      WHEN 'prospective_active' THEN permitted_uses @> ARRAY['prospective_shadow']
                                    AND NOT permitted_uses && ARRAY['public_serving']
      WHEN 'promoted' THEN permitted_uses @> ARRAY['public_serving']
      ELSE permitted_uses <@ ARRAY['retrospective_research']
    END
    AND (scientific_status IN ('deprecated','revoked') OR required_gates ?& permitted_uses)
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX model_releases_program_version_idx
  ON ml_shadow.model_releases (program, model_version, frozen_at DESC);

CREATE TRIGGER guard_model_releases_immutability
  BEFORE UPDATE OR DELETE ON ml_shadow.model_releases
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.guard_model_releases_immutability();

CREATE TABLE ml_shadow.release_artifacts (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  artifact_name text NOT NULL CHECK (btrim(artifact_name) <> ''),
  object_uri text NOT NULL CHECK (btrim(object_uri) <> ''),
  object_version text NOT NULL CHECK (btrim(object_version) <> ''),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  row_count bigint CHECK (row_count IS NULL OR row_count >= 0),
  schema_sha256 bytea NOT NULL CHECK (octet_length(schema_sha256) = 32),
  regime text NOT NULL CHECK (regime IN (
    'historical_asof',
    'production_frozen',
    'research_oof',
    'legacy',
    'completed_match_serving',
    'prospective_shadow',
    'research_replay'
  )),
  available_after timestamptz NOT NULL CHECK (isfinite(available_after) AND available_after <= clock_timestamp()),
  minimum_date date,
  maximum_date date,
  PRIMARY KEY (release_id, artifact_name),
  CHECK (minimum_date IS NULL OR maximum_date IS NULL OR minimum_date <= maximum_date)
);

CREATE TRIGGER reject_release_artifacts_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.release_artifacts
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.release_gate_results (
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  gate_name text NOT NULL CHECK (btrim(gate_name) <> ''),
  scope text NOT NULL CHECK (btrim(scope) <> ''),
  result text NOT NULL CHECK (result IN ('pass', 'fail', 'warn', 'skipped')),
  metric text NOT NULL CHECK (btrim(metric) <> ''),
  threshold double precision,
  estimate double precision,
  ci_low double precision,
  ci_high double precision,
  cohort_n integer CHECK (cohort_n IS NULL OR cohort_n >= 0),
  evidence_sha256 bytea NOT NULL CHECK (octet_length(evidence_sha256) = 32),
  evaluated_at timestamptz NOT NULL CHECK (isfinite(evaluated_at) AND evaluated_at <= clock_timestamp()),
  PRIMARY KEY (release_id, gate_name, scope),
  CHECK (ci_low IS NULL OR ci_high IS NULL OR ci_low <= ci_high)
);

CREATE TRIGGER reject_release_gate_results_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.release_gate_results
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.input_snapshots (
  snapshot_id uuid PRIMARY KEY,
  as_of timestamptz NOT NULL,
  observation_cutoff timestamptz NOT NULL,
  identity_map_sha256 bytea NOT NULL CHECK (octet_length(identity_map_sha256) = 32),
  source_manifest_sha256 bytea NOT NULL CHECK (octet_length(source_manifest_sha256) = 32),
  source_manifest_uri text NOT NULL CHECK (btrim(source_manifest_uri) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (observation_cutoff <= as_of)
);

CREATE INDEX input_snapshots_as_of_idx
  ON ml_shadow.input_snapshots (as_of DESC, snapshot_id);

CREATE TRIGGER reject_input_snapshots_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.input_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.snapshot_sources (
  snapshot_id uuid NOT NULL REFERENCES ml_shadow.input_snapshots(snapshot_id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (btrim(source_kind) <> ''),
  source_revision text NOT NULL CHECK (btrim(source_revision) <> ''),
  latest_event_at timestamptz,
  latest_published_at timestamptz,
  latest_received_at timestamptz,
  coverage double precision CHECK (coverage IS NULL OR (coverage >= 0.0 AND coverage <= 1.0)),
  missing_reason text,
  content_sha256 bytea NOT NULL CHECK (octet_length(content_sha256) = 32),
  PRIMARY KEY (snapshot_id, source_kind)
);

CREATE TRIGGER reject_snapshot_sources_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.snapshot_sources
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

CREATE TABLE ml_shadow.release_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_id uuid NOT NULL REFERENCES ml_shadow.model_releases(release_id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'admitted',
    'gate_recorded',
    'status_changed',
    'permissions_changed',
    'deprecated',
    'revoked'
  )),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  recorded_by name NOT NULL DEFAULT session_user,
  scientific_status text NOT NULL,
  permitted_uses text[] NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  evidence_sha256 bytea NOT NULL CHECK (octet_length(evidence_sha256) = 32)
);

CREATE INDEX release_events_release_recorded_idx
  ON ml_shadow.release_events (release_id, recorded_at DESC, event_id DESC);

CREATE TRIGGER reject_release_events_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.release_events
  FOR EACH ROW
  EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

-- Immutable edges. UNION visits each UUID once even for diamonds and terminates on
-- cycles. Keep missing IDs in the result so the caller can reject broken edges.
CREATE FUNCTION ml_shadow.release_ancestors(parents uuid[])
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
CREATE FUNCTION ml_shadow.release_evidence(rid uuid, requested_use text)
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

CREATE FUNCTION ml_shadow.release_permitted(rid uuid, requested_use text)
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
CREATE FUNCTION ml_shadow.assert_release_authorized(rid uuid, parents uuid[], uses text[])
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
CREATE FUNCTION ml_shadow.check_authorization()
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

CREATE TRIGGER check_release_authorization AFTER INSERT OR UPDATE ON ml_shadow.model_releases
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.check_authorization();

-- The release administrator hashes the bundle and every constituent outside RDS. Compare its
-- observed metadata and digests against the exact, independently pinned UTF-8 manifest bytes.
-- Derive the entire inventory from those bytes. There is no separate artifact INSERT grant.
CREATE FUNCTION ml_shadow.register_release(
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
CREATE FUNCTION ml_shadow.record_gate_result(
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

CREATE FUNCTION ml_shadow.transition_release(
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

-- Project only identity and competition metadata. Giving inference USAGE on core would also
-- expose PUBLIC routines such as core.table_results(integer), which reads finished scores.
CREATE VIEW ml_shadow.input_teams AS
  SELECT id, name, country_code, is_national, gender, merged_into FROM core.teams;
CREATE VIEW ml_shadow.input_players AS
  SELECT id, name, country_code, birth_date, merged_into FROM core.players;
CREATE VIEW ml_shadow.input_competitions AS
  SELECT id, name, country_code, kind, tier, gender, is_international FROM core.competitions;
CREATE VIEW ml_shadow.input_competition_seasons AS
  SELECT id, competition_id, season_id, start_date, end_date FROM core.competition_seasons;
CREATE VIEW ml_shadow.input_seasons AS
  SELECT id, label FROM core.seasons;

-- Remove the two legacy direct grants from 197 and 205. The API's internal_id lookup
-- runs as its owner, and the award calculator retains its own access to competition_prestige.
REVOKE ALL ON core.player_native_aliases, core.competition_prestige FROM vega_read;
REVOKE ALL ON ALL TABLES IN SCHEMA ml_shadow FROM PUBLIC, vega_read;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ml_shadow FROM PUBLIC, vega_read;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ml_shadow FROM PUBLIC, vega_read;
GRANT USAGE ON SCHEMA ml_shadow TO vega_ml_release_admin, vega_ml_writer, vega_ml_inference, vega_ml_evaluator;
GRANT EXECUTE ON FUNCTION ml_shadow.release_permitted(uuid,text), ml_shadow.release_evidence(uuid,text),
                          ml_shadow.release_ancestors(uuid[])
  TO vega_ml_release_admin, vega_ml_writer, vega_ml_inference, vega_ml_evaluator;
GRANT SELECT ON
  ml_shadow.model_releases,
  ml_shadow.release_artifacts,
  ml_shadow.release_gate_results,
  ml_shadow.release_events
TO vega_ml_release_admin, vega_ml_writer, vega_ml_inference, vega_ml_evaluator;
GRANT SELECT ON ml_shadow.input_snapshots, ml_shadow.snapshot_sources
  TO vega_ml_writer, vega_ml_inference, vega_ml_evaluator;
GRANT INSERT ON ml_shadow.input_snapshots, ml_shadow.snapshot_sources TO vega_ml_writer;

GRANT SELECT ON ml_shadow.input_teams, ml_shadow.input_players, ml_shadow.input_competitions,
                ml_shadow.input_competition_seasons, ml_shadow.input_seasons
  TO vega_ml_writer, vega_ml_inference, vega_ml_evaluator;
GRANT USAGE ON SCHEMA core TO vega_ml_evaluator;
GRANT SELECT ON core.matches, core.match_odds, core.footballdata_matches TO vega_ml_evaluator;

-- Extend archive dependency discovery functions (134 / 141) to include ml_shadow so immutable
-- scientific evidence naming core.matches or core.competition_seasons can never be silently
-- orphaned by archive repairs.
CREATE OR REPLACE FUNCTION ops.archive_match_dependents(match_ids integer[])
RETURNS TABLE(match_id integer, dependency text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  ref record;
BEGIN
  IF match_ids IS NULL OR cardinality(match_ids) > 5000 THEN
    RAISE EXCEPTION 'archive_match_dependents takes at most 5000 match ids';
  END IF;
  IF cardinality(match_ids) = 0 THEN RETURN; END IF;
  FOR ref IN
    SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name
    FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('core', 'agg', 'ops', 'ml_shadow') AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid IN ('integer'::regtype, 'bigint'::regtype)
      AND (a.attname = 'match_id' OR a.attname LIKE '%\_match\_id' ESCAPE '\')
      AND NOT (n.nspname = 'core' AND c.relname = 'match_events')
    ORDER BY 1, 2, 3
  LOOP
    -- Early exit per key for small shadow lookups. Keep the set-based ANY scan for batches:
    -- thousands of independent skip scans on (release, season, match) multiply buffer reads.
    -- Never infer a season or exclude dependencies from relations without an index.
    IF ref.schema_name = 'ml_shadow' AND cardinality(match_ids) <= 16 THEN
      RETURN QUERY EXECUTE format(
        'SELECT DISTINCT k.id, %L::text FROM unnest($1) k(id)
         WHERE EXISTS (SELECT FROM %I.%I t WHERE t.%I = k.id)',
        ref.schema_name || '.' || ref.table_name || '.' || ref.column_name,
        ref.schema_name, ref.table_name, ref.column_name) USING match_ids;
      CONTINUE;
    END IF;
    RETURN QUERY EXECUTE format('SELECT DISTINCT t.%I::integer, %L::text FROM %I.%I t WHERE t.%I = ANY($1)',
      ref.column_name, ref.schema_name || '.' || ref.table_name || '.' || ref.column_name,
      ref.schema_name, ref.table_name, ref.column_name) USING match_ids;
  END LOOP;
  FOR ref IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('core', 'agg', 'ops', 'ml_shadow') AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'entity_type' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'entity_id' AND NOT a.attisdropped)
    ORDER BY 1, 2
  LOOP
    IF ref.schema_name = 'ml_shadow' AND cardinality(match_ids) <= 16 THEN
      RETURN QUERY EXECUTE format(
        'SELECT DISTINCT k.id, %L::text FROM unnest($1) k(id)
         WHERE EXISTS (SELECT FROM %I.%I t WHERE t.entity_type::text = ''match'' AND t.entity_id = k.id)',
        ref.schema_name || '.' || ref.table_name || '.entity_id', ref.schema_name, ref.table_name) USING match_ids;
      CONTINUE;
    END IF;
    RETURN QUERY EXECUTE format(
      'SELECT DISTINCT t.entity_id::integer, %L::text FROM %I.%I t WHERE t.entity_type::text = ''match'' AND t.entity_id = ANY($1)',
      ref.schema_name || '.' || ref.table_name || '.entity_id', ref.schema_name, ref.table_name) USING match_ids;
  END LOOP;
  RETURN QUERY SELECT DISTINCT v.resource_id::integer, 'ops.resource_versions.resource_id'::text FROM ops.resource_versions v
    WHERE v.resource_kind::text = 'match' AND v.resource_id = ANY(match_ids);
  RETURN QUERY SELECT DISTINCT e.match_id::integer,
      'core.match_events.' || CASE WHEN e.event_type::text <> 'goal' THEN e.event_type::text ELSE 'enriched_goal' END
    FROM core.match_events e WHERE e.match_id = ANY(match_ids)
      AND (e.event_type::text <> 'goal' OR e.player_id IS NOT NULL OR e.related_player_id IS NOT NULL
           OR e.is_own_goal IS NOT NULL OR e.is_penalty IS NOT NULL OR e.period IS NOT NULL);
END $$;

REVOKE ALL ON FUNCTION ops.archive_match_dependents(integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.archive_match_dependents(integer[]) TO vega_collect;

CREATE OR REPLACE FUNCTION ops.archive_edition_dependents(edition_ids integer[], round_ids integer[])
RETURNS TABLE(kind text, id integer, dependency text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  ref record;
  ids integer[];
BEGIN
  IF cardinality(coalesce(edition_ids, '{}')) > 5000 OR cardinality(coalesce(round_ids, '{}')) > 5000 THEN
    RAISE EXCEPTION 'archive_edition_dependents takes at most 5000 ids of each kind';
  END IF;
  IF coalesce(cardinality(edition_ids),0) = 0 AND coalesce(cardinality(round_ids),0) = 0 THEN RETURN; END IF;
  FOR ref IN
    SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name,
           CASE WHEN a.attname LIKE '%round\_id' ESCAPE '\' THEN 'round' ELSE 'edition' END AS kind
    FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('core', 'agg', 'ops', 'ml_shadow') AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid IN ('integer'::regtype, 'bigint'::regtype)
      AND (a.attname = 'competition_season_id' OR a.attname LIKE '%\_competition\_season\_id' ESCAPE '\'
           OR a.attname = 'round_id' OR a.attname LIKE '%\_round\_id' ESCAPE '\')
      AND NOT (n.nspname = 'core' AND c.relname = 'matches')
      AND NOT (n.nspname = 'core' AND c.relname = 'rounds' AND a.attname = 'competition_season_id')
    ORDER BY 1, 2, 3
  LOOP
    ids := CASE WHEN ref.kind = 'round' THEN round_ids ELSE edition_ids END;
    CONTINUE WHEN coalesce(cardinality(ids),0) = 0;
    IF ref.schema_name = 'ml_shadow' AND cardinality(ids) <= 16 THEN
      RETURN QUERY EXECUTE format(
        'SELECT DISTINCT %L::text, k.id, %L::text FROM unnest($1) k(id)
         WHERE EXISTS (SELECT FROM %I.%I t WHERE t.%I = k.id)',
        ref.kind, ref.schema_name || '.' || ref.table_name || '.' || ref.column_name,
        ref.schema_name, ref.table_name, ref.column_name) USING ids;
      CONTINUE;
    END IF;
    RETURN QUERY EXECUTE format('SELECT DISTINCT %L::text, t.%I::integer, %L::text FROM %I.%I t WHERE t.%I = ANY($1)',
      ref.kind, ref.column_name, ref.schema_name || '.' || ref.table_name || '.' || ref.column_name,
      ref.schema_name, ref.table_name, ref.column_name) USING ids;
  END LOOP;
  RETURN QUERY SELECT 'edition'::text, v.resource_id::integer, 'ops.resource_versions.resource_id'::text FROM ops.resource_versions v
    WHERE v.resource_kind::text = 'competition_season' AND v.resource_id = ANY(edition_ids);
  RETURN QUERY SELECT 'edition'::text, cs.id, 'core.competition_seasons.emblem_asset_id'::text FROM core.competition_seasons cs
    WHERE cs.id = ANY(edition_ids) AND cs.emblem_asset_id IS NOT NULL;
END $$;

REVOKE ALL ON FUNCTION ops.archive_edition_dependents(integer[], integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.archive_edition_dependents(integer[], integer[]) TO vega_collect;
