-- Install off the write path: the four source triggers and FKs need short
-- DDL locks. No historical scans here. Explicit bounded calculator jobs fill
-- selected windows while the reader continues to use the live path.
-- Store._move changes the season of fixtures after removing pre-match
-- lineups. All derived references, including the delete marker, follow it.
SET LOCAL lock_timeout = '3s';

CREATE TABLE agg.dated_player_facts (
  season_id smallint NOT NULL, match_id integer NOT NULL, player_id integer NOT NULL,
  team_id integer, position_number smallint, starter boolean, has_stats boolean NOT NULL,
  minutes smallint, grade_z real, goals smallint, assists smallint,
  xg float8, npxg float8, xgot float8, xa float8,
  shots smallint, shots_on_target smallint, touches_box smallint,
  chances_created smallint, big_chances_created smallint, passes_final_third smallint,
  dribbles smallint, touches smallint, passes_accurate smallint, passes_attempted smallint,
  duels_won smallint, duels_lost smallint, tackles smallint, interceptions smallint,
  recoveries smallint, clearances smallint, defensive_actions smallint, blocks smallint,
  saves smallint, goals_prevented float8, fouls smallint, was_fouled smallint, dispossessed smallint,
  PRIMARY KEY (season_id, match_id, player_id),
  FOREIGN KEY (match_id, season_id) REFERENCES core.matches(id, season_id) ON UPDATE CASCADE ON DELETE CASCADE
);

-- A completed match may legitimately have no appearances.
CREATE TABLE agg.dated_player_state (
  season_id smallint NOT NULL, match_id integer NOT NULL, generation oid[] NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season_id, match_id),
  FOREIGN KEY (match_id, season_id) REFERENCES core.matches(id, season_id) ON UPDATE CASCADE ON DELETE CASCADE
);

-- A distinct key per transaction avoids making live writers wait for a
-- calculator to release a dirty row. The queue is also the invalidation log.
CREATE TABLE ops.dated_player_pending (
  writer xid8 NOT NULL DEFAULT pg_current_xact_id(),
  season_id smallint NOT NULL, match_id integer NOT NULL,
  due_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (writer, season_id, match_id),
  FOREIGN KEY (match_id, season_id) REFERENCES core.matches(id, season_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX dated_player_pending_match ON ops.dated_player_pending (season_id, match_id);
CREATE INDEX dated_player_pending_due ON ops.dated_player_pending (due_at, writer, season_id, match_id);
REVOKE ALL ON ops.dated_player_pending FROM PUBLIC, vega_collect, vega_calc;
GRANT SELECT, DELETE ON ops.dated_player_pending TO vega_calc;
GRANT UPDATE (due_at) ON ops.dated_player_pending TO vega_calc;

-- Cloned on partitions (including future ones), so direct partition writes
-- are covered too. Ignore cascading deletes after the parent has disappeared.
CREATE FUNCTION ops.invalidate_dated_player() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND (OLD.season_id,OLD.match_id)
                                       IS DISTINCT FROM (NEW.season_id,NEW.match_id)) THEN
    INSERT INTO ops.dated_player_pending(season_id,match_id)
    SELECT OLD.season_id,OLD.match_id
    WHERE EXISTS (SELECT FROM core.matches WHERE season_id=OLD.season_id AND id=OLD.match_id)
    ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP<>'DELETE' THEN
    INSERT INTO ops.dated_player_pending(season_id,match_id)
    SELECT NEW.season_id,NEW.match_id
    WHERE EXISTS (SELECT FROM core.matches WHERE season_id=NEW.season_id AND id=NEW.match_id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ops.invalidate_dated_player() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.invalidate_dated_player() TO vega_collect, vega_calc;
CREATE TRIGGER invalidate_dated_player AFTER INSERT OR UPDATE OR DELETE ON core.lineup_players
  FOR EACH ROW EXECUTE FUNCTION ops.invalidate_dated_player();
CREATE TRIGGER invalidate_dated_player AFTER INSERT OR UPDATE OR DELETE ON core.player_match_stats
  FOR EACH ROW EXECUTE FUNCTION ops.invalidate_dated_player();
CREATE TRIGGER invalidate_dated_player AFTER INSERT OR UPDATE OR DELETE ON agg.match_zeros
  FOR EACH ROW EXECUTE FUNCTION ops.invalidate_dated_player();
CREATE TRIGGER invalidate_dated_player AFTER INSERT OR UPDATE OR DELETE ON agg.player_match_grades
  FOR EACH ROW EXECUTE FUNCTION ops.invalidate_dated_player();

-- TRUNCATE/rewrite changes relfilenode. DETACH/ATTACH changes pg_inherits,
-- even when the same relation is reused. Unknown layouts fall back to live.
-- Include the season itself so a move invalidates even an empty match
-- within the shared archive partition in core.ensure_season_partitions.
CREATE VIEW agg.dated_player_sources AS
SELECT se.id AS season_id,
       ARRAY[se.id::integer::oid,s.oid,s.relfilenode,si.xmin::text::oid,l.oid,l.relfilenode,li.xmin::text::oid,
             g.relfilenode,z.relfilenode] AS generation
FROM core.seasons se
JOIN pg_catalog.pg_class s ON s.relnamespace='core'::regnamespace
  AND s.relname=('player_match_stats_' || CASE WHEN se.id<=2020 THEN 'archive' ELSE 's'||se.id END)::name
JOIN pg_catalog.pg_inherits si ON si.inhrelid=s.oid AND si.inhparent='core.player_match_stats'::regclass
JOIN pg_catalog.pg_class l ON l.relnamespace='core'::regnamespace
  AND l.relname=('lineup_players_' || CASE WHEN se.id<=2020 THEN 'archive' ELSE 's'||se.id END)::name
JOIN pg_catalog.pg_inherits li ON li.inhrelid=l.oid AND li.inhparent='core.lineup_players'::regclass
JOIN pg_catalog.pg_class g ON g.oid='agg.player_match_grades'::regclass
JOIN pg_catalog.pg_class z ON z.oid='agg.match_zeros'::regclass
WHERE NOT si.inhdetachpending AND NOT li.inhdetachpending;

CREATE VIEW agg.dated_player_ready AS
SELECT st.season_id,st.match_id
FROM agg.dated_player_state st
JOIN agg.dated_player_sources src USING (season_id,generation)
WHERE NOT EXISTS (SELECT FROM ops.dated_player_pending p
                  WHERE p.season_id=st.season_id AND p.match_id=st.match_id);

CREATE VIEW api.dated_player_ready AS SELECT season_id,match_id FROM agg.dated_player_ready;
CREATE VIEW api.dated_player_facts AS
SELECT season_id,match_id,player_id,team_id,position_number,starter,has_stats,
  minutes::float8,grade_z::float8,goals::float8,assists::float8,xg,npxg,xgot,xa,
  shots::float8,shots_on_target::float8,touches_box::float8,chances_created::float8,
  big_chances_created::float8,passes_final_third::float8,dribbles::float8,touches::float8,
  passes_accurate::float8,passes_attempted::float8,duels_won::float8,duels_lost::float8,
  tackles::float8,interceptions::float8,recoveries::float8,clearances::float8,
  defensive_actions::float8,blocks::float8,saves::float8,goals_prevented,fouls::float8,
  was_fouled::float8,dispossessed::float8
FROM agg.dated_player_facts;
GRANT SELECT ON api.dated_player_ready, api.dated_player_facts TO vega_read;

-- Mirror the typed blanks of 196. Keep bench coverage, match date, result
-- and team metadata live. Filter every input before joining, even grades.
CREATE FUNCTION agg.dated_player_input(smallint,integer[]) RETURNS SETOF agg.dated_player_facts
LANGUAGE sql STABLE AS $$
SELECT season_id,match_id,player_id,coalesce(s.team_id,l.team_id),coalesce(s.position_id,l.position_id),
  l.is_starter,s.player_id IS NOT NULL,s.minutes_played,g.z,
  coalesce(s.goals,CASE WHEN s.touches IS NOT NULL AND z.goals THEN 0::smallint END),
  coalesce(s.assists,CASE WHEN s.touches IS NOT NULL AND z.assists THEN 0::smallint END),
  coalesce(s.xg,CASE WHEN s.touches IS NOT NULL AND z.xg THEN 0::real END)::numeric::float8,
  coalesce(s.npxg,CASE WHEN s.touches IS NOT NULL AND z.npxg THEN 0::real END)::numeric::float8,
  coalesce(s.xgot,CASE WHEN s.touches IS NOT NULL AND z.xgot THEN 0::real END)::numeric::float8,
  coalesce(s.xa,CASE WHEN s.touches IS NOT NULL AND z.xa THEN 0::real END)::numeric::float8,
  coalesce(s.total_shots,CASE WHEN s.touches IS NOT NULL AND z.total_shots THEN 0::smallint END),
  coalesce(s.shots_on_target,CASE WHEN s.touches IS NOT NULL AND z.shots_on_target THEN 0::smallint END),
  coalesce(s.touches_opp_box,CASE WHEN s.touches IS NOT NULL AND z.touches_opp_box THEN 0::smallint END),
  coalesce(s.chances_created,CASE WHEN s.touches IS NOT NULL AND z.chances_created THEN 0::smallint END),
  coalesce(s.big_chances_created,CASE WHEN s.touches IS NOT NULL AND z.big_chances_created THEN 0::smallint END),
  coalesce(s.passes_into_final_third,CASE WHEN s.touches IS NOT NULL AND z.passes_into_final_third THEN 0::smallint END),
  coalesce(s.dribbles_succeeded,CASE WHEN s.touches IS NOT NULL AND z.dribbles_succeeded THEN 0::smallint END),
  s.touches,s.accurate_passes,s.accurate_passes_total,
  coalesce(s.duels_won,CASE WHEN s.touches IS NOT NULL AND z.duels_won THEN 0::smallint END),
  coalesce(s.duels_lost,CASE WHEN s.touches IS NOT NULL AND z.duels_lost THEN 0::smallint END),
  s.tackles,s.interceptions,s.recoveries,s.clearances,s.defensive_actions,
  coalesce(s.shot_blocks,CASE WHEN s.touches IS NOT NULL AND z.shot_blocks THEN 0::smallint END),
  s.saves,
  coalesce(s.goals_prevented,CASE WHEN s.touches IS NOT NULL AND l.position_id=11 AND coalesce(s.saves,0)=0
    AND coalesce(s.goals_conceded,0)=0 AND z.goals_prevented THEN 0::real END)::numeric::float8,
  s.fouls,
  coalesce(s.was_fouled,CASE WHEN s.touches IS NOT NULL AND z.was_fouled THEN 0::smallint END),
  coalesce(s.dispossessed,CASE WHEN s.touches IS NOT NULL AND z.dispossessed THEN 0::smallint END)
FROM (SELECT * FROM core.player_match_stats WHERE season_id=$1 AND match_id=ANY($2)) s
FULL JOIN (SELECT * FROM core.lineup_players WHERE season_id=$1 AND match_id=ANY($2)) l
  USING(season_id,match_id,player_id)
LEFT JOIN (SELECT * FROM agg.player_match_grades WHERE season_id=$1 AND match_id=ANY($2)) g
  USING(season_id,match_id,player_id)
LEFT JOIN (SELECT * FROM agg.match_zeros WHERE season_id=$1 AND match_id=ANY($2)) z
  USING(season_id,match_id)
$$;
REVOKE ALL ON FUNCTION agg.dated_player_input(smallint,integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agg.dated_player_input(smallint,integer[]) TO vega_calc;

-- Serialize calculators only. Acknowledge visible markers BEFORE reading the
-- inputs. A commit arriving later has its own marker and hides this snapshot.
-- Any error rolls back both the acknowledgement and the complete replacement.
CREATE FUNCTION agg.refresh_dated_player_facts(wanted_season smallint, wanted_matches integer[])
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ids integer[];
  stamp oid[];
BEGIN
  IF wanted_season IS NULL OR wanted_matches IS NULL OR cardinality(wanted_matches)>128 THEN
    RAISE EXCEPTION 'expected one season and at most 128 matches';
  END IF;
  IF NOT pg_try_advisory_xact_lock(92249, wanted_season::integer) THEN RETURN 0; END IF;
  DELETE FROM ops.dated_player_pending
    WHERE season_id=wanted_season AND match_id=ANY(wanted_matches);
  SELECT array_agg(id ORDER BY id) INTO ids
    FROM core.matches WHERE season_id=wanted_season AND id=ANY(wanted_matches);
  IF ids IS NULL THEN RETURN 0; END IF;
  SELECT generation INTO stamp FROM agg.dated_player_sources WHERE season_id=wanted_season;
  IF stamp IS NULL THEN
    -- If a partition is temporarily renamed, the old generation might
    -- become visible again after the name is restored. Retire that marker.
    DELETE FROM agg.dated_player_state WHERE season_id=wanted_season AND match_id=ANY(ids);
    RETURN 0;
  END IF;

  WITH fresh AS MATERIALIZED (
    SELECT * FROM agg.dated_player_input(wanted_season,ids)
  ), stale AS (
    DELETE FROM agg.dated_player_facts old
    WHERE old.season_id=wanted_season AND old.match_id=ANY(ids)
      AND NOT EXISTS (SELECT FROM fresh f WHERE f.season_id=old.season_id
                      AND f.match_id=old.match_id AND f.player_id=old.player_id)
  )
  INSERT INTO agg.dated_player_facts AS f
  SELECT * FROM fresh ORDER BY season_id,match_id,player_id
  ON CONFLICT (season_id,match_id,player_id) DO UPDATE SET
    (team_id,position_number,starter,has_stats,minutes,
     grade_z,goals,assists,xg,npxg,
     xgot,xa,shots,shots_on_target,touches_box,
     chances_created,big_chances_created,passes_final_third,dribbles,touches,
     passes_accurate,passes_attempted,duels_won,duels_lost,tackles,
     interceptions,recoveries,clearances,defensive_actions,blocks,
     saves,goals_prevented,fouls,was_fouled,dispossessed)
   =(EXCLUDED.team_id,EXCLUDED.position_number,EXCLUDED.starter,EXCLUDED.has_stats,EXCLUDED.minutes,
     EXCLUDED.grade_z,EXCLUDED.goals,EXCLUDED.assists,EXCLUDED.xg,EXCLUDED.npxg,
     EXCLUDED.xgot,EXCLUDED.xa,EXCLUDED.shots,EXCLUDED.shots_on_target,EXCLUDED.touches_box,
     EXCLUDED.chances_created,EXCLUDED.big_chances_created,EXCLUDED.passes_final_third,EXCLUDED.dribbles,EXCLUDED.touches,
     EXCLUDED.passes_accurate,EXCLUDED.passes_attempted,EXCLUDED.duels_won,EXCLUDED.duels_lost,EXCLUDED.tackles,
     EXCLUDED.interceptions,EXCLUDED.recoveries,EXCLUDED.clearances,EXCLUDED.defensive_actions,EXCLUDED.blocks,
     EXCLUDED.saves,EXCLUDED.goals_prevented,EXCLUDED.fouls,EXCLUDED.was_fouled,EXCLUDED.dispossessed)
  WHERE f IS DISTINCT FROM EXCLUDED;

  INSERT INTO agg.dated_player_state AS st(season_id,match_id,generation)
  SELECT wanted_season,id,stamp FROM unnest(ids) id
  ON CONFLICT (season_id,match_id) DO UPDATE
    SET generation=EXCLUDED.generation,updated_at=now()
    WHERE st.generation IS DISTINCT FROM EXCLUDED.generation;
  RETURN cardinality(ids);
END $$;
REVOKE ALL ON FUNCTION agg.refresh_dated_player_facts(smallint,integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agg.refresh_dated_player_facts(smallint,integer[]) TO vega_calc;
