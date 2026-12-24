-- Approved corrections of the sealed identity baseline. Deliberately offline:
-- the trigger takes a lock on the live registry. Deploy quiesces writers first.
--
-- The baseline stays immutable. A supported operator command names itself in
-- vega.identity_correction for its own transaction. This trigger then records
-- the exact owner and status that the command wrote. The import accepts that
-- state only. Any other change to a sealed key still stops it.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.identity_corrections (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_type core.entity_type NOT NULL, provider core.provider NOT NULL, provider_key text NOT NULL,
    -- Both NULL when the command removed a wrong key.
    entity_id integer, is_current boolean,
    actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 200),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((entity_id IS NULL) = (is_current IS NULL))
);
CREATE INDEX identity_corrections_key ON ops.identity_corrections(entity_type,provider,provider_key,id DESC);

-- The last approved state of each corrected key.
CREATE VIEW ops.identity_corrected_keys AS
SELECT DISTINCT ON (entity_type,provider,provider_key) entity_type,provider,provider_key,entity_id,is_current
FROM ops.identity_corrections ORDER BY entity_type,provider,provider_key,id DESC;

CREATE FUNCTION ops.record_identity_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    named text := left(current_setting('vega.identity_correction',true),200);
BEGIN
    IF TG_OP='DELETE' THEN
        INSERT INTO ops.identity_corrections(entity_type,provider,provider_key,actor)
          VALUES(OLD.entity_type,OLD.provider,OLD.provider_key,named);
    ELSIF TG_OP='INSERT' OR (OLD.entity_id,OLD.is_current) IS DISTINCT FROM (NEW.entity_id,NEW.is_current) THEN
        INSERT INTO ops.identity_corrections(entity_type,provider,provider_key,entity_id,is_current,actor)
          VALUES(NEW.entity_type,NEW.provider,NEW.provider_key,NEW.entity_id,NEW.is_current,named);
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ops.record_identity_correction() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.record_identity_correction() TO vega_collect;
CREATE TRIGGER identity_correction AFTER INSERT OR DELETE OR UPDATE OF entity_id,is_current ON core.provider_ids
 FOR EACH ROW WHEN (nullif(current_setting('vega.identity_correction',true),'') IS NOT NULL)
 EXECUTE FUNCTION ops.record_identity_correction();

REVOKE ALL ON ops.identity_corrections,ops.identity_corrected_keys FROM PUBLIC,vega_read,vega_calc,vega_collect;
GRANT SELECT ON ops.identity_corrections,ops.identity_corrected_keys TO vega_collect;

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ops.identity_corrections
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');
