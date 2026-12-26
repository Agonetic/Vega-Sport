SET LOCAL lock_timeout = '3s';

ALTER TABLE core.shots ADD COLUMN angle real;
