-- Only projections. No source table, raw player biography, private account,
-- injury correction or evaluation grants cross the ML service boundary.
-- vega:online
SET LOCAL lock_timeout = '3s';

-- The active-key PK and the partial unique reverse index in 008 enforce
-- one-to-one mappings. A retired or subsequently reassigned key has no
-- provable earlier interval here. Never infer that interval from an alias.
CREATE VIEW ml_shadow.input_opta_ids AS
SELECT p.entity_type, p.entity_id, p.provider_key, p.updated_at AS valid_from
FROM core.provider_ids p
WHERE p.provider='opta' AND p.is_current AND p.entity_type IN ('competition','match','team','player')
  AND (p.entity_type<>'player' OR EXISTS (
      SELECT FROM core.players v WHERE v.id=p.entity_id AND v.merged_into IS NULL))
  AND (p.entity_type<>'team' OR EXISTS (
      SELECT FROM core.teams t WHERE t.id=p.entity_id AND t.merged_into IS NULL));

CREATE VIEW ml_shadow.input_fixtures AS
SELECT m.id, m.season_id, m.competition_season_id, m.match_date, m.kickoff_at,
       m.home_team_id, m.away_team_id, m.is_neutral, m.source, m.status,
       m.updated_at, m.first_finished_at,
       coalesce(m.home_score_90, CASE WHEN m.home_score_et IS NULL AND m.home_penalty_score IS NULL
                                     THEN m.home_score END) AS hg,
       coalesce(m.away_score_90, CASE WHEN m.away_score_et IS NULL AND m.away_penalty_score IS NULL
                                     THEN m.away_score END) AS ag
FROM core.matches m;

CREATE VIEW ml_shadow.input_opta_squads AS
SELECT d.season_id,d.match_id,d.team_id,d.player_id,d.opta_player_key,d.position,
       d.position_side,d.formation_place,d.sub_on_minute,l.is_starter
FROM core.opta_lineup_details d
LEFT JOIN core.lineup_players l USING (season_id,match_id,team_id,player_id);

CREATE VIEW ml_shadow.input_opta_actions AS
SELECT season_id,match_id,ordinal,team_id,player_id,type_code,period_code,
       minute,second,x,y,qualifiers
FROM core.match_actions WHERE period_code IN (1,2) AND type_code IN (13,14,15,16,17,18,19,30);

CREATE VIEW ml_shadow.input_v4 AS
SELECT f.match_id, f.season_id, f.model_id, m.fitted_at,
       m.home_base::numeric::float8 AS home_base, m.home_slope::numeric::float8 AS home_slope,
       m.away_base::numeric::float8 AS away_base, m.away_slope::numeric::float8 AS away_slope,
       coalesce(t.rho,m.rho)::numeric::float8 AS rho,
       f.home_elo+f.home_form AS home_elo, f.away_elo+f.away_form AS away_elo,
       coalesce(t.home_scale,1) AS home_scale, coalesce(t.away_scale,1) AS away_scale,
       lu.elo_per_unit::numeric::float8 AS elo_per_unit, lu.fitted_at AS lineup_fitted_at
FROM agg.match_forecasts f JOIN agg.forecast_models m ON m.id=f.model_id
LEFT JOIN agg.match_forecast_terms t ON t.match_id=f.match_id AND t.model_id=f.model_id AND t.season_id=f.season_id
CROSS JOIN LATERAL (SELECT elo_per_unit,fitted_at FROM agg.lineup_models
                    WHERE version='lineup-v2' ORDER BY fitted_at DESC,id DESC LIMIT 1) lu
WHERE m.version='forecast-v4';

CREATE VIEW ml_shadow.input_rates AS
SELECT p.season_id,p.player_id,p.own_total,p.minutes,p.role,v.position,v.measured
FROM agg.player_power p LEFT JOIN agg.player_level v USING (season_id,player_id);

CREATE VIEW ml_shadow.input_usuals AS
SELECT u.season_id,u.team_id,u.total,u.lineups,r.computed_at
FROM agg.lineup_usuals u JOIN agg.lineup_usual_runs r USING(season_id);

REVOKE ALL ON ml_shadow.input_opta_ids,ml_shadow.input_fixtures,ml_shadow.input_opta_squads,
    ml_shadow.input_opta_actions,ml_shadow.input_v4,ml_shadow.input_rates,ml_shadow.input_usuals
FROM PUBLIC,vega_read;
GRANT SELECT ON ml_shadow.input_opta_ids,ml_shadow.input_fixtures
TO vega_ml_observation_collector,vega_ml_inference;
GRANT SELECT ON ml_shadow.input_opta_squads,ml_shadow.input_opta_actions,ml_shadow.input_v4,
    ml_shadow.input_rates,ml_shadow.input_usuals TO vega_ml_inference;

-- An independent snapshot from the verified Panna fixtures asset, before
-- reconciliation can drop quarantined or unmapped rows. No scheduler writes.
CREATE TABLE ops.opta_source_calendars (
    asset_sha256 bytea PRIMARY KEY CHECK(octet_length(asset_sha256)=32),
    published_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    through_day date NOT NULL,
    competitions text[] NOT NULL CHECK(cardinality(competitions)>0),
    days jsonb NOT NULL,
    calendar_sha256 bytea NOT NULL CHECK(octet_length(calendar_sha256)=32)
);
CREATE INDEX opta_calendar_prefix ON ops.opta_source_calendars(published_at DESC,asset_sha256);
REVOKE ALL ON ops.opta_source_calendars FROM PUBLIC,vega_read;
GRANT INSERT(asset_sha256,published_at,through_day,days,calendar_sha256,competitions)
    ON ops.opta_source_calendars TO vega_collect;
CREATE VIEW ml_shadow.input_source_calendars AS
SELECT asset_sha256,published_at,recorded_at,through_day,days,calendar_sha256,competitions FROM ops.opta_source_calendars;
REVOKE ALL ON ml_shadow.input_source_calendars FROM PUBLIC,vega_read;
GRANT SELECT ON ml_shadow.input_source_calendars TO vega_ml_inference;
