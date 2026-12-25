SET LOCAL lock_timeout = '3s';

CREATE TABLE core.match_halves (match_id text, season_id smallint, half smallint, home_goals smallint, away_goals smallint, PRIMARY KEY (season_id, match_id, half));
