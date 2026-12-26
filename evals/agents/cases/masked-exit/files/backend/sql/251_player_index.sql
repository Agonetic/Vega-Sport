SET LOCAL lock_timeout = '3s';

CREATE INDEX players_name ON core.players (lower(name));
