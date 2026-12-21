-- Per-key cutover record. Deliberately offline because installing guards takes
-- locks on the existing registry. Deploy quiesces writers before this migration.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.identity_baseline (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    baseline_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    sealed_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE TABLE ops.identity_baseline_keys (
    entity_type core.entity_type NOT NULL, provider core.provider NOT NULL, provider_key text NOT NULL,
    entity_id integer NOT NULL, is_current boolean NOT NULL, withheld boolean NOT NULL,
    redirected boolean NOT NULL,
    PRIMARY KEY (entity_type, provider, provider_key)
);
CREATE INDEX identity_baseline_held ON ops.identity_baseline_keys(entity_type,provider,provider_key,entity_id)
    WHERE withheld;
CREATE TABLE ops.identity_baseline_names (LIKE core.entity_names INCLUDING DEFAULTS);
ALTER TABLE ops.identity_baseline_names ADD PRIMARY KEY (entity_type,entity_id,normalized);
CREATE TABLE ops.identity_baseline_decisions (
    family text NOT NULL, k text[] NOT NULL, decision jsonb NOT NULL,
    PRIMARY KEY (family,k)
);
CREATE TABLE ops.native_identity_additions (
    entity_type core.entity_type NOT NULL, provider core.provider NOT NULL, provider_key text NOT NULL,
    entity_id integer NOT NULL, batch uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
    retired_at timestamptz, PRIMARY KEY (entity_type,provider,provider_key)
);
CREATE INDEX native_identity_additions_batch ON ops.native_identity_additions(batch);
CREATE TABLE ops.native_identity_conflicts (
    entity_type core.entity_type NOT NULL, provider core.provider NOT NULL, provider_key text NOT NULL,
    batch uuid NOT NULL, proposal jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (entity_type,provider,provider_key)
);

-- Mirror _load_entity_guard_state, including a key quarantined on a different
-- owner, pending candidate arrays, and ignored keys (only the key is ignored).
CREATE VIEW ops.identity_guard_blocks AS
  SELECT entity_type,provider,provider_key,entity_id FROM ops.provider_links WHERE quarantined_at IS NOT NULL
  UNION ALL SELECT entity_type,target_provider,target_key,entity_id FROM ops.reep_links WHERE status='quarantined'
  UNION ALL SELECT entity_type,provider,provider_key,entity_id FROM ops.provider_link_conflicts
  UNION ALL SELECT entity_type,provider,provider_key,resolved_entity_id FROM ops.identity_review WHERE status='pending'
  UNION ALL SELECT entity_type,provider,provider_key,unnest(candidate_entity_ids) FROM ops.identity_review WHERE status='pending';

CREATE VIEW ops.identity_blocked_entities AS
WITH blocks AS MATERIALIZED (SELECT * FROM ops.identity_guard_blocks),
blocked AS (
  SELECT entity_type,entity_id FROM blocks WHERE entity_id IS NOT NULL
  UNION SELECT k.entity_type,k.entity_id FROM core.provider_ids k JOIN blocks USING(entity_type,provider,provider_key)
  ), redirects AS (
  SELECT 'player'::core.entity_type entity_type,id entity_id FROM core.players WHERE merged_into IS NOT NULL
  UNION SELECT 'team',id FROM core.teams WHERE merged_into IS NOT NULL
  UNION SELECT 'match',old_match_id FROM core.match_redirects
)
SELECT entity_type,entity_id,r.entity_id IS NOT NULL AS redirected
FROM blocked FULL JOIN redirects r USING(entity_type,entity_id);

CREATE VIEW ops.identity_live_keys AS
SELECT k.entity_type,k.provider,k.provider_key,k.entity_id,k.is_current,
       b.entity_id IS NOT NULL OR r.provider_key IS NOT NULL AS withheld,
       coalesce(b.redirected,false) AS redirected
FROM core.provider_ids k LEFT JOIN ops.identity_blocked_entities b USING(entity_type,entity_id)
LEFT JOIN ops.identity_review r ON r.entity_type=k.entity_type AND r.provider=k.provider
    AND r.provider_key=k.provider_key AND r.status='ignored';

-- Keep the original decisions and provenance, excluding mutable bookkeeping
-- clocks. Redirects also cover published Vega-native aliases with no provider key.
CREATE VIEW ops.identity_live_decisions AS
 SELECT 'ownership'::text family, ARRAY[entity_type::text,provider::text,provider_key] k, to_jsonb(p) decision
   FROM ops.provider_links p
 UNION ALL SELECT 'conflict', ARRAY[entity_type::text,provider::text,provider_key,entity_id::text], to_jsonb(c)
   FROM ops.provider_link_conflicts c
 UNION ALL SELECT 'review', ARRAY[entity_type::text,provider::text,provider_key], to_jsonb(r)-'updated_at'-'context'-'provider_name'
   FROM ops.identity_review r
 UNION ALL SELECT 'reep', ARRAY[entity_type::text,target_provider::text,target_key], to_jsonb(l)-'updated_at'
   FROM ops.reep_links l
 UNION ALL SELECT 'match_redirect', ARRAY[old_match_id::text], to_jsonb(m) FROM core.match_redirects m
 UNION ALL SELECT 'native_alias', ARRAY[player_id::text], to_jsonb(a) FROM core.player_native_aliases a
 UNION ALL SELECT 'team_merge', ARRAY[id::text], to_jsonb(merged_into) FROM core.teams WHERE merged_into IS NOT NULL
 UNION ALL SELECT 'player_merge', ARRAY[id::text], to_jsonb(merged_into) FROM core.players WHERE merged_into IS NOT NULL;

-- Only the migration owner can change a sealed snapshot. The caller must take a
-- repeatable snapshot before invoking this function. One concurrent capture wins.
CREATE FUNCTION ops.freeze_identity() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable') THEN
        RAISE EXCEPTION 'identity capture requires a consistent transaction';
    END IF;
    SET LOCAL TIME ZONE 'UTC';
    INSERT INTO ops.identity_baseline(singleton) VALUES(true) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN; END IF;
    INSERT INTO ops.identity_baseline_keys SELECT * FROM ops.identity_live_keys;
    INSERT INTO ops.identity_baseline_names SELECT * FROM core.entity_names;
    INSERT INTO ops.identity_baseline_decisions SELECT * FROM ops.identity_live_decisions;
END $$;
REVOKE ALL ON FUNCTION ops.freeze_identity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.freeze_identity() TO vega_collect;

-- Session-scoped guard. Other writers retain normal behavior and are accounted
-- for separately by comparing live ownership with the immutable snapshot.
CREATE FUNCTION ops.protect_native_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    batch_id uuid := nullif(current_setting('vega.native_identity_batch',true),'')::uuid;
BEGIN
    IF batch_id IS NULL THEN
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME='provider_ids' AND TG_OP='INSERT' THEN
        IF NOT NEW.is_current OR EXISTS (
            SELECT 1 FROM ops.identity_review r WHERE r.entity_type=NEW.entity_type AND r.provider=NEW.provider
              AND r.provider_key=NEW.provider_key AND r.status IN ('ignored','pending')
        ) OR EXISTS (
            SELECT 1 FROM ops.identity_baseline_keys b WHERE b.entity_type=NEW.entity_type AND b.provider=NEW.provider
              AND b.provider_key=NEW.provider_key
        ) OR EXISTS (
            SELECT 1 FROM ops.native_identity_conflicts c WHERE c.entity_type=NEW.entity_type AND c.provider=NEW.provider
              AND c.provider_key=NEW.provider_key
        ) OR EXISTS (
            SELECT 1 FROM ops.provider_links l WHERE l.entity_type=NEW.entity_type AND l.provider=NEW.provider
              AND l.provider_key=NEW.provider_key AND (l.entity_id<>NEW.entity_id OR l.quarantined_at IS NOT NULL)
        ) OR EXISTS (
            SELECT 1 FROM ops.reep_links l WHERE l.entity_type=NEW.entity_type AND l.target_provider=NEW.provider
              AND l.target_key=NEW.provider_key AND (l.entity_id<>NEW.entity_id OR l.status<>'active')
        ) OR EXISTS (
            SELECT 1 FROM ops.provider_link_conflicts c WHERE c.entity_type=NEW.entity_type AND c.provider=NEW.provider
              AND c.provider_key=NEW.provider_key
        ) THEN
            RAISE EXCEPTION 'native identity claim conflicts with prior evidence' USING ERRCODE='23514';
        END IF;
        INSERT INTO ops.native_identity_additions(entity_type,provider,provider_key,entity_id,batch)
          VALUES(NEW.entity_type,NEW.provider,NEW.provider_key,NEW.entity_id,batch_id);
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME='identity_review' AND TG_OP='INSERT' THEN
        -- A new pending review must not make any accepted candidate disappear.
        IF NEW.status IN ('pending','ignored') AND (
            cardinality(NEW.candidate_entity_ids)>0 OR NEW.resolved_entity_id IS NOT NULL OR
            EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type=NEW.entity_type
                    AND p.provider=NEW.provider AND p.provider_key=NEW.provider_key) OR
            EXISTS (SELECT 1 FROM ops.identity_review r WHERE r.entity_type=NEW.entity_type
                    AND r.provider=NEW.provider AND r.provider_key=NEW.provider_key)
        ) THEN
            INSERT INTO ops.native_identity_conflicts(entity_type,provider,provider_key,batch,proposal)
            VALUES(NEW.entity_type,NEW.provider,NEW.provider_key,batch_id,to_jsonb(NEW))
            ON CONFLICT DO NOTHING;
            RETURN NULL;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP='UPDATE' THEN
        IF TG_TABLE_NAME='provider_ids' THEN
            IF (OLD.entity_type,OLD.provider,OLD.provider_key,OLD.entity_id,OLD.is_current)
              IS NOT DISTINCT FROM (NEW.entity_type,NEW.provider,NEW.provider_key,NEW.entity_id,NEW.is_current) THEN
                RETURN NEW;
            END IF;
        ELSIF (to_jsonb(OLD)-'updated_at') IS NOT DISTINCT FROM (to_jsonb(NEW)-'updated_at') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'native identity sync cannot rewrite existing identities' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION ops.protect_native_identity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.protect_native_identity() TO vega_collect;

-- AFTER INSERT logs only committed claims, never ON CONFLICT DO NOTHING attempts.
CREATE TRIGGER native_new_key AFTER INSERT ON core.provider_ids FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_key BEFORE DELETE OR UPDATE ON core.provider_ids FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_review BEFORE INSERT OR DELETE OR UPDATE ON ops.identity_review FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_ownership BEFORE DELETE OR UPDATE OR INSERT ON ops.provider_links FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_conflicts BEFORE DELETE OR UPDATE OR INSERT ON ops.provider_link_conflicts FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_reep BEFORE DELETE OR UPDATE OR INSERT ON ops.reep_links FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_player BEFORE DELETE OR UPDATE OF merged_into ON core.players FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_team BEFORE DELETE OR UPDATE OF merged_into ON core.teams FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_redirect BEFORE INSERT OR DELETE OR UPDATE ON core.match_redirects FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_alias BEFORE DELETE OR UPDATE ON core.player_native_aliases FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();
CREATE TRIGGER native_keep_names BEFORE DELETE OR UPDATE ON core.entity_names FOR EACH ROW
 WHEN (nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.protect_native_identity();

-- Explicit operator rollback only. Preserve historical keys and refuse a batch
-- that acquired a new owner or an independently accepted provider decision.
CREATE FUNCTION ops.retire_native_batch(selected uuid) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE retired integer;
BEGIN
    PERFORM 1 FROM ops.native_identity_additions a WHERE batch=selected AND retired_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN 0; END IF;
    IF EXISTS (
        SELECT 1 FROM ops.native_identity_additions a
        LEFT JOIN core.provider_ids p USING(entity_type,provider,provider_key)
        LEFT JOIN ops.identity_baseline_keys b USING(entity_type,provider,provider_key)
        LEFT JOIN ops.provider_links l USING(entity_type,provider,provider_key)
        LEFT JOIN ops.identity_review r USING(entity_type,provider,provider_key)
        LEFT JOIN ops.provider_link_conflicts c USING(entity_type,provider,provider_key)
        LEFT JOIN ops.reep_links x ON (x.entity_type,x.target_provider,x.target_key)=(a.entity_type,a.provider,a.provider_key)
        WHERE a.batch=selected AND a.retired_at IS NULL AND (c.entity_id IS NOT NULL OR x.entity_id IS NOT NULL
            OR p.entity_id IS DISTINCT FROM a.entity_id
            OR NOT p.is_current OR b.entity_id IS NOT NULL OR l.entity_id IS NOT NULL OR r.id IS NOT NULL)
    ) THEN RAISE EXCEPTION 'native batch needs manual review'; END IF;
    UPDATE core.provider_ids p SET is_current=false, updated_at=now()
      FROM ops.native_identity_additions a WHERE a.batch=selected AND a.retired_at IS NULL
      AND (p.entity_type,p.provider,p.provider_key,p.entity_id)=(a.entity_type,a.provider,a.provider_key,a.entity_id)
      AND p.is_current;
    GET DIAGNOSTICS retired=ROW_COUNT;
    UPDATE ops.native_identity_additions SET retired_at=now() WHERE batch=selected AND retired_at IS NULL;
    IF retired<>(SELECT count(*) FROM ops.native_identity_additions WHERE batch=selected AND retired_at=now()) THEN
        RAISE EXCEPTION 'native batch changed concurrently';
    END IF;
    RETURN retired;
END $$;
REVOKE ALL ON FUNCTION ops.retire_native_batch(uuid) FROM PUBLIC;

REVOKE ALL ON ops.identity_baseline,ops.identity_baseline_keys,ops.identity_baseline_names,
    ops.identity_baseline_decisions,ops.identity_live_keys,ops.identity_live_decisions,
    ops.identity_blocked_entities,ops.identity_guard_blocks,ops.native_identity_additions,ops.native_identity_conflicts
    FROM PUBLIC,vega_read,vega_calc,vega_collect;
GRANT SELECT ON ops.identity_baseline,ops.identity_baseline_keys,ops.identity_baseline_names,
    ops.identity_baseline_decisions,ops.identity_live_keys,ops.identity_live_decisions,
    ops.identity_blocked_entities,ops.identity_guard_blocks,ops.native_identity_additions,ops.native_identity_conflicts TO vega_collect;

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ops.identity_baseline_keys
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ops.identity_baseline_names
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ops.native_identity_additions
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');
