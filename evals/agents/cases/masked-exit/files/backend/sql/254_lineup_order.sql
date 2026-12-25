SET LOCAL lock_timeout = '3s';

ALTER TABLE core.lineups ADD COLUMN sort smallint;
