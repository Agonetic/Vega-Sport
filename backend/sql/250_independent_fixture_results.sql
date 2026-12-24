-- vega:online
-- A private, source-native observation survives canonical score/name changes.
-- One row per provider fixture. Retain withdrawals so delayed results cannot
-- resurrect an old meeting. No link to canonical owners is frozen here.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.independent_fixture_results (
    match_key text PRIMARY KEY CHECK (match_key ~ '^m_[A-Za-z0-9]{6}$'),
    status text NOT NULL CHECK (status IN ('finished', 'withdrawn')),
    family text NOT NULL CHECK (family IN ('league_matches', 'calendar', 'summary')),
    observed_at timestamptz NOT NULL,
    competition_key text CHECK (competition_key ~ '^l_[A-Za-z0-9]{6}$'),
    season_label text CHECK (season_label ~ '^[0-9]{4}(/[0-9]{4})?$'),
    match_date date,
    home_key text CHECK (home_key ~ '^t_[A-Za-z0-9]{6}$'),
    away_key text CHECK (away_key ~ '^t_[A-Za-z0-9]{6}$'),
    home_name text CHECK (length(btrim(home_name)) BETWEEN 1 AND 256),
    away_name text CHECK (length(btrim(away_name)) BETWEEN 1 AND 256),
    home_score smallint CHECK (home_score >= 0),
    away_score smallint CHECK (away_score >= 0),
    CHECK (status = 'withdrawn' OR (
        match_date IS NOT NULL AND home_key IS NOT NULL AND away_key IS NOT NULL AND home_key <> away_key
        AND home_name IS NOT NULL AND away_name IS NOT NULL AND home_score IS NOT NULL AND away_score IS NOT NULL))
);
CREATE INDEX independent_fixture_results_day ON ops.independent_fixture_results (match_date, match_key)
    WHERE status='finished';
REVOKE ALL ON ops.independent_fixture_results FROM PUBLIC, vega_collect, vega_calc, vega_read;
GRANT SELECT, INSERT, UPDATE ON ops.independent_fixture_results TO vega_collect;
