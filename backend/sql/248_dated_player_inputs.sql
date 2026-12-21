-- vega:online
-- Narrow live inputs for dated comparisons. The reader binds the same season
-- and match set on each side before combining stats-only and lineup-only rows.
-- Preserve the raw inputs of api.player_appearances (196), including the lineup
-- position used for keeper zeros and the grade's unrounded z value.
SET LOCAL lock_timeout = '3s';

CREATE VIEW api.dated_player_stats AS
SELECT season_id, match_id, player_id, team_id, position_id, minutes_played,
  goals, assists, xg, npxg, xgot, xa, total_shots, shots_on_target, touches_opp_box,
  chances_created, big_chances_created, passes_into_final_third, dribbles_succeeded,
  touches, accurate_passes, accurate_passes_total, duels_won, duels_lost,
  tackles, interceptions, recoveries, clearances, defensive_actions, shot_blocks,
  saves, goals_conceded, goals_prevented, fouls, was_fouled, dispossessed
FROM core.player_match_stats;

CREATE VIEW api.dated_player_lineups AS
SELECT season_id, match_id, player_id, team_id, position_id, is_starter
FROM core.lineup_players;

CREATE VIEW api.dated_player_grades AS
SELECT season_id, match_id, player_id, z
FROM agg.player_match_grades;

CREATE VIEW api.dated_match_zeros AS
SELECT season_id, match_id, goals, assists, xg, npxg, xgot, xa, total_shots,
  shots_on_target, touches_opp_box, chances_created, big_chances_created,
  passes_into_final_third, dribbles_succeeded, duels_won, duels_lost,
  shot_blocks, goals_prevented, was_fouled, dispossessed
FROM agg.match_zeros;

GRANT SELECT ON api.dated_player_stats, api.dated_player_lineups,
  api.dated_player_grades, api.dated_match_zeros TO vega_read;
