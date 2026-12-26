SET LOCAL lock_timeout = '3s';

CREATE TABLE core.goal_figures (match_id text, season_id smallint, player_id text, xg real, body_part text);
