-- Two savings on what the worker reads again (docs/FAILURE_MODES_WORKER_REWRITES.md, WR-17 to WR-20).
-- 1. When a season's tables are vacuumed.
-- 2. What a club's season asks of the Opta actions: seven counts per side of a match, and their number. The calculator
-- recounted them from the 1,600 actions of each match of an edition every time one of its matches moved: with the attacking
-- zones, half of what the worker read on disk in December 2026, and it pushed the pages' data out of the memory of the base.
-- core.match_actions stays the only truth. The marks of 255 serve again: a write on a match's actions makes its row stale in
-- the same transaction, agg.refresh_opta_pass_links() fills both tables, and a match not filled is counted as before.
-- Not online (M2): foreign keys to an existing table and storage options on others. No table is rewritten and no lock holds
-- back a reader: the options wait for an autovacuum, the foreign keys for the writers of agg.opta_pass_links.
SET LOCAL lock_timeout = '3s';

-- 1. The visibility map. A read that stays in an index opens the table for every page written since the last VACUUM, and the
-- inserts alone called one after 20 % of a season: a month of matches. 1 % is a week or less. An insert-only VACUUM reads
-- the new pages alone and leaves the indexes. The options are those of each season's table: a partitioned parent has none.
DO $$
DECLARE part record;
BEGIN
  FOR part IN
    SELECT c.oid::regclass AS name FROM pg_partitioned_table p JOIN pg_class parent ON parent.oid = p.partrelid
    JOIN pg_namespace n ON n.oid = parent.relnamespace AND n.nspname = 'core'
    JOIN pg_inherits i ON i.inhparent = parent.oid JOIN pg_class c ON c.oid = i.inhrelid
    WHERE c.relname IN (SELECT parent.relname || '_s' || s FROM generate_series(
      (SELECT max(cs.season_id) - 1 FROM core.competition_seasons cs WHERE cs.is_current), 2100) s)
  LOOP
    EXECUTE format('ALTER TABLE %s SET (autovacuum_vacuum_insert_scale_factor = 0.01, autovacuum_vacuum_scale_factor = 0.05)', part.name);
  END LOOP;
END $$;
ALTER TABLE agg.dated_player_facts SET (autovacuum_vacuum_insert_scale_factor = 0.01, autovacuum_vacuum_scale_factor = 0.01);
ALTER TABLE agg.player_match_grades SET (autovacuum_vacuum_insert_scale_factor = 0.01);

-- 017's function: the tables of a season to come are born with them.
CREATE OR REPLACE FUNCTION core.ensure_season_partitions(season integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  archive boolean := season <= 2020;
  suffix text := CASE WHEN season <= 2020 THEN 'archive' ELSE 's' || season END;
  bound text := CASE WHEN season <= 2020 THEN (SELECT string_agg(y::text, ',') FROM generate_series(1850, 2020) y) ELSE season::text END;
  parent record;
BEGIN
  IF season < 1850 OR season > 2100 THEN
    RAISE EXCEPTION 'season out of range';
  END IF;
  PERFORM pg_advisory_xact_lock(92001, CASE WHEN archive THEN 0 ELSE season END);
  FOR parent IN
    SELECT c.relname FROM pg_partitioned_table p JOIN pg_class c ON c.oid = p.partrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'core' ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE TABLE IF NOT EXISTS core.%I PARTITION OF core.%I FOR VALUES IN (%s)
                    WITH (autovacuum_vacuum_insert_scale_factor = 0.01, autovacuum_vacuum_scale_factor = 0.05)',
                   parent.relname || '_' || suffix, parent.relname, bound);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION core.ensure_season_partitions(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.ensure_season_partitions(integer) TO vega_collect;

-- 2. The counts.
CREATE TABLE agg.match_action_sums (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  team_id integer NOT NULL,
  actions_n integer NOT NULL,
  passes_ok integer NOT NULL, passes_def60 integer NOT NULL, def_att60 integer NOT NULL,
  left_a integer NOT NULL, centre_a integer NOT NULL, right_a integer NOT NULL,
  PRIMARY KEY (season_id, match_id, team_id),
  FOREIGN KEY (season_id, match_id) REFERENCES agg.opta_pass_links(season_id, match_id) ON UPDATE CASCADE ON DELETE CASCADE
);
-- The matches whose links 255 filled before the counts existed: the only ones with neither a mark of 255 nor counts. The
-- worker empties this table once. It is not a column of agg.opta_pass_links: the API keeps the answers that read those links
-- until a row of theirs changes (182), and each pass of the first fill would have dropped them all.
CREATE TABLE agg.match_action_sums_due (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  PRIMARY KEY (season_id, match_id),
  FOREIGN KEY (season_id, match_id) REFERENCES agg.opta_pass_links(season_id, match_id) ON UPDATE CASCADE ON DELETE CASCADE
);
-- A match a reviewed plan removed is never named again (141, by statement since 189): the key above leads to core.matches
-- through the links, and a deletion locks the tables these triggers are on.
CREATE TRIGGER archive_removed_match_id_ins AFTER INSERT ON agg.match_action_sums
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ops.reject_removed_archive_match_stmt();
CREATE TRIGGER archive_removed_match_id_upd AFTER UPDATE ON agg.match_action_sums
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ops.reject_removed_archive_match_stmt();
CREATE TRIGGER archive_removed_match_id_ins AFTER INSERT ON agg.match_action_sums_due
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ops.reject_removed_archive_match_stmt();
CREATE TRIGGER archive_removed_match_id_upd AFTER UPDATE ON agg.match_action_sums_due
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ops.reject_removed_archive_match_stmt();
-- The foreign key above holds the writers of the links until the end: no match is filled without its counts meanwhile.
INSERT INTO agg.match_action_sums_due(season_id, match_id) SELECT season_id, match_id FROM agg.opta_pass_links WHERE teams IS NOT NULL;

-- The one definition of the eight counts. Read it for given matches: both keys go down to the actions. Own passes, passes
-- before the last 40 %, defensive actions from the 40th metre (calculator.TEAM_SQL); actions of the last third by lane,
-- without cards (17) and deleted events (43) (preview_insights.ATTACKING_ZONES_SQL).
CREATE VIEW agg.match_action_sums_live AS
SELECT a.season_id, a.match_id, a.team_id,
  count(*)::integer AS actions_n,
  (count(*) FILTER (WHERE a.type_code = 1 AND a.outcome_code = 1))::integer AS passes_ok,
  (count(*) FILTER (WHERE a.type_code = 1 AND a.outcome_code = 1 AND a.x <= 60))::integer AS passes_def60,
  (count(*) FILTER (WHERE a.type_code IN (4, 7, 8, 45) AND a.x >= 40))::integer AS def_att60,
  (count(*) FILTER (WHERE z.last_third AND a.y >= 200.0 / 3.0))::integer AS left_a,
  (count(*) FILTER (WHERE z.last_third AND a.y >= 100.0 / 3.0 AND a.y < 200.0 / 3.0))::integer AS centre_a,
  (count(*) FILTER (WHERE z.last_third AND a.y < 100.0 / 3.0))::integer AS right_a
FROM core.match_actions a
CROSS JOIN LATERAL (SELECT a.x >= 200.0 / 3.0 AND a.y IS NOT NULL AND (a.type_code IS NULL OR a.type_code NOT IN (17, 43)) AS last_third) z
WHERE a.team_id IS NOT NULL
GROUP BY a.season_id, a.match_id, a.team_id;

-- The stored counts still true. The stale matches are few and have their own index.
CREATE VIEW agg.match_action_sums_ready AS
SELECT s.* FROM agg.match_action_sums s
WHERE NOT EXISTS (SELECT 1 FROM agg.opta_pass_links k WHERE k.season_id = s.season_id AND k.match_id = s.match_id AND k.teams IS NULL);

-- 255's function, which now fills the counts too, in the same transaction: a match with links that are not stale has counts
-- that are not either. The stale matches first, then those of agg.match_action_sums_due, whose links are left alone. The rows
-- of agg.opta_pass_links are locked by the first two statements and computed by the next ones, which see every writer they
-- waited for; a writer that comes later waits for the end, then makes the match stale.
CREATE OR REPLACE FUNCTION agg.refresh_opta_pass_links(wanted integer) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  seasons smallint[];
  matches integer[];
  counted_seasons smallint[];
  counted integer[];
BEGIN
  SELECT array_agg(p.season_id), array_agg(p.match_id) INTO seasons, matches FROM (
    SELECT season_id, match_id FROM agg.opta_pass_links WHERE teams IS NULL
    ORDER BY season_id DESC, match_id DESC LIMIT wanted FOR UPDATE SKIP LOCKED) p;
  SELECT seasons || array_agg(p.season_id), matches || array_agg(p.match_id) INTO counted_seasons, counted FROM (
    SELECT k.season_id, k.match_id FROM agg.match_action_sums_due d
    JOIN agg.opta_pass_links k ON k.season_id = d.season_id AND k.match_id = d.match_id AND k.teams IS NOT NULL
    ORDER BY d.season_id DESC, d.match_id DESC LIMIT wanted - coalesce(cardinality(matches), 0) FOR UPDATE OF k SKIP LOCKED) p;
  IF counted IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM agg.match_action_sums t USING unnest(counted_seasons, counted) s(season_id, match_id)
  WHERE t.season_id = s.season_id AND t.match_id = s.match_id;
  INSERT INTO agg.match_action_sums(season_id, match_id, team_id, actions_n, passes_ok, passes_def60, def_att60, left_a, centre_a, right_a)
  SELECT v.season_id, v.match_id, v.team_id, v.actions_n, v.passes_ok, v.passes_def60, v.def_att60, v.left_a, v.centre_a, v.right_a
  FROM unnest(counted_seasons, counted) s(season_id, match_id)
  CROSS JOIN LATERAL (SELECT * FROM agg.match_action_sums_live l WHERE l.season_id = s.season_id AND l.match_id = s.match_id OFFSET 0) v;
  DELETE FROM agg.match_action_sums_due d USING unnest(counted_seasons, counted) s(season_id, match_id)
  WHERE d.season_id = s.season_id AND d.match_id = s.match_id;
  UPDATE agg.opta_pass_links k
  SET (teams, passers, receivers, passes, sides, members, received)
    = (n.teams, n.passers, n.receivers, n.passes, r.sides, r.members, r.received)
  FROM unnest(seasons, matches) s(season_id, match_id)
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(l.team_id), '{}') AS teams, coalesce(array_agg(l.from_player_id), '{}') AS passers,
      coalesce(array_agg(l.to_player_id), '{}') AS receivers, coalesce(array_agg(l.passes::smallint), '{}') AS passes
    FROM (SELECT * FROM agg.opta_pass_links_live v WHERE v.season_id = s.season_id AND v.match_id = s.match_id
          ORDER BY v.team_id, v.from_player_id, v.to_player_id) l) n
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(m.team_id), '{}') AS sides, coalesce(array_agg(m.player_id), '{}') AS members,
      coalesce(array_agg(m.received::smallint), '{}') AS received
    FROM (SELECT l.team_id, p.player_id, sum(p.passes) AS received
          FROM unnest(n.teams, n.passers, n.receivers, n.passes) l(team_id, passer, receiver, passes)
          CROSS JOIN LATERAL (VALUES (l.passer, 0), (l.receiver, l.passes)) p(player_id, passes)
          GROUP BY 1, 2 ORDER BY 1, 2) m) r
  WHERE k.season_id = s.season_id AND k.match_id = s.match_id;
  RETURN cardinality(counted);
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON agg.match_action_sums, agg.match_action_sums_due TO vega_calc;
GRANT SELECT ON agg.match_action_sums_live, agg.match_action_sums_ready TO vega_calc;
