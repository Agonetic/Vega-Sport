-- vega:online
-- api.nation_players (119): each player's club was the team of his latest club match, found by reading every match of
-- his career. A season's matches are played in the year it starts or the next one, so none of the season two before
-- can be more recent than a dated match of his latest: from his latest season with a dated match, two seasons are
-- enough. When no match of his career has a kick-off time, the whole career is read as before
-- (docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, H).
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
  )
  SELECT co.name, coalesce(cs.cup_key, cs.archive_key), e.last_date,
    api.public_id('player', pl.id), pl.name, ph.source_url, pl.position_id::integer,
    count(*)::integer, sum(st.minutes_played)::integer, coalesce(sum(st.goals), 0)::integer,
    coalesce(sum(st.assists), 0)::integer, sum(st.xg)::numeric::float8,
    api.public_id('team', club.team_id), club.name, club.image
  FROM edition e
  JOIN stats st ON st.competition_season_id = e.competition_season_id
  JOIN core.competition_seasons cs ON cs.id = e.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  JOIN core.players pl ON pl.id = st.player_id
  LEFT JOIN core.assets ph ON ph.id = pl.photo_asset_id
  LEFT JOIN LATERAL (
    SELECT k.id FROM core.seasons k WHERE EXISTS (
      SELECT 1 FROM core.player_match_stats s1 JOIN core.teams t1 ON t1.id = s1.team_id AND t1.is_national IS NOT TRUE
      JOIN core.matches m1 ON m1.season_id = s1.season_id AND m1.id = s1.match_id AND m1.kickoff_at IS NOT NULL
      WHERE s1.season_id = k.id AND s1.player_id = pl.id)
    ORDER BY k.id DESC LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT s2.team_id, m2.kickoff_at
    FROM core.player_match_stats s2
    JOIN core.teams t2 ON t2.id = s2.team_id AND t2.is_national IS NOT TRUE
    JOIN core.matches m2 ON m2.season_id = s2.season_id AND m2.id = s2.match_id
    WHERE s2.player_id = pl.id AND s2.season_id = ANY(ARRAY[latest.id, (latest.id - 1)::smallint])
    ORDER BY m2.kickoff_at DESC NULLS LAST LIMIT 1
  ) near ON true
  LEFT JOIN LATERAL (
    SELECT s3.team_id
    FROM core.player_match_stats s3
    JOIN core.teams t3 ON t3.id = s3.team_id AND t3.is_national IS NOT TRUE
    JOIN core.matches m3 ON m3.season_id = s3.season_id AND m3.id = s3.match_id
    WHERE near.kickoff_at IS NULL AND s3.player_id = pl.id
    ORDER BY m3.kickoff_at DESC NULLS LAST LIMIT 1
  ) far ON true
  LEFT JOIN LATERAL (
    SELECT t4.id AS team_id, t4.name, c4.source_url AS image
    FROM core.teams t4 LEFT JOIN core.assets c4 ON c4.id = t4.crest_asset_id
    WHERE t4.id = CASE WHEN near.kickoff_at IS NOT NULL THEN near.team_id ELSE far.team_id END
  ) club ON true
  GROUP BY co.name, cs.cup_key, cs.archive_key, e.last_date, pl.id, pl.name, ph.source_url, pl.position_id,
    club.team_id, club.name, club.image
  ORDER BY sum(st.minutes_played) DESC, pl.id
$$;

REVOKE ALL ON FUNCTION api.nation_players(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.nation_players(integer) TO vega_read;
