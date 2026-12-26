SET LOCAL lock_timeout = '3s';

ALTER TABLE core.players ADD COLUMN height_cm smallint;
