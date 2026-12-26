SET LOCAL lock_timeout = '3s';

CREATE TABLE core.referees (referee_id text PRIMARY KEY, name text NOT NULL);
ALTER TABLE core.matches ADD COLUMN referee_id text;
