SET LOCAL lock_timeout = '3s';

ALTER TABLE core.clubs ADD COLUMN colour_home text, ADD COLUMN colour_away text;
