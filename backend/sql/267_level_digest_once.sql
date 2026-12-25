-- The digest of a year's level (192, 226) reads and sorts every cell of the year. level.stale() asks for it again at each look,
-- for every year whose level is older than the year before's: 46,000 blocks and 8.5 s a look in December 2026, and a third of
-- the temporary files of the base. It is now kept beside the run it describes.
-- The rows of a published run do change: an identity repair moves a player's club in them (panna/identity_cli.py), and nothing
-- says that another tool will not. So the tables themselves empty the kept digest, in the transaction that writes them,
-- whoever writes. A run without one is hashed as before; level.stale() then keeps the result.
-- Not online (M2): a column and triggers on existing tables, no row read or rewritten.
SET LOCAL lock_timeout = '3s';

ALTER TABLE agg.level_runs ADD COLUMN digest text;

-- The row of the run is written even when it holds no digest: level.keep_digest() locks it, so a digest computed before this
-- transaction ends waits for it, and one computed after sees its rows.
CREATE FUNCTION ops.clear_level_digest() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    UPDATE agg.level_runs SET digest = NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE agg.level_runs SET digest = NULL WHERE id IN (SELECT run_id FROM gone UNION SELECT run_id FROM written);
  ELSE
    UPDATE agg.level_runs SET digest = NULL WHERE id IN (SELECT run_id FROM written);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ops.clear_level_digest() FROM PUBLIC;

CREATE TRIGGER level_digest_insert AFTER INSERT ON agg.player_level_cells
  REFERENCING NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_update AFTER UPDATE ON agg.player_level_cells
  REFERENCING OLD TABLE AS gone NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_delete AFTER DELETE ON agg.player_level_cells
  REFERENCING OLD TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_truncate AFTER TRUNCATE ON agg.player_level_cells
  FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_insert AFTER INSERT ON agg.player_level
  REFERENCING NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_update AFTER UPDATE ON agg.player_level
  REFERENCING OLD TABLE AS gone NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_delete AFTER DELETE ON agg.player_level
  REFERENCING OLD TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
CREATE TRIGGER level_digest_truncate AFTER TRUNCATE ON agg.player_level
  FOR EACH STATEMENT EXECUTE FUNCTION ops.clear_level_digest();
