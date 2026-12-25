-- vega:online
-- The homes everyone opens, kept ready (docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md, sections B to D): one row for each
-- of the four scopes and each release of the read API, written by the calculator (backend/vega/home_snapshots.py), read by
-- GET /api/read/home through its view. Until now the home had no table of its own; every other scope still has none.
-- Additive: one table and its view, nothing existing is touched.
SET LOCAL lock_timeout = '3s';

CREATE TABLE agg.home_snapshots (
  -- SHA-256 of the season, the competitions and the archive flag (home.mjs, homeScopeKey).
  scope_key text NOT NULL CHECK (scope_key ~ '^[a-f0-9]{64}$'),
  -- The read API's code that made it (data-versions.mjs, REPRESENTATION): another release reads its own rows only.
  form text NOT NULL CHECK (form ~ '^[a-f0-9]{64}$'),
  -- The home's version when it was read (home.mjs, homeVersion): what its answer is validated by.
  version text NOT NULL CHECK (version ~ '^[a-f0-9]{16}$'),
  -- The instants, by the read API's clock: when the body was read, when its version was last found to be the current one.
  read_at timestamptz NOT NULL,
  validated_at timestamptz NOT NULL,
  body text NOT NULL CHECK (octet_length(body) <= 1048576),
  PRIMARY KEY (scope_key, form),
  CHECK (validated_at >= read_at)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON agg.home_snapshots TO vega_calc;

CREATE VIEW api.home_snapshots AS
SELECT scope_key, form, version, read_at, validated_at, body FROM agg.home_snapshots;
GRANT SELECT ON api.home_snapshots TO vega_read;
