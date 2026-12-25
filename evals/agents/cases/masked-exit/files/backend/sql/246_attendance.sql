SET LOCAL lock_timeout = '3s';

ALTER TABLE core.matches ADD COLUMN attendance integer;
