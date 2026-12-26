SET LOCAL lock_timeout = '3s';

CREATE TABLE core.transfers (
  player_id text NOT NULL,
  day date NOT NULL,
  fee integer,
  PRIMARY KEY (player_id, day)
);
