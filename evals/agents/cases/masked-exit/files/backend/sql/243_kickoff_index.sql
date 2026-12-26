SET LOCAL lock_timeout = '3s';

CREATE INDEX matches_kickoff ON core.matches (season_id, kickoff_at);
