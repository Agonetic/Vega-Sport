-- vega:online
-- The season in progress of a club, for the value of its squad (docs/audits/2026-12-25/FAILURE_MODES_SQUAD_SEASON.md). 204 took
-- the highest season of every competition: a calendar-year league's "2027" is filed under 2027/2028, so the first one created
-- closed 2026/2027 for every club, whose page then valued the players seen on the pitch instead of the squad as it is now.
-- A season is now over for a club once it has itself played a league match of a later one, with its players' statistics: its page is on that
-- one from then on (clubs_ahead, system.mjs). And for every club once a league over two years ("2027/2028") has a result there, from July.
-- Everything else is 263's text: only `is_live` changes, and `current_season`, which it no longer reads, goes.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION api.club_squad(season_key smallint, club_key integer)
RETURNS TABLE(squad_value_eur bigint, top18_value_eur bigint, average_age float8, squad_size integer, read_on date,
  league_rank integer, league_clubs integer, league_valued integer)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH league AS MATERIALIZED (
    SELECT m.competition_season_id AS id
    FROM core.matches m
    JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.archive_key IS NULL AND cs.cup_key IS NULL
    JOIN agg.league_levels l ON l.competition_id = cs.competition_id
    WHERE m.season_id = season_key AND (m.home_team_id = club_key OR m.away_team_id = club_key)
    GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1
  ), clubs AS MATERIALIZED (
    SELECT t.id AS team_id
    FROM core.matches m CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) t(id)
    WHERE m.season_id = season_key AND m.competition_season_id = (SELECT id FROM league) AND t.id IS NOT NULL
    UNION SELECT club_key
  ), is_live AS MATERIALIZED (
    SELECT NOT EXISTS (
        -- For each later edition, one entry of matches_finished_season_edition_kickoff, whose whole condition is said here: without it an
        -- edition created early is read match after match, none played.
        SELECT FROM core.competition_seasons e
        JOIN agg.league_levels l ON l.competition_id = e.competition_id
        CROSS JOIN LATERAL (
          SELECT FROM core.matches m
          WHERE m.season_id = e.season_id AND m.competition_season_id = e.id
            AND m.status = 'finished' AND m.home_score >= 0 AND m.away_score >= 0
            AND m.match_date >= make_date(e.season_id, 7, 1) LIMIT 1
        ) result
        WHERE e.season_id > season_key AND e.archive_key IS NULL AND e.cup_key IS NULL AND e.native_label ~ '^[0-9]{4}[/-][0-9]{4}$')
      AND NOT EXISTS (
        SELECT FROM core.matches m
        JOIN core.competition_seasons e ON e.id = m.competition_season_id AND e.archive_key IS NULL AND e.cup_key IS NULL
        JOIN agg.league_levels l ON l.competition_id = e.competition_id
        JOIN core.match_coverage c ON c.season_id = m.season_id AND c.match_id = m.id AND c.player_stats = 'ok'
        WHERE m.season_id > season_key AND m.status = 'finished' AND (m.home_team_id = club_key OR m.away_team_id = club_key)) AS current_flag
  ), historical_matches AS MATERIALIZED (
    -- The finished matches of the league's clubs, in every competition: no index of the statistics begins with the club.
    SELECT m.id FROM clubs c JOIN core.matches m ON m.season_id = season_key AND m.home_team_id = c.team_id AND m.status = 'finished'
    WHERE NOT (SELECT current_flag FROM is_live)
    UNION
    SELECT m.id FROM clubs c JOIN core.matches m ON m.season_id = season_key AND m.away_team_id = c.team_id AND m.status = 'finished'
    WHERE NOT (SELECT current_flag FROM is_live)
  ), fielded AS MATERIALIZED (
    SELECT DISTINCT s.team_id, s.player_id
    FROM historical_matches h
    CROSS JOIN LATERAL (
      SELECT x.team_id, x.player_id FROM core.player_match_stats x
      WHERE x.season_id = season_key AND x.match_id = h.id AND x.minutes_played > 0 OFFSET 0) s
    JOIN clubs c ON c.team_id = s.team_id
  ), elsewhere AS MATERIALIZED (
    -- A player the source gives to a club in a match of two others: the season's list of who played for whom, worked out
    -- from the same rows whatever the match, names him; his own rows then say it.
    SELECT r.team_id, r.player_id
    FROM agg.player_list_teams r JOIN clubs c ON c.team_id = r.team_id
    WHERE r.season_id = season_key AND NOT (SELECT current_flag FROM is_live)
    EXCEPT
    SELECT f.team_id, f.player_id FROM fielded f
  ), historical_players AS MATERIALIZED (
    SELECT f.team_id, f.player_id FROM fielded f
    UNION ALL
    SELECT e.team_id, e.player_id
    FROM elsewhere e
    CROSS JOIN LATERAL (
      -- LIMIT: his rows alone, by the index. As a condition, the season's appearances were hashed for a few players.
      SELECT 1 FROM core.player_match_stats x
      JOIN core.matches m ON m.season_id = season_key AND m.id = x.match_id AND m.status = 'finished'
      WHERE x.season_id = season_key AND x.player_id = e.player_id AND x.team_id = e.team_id AND x.minutes_played > 0 LIMIT 1) said
  ), historical_values AS MATERIALIZED (
    SELECT hp.team_id, hp.player_id, mv.value_eur, mv.valued_at,
      coalesce(p.birth_date, pp.birth_date) AS birth_date,
      row_number() OVER (PARTITION BY hp.team_id ORDER BY mv.value_eur DESC NULLS LAST, hp.player_id) AS val_rank
    FROM historical_players hp
    JOIN core.players p ON p.id = hp.player_id
    LEFT JOIN LATERAL (
      SELECT x.value_eur, x.valued_at
      FROM core.player_market_values x
      WHERE x.player_id = hp.player_id
        AND x.source = 'transfermarkt'
        AND x.value_eur >= 0
        AND x.valued_at <= make_date(season_key::integer + 1, 6, 30)
        AND NOT EXISTS (
          SELECT 1 FROM ops.provider_links l
          WHERE l.entity_type = 'player'
            AND l.provider = 'transfermarkt'
            AND l.entity_id = x.player_id
            AND l.quarantined_at IS NOT NULL
        )
      ORDER BY x.valued_at DESC, x.as_of DESC LIMIT 1
    ) mv ON true
    LEFT JOIN LATERAL (
      SELECT pr.birth_date
      FROM core.provider_ids pi
      JOIN core.provider_players pr ON pr.provider = pi.provider AND pr.provider_key = pi.provider_key
      WHERE pi.entity_type = 'player' AND pi.provider = 'transfermarkt' AND pi.entity_id = hp.player_id AND pi.is_current
        AND NOT EXISTS (SELECT 1 FROM ops.provider_links q WHERE q.entity_type = 'player' AND q.provider = 'transfermarkt'
                        AND q.provider_key = pi.provider_key AND q.quarantined_at IS NOT NULL)
      ORDER BY pr.read_on DESC LIMIT 1
    ) pp ON p.birth_date IS NULL
  ), historical_clubs AS MATERIALIZED (
    SELECT hv.team_id,
      sum(hv.value_eur)::bigint AS squad_value_eur,
      sum(hv.value_eur) FILTER (WHERE hv.val_rank <= 18)::bigint AS top18_value_eur,
      avg(core.age_on(hv.birth_date, make_date(season_key::integer + 1, 1, 1)))::numeric(4,1) AS average_age,
      count(*)::integer AS squad_size,
      max(hv.valued_at)::date AS read_on
    FROM historical_values hv
    GROUP BY hv.team_id
    HAVING sum(hv.value_eur) > 0
  ), valued AS MATERIALIZED (
    SELECT c.team_id, r.squad_value_eur, r.top18_value_eur, r.average_age::float8 AS average_age, r.squad_size::integer AS squad_size, r.read_on
    FROM clubs c
    LEFT JOIN LATERAL (
      SELECT p.squad_value_eur, p.top18_value_eur, p.average_age, p.squad_size, p.read_on
      FROM core.provider_ids i
      JOIN core.provider_clubs p ON p.provider = i.provider AND p.provider_key = i.provider_key
      WHERE (SELECT current_flag FROM is_live)
        AND i.entity_type = 'team' AND i.provider = 'transfermarkt' AND i.entity_id = c.team_id AND i.is_current
        AND NOT EXISTS (SELECT 1 FROM ops.provider_links q WHERE q.entity_type = 'team' AND q.provider = 'transfermarkt'
                        AND q.provider_key = i.provider_key AND q.quarantined_at IS NOT NULL)
      ORDER BY p.read_on DESC LIMIT 1
    ) r ON (SELECT current_flag FROM is_live)
    WHERE (SELECT current_flag FROM is_live)
    UNION ALL
    SELECT c.team_id, hc.squad_value_eur, hc.top18_value_eur, hc.average_age::float8, hc.squad_size, hc.read_on
    FROM clubs c
    LEFT JOIN historical_clubs hc ON hc.team_id = c.team_id
    WHERE NOT (SELECT current_flag FROM is_live)
  )
  SELECT v.squad_value_eur, v.top18_value_eur, v.average_age, v.squad_size, v.read_on,
    CASE WHEN EXISTS (SELECT 1 FROM league) THEN (SELECT count(*)::integer + 1 FROM valued o WHERE o.squad_value_eur > v.squad_value_eur) END,
    CASE WHEN EXISTS (SELECT 1 FROM league) THEN (SELECT count(*)::integer FROM valued) END,
    CASE WHEN EXISTS (SELECT 1 FROM league) THEN (SELECT count(o.squad_value_eur)::integer FROM valued o) END
  FROM valued v
  WHERE v.team_id = club_key AND v.squad_value_eur IS NOT NULL
$$;
REVOKE ALL ON FUNCTION api.club_squad(smallint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.club_squad(smallint, integer) TO vega_read;
