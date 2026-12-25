-- The match reports of Transfermarkt, for the importer alone (backend/vega/panna/FAILURE_MODES.md section 24): the minute
-- and the added time of each goal, card and substitution, which the Opta files do not separate. Typed rows only: a
-- response is never stored. Not online: the reader's queue takes two new kinds.
SET LOCAL lock_timeout = '3s';

ALTER TABLE ops.transfermarkt_reads
  DROP CONSTRAINT transfermarkt_reads_kind_check,
  ADD CONSTRAINT transfermarkt_reads_kind_check
    CHECK (kind IN ('profile', 'values', 'transfers', 'injuries', 'squad', 'club', 'search', 'suspensions', 'fixtures', 'report')),
  DROP CONSTRAINT transfermarkt_reads_provider_key_check,
  ADD CONSTRAINT transfermarkt_reads_provider_key_check
    CHECK (provider_key ~ '^[0-9]{1,10}(:[0-9]{4})?$' OR (kind = 'fixtures' AND provider_key ~ '^[A-Za-z0-9]{2,6}:[0-9]{4}$'));

-- The games of a competition's season, and the match of ours each one is.
CREATE TABLE ops.provider_games (
  game_key text PRIMARY KEY CHECK (game_key ~ '^[0-9]{1,10}$'),
  competition_code text NOT NULL,
  season_year smallint NOT NULL,
  played_on date NOT NULL,
  home_club text NOT NULL,
  away_club text NOT NULL,
  home_score smallint,
  away_score smallint,
  minutes smallint NOT NULL,
  shoot_out boolean NOT NULL,
  winner_club text,
  match_id integer
);
CREATE INDEX provider_games_season ON ops.provider_games (competition_code, season_year);
CREATE UNIQUE INDEX provider_games_match ON ops.provider_games (match_id) WHERE match_id IS NOT NULL;

CREATE TABLE ops.match_reports (
  match_id integer PRIMARY KEY,
  season_id smallint NOT NULL,
  game_key text NOT NULL,
  home_score smallint NOT NULL,
  away_score smallint NOT NULL,
  minutes smallint NOT NULL CHECK (minutes BETWEEN 1 AND 130),
  shoot_out boolean NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
CREATE INDEX match_reports_to_apply ON ops.match_reports (season_id, match_id) WHERE applied_at IS NULL;

CREATE TABLE ops.match_report_actions (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  n smallint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('goal', 'card', 'substitution', 'kick')),
  home boolean NOT NULL,
  minute smallint NOT NULL CHECK (minute BETWEEN 0 AND 130),
  added smallint NOT NULL CHECK (added BETWEEN 0 AND 60),
  own_goal boolean NOT NULL DEFAULT false,
  scored boolean,
  player_key text,
  PRIMARY KEY (season_id, match_id, n),
  CHECK ((scored IS NOT NULL) = (kind = 'kick'))
);

COMMENT ON TABLE ops.provider_games IS 'Transfermarkt''s games of a competition''s season and the match each one is (PN-173).';
COMMENT ON TABLE ops.match_reports IS 'The Transfermarkt reports read, one per match; applied_at: when the importer last used it (PN-177).';
COMMENT ON TABLE ops.match_report_actions IS 'The goals, cards, substitutions and shoot-out kicks of a report. home: the side the row counts for, the side credited for an own goal (PN-174).';

-- No foreign key, so that the tables take no lock on core.matches: the guard of every such reference instead
-- (141_archive_removal_guards.sql).
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON ops.provider_games FOR EACH ROW
WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON ops.match_reports FOR EACH ROW
WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON ops.match_report_actions FOR EACH ROW
WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');
