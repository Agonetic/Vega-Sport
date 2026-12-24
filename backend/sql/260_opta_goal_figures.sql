-- vega:online
-- The goals and own goals of each player in opta_player_stats.parquet, for the importer alone (backend/vega/panna/
-- FAILURE_MODES.md, PN-158). The import leaves out the statistics row of a player without minutes or touches (PN-39); in a
-- match with little coverage the scorer has such a row, and it is the only thing that says on which side he scored.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.opta_goal_figures (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  player_id integer NOT NULL,
  team_id integer,
  goals smallint NOT NULL CHECK (goals >= 0),
  own_goals smallint NOT NULL CHECK (own_goals >= 0),
  PRIMARY KEY (season_id, match_id, player_id),
  CHECK (goals > 0 OR own_goals > 0)
);

COMMENT ON TABLE ops.opta_goal_figures IS
  'Goals and own goals by player and match in the Opta statistics file, rows without minutes included. Rewritten from the whole file by the PannaData sync; read by the importer only, to prove own goals and the score after extra time.';

-- No foreign key, so that the table takes no lock on core.matches: the guard of every such reference instead
-- (141_archive_removal_guards.sql).
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON ops.opta_goal_figures FOR EACH ROW
WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');
