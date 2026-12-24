-- vega:online
-- api.nation_players (119): each player's club, the team of his latest club match, was looked up through his whole career
-- once per match he played in the edition, 95 times for 27 players. His matches are now added together first, so his
-- career is read once. The same rows (docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, H).
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION api.nation_players(team_key integer)
RETURNS TABLE(competition text, edition text, last_date date, player_id text, name text, image_url text, position_id integer,
  matches integer, minutes integer, goals integer, assists integer, xg double precision, club_id text, club_name text, club_image text)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH games AS MATERIALIZED (
    SELECT m.id, m.season_id, m.competition_season_id, coalesce(m.match_date, m.kickoff_at::date) AS d
    FROM core.matches m WHERE m.home_team_id = team_key
    UNION ALL
    SELECT m.id, m.season_id, m.competition_season_id, coalesce(m.match_date, m.kickoff_at::date)
    FROM core.matches m WHERE m.away_team_id = team_key AND m.home_team_id <> team_key
  ), stats AS MATERIALIZED (
    SELECT s.player_id, s.minutes_played, s.goals, s.assists, s.xg, g.competition_season_id, g.d
    FROM games g
    JOIN core.player_match_stats s ON s.season_id = g.season_id AND s.match_id = g.id AND s.team_id = team_key
    WHERE coalesce(s.minutes_played, 0) > 0
  ), edition AS MATERIALIZED (
    SELECT competition_season_id, max(d) AS last_date FROM stats GROUP BY 1 ORDER BY max(d) DESC NULLS LAST LIMIT 1
  ), totals AS MATERIALIZED (
    SELECT st.player_id, count(*)::integer AS matches, sum(st.minutes_played)::integer AS minutes,
      coalesce(sum(st.goals), 0)::integer AS goals, coalesce(sum(st.assists), 0)::integer AS assists, sum(st.xg)::numeric::float8 AS xg
    FROM edition e JOIN stats st ON st.competition_season_id = e.competition_season_id
    GROUP BY st.player_id
  )
  SELECT co.name, coalesce(cs.cup_key, cs.archive_key), e.last_date,
    api.public_id('player', pl.id), pl.name, ph.source_url, pl.position_id::integer,
    st.matches, st.minutes, st.goals, st.assists, st.xg,
    api.public_id('team', club.team_id), club.name, club.image
  FROM edition e
  JOIN core.competition_seasons cs ON cs.id = e.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  CROSS JOIN totals st
  JOIN core.players pl ON pl.id = st.player_id
  LEFT JOIN core.assets ph ON ph.id = pl.photo_asset_id
  LEFT JOIN LATERAL (
    SELECT s2.team_id, t2.name, c2.source_url AS image
    FROM core.player_match_stats s2
    JOIN core.teams t2 ON t2.id = s2.team_id AND t2.is_national IS NOT TRUE
    JOIN core.matches m2 ON m2.season_id = s2.season_id AND m2.id = s2.match_id
    LEFT JOIN core.assets c2 ON c2.id = t2.crest_asset_id
    WHERE s2.player_id = pl.id
    ORDER BY m2.kickoff_at DESC NULLS LAST LIMIT 1
  ) club ON true
  ORDER BY st.minutes DESC, pl.id
$$;

REVOKE ALL ON FUNCTION api.nation_players(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.nation_players(integer) TO vega_read;
