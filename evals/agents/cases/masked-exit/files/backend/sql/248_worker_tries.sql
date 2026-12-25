SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.tries (source text NOT NULL, at timestamptz NOT NULL, lines integer, PRIMARY KEY (source, at));
