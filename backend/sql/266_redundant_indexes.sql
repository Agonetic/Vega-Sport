-- Three indexes that open another one of the same table: same columns first, same order, same condition, and as many pages.
-- Every read, sort and foreign key they serve, the longer one serves, and each row written paid both: a year of
-- agg.player_level is written again at every ranking.
-- Four others are contained in a longer index too, and stay: lineup_players_player_id, player_match_stats_player_id_season_id,
-- player_list_teams_season_player and player_list_positions_season_player are 1.5 to 4 times smaller than the longer one, and
-- reads that touch many players take them (the probable line-ups' cold read opens 43 % more pages without the first).
-- Not online (M2): the drop takes a short exclusive lock.
SET LOCAL lock_timeout = '3s';

DROP INDEX agg.player_level_rank;       -- player_level_season_universe_rank (season_id, universe, rank, player_id)
DROP INDEX agg.player_award_rank;       -- player_award_season_rank (season_id, rank, player_id) WHERE rank IS NOT NULL
DROP INDEX agg.match_forecasts_season;  -- match_forecasts_season_model (season_id, model_id)
