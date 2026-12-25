SET LOCAL lock_timeout = '3s';

CREATE TABLE core.injuries (
  player_id text NOT NULL,
  since date NOT NULL,
  until date,
  reason text,
  PRIMARY KEY (player_id, since)
);
