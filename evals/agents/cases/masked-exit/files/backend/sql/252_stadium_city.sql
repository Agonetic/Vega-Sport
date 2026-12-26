SET LOCAL lock_timeout = '3s';

ALTER TABLE core.stadiums ADD COLUMN city text;
