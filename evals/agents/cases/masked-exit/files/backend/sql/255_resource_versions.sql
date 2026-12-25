SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.resource_versions (resource text PRIMARY KEY, version bigint NOT NULL DEFAULT 1);
