-- Offline. Keep 234's one-argument composite admission and its grants intact.
-- Only the isolated verifier may mirror an archive-issued receipt. Provision
-- key IDs and 32-byte random secrets out of band as owner, before publication.
-- Never grant the key table to the runner, verifier or ordinary writer.
SET LOCAL lock_timeout = '3s';

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='vega_ml_receipt_verifier') THEN
    CREATE ROLE vega_ml_receipt_verifier NOLOGIN;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles r WHERE rolname='vega_ml_receipt_verifier'
      AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid))
  ) THEN
    RAISE EXCEPTION 'Receipt verifier must be an isolated NOLOGIN role';
  END IF;
END $$;

CREATE TABLE ml_shadow.receipt_keys (
  key_id text PRIMARY KEY CHECK (btrim(key_id) <> ''),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32),
  valid_from timestamptz NOT NULL DEFAULT clock_timestamp(),
  valid_until timestamptz,
  CHECK (valid_until > valid_from)
);

-- 234's recorded_at = issued_at participates in the immutable record checksum.
-- Record delivery independently, including a retry after an uncertain COMMIT.
CREATE TABLE ml_shadow.forecast_receipt_mirrors (
  issue_id uuid PRIMARY KEY REFERENCES ml_shadow.forecast_issues(issue_id),
  receipt_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(receipt_sha256)=32),
  key_id text NOT NULL REFERENCES ml_shadow.receipt_keys(key_id),
  mirrored_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER reject_forecast_receipt_mirrors_mutation
  BEFORE UPDATE OR DELETE ON ml_shadow.forecast_receipt_mirrors
  FOR EACH ROW EXECUTE FUNCTION ml_shadow.reject_immutable_mutation();

REVOKE ALL ON ml_shadow.receipt_keys, ml_shadow.forecast_receipt_mirrors
  FROM PUBLIC, vega_read, vega_collect, vega_calc, vega_ml_observation_collector, vega_ml_inference,
       vega_ml_writer, vega_ml_release_admin, vega_ml_evaluator, vega_ml_receipt_verifier;
GRANT USAGE ON SCHEMA ml_shadow TO vega_ml_receipt_verifier;

CREATE FUNCTION ml_shadow.admit_forecast_issue(receipt bytea)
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
          SELECT decode(doc->>'identity_map_sha256','hex'),p.canonical_id,p.provider_key,p.valid_from,stamp
          FROM ml_shadow.current_opta_players p
          WHERE p.valid_from<=stamp AND p.canonical_id=ANY(ARRAY(
            SELECT unnest(l.starter_ids || l.bench_ids)
            FROM ml_shadow.lineup_observations l
            WHERE l.observation_id IN (candidate.home_xi_observation_id,candidate.away_xi_observation_id)
              AND l.season_id=o.season_id AND l.match_id=o.match_id AND l.db_recorded_at<=stamp
          ))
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
