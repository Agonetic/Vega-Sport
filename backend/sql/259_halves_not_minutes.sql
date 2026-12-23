-- vega:online
-- Readers that took a minute for a half (backend/vega/panna/FAILURE_MODES.md, PN-139). The first half's clock runs on past
-- 45 while the second half's starts again at 45. Same columns, same rights; only the lines about the half change.
SET LOCAL lock_timeout = '3s';

-- 1. Expected points: two shots at 48', one in each half, are two chances (222 before).
CREATE OR REPLACE FUNCTION agg.match_xpts_v3(
  season_key smallint,
  match_key integer,
  team_key integer,
  opp_key integer,
  xg_for double precision,
  xg_against double precision
) RETURNS agg.xpts_result
LANGUAGE plpgsql STABLE PARALLEL SAFE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  p_for double precision[];
  p_against double precision[];
  n_for integer := 0;
  n_against integer := 0;
BEGIN
  IF xg_for IS NULL OR xg_against IS NULL THEN
    RETURN NULL;
  END IF;
  -- Collapse same-team same-minute rebound shots via 1 - prod(1 - p_i). Minute 48 exists in both halves.
  WITH match_shots AS (
    SELECT s.team_id, s.period,
      coalesce(s.minute, -1) AS minute,
      coalesce(s.minute_added, 0) AS minute_added,
      greatest(0::double precision, least(1::double precision, s.xg::double precision)) AS p
    FROM core.shots s
    WHERE s.season_id = season_key
      AND s.match_id = match_key
      AND s.team_id IN (team_key, opp_key)
      AND s.period IS DISTINCT FROM 'penalties'
      AND s.is_own_goal IS NOT TRUE
      AND s.xg IS NOT NULL
  ),
  collapsed AS (
    SELECT team_id,
      1.0 - exp(sum(ln(greatest(1e-9::double precision, 1.0 - p)))) AS p_seq
    FROM match_shots
    GROUP BY team_id, period, minute, minute_added
  )
  SELECT
    coalesce(array_agg(p_seq) FILTER (WHERE team_id = team_key), ARRAY[]::double precision[]),
    coalesce(array_agg(p_seq) FILTER (WHERE team_id = opp_key), ARRAY[]::double precision[]),
    count(*) FILTER (WHERE team_id = team_key),
    count(*) FILTER (WHERE team_id = opp_key)
  INTO p_for, p_against, n_for, n_against
  FROM collapsed;

  -- Use shot-by-shot Poisson-Binomial whenever shot coverage matches both sides (allowing true 0-shot sides).
  IF (n_for > 0 OR n_against > 0)
     AND (n_for > 0 OR xg_for = 0)
     AND (n_against > 0 OR xg_against = 0) THEN
    RETURN agg.xpts_shots(p_for, p_against);
  END IF;
  RETURN agg.xpts_v3(xg_for, xg_against);
END
$$;
REVOKE ALL ON FUNCTION agg.match_xpts_v3(smallint, integer, integer, integer, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agg.match_xpts_v3(smallint, integer, integer, integer, double precision, double precision) TO vega_calc, vega_read;

-- 2. A half-time score is not contradicted by a goal whose half is unknown: that score is what settles it (186 before).
CREATE OR REPLACE FUNCTION core.score_protections(p_match_id integer, p_home smallint, p_away smallint, p_final_home smallint,
                                       p_final_away smallint)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  parent record;
  coverage text;
  chronology record;
BEGIN
  SELECT m.season_id, m.home_team_id, m.away_team_id, m.home_score, m.away_score INTO parent FROM core.matches m WHERE m.id = p_match_id;
  IF (p_final_home IS NOT NULL AND p_home > p_final_home) OR (p_final_away IS NOT NULL AND p_away > p_final_away)
     OR (parent.home_score IS NOT NULL AND p_home > parent.home_score) OR (parent.away_score IS NOT NULL AND p_away > parent.away_score) THEN
    RETURN jsonb_build_object('status', 'conflict', 'reason', 'HALF_TIME_ABOVE_FINAL');
  END IF;
  SELECT c.events::text INTO coverage FROM core.match_coverage c WHERE c.season_id = parent.season_id AND c.match_id = p_match_id;
  IF coverage IS DISTINCT FROM 'ok' THEN
    RETURN jsonb_build_object('status', 'observed', 'reason', 'CHRONOLOGY_ABSENT');
  END IF;
  SELECT count(*) FILTER (WHERE e.team_id = parent.home_team_id AND e.is_own_goal IS FALSE) AS home,
         count(*) FILTER (WHERE e.team_id = parent.away_team_id AND e.is_own_goal IS FALSE) AS away,
         count(*) FILTER (WHERE e.period IS NULL OR e.is_own_goal IS NOT FALSE OR e.team_id IS NULL
                             OR e.team_id NOT IN (parent.home_team_id, parent.away_team_id)) AS unclear
    INTO chronology FROM core.match_events e
   WHERE e.season_id = parent.season_id AND e.match_id = p_match_id AND e.event_type = 'goal'
     AND (e.period = 'first_half' OR (e.period IS NULL AND coalesce(e.minute, 45) <= 60));
  IF chronology.unclear > 0 THEN
    RETURN jsonb_build_object('status', 'observed', 'reason', 'CHRONOLOGY_UNCLEAR');
  END IF;
  IF (chronology.home, chronology.away) IS DISTINCT FROM (p_home::bigint, p_away::bigint) THEN
    RETURN jsonb_build_object('status', 'conflict', 'reason', 'CHRONOLOGY_CONTRADICTS',
                              'chronology', jsonb_build_array(chronology.home, chronology.away));
  END IF;
  RETURN jsonb_build_object('status', NULL, 'chronology', jsonb_build_array(chronology.home, chronology.away));
END $$;

-- 3. The minutes of each half for a substitute who came on before the break (210 before).
CREATE OR REPLACE VIEW api.player_half_coverage AS
WITH pitch_h AS (
  SELECT h.season_id, h.player_id, h.period::text AS period, h.minutes_played, h.goals, h.total_shots,
    CASE WHEN h.xg IS NULL THEN CASE WHEN h.total_shots = 0 THEN 0::numeric END
         WHEN h.xg NOT IN ('NaN', 'Infinity', '-Infinity') THEN core.real_decimal(h.xg) END AS xg,
    h.accurate_passes, h.touches, h.duels_won, h.recoveries, h.touches_opp_box, h.dribbles_succeeded, h.tackles
  FROM core.player_match_half_stats h
  JOIN core.matches m ON m.id = h.match_id AND m.season_id = h.season_id AND m.status = 'finished'
  WHERE h.minutes_played > 0
), opta_h AS (
  SELECT s.season_id, s.player_id, oa.period,
    greatest(1, least(45,
      CASE
        WHEN oa.period_count = 1 THEN s.minutes_played
        -- A starter played the first half whole; a substitute who came on before the break, the second.
        WHEN (oa.period = 'first_half') = (lp.is_starter IS NOT FALSE) THEN s.minutes_played
        ELSE s.minutes_played - 45
      END
    ))::integer AS minutes_played,
    oa.goals, oa.total_shots,
    coalesce(os.xg, CASE WHEN oa.total_shots = 0 THEN 0::numeric END) AS xg,
    oa.accurate_passes, oa.touches, oa.duels_won, oa.recoveries, oa.touches_opp_box, oa.dribbles_succeeded, oa.tackles
  FROM core.player_match_stats s
  JOIN core.matches m ON m.id = s.match_id AND m.season_id = s.season_id AND m.status = 'finished'
  LEFT JOIN core.lineup_players lp ON lp.season_id = s.season_id AND lp.match_id = s.match_id AND lp.player_id = s.player_id
  CROSS JOIN LATERAL (
    SELECT CASE a.period_code WHEN 1 THEN 'first_half' WHEN 2 THEN 'second_half' END AS period,
      (count(*) OVER ())::integer AS period_count,
      (count(*) FILTER (WHERE a.type_code = 16))::integer AS goals,
      (count(*) FILTER (WHERE a.type_code IN (13, 14, 15, 16)))::integer AS total_shots,
      (count(*) FILTER (WHERE a.type_code = 1 AND a.outcome_code = 1))::integer AS accurate_passes,
      count(*)::integer AS touches,
      NULL::integer AS duels_won,
      (count(*) FILTER (WHERE a.type_code = 49))::integer AS recoveries,
      (count(*) FILTER (WHERE a.x >= 83.0 AND a.y BETWEEN 21.1 AND 78.9))::integer AS touches_opp_box,
      (count(*) FILTER (WHERE a.type_code = 3 AND a.outcome_code = 1))::integer AS dribbles_succeeded,
      (count(*) FILTER (WHERE a.type_code = 7))::integer AS tackles
    FROM core.match_actions a
    WHERE a.season_id = s.season_id AND a.match_id = s.match_id AND a.player_id = s.player_id
      AND a.period_code IN (1, 2)
      AND (a.type_code IS NULL OR a.type_code NOT IN (17, 43))
    GROUP BY a.period_code
  ) oa
  LEFT JOIN LATERAL (
    SELECT sum(core.real_decimal(sh.xg)) AS xg
    FROM core.shots sh
    WHERE sh.season_id = s.season_id AND sh.match_id = s.match_id AND sh.player_id = s.player_id
      AND sh.period::text = oa.period AND sh.xg IS NOT NULL AND sh.xg NOT IN ('NaN', 'Infinity', '-Infinity')
  ) os ON true
  WHERE s.minutes_played > 0
    AND NOT EXISTS (
      SELECT 1 FROM core.player_match_half_stats h
      WHERE h.season_id = s.season_id AND h.match_id = s.match_id AND h.player_id = s.player_id
    )
), h AS (
  SELECT * FROM pitch_h
  UNION ALL
  SELECT * FROM opta_h
), c AS (
  SELECT h.*,
    (h.touches IS NOT NULL AND h.goals IS NOT NULL AND h.total_shots IS NOT NULL AND h.xg IS NOT NULL
     AND h.accurate_passes IS NOT NULL AND h.duels_won IS NOT NULL AND h.recoveries IS NOT NULL
     AND h.touches_opp_box IS NOT NULL AND h.dribbles_succeeded IS NOT NULL AND h.tackles IS NOT NULL) AS complete
  FROM h
)
SELECT c.season_id, c.player_id AS player_key, c.period,
  count(*)::integer AS matches,
  sum(c.minutes_played)::integer AS minutes,
  (count(*) FILTER (WHERE NOT c.complete))::integer AS excluded_matches,
  coalesce(sum(c.minutes_played) FILTER (WHERE NOT c.complete), 0)::integer AS excluded_minutes,
  sum(c.goals)::integer AS goals_sum, count(c.goals)::integer AS goals_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.goals IS NOT NULL), 0)::integer AS goals_minutes,
  sum(c.total_shots)::integer AS shots_sum, count(c.total_shots)::integer AS shots_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.total_shots IS NOT NULL), 0)::integer AS shots_minutes,
  sum(c.xg) AS xg_sum, count(c.xg)::integer AS xg_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.xg IS NOT NULL), 0)::integer AS xg_minutes,
  sum(c.touches_opp_box)::integer AS touches_box_sum, count(c.touches_opp_box)::integer AS touches_box_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.touches_opp_box IS NOT NULL), 0)::integer AS touches_box_minutes,
  sum(c.dribbles_succeeded)::integer AS dribbles_sum, count(c.dribbles_succeeded)::integer AS dribbles_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.dribbles_succeeded IS NOT NULL), 0)::integer AS dribbles_minutes,
  sum(c.accurate_passes)::integer AS passes_sum, count(c.accurate_passes)::integer AS passes_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.accurate_passes IS NOT NULL), 0)::integer AS passes_minutes,
  sum(c.touches)::integer AS touches_sum, count(c.touches)::integer AS touches_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.touches IS NOT NULL), 0)::integer AS touches_minutes,
  sum(c.duels_won)::integer AS duels_won_sum, count(c.duels_won)::integer AS duels_won_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.duels_won IS NOT NULL), 0)::integer AS duels_won_minutes,
  sum(c.tackles)::integer AS tackles_sum, count(c.tackles)::integer AS tackles_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.tackles IS NOT NULL), 0)::integer AS tackles_minutes,
  sum(c.recoveries)::integer AS recoveries_sum, count(c.recoveries)::integer AS recoveries_count,
  coalesce(sum(c.minutes_played) FILTER (WHERE c.recoveries IS NOT NULL), 0)::integer AS recoveries_minutes
FROM c
GROUP BY c.season_id, c.player_id, c.period;

-- 4. A first change at 45+7 is a change at 45, not at 52 (218 before).
CREATE OR REPLACE VIEW api.team_change_matches AS
SELECT m.season_id, m.home_team_id AS team_key, m.id AS match_key, m.competition_season_id,
  ev.change_minute,
  ev.scored_then::smallint AS goals_for_then, ev.conceded_then::smallint AS goals_against_then,
  m.home_score AS goals_for, m.away_score AS goals_against,
  ev.scored_total = m.home_score AND ev.conceded_total = m.away_score AS complete
FROM core.matches m
JOIN LATERAL (
  WITH e AS (
    SELECT seq, team_id, event_type, minute, period
    FROM core.match_events
    WHERE season_id = m.season_id AND match_id = m.id
      AND event_type IN ('goal', 'substitution')
      AND (event_type = 'goal' OR team_id = m.home_team_id)
  ), f AS (
    SELECT seq, CASE WHEN period = 'first_half' THEN least(minute, 45::smallint) ELSE minute END AS minute
    FROM e WHERE event_type = 'substitution' ORDER BY seq LIMIT 1
  )
  SELECT f.minute AS change_minute,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.seq < f.seq AND e.team_id = m.home_team_id) AS scored_then,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.seq < f.seq AND e.team_id = m.away_team_id) AS conceded_then,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.team_id = m.home_team_id) AS scored_total,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.team_id = m.away_team_id) AS conceded_total
  FROM f LEFT JOIN e ON true
  GROUP BY f.seq, f.minute
) ev ON true
WHERE m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
UNION ALL
SELECT m.season_id, m.away_team_id AS team_key, m.id AS match_key, m.competition_season_id,
  ev.change_minute,
  ev.scored_then::smallint AS goals_for_then, ev.conceded_then::smallint AS goals_against_then,
  m.away_score AS goals_for, m.home_score AS goals_against,
  ev.scored_total = m.away_score AND ev.conceded_total = m.home_score AS complete
FROM core.matches m
JOIN LATERAL (
  WITH e AS (
    SELECT seq, team_id, event_type, minute, period
    FROM core.match_events
    WHERE season_id = m.season_id AND match_id = m.id
      AND event_type IN ('goal', 'substitution')
      AND (event_type = 'goal' OR team_id = m.away_team_id)
  ), f AS (
    SELECT seq, CASE WHEN period = 'first_half' THEN least(minute, 45::smallint) ELSE minute END AS minute
    FROM e WHERE event_type = 'substitution' ORDER BY seq LIMIT 1
  )
  SELECT f.minute AS change_minute,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.seq < f.seq AND e.team_id = m.away_team_id) AS scored_then,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.seq < f.seq AND e.team_id = m.home_team_id) AS conceded_then,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.team_id = m.away_team_id) AS scored_total,
    count(*) FILTER (WHERE e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties' AND e.team_id = m.home_team_id) AS conceded_total
  FROM f LEFT JOIN e ON true
  GROUP BY f.seq, f.minute
) ev ON true
WHERE m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL;

SELECT ops.track_data_changes();
