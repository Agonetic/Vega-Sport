-- vega:online
-- The home's importance of a match (api.home_importance_v2, 222's text): a club without an Elo takes its league's level again in a cup.
-- The league was looked for among the competitions of kind 'league', and the provider's have none (224): the club weighed as an average
-- one. A row of agg.league_levels is a league already (power.is_non_league_competition). Read at each request: nothing to recalculate.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION api.home_importance_v2(season smallint, match_ids integer[])
RETURNS TABLE(match_id integer, weight double precision, home_win double precision, draw double precision, away_win double precision)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH picked AS MATERIALIZED (
    SELECT m.id, m.season_id, m.competition_season_id, m.round_id, m.home_team_id, m.away_team_id, coalesce(m.is_neutral, false) AS neutral
    FROM core.matches m WHERE m.id = ANY(match_ids) AND m.season_id = season
  ), latest_run AS MATERIALIZED (
    SELECT r.elo_home_advantage::double precision AS home FROM agg.power_runs r
    WHERE r.kind = 'elo' AND r.status = 'published' AND r.elo_home_advantage IS NOT NULL
    ORDER BY r.finished_at DESC NULLS LAST, r.id DESC LIMIT 1
  ), sides AS (
    SELECT p.*, cs.competition_id,
      coalesce(
        pr.multiplier,
        CASE
          WHEN co.name ~* '(u1[5-9]|u2[0-3]|youth|qualif|prelim)' THEN NULL
          WHEN cs.cup_key = 'world-cup-history' OR co.name ~* '^(fifa )?world cup$' THEN 1.30::numeric
          WHEN cs.cup_key IN ('euro', 'afcon', 'copa-america', 'asian-cup', 'gold-cup')
            OR co.name ~* '(uefa euro|european championship|copa am[eé]rica|africa cup of nations|afcon|afc asian cup|concacaf gold cup)' THEN 1.20::numeric
          WHEN cs.cup_key IN ('UEFA_1_champions-league', 'copa-libertadores', 'concacaf-champions', 'caf-champions-league')
            OR co.name ~* '(champions league|copa libertadores|concacaf champions)' THEN 1.15::numeric
          WHEN cs.cup_key = 'club-world-cup' OR co.name ~* 'club world cup' THEN 1.10::numeric
          WHEN cs.cup_key IN ('UEFA_1_europa-league', 'copa-sudamericana')
            OR co.name ~* '(europa league|copa sudamericana)' THEN 1.08::numeric
          WHEN cs.cup_key = 'nations-league'
            OR co.name ~* '(nations league|^fa cup$|coupe de france|copa del rey|dfb[- ]pokal|coppa italia)' THEN 1.05::numeric
          WHEN cs.cup_key = 'UEFA_1_conference-league'
            OR co.name ~* 'conference league' THEN 1.04::numeric
        END,
        1
      )::double precision * coalesce(rd.multiplier, 1)::double precision AS stakes,
      coalesce(th.elo::numeric::double precision, lh.level, lc.level::numeric::double precision) AS home_rating,
      coalesce(ta.elo::numeric::double precision, la.level, lc.level::numeric::double precision) AS away_rating,
      coalesce(rh.elo_home_advantage, ra.elo_home_advantage)::double precision AS run_home,
      CASE WHEN h.is_national AND a.is_national THEN 'nations' ELSE 'clubs' END AS scope
    FROM picked p
    JOIN core.competition_seasons cs ON cs.id = p.competition_season_id
    JOIN core.competitions co ON co.id = cs.competition_id
    LEFT JOIN core.provider_ids ck ON ck.entity_type = 'competition' AND ck.entity_id = cs.competition_id
      AND ck.provider = 'pitchapi' AND ck.is_current
    LEFT JOIN core.home_stakes pr ON pr.kind = 'prestige' AND pr.key = ck.provider_key
    LEFT JOIN core.rounds r ON r.id = p.round_id
    LEFT JOIN core.home_stakes rd ON rd.kind = 'round' AND rd.key = api.home_round_v2(r.stage::text, r.name)
    LEFT JOIN core.teams h ON h.id = p.home_team_id
    LEFT JOIN core.teams a ON a.id = p.away_team_id
    LEFT JOIN agg.team_power th ON th.season_id = p.season_id AND th.team_id = p.home_team_id
    LEFT JOIN agg.team_power ta ON ta.season_id = p.season_id AND ta.team_id = p.away_team_id
    LEFT JOIN agg.power_runs rh ON rh.id = th.run_id
    LEFT JOIN agg.power_runs ra ON ra.id = ta.run_id
    LEFT JOIN agg.league_levels lc ON lc.competition_id = cs.competition_id
    LEFT JOIN LATERAL (
      SELECT max(l.level)::numeric::double precision AS level FROM core.team_seasons ts
      JOIN core.competition_seasons c2 ON c2.id = ts.competition_season_id AND c2.season_id = p.season_id
      JOIN agg.league_levels l ON l.competition_id = c2.competition_id
      WHERE th.team_id IS NULL AND ts.team_id = p.home_team_id) lh ON th.team_id IS NULL
    LEFT JOIN LATERAL (
      SELECT max(l.level)::numeric::double precision AS level FROM core.team_seasons ts
      JOIN core.competition_seasons c2 ON c2.id = ts.competition_season_id AND c2.season_id = p.season_id
      JOIN agg.league_levels l ON l.competition_id = c2.competition_id
      WHERE ta.team_id IS NULL AND ts.team_id = p.away_team_id) la ON ta.team_id IS NULL
  )
  SELECT s.id,
    api.home_weight_v2(
      s.stakes, s.home_rating, s.away_rating, sc.centre, sc.divisor,
      f.home_win::double precision, f.away_win::double precision,
      CASE WHEN s.neutral THEN 0.0::double precision ELSE coalesce(s.run_home, (SELECT home FROM latest_run), 60.0::double precision) END
    ),
    f.home_win::double precision, f.draw::double precision, f.away_win::double precision
  FROM sides s
  JOIN core.home_level_scales sc ON sc.scope = s.scope
  LEFT JOIN agg.match_forecasts f ON f.match_id = s.id AND f.season_id = s.season_id
$$;

REVOKE ALL ON FUNCTION api.home_importance_v2(smallint, integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.home_importance_v2(smallint, integer[]) TO vega_read;
