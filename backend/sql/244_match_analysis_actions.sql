-- vega:online
-- A match is read by season + match, in source order inside each second.
-- The API returns derived flags only and never exports source identity keys.
SET LOCAL lock_timeout = '3s';

CREATE VIEW api.match_analysis_actions AS
SELECT a.season_id, a.match_id, a.ordinal, a.team_id, a.type_code, a.period_code,
       a.minute, a.second, a.x, a.y, a.end_x, a.end_y, a.outcome_code,
       CASE WHEN a.type_code BETWEEN 13 AND 16 THEN a.event_id::text END AS shot_id,
       coalesce(p.short_name, p.name, '') AS player_name,
       CASE WHEN a.type_code IN (1, 15, 17) THEN a.qualifiers END AS flags
FROM core.match_actions a
LEFT JOIN core.players p ON p.id = a.player_id;

CREATE VIEW api.match_analysis_history AS
SELECT season_id, competition_season_id, id AS match_id, match_date AS day,
       home_team_id, away_team_id
FROM core.matches
WHERE status = 'finished' AND archive_key IS NULL;

GRANT SELECT ON api.match_analysis_actions, api.match_analysis_history TO vega_read;
