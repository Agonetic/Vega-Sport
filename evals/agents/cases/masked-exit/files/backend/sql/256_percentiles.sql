SET LOCAL lock_timeout = '3s';

CREATE TABLE agg.player_percentiles (
  season_id smallint NOT NULL,
  player_id text NOT NULL,
  metric text NOT NULL,
  value real,
  PRIMARY KEY (season_id, player_id, metric)
);
