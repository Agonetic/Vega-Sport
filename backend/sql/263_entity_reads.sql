-- vega:online
-- The reads of a nation, a match to come, a past squad and a table: the same rows from fewer blocks
-- (docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md).
-- 1. api.nation_squad (new): the players of a nation's latest edition, without their clubs.
-- 2. api.nation_players (254): a player's club is the one of his latest club match. His whole career was read to keep one
--    row: his matches now come from the newest, by the indexes, and a row is read only until one is for a club.
-- 3. api.nation_matches (200): an opponent's id, name and crest are read once, not once per match, and the coverage of a
--    cup's matches alone, not of every match of the base.
-- 4. api.match_preview_bundle (224): the opponent's past matches were probed once per player and match, now once per match.
-- 5. api.club_squad (208): a past season read every appearance of the season, now those of the league's clubs.
-- 6. The absences of a nation (243) called api.nation_players, every career included, for the players' ids alone.
-- 7. api.standings (213): whether an edition serves Agonetic's own table was worked out again for each club of the table.
-- One function is new, the others and the three views keep their columns: the code already running reads them as before.
-- No table is touched. The views come last: their locks are held for the shortest time.
SET LOCAL lock_timeout = '3s';

-- 1. The players of a nation's latest edition ------------------------------------------------------------------------
CREATE FUNCTION api.nation_squad(team_key integer)
RETURNS TABLE(competition_season_id integer, last_date date, player_key integer, matches integer, minutes integer, goals integer,
  assists integer, xg double precision)
LANGUAGE sql STABLE STRICT SECURITY DEFINER ROWS 40 SET search_path = pg_catalog AS $$
  WITH games AS MATERIALIZED (
    SELECT m.id, m.season_id, m.competition_season_id, coalesce(m.match_date, m.kickoff_at::date) AS d
    FROM core.matches m WHERE m.home_team_id = team_key
    UNION ALL
    SELECT m.id, m.season_id, m.competition_season_id, coalesce(m.match_date, m.kickoff_at::date)
    FROM core.matches m WHERE m.away_team_id = team_key AND m.home_team_id <> team_key
  ), edition AS MATERIALIZED (
    -- The newest match someone played names the edition: the older ones are not read. Two editions that end the same day
    -- (a match held twice) had no order: the lower key now.
    SELECT g.competition_season_id, g.d AS last_date
    FROM (SELECT * FROM games ORDER BY d DESC NULLS LAST, competition_season_id) g
    CROSS JOIN LATERAL (
      SELECT 1 FROM core.player_match_stats s
      WHERE s.season_id = g.season_id AND s.match_id = g.id AND s.team_id = team_key AND s.minutes_played > 0 LIMIT 1) played
    ORDER BY g.d DESC NULLS LAST, g.competition_season_id LIMIT 1
  )
  SELECT e.competition_season_id, e.last_date, s.player_id, count(*)::integer, sum(s.minutes_played)::integer,
    coalesce(sum(s.goals), 0)::integer, coalesce(sum(s.assists), 0)::integer, sum(s.xg)::numeric::float8
  FROM edition e
  JOIN games g ON g.competition_season_id = e.competition_season_id
  JOIN core.player_match_stats s ON s.season_id = g.season_id AND s.match_id = g.id AND s.team_id = team_key
  WHERE s.minutes_played > 0
  GROUP BY e.competition_season_id, e.last_date, s.player_id
$$;
REVOKE ALL ON FUNCTION api.nation_squad(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.nation_squad(integer) TO vega_read;

-- 2. Their clubs, each from his newest match ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api.nation_players(team_key integer)
RETURNS TABLE(competition text, edition text, last_date date, player_id text, name text, image_url text, position_id integer,
  matches integer, minutes integer, goals integer, assists integer, xg double precision, club_id text, club_name text, club_image text)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH squad AS MATERIALIZED (SELECT * FROM api.nation_squad(team_key))
  SELECT co.name, coalesce(cs.cup_key, cs.archive_key), st.last_date,
    api.public_id('player', pl.id), pl.name, ph.source_url, pl.position_id::integer,
    st.matches, st.minutes, st.goals, st.assists, st.xg,
    api.public_id('team', club.team_id), club.name, club.image
  FROM squad st
  JOIN core.competition_seasons cs ON cs.id = st.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  JOIN core.players pl ON pl.id = st.player_key
  LEFT JOIN core.assets ph ON ph.id = pl.photo_asset_id
  LEFT JOIN LATERAL (
    -- His matches from the newest, by the indexes alone: his row of a match is read only until one is for a club. At the
    -- same kick-off, or without any, the day then the match decide.
    SELECT c.team_id, c.name, c.image
    FROM (
      SELECT s2.season_id, s2.match_id, m2.kickoff_at, m2.match_date
      FROM core.player_match_stats s2 JOIN core.matches m2 ON m2.season_id = s2.season_id AND m2.id = s2.match_id
      WHERE s2.player_id = pl.id
      ORDER BY m2.kickoff_at DESC NULLS LAST, m2.match_date DESC NULLS LAST, s2.match_id DESC
    ) x CROSS JOIN LATERAL (
      SELECT s3.team_id, t2.name, c2.source_url AS image
      FROM core.player_match_stats s3
      JOIN core.teams t2 ON t2.id = s3.team_id AND t2.is_national IS NOT TRUE
      LEFT JOIN core.assets c2 ON c2.id = t2.crest_asset_id
      WHERE s3.season_id = x.season_id AND s3.match_id = x.match_id AND s3.player_id = pl.id
      OFFSET 0
    ) c
    ORDER BY x.kickoff_at DESC NULLS LAST, x.match_date DESC NULLS LAST, x.match_id DESC LIMIT 1
  ) club ON true
  ORDER BY st.minutes DESC, pl.id
$$;
REVOKE ALL ON FUNCTION api.nation_players(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.nation_players(integer) TO vega_read;

-- 3. The matches of a nation ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api.nation_matches(team_key integer)
RETURNS TABLE(match_id text, match_date date, season text, competition text, edition text, round text, status text,
  collected boolean, home_id text, home_name text, home_image text, away_id text, away_name text, away_image text,
  home_score integer, away_score integer, home_penalties integer, away_penalties integer)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH aliases AS MATERIALIZED (
    SELECT team_key AS id
    UNION ALL
    SELECT t.id FROM core.teams t WHERE t.merged_into = team_key
  ), own AS MATERIALIZED (
    SELECT m.id, m.season_id, m.competition_season_id, m.round_id, m.status, m.home_team_id, m.away_team_id,
      m.home_score, m.away_score, m.home_penalty_score, m.away_penalty_score, coalesce(m.match_date, m.kickoff_at::date) AS d
    FROM aliases al JOIN core.matches m ON m.home_team_id = al.id
    UNION ALL
    SELECT m.id, m.season_id, m.competition_season_id, m.round_id, m.status, m.home_team_id, m.away_team_id,
      m.home_score, m.away_score, m.home_penalty_score, m.away_penalty_score, coalesce(m.match_date, m.kickoff_at::date)
    FROM aliases al JOIN core.matches m ON m.away_team_id = al.id
    WHERE m.home_team_id NOT IN (SELECT id FROM aliases)
  ), copies AS MATERIALIZED (
    SELECT o.*, cs.cup_key, cs.archive_key, coalesce(cs.cup_name, co.name) AS competition_name, r.name AS round_name,
      cs.cup_key IS NULL AND cs.archive_key IS NULL AS native,
      (cs.archive_key IS NULL AND cs.cup_key IS NOT NULL
        AND coalesce('ok' IN (mc.player_stats::text, mc.team_stats::text, mc.events::text, mc.shots::text, mc.lineups::text), false)
      ) AS has_cup_detail,
      coalesce(h.merged_into, h.id) AS h_id,
      coalesce(a.merged_into, a.id) AS a_id,
      least(coalesce(h.merged_into, h.id), coalesce(a.merged_into, a.id)) AS lo,
      greatest(coalesce(h.merged_into, h.id), coalesce(a.merged_into, a.id)) AS hi,
      CASE WHEN coalesce(h.merged_into, h.id) <= coalesce(a.merged_into, a.id) THEN o.home_score ELSE o.away_score END AS score_lo,
      CASE WHEN coalesce(h.merged_into, h.id) <= coalesce(a.merged_into, a.id) THEN o.away_score ELSE o.home_score END AS score_hi,
      CASE WHEN coalesce(h.merged_into, h.id) <= coalesce(a.merged_into, a.id) THEN o.home_penalty_score ELSE o.away_penalty_score END AS pens_lo,
      CASE WHEN coalesce(h.merged_into, h.id) <= coalesce(a.merged_into, a.id) THEN o.away_penalty_score ELSE o.home_penalty_score END AS pens_hi
    FROM own o
    JOIN core.competition_seasons cs ON cs.id = o.competition_season_id
    JOIN core.competitions co ON co.id = cs.competition_id
    JOIN core.teams h ON h.id = o.home_team_id
    JOIN core.teams a ON a.id = o.away_team_id
    LEFT JOIN LATERAL (
      -- Asked of a cup's matches alone, one by one: joined, the coverage of every match of the base was read.
      SELECT v.player_stats, v.team_stats, v.events, v.shots, v.lineups FROM core.match_coverage v
      WHERE cs.archive_key IS NULL AND cs.cup_key IS NOT NULL AND v.season_id = o.season_id AND v.match_id = o.id
      OFFSET 0
    ) mc ON true
    LEFT JOIN core.rounds r ON r.id = o.round_id
  ), absorbed AS MATERIALIZED (
    SELECT c.id, k.id AS by_id FROM copies c JOIN copies k
      ON k.lo = c.lo AND k.hi = c.hi AND k.d = c.d + 1 AND k.competition_season_id <> c.competition_season_id
     AND coalesce(k.score_lo, -1) = coalesce(c.score_lo, -1) AND coalesce(k.score_hi, -1) = coalesce(c.score_hi, -1)
     AND (k.native > c.native
          OR (k.native = c.native AND k.has_cup_detail > c.has_cup_detail)
          OR (k.native = c.native AND k.has_cup_detail = c.has_cup_detail AND k.id < c.id))
    UNION ALL
    SELECT c.id, k.id FROM copies c JOIN copies k
      ON k.lo = c.lo AND k.hi = c.hi AND k.d = c.d - 1 AND k.competition_season_id <> c.competition_season_id
     AND coalesce(k.score_lo, -1) = coalesce(c.score_lo, -1) AND coalesce(k.score_hi, -1) = coalesce(c.score_hi, -1)
     AND (k.native > c.native
          OR (k.native = c.native AND k.has_cup_detail > c.has_cup_detail)
          OR (k.native = c.native AND k.has_cup_detail = c.has_cup_detail AND k.id < c.id))
  ), lent AS (
    SELECT s.lo, s.hi, s.d, max(c.round_name) AS round_name, max(c.pens_lo) AS pens_lo, max(c.pens_hi) AS pens_hi
    FROM absorbed b JOIN copies c ON c.id = b.id JOIN copies s ON s.id = b.by_id
    GROUP BY s.lo, s.hi, s.d
  ), picked AS (
    SELECT c.*, row_number() OVER w AS pick,
      max(c.round_name) OVER (PARTITION BY coalesce(c.d::text, 'm' || c.id), c.lo, c.hi) AS any_round,
      max(c.pens_lo) OVER (PARTITION BY coalesce(c.d::text, 'm' || c.id), c.lo, c.hi) AS any_pens_lo,
      max(c.pens_hi) OVER (PARTITION BY coalesce(c.d::text, 'm' || c.id), c.lo, c.hi) AS any_pens_hi
    FROM copies c
    WHERE c.id NOT IN (SELECT a.id FROM absorbed a)
    WINDOW w AS (
      PARTITION BY coalesce(c.d::text, 'm' || c.id), c.lo, c.hi
      ORDER BY c.native DESC, c.has_cup_detail DESC, (c.home_score IS NOT NULL) DESC, c.id
    )
  ), kept AS MATERIALIZED (
    SELECT p.*, coalesce(p.round_name, p.any_round, x.round_name) AS round_kept,
      coalesce(p.any_pens_lo, x.pens_lo) AS pens_lo_kept, coalesce(p.any_pens_hi, x.pens_hi) AS pens_hi_kept
    FROM picked p LEFT JOIN lent x ON x.lo = p.lo AND x.hi = p.hi AND x.d = p.d
    -- Not « = 1 », from which the planner expects one row and then compares every match with every opponent.
    WHERE p.pick <= 1
  ), sides AS MATERIALIZED (
    -- Each opponent's public id (api.public_id's rule), name and crest once, however many times they met.
    SELECT t.id, coalesce(k.provider_key, 't_v' || lpad(t.id::text, 7, '0')) AS public_id, t.name, c.source_url
    FROM (SELECT p.h_id AS id FROM kept p UNION SELECT p.a_id FROM kept p) u
    JOIN core.teams t ON t.id = u.id
    LEFT JOIN core.provider_ids k ON k.entity_type = 'team' AND k.entity_id = t.id AND k.provider = 'pitchapi' AND k.is_current
    LEFT JOIN core.assets c ON c.id = t.crest_asset_id
  )
  SELECT coalesce(mk.provider_key, 'm_v' || lpad(p.id::text, 7, '0')), p.d, se.label, p.competition_name, coalesce(p.cup_key, p.archive_key),
    p.round_kept, p.status::text, (p.native OR p.has_cup_detail),
    h_kept.public_id, h_kept.name, h_kept.source_url, a_kept.public_id, a_kept.name, a_kept.source_url,
    p.home_score::integer, p.away_score::integer,
    coalesce(p.home_penalty_score, CASE WHEN p.h_id = p.lo THEN p.pens_lo_kept ELSE p.pens_hi_kept END)::integer,
    coalesce(p.away_penalty_score, CASE WHEN p.a_id = p.lo THEN p.pens_lo_kept ELSE p.pens_hi_kept END)::integer
  FROM kept p
  JOIN core.seasons se ON se.id = p.season_id
  JOIN sides h_kept ON h_kept.id = p.h_id
  JOIN sides a_kept ON a_kept.id = p.a_id
  LEFT JOIN core.provider_ids mk ON mk.entity_type = 'match' AND mk.entity_id = p.id AND mk.provider = 'pitchapi' AND mk.is_current
$$;
REVOKE ALL ON FUNCTION api.nation_matches(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.nation_matches(integer) TO vega_read;

-- 4. Match preview ------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api.match_preview_bundle(p_match_key integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_match_public_id text;
  v_season_id smallint;
  v_cs_id integer;
  v_home_id integer;
  v_away_id integer;
  v_home_public_id text;
  v_away_public_id text;
  v_home_name text;
  v_away_name text;
  v_home_is_nat boolean;
  v_away_is_nat boolean;
  v_kickoff timestamptz;
  v_ref_date date;
  v_status text;
  v_revision integer;
  v_comp_kind text;
  v_comp_name text;
  v_cup_key text;
  v_is_flat_table boolean := false;
  v_is_edition_league boolean := false;
  v_vs_seasons smallint[];

  v_forecast jsonb;
  v_xpos jsonb;
  v_congestion jsonb;
  v_att_zones jsonb;
  v_def_spots jsonb;
  v_style_pct jsonb;
  v_style_adv jsonb;
  v_edition_matches jsonb;
  v_players jsonb;

  v_att_count integer := 0;
  v_def_count integer := 0;
  v_tmp jsonb;
BEGIN
  -- 1. Single PK lookup on core.matches
  SELECT
    api.public_id('match', m.id),
    m.season_id,
    m.competition_season_id,
    m.home_team_id,
    m.away_team_id,
    api.public_id('team', m.home_team_id),
    api.public_id('team', m.away_team_id),
    h.name,
    a.name,
    coalesce(h.is_national, false),
    coalesce(a.is_national, false),
    coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC'),
    coalesce(m.match_date, (m.kickoff_at AT TIME ZONE 'UTC')::date),
    m.status::text,
    m.revision,
    co.kind::text,
    co.name,
    cs.cup_key
  INTO
    v_match_public_id, v_season_id, v_cs_id, v_home_id, v_away_id,
    v_home_public_id, v_away_public_id, v_home_name, v_away_name,
    v_home_is_nat, v_away_is_nat, v_kickoff, v_ref_date,
    v_status, v_revision, v_comp_kind, v_comp_name, v_cup_key
  FROM core.matches m
  JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  JOIN core.teams h ON h.id = m.home_team_id
  JOIN core.teams a ON a.id = m.away_team_id
  WHERE m.id = p_match_key;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- In production core.competitions.kind is NULL on all native competitions; detect league editions
  -- via cup_key IS NULL + standings structure (preserving explicit kind='league' for test fixtures).
  v_is_edition_league := (
    v_cup_key IS NULL
    AND (
      v_comp_kind = 'league'
      OR (
        v_comp_kind IS NULL
        AND NOT (v_home_is_nat AND v_away_is_nat)
        AND EXISTS (
          SELECT 1 FROM agg.standings s
          WHERE s.competition_season_id = v_cs_id
        )
      )
    )
  );
  v_is_flat_table := (
    v_is_edition_league
    AND (
      v_comp_kind = 'league'
      OR (
        EXISTS (
          SELECT 1 FROM agg.standings s
          WHERE s.competition_season_id = v_cs_id
            AND s.group_name IS NULL
            AND (s.stage IS NULL OR s.stage = 'regular')
        )
        AND NOT EXISTS (
          SELECT 1 FROM agg.standings s
          WHERE s.competition_season_id = v_cs_id
            AND s.group_name IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM core.standings_official o
          WHERE o.competition_season_id = v_cs_id
            AND o.source = 'sportscore'
            AND (
              ((o.stage IS NULL OR o.stage = 'regular') AND o.group_name IS NOT NULL)
              OR o.stage IN ('playoffs', 'apertura', 'clausura')
            )
        )
      )
    )
  );

  v_vs_seasons := ARRAY[
    v_season_id,
    (v_season_id - 1)::smallint,
    (v_season_id - 2)::smallint,
    (v_season_id - 3)::smallint,
    (v_season_id - 4)::smallint
  ];

  -- 2. Forecast (PK lookups on single season partition)
  SELECT jsonb_build_object(
    'home_goals', coalesce(lf.home_goals, mf.home_goals)::double precision,
    'away_goals', coalesce(lf.away_goals, mf.away_goals)::double precision,
    'home_win', coalesce(lf.home_win, mf.home_win)::double precision,
    'draw', coalesce(lf.draw, mf.draw)::double precision,
    'away_win', coalesce(lf.away_win, mf.away_win)::double precision,
    'source', CASE WHEN lf.match_id IS NOT NULL THEN 'lineup' WHEN mf.match_id IS NOT NULL THEN 'base' END
  )
  INTO v_forecast
  FROM (SELECT 1) AS _
  LEFT JOIN agg.match_lineup_forecasts lf ON lf.match_id = p_match_key AND lf.season_id = v_season_id
  LEFT JOIN agg.match_forecasts mf ON mf.match_id = p_match_key AND mf.season_id = v_season_id
  WHERE lf.match_id IS NOT NULL OR mf.match_id IS NOT NULL;

  -- 3. League table vs xPos (flat ungrouped league editions with >= 4 teams having xPts >= 3 matches)
  IF v_is_flat_table THEN
    WITH league_xpts AS (
      SELECT
        ts.team_id,
        ts.points,
        ts.goals_for,
        ts.goals_against,
        ts.xpts::double precision AS xpts,
        ts.xpts_matches,
        coalesce(ts.has_xg_for, 0)::double precision - coalesce(ts.has_xg_against, 0)::double precision AS xgd,
        st.position AS official_pos
      FROM agg.team_season_stats ts
      LEFT JOIN LATERAL (
        SELECT s.position
        FROM agg.standings s
        WHERE s.competition_season_id = v_cs_id
          AND s.team_id = ts.team_id
          AND s.group_name IS NULL
          AND (s.stage IS NULL OR s.stage = 'regular')
        ORDER BY (s.stage IS NULL) DESC, s.id ASC
        LIMIT 1
      ) st ON true
      WHERE ts.competition_season_id = v_cs_id AND ts.season_id = v_season_id
    ),
    league_ranked AS (
      SELECT
        lx.team_id,
        count(*) OVER ()::integer AS league_size,
        count(*) FILTER (WHERE lx.xpts IS NOT NULL AND lx.xpts_matches >= 3) OVER ()::integer AS xpts_teams,
        coalesce(
          lx.official_pos::integer,
          row_number() OVER (
            ORDER BY lx.points DESC, (lx.goals_for - lx.goals_against) DESC, lx.goals_for DESC, lx.team_id
          )::integer
        ) AS table_pos,
        CASE WHEN lx.xpts IS NOT NULL AND lx.xpts_matches >= 3 THEN
          row_number() OVER (
            ORDER BY (lx.xpts IS NULL OR lx.xpts_matches < 3), lx.xpts DESC NULLS LAST, lx.xgd DESC NULLS LAST, lx.team_id
          )::integer
        END AS xpos,
        lx.xpts,
        lx.xpts_matches
      FROM league_xpts lx
    ),
    xpos_rows AS (
      SELECT
        CASE WHEN lr.team_id = v_home_id THEN 'home' WHEN lr.team_id = v_away_id THEN 'away' END AS side,
        api.public_id('team', lr.team_id) AS team_id,
        lr.table_pos, lr.xpos, lr.xpts, lr.xpts_matches, lr.league_size
      FROM league_ranked lr
      WHERE lr.xpts_teams >= 4 AND lr.xpos IS NOT NULL
    )
    SELECT jsonb_build_object(
      'sides', coalesce((
        SELECT jsonb_object_agg(x.side, jsonb_build_object(
          'table_pos', x.table_pos, 'xpos', x.xpos, 'xpts', x.xpts,
          'xpts_matches', x.xpts_matches, 'league_size', x.league_size
        ))
        FROM xpos_rows x WHERE x.side IS NOT NULL
      ), '{}'::jsonb),
      'by_team', coalesce((
        SELECT jsonb_object_agg(x.team_id, x.xpos) FROM xpos_rows x
      ), '{}'::jsonb)
    )
    INTO v_xpos;
  ELSE
    v_xpos := jsonb_build_object('sides', '{}'::jsonb, 'by_team', '{}'::jsonb);
  END IF;

  -- 4. Multi-competition schedule congestion (+/- 10 days via UNION ALL on home/away season indexes)
  IF v_kickoff IS NOT NULL AND v_ref_date IS NOT NULL THEN
    WITH side_teams(side, team_id) AS (
      VALUES ('home'::text, v_home_id), ('away'::text, v_away_id)
    ),
    nearby AS MATERIALIZED (
      SELECT
        st.side, st.team_id, m2.id, m2.status, m2.competition_season_id,
        m2.home_team_id, m2.away_team_id,
        coalesce(m2.kickoff_at, (m2.match_date + time '12:00') AT TIME ZONE 'UTC') AS ko
      FROM side_teams st
      JOIN core.matches m2
        ON m2.home_team_id = st.team_id
       AND m2.season_id = ANY(ARRAY[(v_season_id - 1)::smallint, v_season_id, (v_season_id + 1)::smallint])
       AND m2.id <> p_match_key
       AND (
         m2.match_date BETWEEN (v_ref_date - 11) AND (v_ref_date + 11)
         OR (m2.match_date IS NULL AND m2.kickoff_at BETWEEN v_kickoff - interval '11 days' AND v_kickoff + interval '11 days')
       )
      UNION ALL
      SELECT
        st.side, st.team_id, m2.id, m2.status, m2.competition_season_id,
        m2.home_team_id, m2.away_team_id,
        coalesce(m2.kickoff_at, (m2.match_date + time '12:00') AT TIME ZONE 'UTC') AS ko
      FROM side_teams st
      JOIN core.matches m2
        ON m2.away_team_id = st.team_id
       AND m2.season_id = ANY(ARRAY[(v_season_id - 1)::smallint, v_season_id, (v_season_id + 1)::smallint])
       AND m2.id <> p_match_key
       AND (
         m2.match_date BETWEEN (v_ref_date - 11) AND (v_ref_date + 11)
         OR (m2.match_date IS NULL AND m2.kickoff_at BETWEEN v_kickoff - interval '11 days' AND v_kickoff + interval '11 days')
       )
    ),
    cong_before AS (
      SELECT DISTINCT ON (n.side)
        n.side, 'before'::text AS relation,
        round(extract(epoch FROM (v_kickoff - n.ko)) / 86400.0)::integer AS days_offset,
        co.name AS competition_name,
        opp.name AS opponent_name,
        CASE WHEN n.home_team_id = n.team_id THEN 'home' ELSE 'away' END AS venue,
        n.ko AS kickoff_at
      FROM nearby n
      JOIN core.competition_seasons cs ON cs.id = n.competition_season_id
      JOIN core.competitions co ON co.id = cs.competition_id
      JOIN core.teams opp ON opp.id = CASE WHEN n.home_team_id = n.team_id THEN n.away_team_id ELSE n.home_team_id END
      WHERE n.status = 'finished'
        AND n.ko < v_kickoff
        AND n.ko >= v_kickoff - interval '10 days'
      ORDER BY n.side, n.ko DESC
    ),
    cong_after AS (
      SELECT DISTINCT ON (n.side)
        n.side, 'after'::text AS relation,
        round(extract(epoch FROM (n.ko - v_kickoff)) / 86400.0)::integer AS days_offset,
        co.name AS competition_name,
        opp.name AS opponent_name,
        CASE WHEN n.home_team_id = n.team_id THEN 'home' ELSE 'away' END AS venue,
        n.ko AS kickoff_at
      FROM nearby n
      JOIN core.competition_seasons cs ON cs.id = n.competition_season_id
      JOIN core.competitions co ON co.id = cs.competition_id
      JOIN core.teams opp ON opp.id = CASE WHEN n.home_team_id = n.team_id THEN n.away_team_id ELSE n.home_team_id END
      WHERE n.status IN ('not_started', 'in_play')
        AND n.ko > v_kickoff
        AND n.ko <= v_kickoff + interval '10 days'
      ORDER BY n.side, n.ko ASC
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'side', c.side,
      'relation', c.relation,
      'days_offset', c.days_offset,
      'competition_name', c.competition_name,
      'opponent_name', c.opponent_name,
      'venue', c.venue,
      'kickoff_at', c.kickoff_at
    ) ORDER BY c.side, c.relation, c.days_offset), '[]'::jsonb)
    INTO v_congestion
    FROM (SELECT * FROM cong_before UNION ALL SELECT * FROM cong_after) c;
  ELSE
    v_congestion := '[]'::jsonb;
  END IF;

  -- 5. Attacking zones: pre-aggregated agg.team_attacking_zones, with single-partition heatmap-only fallback
  SELECT
    count(*)::integer,
    coalesce(jsonb_object_agg(
      CASE WHEN z.team_id = v_home_id THEN 'home' ELSE 'away' END,
      jsonb_build_object(
        'matches', z.matches,
        'left', z.left_actions,
        'centre', z.centre_actions,
        'right', z.right_actions,
        'total', z.total_actions,
        'source', z.source
      )
    ), '{}'::jsonb)
  INTO v_att_count, v_att_zones
  FROM agg.team_attacking_zones z
  WHERE z.competition_season_id = v_cs_id
    AND z.team_id IN (v_home_id, v_away_id);

  IF v_att_count < 2 THEN
    WITH missing_sides AS (
      SELECT s.side, s.team_id
      FROM (VALUES ('home'::text, v_home_id), ('away'::text, v_away_id)) s(side, team_id)
      WHERE NOT (v_att_zones ? s.side)
    ),
    fb_matches AS MATERIALIZED (
      SELECT ms.side, ms.team_id, m.id AS match_id
      FROM missing_sides ms
      JOIN core.matches m
        ON m.home_team_id = ms.team_id AND m.season_id = v_season_id
       AND m.competition_season_id = v_cs_id AND m.status = 'finished'
      UNION ALL
      SELECT ms.side, ms.team_id, m.id AS match_id
      FROM missing_sides ms
      JOIN core.matches m
        ON m.away_team_id = ms.team_id AND m.season_id = v_season_id
       AND m.competition_season_id = v_cs_id AND m.status = 'finished'
    ),
    fb_hm AS (
      SELECT
        fm.side, fm.match_id,
        coalesce(sum(CASE WHEN (u.i - 1) / 16 >= 8 AND (u.i - 1) % 16 >= 11 THEN u.v::double precision
                          WHEN (u.i - 1) / 16 >= 8 AND (u.i - 1) % 16 = 10 THEN u.v::double precision / 3.0 ELSE 0 END), 0) AS left_a,
        coalesce(sum(CASE WHEN (u.i - 1) / 16 BETWEEN 4 AND 7 AND (u.i - 1) % 16 >= 11 THEN u.v::double precision
                          WHEN (u.i - 1) / 16 BETWEEN 4 AND 7 AND (u.i - 1) % 16 = 10 THEN u.v::double precision / 3.0 ELSE 0 END), 0) AS centre_a,
        coalesce(sum(CASE WHEN (u.i - 1) / 16 <= 3 AND (u.i - 1) % 16 >= 11 THEN u.v::double precision
                          WHEN (u.i - 1) / 16 <= 3 AND (u.i - 1) % 16 = 10 THEN u.v::double precision / 3.0 ELSE 0 END), 0) AS right_a
      FROM fb_matches fm
      JOIN core.team_heatmaps h
        ON h.season_id = v_season_id AND h.match_id = fm.match_id AND h.team_id = fm.team_id
       AND h.actions > 0 AND h.cells IS NOT NULL
      CROSS JOIN LATERAL unnest(h.cells) WITH ORDINALITY u(v, i)
      GROUP BY fm.side, fm.match_id
    ),
    fb_agg AS (
      SELECT
        side,
        count(*)::integer AS matches,
        sum(left_a) AS left_actions,
        sum(centre_a) AS centre_actions,
        sum(right_a) AS right_actions,
        sum(left_a + centre_a + right_a) AS total_actions
      FROM fb_hm
      GROUP BY side
      HAVING sum(left_a + centre_a + right_a) > 0
    )
    SELECT jsonb_object_agg(
      side,
      jsonb_build_object(
        'matches', matches,
        'left', left_actions,
        'centre', centre_actions,
        'right', right_actions,
        'total', total_actions,
        'source', 'heatmaps'
      )
    )
    INTO v_tmp
    FROM fb_agg;

    IF v_tmp IS NOT NULL THEN
      v_att_zones := v_att_zones || v_tmp;
    END IF;
  END IF;

  -- 6. Defensive concessions by opposing tactical slot (9 slots): pre-aggregated fast path + single-partition fallback
  SELECT
    count(DISTINCT d.team_id)::integer,
    coalesce(jsonb_agg(jsonb_build_object(
      'side', CASE WHEN d.team_id = v_home_id THEN 'home' ELSE 'away' END,
      'slot', d.slot,
      'matches', d.matches,
      'goals', d.goals,
      'assists', d.assists,
      'gi', d.gi,
      'xg', d.xg,
      'xa', d.xa,
      'xg_matches', d.xg_matches,
      'xt', d.xt,
      'xt_matches', d.xt_matches
    ) ORDER BY CASE WHEN d.team_id = v_home_id THEN 'home' ELSE 'away' END, d.slot), '[]'::jsonb)
  INTO v_def_count, v_def_spots
  FROM agg.team_conceded_by_position d
  WHERE d.competition_season_id = v_cs_id
    AND d.team_id IN (v_home_id, v_away_id);

  IF v_def_count < 2 THEN
    WITH pre_teams AS (
      SELECT DISTINCT d.team_id
      FROM agg.team_conceded_by_position d
      WHERE d.competition_season_id = v_cs_id AND d.team_id IN (v_home_id, v_away_id)
    ),
    missing_sides AS (
      SELECT s.side, s.team_id
      FROM (VALUES ('home'::text, v_home_id), ('away'::text, v_away_id)) s(side, team_id)
      WHERE NOT EXISTS (SELECT 1 FROM pre_teams pt WHERE pt.team_id = s.team_id)
    ),
    fb_matches AS MATERIALIZED (
      SELECT ms.side, ms.team_id, m.id AS match_id, m.source::text AS match_source, m.away_team_id AS opp_team_id
      FROM missing_sides ms
      JOIN core.matches m
        ON m.home_team_id = ms.team_id AND m.season_id = v_season_id
       AND m.competition_season_id = v_cs_id AND m.status = 'finished'
      UNION ALL
      SELECT ms.side, ms.team_id, m.id AS match_id, m.source::text AS match_source, m.home_team_id AS opp_team_id
      FROM missing_sides ms
      JOIN core.matches m
        ON m.away_team_id = ms.team_id AND m.season_id = v_season_id
       AND m.competition_season_id = v_cs_id AND m.status = 'finished'
    ),
    opp_top AS MATERIALIZED (
      SELECT fm.match_id, fm.opp_team_id, max(lp.position_id)::smallint AS top_pos
      FROM fb_matches fm
      JOIN core.lineup_players lp
        ON lp.season_id = v_season_id AND lp.match_id = fm.match_id
       AND lp.team_id = fm.opp_team_id AND lp.position_id > 11
      GROUP BY fm.match_id, fm.opp_team_id
    ),
    fb_players AS MATERIALIZED (
      SELECT
        fm.side, fm.team_id, fm.match_id,
        core.tactical_slot(
          coalesce(
            CASE WHEN fm.match_source = 'opta' THEN core.opta_position_id(od.position, od.position_side, od.sub_position, l.formation) END,
            nullif(lp.position_id, 0::smallint),
            nullif(ps.position_id, 0::smallint)
          ),
          l.formation,
          ot.top_pos
        ) AS slot,
        coalesce(ps.goals, 0)::integer AS goals,
        coalesce(ps.assists, 0)::integer AS assists,
        (ps.xg IS NOT NULL) AS has_xg,
        coalesce(ps.xg, 0)::double precision AS xg,
        coalesce(ps.xa, 0)::double precision AS xa,
        (pa.xt_total IS NOT NULL) AS has_xt,
        pa.xt_total::double precision AS xt_total
      FROM fb_matches fm
      JOIN core.player_match_stats ps
        ON ps.season_id = v_season_id AND ps.match_id = fm.match_id
       AND ps.team_id = fm.opp_team_id AND ps.minutes_played > 0
      LEFT JOIN core.lineups l
        ON l.season_id = v_season_id AND l.match_id = fm.match_id AND l.team_id = fm.opp_team_id
      LEFT JOIN core.lineup_players lp
        ON lp.season_id = v_season_id AND lp.match_id = fm.match_id AND lp.player_id = ps.player_id
      LEFT JOIN core.opta_lineup_details od
        ON od.season_id = v_season_id AND od.match_id = fm.match_id AND od.player_id = ps.player_id
      LEFT JOIN opp_top ot
        ON ot.match_id = fm.match_id AND ot.opp_team_id = fm.opp_team_id
      LEFT JOIN core.player_match_advanced pa
        ON pa.season_id = v_season_id AND pa.match_id = fm.match_id AND pa.player_id = ps.player_id
    ),
    -- Count ONLY matches where opposing players decoded to usable tactical slots (never fabricate 0.00 locks)
    fb_counts AS MATERIALIZED (
      SELECT
        p.side, p.team_id,
        count(DISTINCT p.match_id)::integer AS matches,
        count(DISTINCT p.match_id) FILTER (WHERE p.has_xg)::integer AS xg_matches,
        count(DISTINCT p.match_id) FILTER (WHERE p.has_xt)::integer AS xt_matches
      FROM fb_players p
      WHERE p.slot IS NOT NULL
      GROUP BY p.side, p.team_id
    ),
    fb_rows AS (
      SELECT
        tc.side, s.slot, tc.matches,
        coalesce(sum(p.goals), 0)::integer AS goals,
        coalesce(sum(p.assists), 0)::integer AS assists,
        coalesce(sum(p.goals + p.assists), 0)::integer AS gi,
        coalesce(sum(p.xg) FILTER (WHERE p.has_xg), 0)::double precision AS xg,
        coalesce(sum(p.xa) FILTER (WHERE p.has_xg), 0)::double precision AS xa,
        tc.xg_matches,
        CASE WHEN tc.xt_matches > 0 THEN coalesce(sum(p.xt_total) FILTER (WHERE p.has_xt), 0)::double precision END AS xt,
        tc.xt_matches
      FROM fb_counts tc
      CROSS JOIN (VALUES ('LW'), ('CF'), ('RW'), ('CAM'), ('CDM'), ('CM'), ('LB'), ('CB'), ('RB')) AS s(slot)
      LEFT JOIN fb_players p ON p.team_id = tc.team_id AND p.slot = s.slot
      WHERE tc.matches > 0
      GROUP BY tc.side, tc.team_id, s.slot, tc.matches, tc.xg_matches, tc.xt_matches
    )
    SELECT jsonb_agg(jsonb_build_object(
      'side', r.side, 'slot', r.slot, 'matches', r.matches,
      'goals', r.goals, 'assists', r.assists, 'gi', r.gi,
      'xg', r.xg, 'xa', r.xa, 'xg_matches', r.xg_matches,
      'xt', r.xt, 'xt_matches', r.xt_matches
    ) ORDER BY r.side, r.slot)
    INTO v_tmp
    FROM fb_rows r;

    IF v_tmp IS NOT NULL THEN
      v_def_spots := v_def_spots || v_tmp;
    END IF;
  END IF;

  -- 7. Style percentiles & advanced team season averages for the edition
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'team_key', tp.team_id,
    'metric_key', tp.metric_key,
    'value', tp.value::double precision,
    'percentile', tp.percentile::integer,
    'covered_matches', tp.covered_matches::integer
  ) ORDER BY tp.team_id, tp.metric_key), '[]'::jsonb)
  INTO v_style_pct
  FROM agg.cohorts c
  JOIN agg.team_percentiles tp ON tp.cohort_id = c.id
  WHERE c.key = 'team:' || v_season_id::text || ':cs:' || v_cs_id::text
    AND tp.metric_key IN (
      'ppda_approx', 'duels_pct', 'aerials_pct', 'field_tilt_pct', 'pass_accuracy_pct',
      'possession_pct', 'directness_pct', 'crosses_pm', 'def_actions_adj', 'fouls_pm',
      'yellow_pm', 'xg_per_shot', 'box_shots_pct', 'set_share_pct', 'xg_pm', 'xga_pm'
    );

  SELECT coalesce(jsonb_agg(to_jsonb(sa) ORDER BY sa.team_id), '[]'::jsonb)
  INTO v_style_adv
  FROM (
    SELECT
      ts.team_id,
      ts.matches,
      CASE WHEN ts.for_adv_counterpress_regains_5s_n > 0 THEN ts.for_adv_counterpress_regains_5s_sum::double precision / ts.for_adv_counterpress_regains_5s_n END AS counterpress_5s,
      ts.for_adv_counterpress_regains_5s_n AS counterpress_n,
      CASE WHEN ts.for_adv_avg_defensive_action_x_w > 0 THEN ts.for_adv_avg_defensive_action_x_wsum::double precision / ts.for_adv_avg_defensive_action_x_w END AS def_line_x,
      ts.for_adv_avg_defensive_action_x_n AS def_line_n,
      CASE WHEN ts.for_adv_passes_per_sequence_n > 0 THEN ts.for_adv_passes_per_sequence_sum::double precision / ts.for_adv_passes_per_sequence_n END AS passes_per_seq,
      ts.for_adv_passes_per_sequence_n AS passes_per_seq_n,
      CASE WHEN ts.for_adv_direct_speed_n > 0 THEN ts.for_adv_direct_speed_sum::double precision / ts.for_adv_direct_speed_n END AS direct_speed,
      ts.for_adv_direct_speed_n AS direct_speed_n,
      CASE WHEN ts.for_adv_ppda_n > 0 THEN ts.for_adv_ppda_sum::double precision / ts.for_adv_ppda_n END AS adv_ppda,
      ts.for_adv_ppda_n AS adv_ppda_n
    FROM agg.team_season_stats ts
    WHERE ts.competition_season_id = v_cs_id AND ts.season_id = v_season_id
  ) sa;

  -- 8. Edition finished matches (league editions only, single-partition team_match_stats PK lookups)
  IF v_is_edition_league THEN
    SELECT coalesce(jsonb_agg(to_jsonb(em)), '[]'::jsonb)
    INTO v_edition_matches
    FROM (
      SELECT
        m.home_team_id,
        m.away_team_id,
        m.home_score,
        m.away_score,
        m.home_score_ht,
        m.away_score_ht,
        sh.xg::double precision AS home_xg,
        sa.xg::double precision AS away_xg
      FROM core.matches m
      LEFT JOIN core.team_match_stats sh
        ON sh.season_id = v_season_id AND sh.match_id = m.id AND sh.team_id = m.home_team_id AND sh.period = 'all'
      LEFT JOIN core.team_match_stats sa
        ON sa.season_id = v_season_id AND sa.match_id = m.id AND sa.team_id = m.away_team_id AND sa.period = 'all'
      WHERE m.season_id = v_season_id
        AND m.competition_season_id = v_cs_id
        AND m.status = 'finished'
        AND m.home_score IS NOT NULL
        AND m.away_score IS NOT NULL
      ORDER BY m.id
    ) em;
  ELSE
    v_edition_matches := '[]'::jsonb;
  END IF;

  -- 9. Key-player insights: probable shares, recent 5-match starts, set-based club departure,
  --    and flipped-join historical performance vs opposing club (5-season partition pruning).
  WITH side_teams(side, team_id, is_nat) AS (
    VALUES ('home'::text, v_home_id, v_home_is_nat), ('away'::text, v_away_id, v_away_is_nat)
  ),
  probable_rows AS (
    SELECT
      p.team_id,
      p.player_id,
      p.role,
      p.share::double precision AS share,
      CASE WHEN p.replaces_player_id IS NOT NULL THEN api.public_id('player', p.replaces_player_id) END AS replaces_id
    FROM agg.match_probable_lineup_players p
    WHERE p.match_id = p_match_key
  ),
  team_season_finished AS (
    SELECT
      st.team_id, m.id AS match_id,
      coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') AS ko
    FROM side_teams st
    JOIN core.matches m
      ON m.home_team_id = st.team_id AND m.season_id = v_season_id AND m.status = 'finished'
    WHERE v_kickoff IS NULL OR coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') < v_kickoff
    UNION ALL
    SELECT
      st.team_id, m.id AS match_id,
      coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') AS ko
    FROM side_teams st
    JOIN core.matches m
      ON m.away_team_id = st.team_id AND m.season_id = v_season_id AND m.status = 'finished'
    WHERE v_kickoff IS NULL OR coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') < v_kickoff
  ),
  recent_team_matches AS MATERIALIZED (
    SELECT team_id, match_id
    FROM (
      SELECT
        team_id, match_id,
        row_number() OVER (PARTITION BY team_id ORDER BY ko DESC, match_id DESC) AS rn
      FROM team_season_finished
    ) ranked
    WHERE rn <= 5
  ),
  recent_counts AS MATERIALIZED (
    SELECT team_id, count(*)::integer AS recent_matches
    FROM recent_team_matches
    GROUP BY team_id
  ),
  recent_starts AS MATERIALIZED (
    SELECT
      rm.team_id,
      lp.player_id,
      count(*) FILTER (WHERE lp.is_starter IS TRUE)::integer AS recent_starts
    FROM recent_team_matches rm
    JOIN core.lineup_players lp
      ON lp.season_id = v_season_id AND lp.match_id = rm.match_id AND lp.team_id = rm.team_id
    GROUP BY rm.team_id, lp.player_id
  ),
  squad_candidates AS MATERIALIZED (
    SELECT
      pss.player_id,
      pss.team_id,
      CASE WHEN pss.team_id = v_home_id THEN 'home' ELSE 'away' END AS side,
      pss.appearances,
      pss.starts,
      pss.minutes,
      pss.goals_sum,
      pss.assists_sum,
      pss.xg_sum::double precision AS xg_sum,
      pss.xg_min,
      pss.xa_sum::double precision AS xa_sum,
      pss.xa_min
    FROM agg.player_season_stats pss
    WHERE pss.competition_season_id = v_cs_id
      AND pss.season_id = v_season_id
      AND pss.team_id IN (v_home_id, v_away_id)
      AND pss.minutes > 0
  ),
  squad_team_matches AS MATERIALIZED (
    SELECT ts.team_id, ts.matches AS team_matches
    FROM agg.team_season_stats ts
    WHERE ts.competition_season_id = v_cs_id
      AND ts.season_id = v_season_id
      AND ts.team_id IN (v_home_id, v_away_id)
  ),
  -- Non-national club candidates only (international fixtures never flag club players as departed)
  club_candidates AS MATERIALIZED (
    SELECT sc.player_id, sc.team_id
    FROM squad_candidates sc
    WHERE (sc.side = 'home' AND NOT v_home_is_nat)
       OR (sc.side = 'away' AND NOT v_away_is_nat)
  ),
  club_cand_ids AS MATERIALIZED (
    SELECT DISTINCT player_id FROM club_candidates
  ),
  -- Single set-based scan on active season partition of core.lineup_players (replaces ~120 correlated subqueries)
  club_lineups AS MATERIALIZED (
    SELECT
      lp.player_id,
      lp.team_id,
      t.is_national,
      m.match_date,
      coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') AS ko,
      m.id AS match_id
    FROM club_cand_ids ci
    JOIN core.lineup_players lp
      ON lp.season_id = v_season_id AND lp.player_id = ci.player_id
    JOIN core.matches m
      ON m.id = lp.match_id AND m.season_id = v_season_id
    JOIN core.teams t ON t.id = lp.team_id
    WHERE v_kickoff IS NULL
       OR coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') < v_kickoff
  ),
  latest_non_nat_club AS MATERIALIZED (
    SELECT DISTINCT ON (player_id)
      player_id,
      team_id AS latest_club_id
    FROM club_lineups
    WHERE is_national IS NOT TRUE
    ORDER BY player_id, ko DESC, match_id DESC
  ),
  last_team_day AS MATERIALIZED (
    SELECT player_id, team_id, max(match_date) AS last_club_day
    FROM club_lineups
    GROUP BY player_id, team_id
  ),
  tm_club_squads AS MATERIALIZED (
    SELECT i.entity_id AS team_id, q.player_key, q.read_on
    FROM side_teams st
    JOIN core.provider_ids i
      ON i.entity_type = 'team' AND i.provider = 'transfermarkt' AND i.is_current AND i.entity_id = st.team_id
    JOIN LATERAL (
      SELECT max(s.season_year) AS year
      FROM core.provider_squads s
      WHERE s.provider = 'transfermarkt' AND s.club_key = i.provider_key AND s.absent_since IS NULL
    ) last_yr ON last_yr.year IS NOT NULL
    JOIN core.provider_squads q
      ON q.provider = 'transfermarkt' AND q.club_key = i.provider_key
     AND q.season_year = last_yr.year AND q.absent_since IS NULL
    WHERE NOT st.is_nat
      AND NOT EXISTS (
        SELECT 1 FROM ops.provider_links k
        WHERE k.entity_type = 'team' AND k.provider = 'transfermarkt'
          AND k.provider_key = i.provider_key AND k.quarantined_at IS NOT NULL
      )
  ),
  tm_club_read AS MATERIALIZED (
    SELECT team_id, max(read_on) AS read_on
    FROM tm_club_squads
    GROUP BY team_id
  ),
  tm_cand_ids AS MATERIALIZED (
    SELECT pi.entity_id AS player_id, pi.provider_key
    FROM club_cand_ids ci
    JOIN core.provider_ids pi
      ON pi.entity_type = 'player' AND pi.provider = 'transfermarkt'
     AND pi.is_current AND pi.entity_id = ci.player_id
    WHERE NOT EXISTS (
      SELECT 1 FROM ops.provider_links k
      WHERE k.entity_type = 'player' AND k.provider = 'transfermarkt'
        AND k.provider_key = pi.provider_key AND k.quarantined_at IS NOT NULL
    )
  ),
  player_departed AS MATERIALIZED (
    SELECT
      cc.player_id,
      cc.team_id,
      (
        (lnc.latest_club_id IS NOT NULL AND lnc.latest_club_id <> cc.team_id)
        OR (
          tcr.read_on IS NOT NULL
          AND (ltd.last_club_day IS NULL OR tcr.read_on >= ltd.last_club_day)
          AND EXISTS (SELECT 1 FROM tm_cand_ids tci WHERE tci.player_id = cc.player_id)
          AND NOT EXISTS (
            SELECT 1
            FROM tm_cand_ids tci
            JOIN tm_club_squads tcs ON tcs.team_id = cc.team_id AND tcs.player_key = tci.provider_key
            WHERE tci.player_id = cc.player_id
          )
        )
      ) AS departed
    FROM club_candidates cc
    LEFT JOIN latest_non_nat_club lnc ON lnc.player_id = cc.player_id
    LEFT JOIN last_team_day ltd ON ltd.player_id = cc.player_id AND ltd.team_id = cc.team_id
    LEFT JOIN tm_club_read tcr ON tcr.team_id = cc.team_id
  ),
  -- Flipped-join historical vs opponent: gather opponent matches over 5 seasons first (~300 rows),
  -- then probe core.player_match_stats with explicit season_id = ANY(v_vs_seasons) partition pruning.
  opp_targets(side, opp_team_id) AS (
    VALUES ('home'::text, v_away_id), ('away'::text, v_home_id)
  ),
  opp_matches AS MATERIALIZED (
    SELECT DISTINCT side, opp_team_id, season_id, match_id
    FROM (
      SELECT ot.side, ot.opp_team_id, m.season_id, m.id AS match_id
      FROM opp_targets ot
      JOIN core.matches m
        ON m.home_team_id = ot.opp_team_id
       AND m.season_id = ANY(v_vs_seasons)
       AND m.status = 'finished'
       AND m.id <> p_match_key
      WHERE v_kickoff IS NULL OR coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') < v_kickoff
      UNION ALL
      SELECT ot.side, ot.opp_team_id, m.season_id, m.id AS match_id
      FROM opp_targets ot
      JOIN core.matches m
        ON m.away_team_id = ot.opp_team_id
       AND m.season_id = ANY(v_vs_seasons)
       AND m.status = 'finished'
       AND m.id <> p_match_key
      WHERE v_kickoff IS NULL OR coalesce(m.kickoff_at, (m.match_date + time '12:00') AT TIME ZONE 'UTC') < v_kickoff
    ) u
  ),
  side_players AS MATERIALIZED (
    SELECT side, array_agg(player_id) AS ids FROM squad_candidates GROUP BY side
  ),
  vs_opp AS MATERIALIZED (
    SELECT
      s.player_id,
      om.side,
      count(DISTINCT s.match_id)::integer AS matches,
      sum(s.minutes_played)::integer AS minutes,
      coalesce(sum(s.goals), 0)::integer AS goals,
      coalesce(sum(s.assists), 0)::integer AS assists,
      sum(s.xg) FILTER (WHERE s.xg IS NOT NULL AND s.xa IS NOT NULL)::double precision AS xg,
      sum(s.xa) FILTER (WHERE s.xg IS NOT NULL AND s.xa IS NOT NULL)::double precision AS xa,
      sum(s.minutes_played) FILTER (WHERE s.xg IS NOT NULL AND s.xa IS NOT NULL)::integer AS xgi_minutes
    FROM opp_matches om
    JOIN side_players sp ON sp.side = om.side
    CROSS JOIN LATERAL (
      -- One descent per match for the players of the side, instead of one per player and match.
      SELECT x.player_id, x.match_id, x.minutes_played, x.goals, x.assists, x.xg, x.xa
      FROM core.player_match_stats x
      WHERE x.season_id = ANY(v_vs_seasons)
        AND x.season_id = om.season_id
        AND x.match_id = om.match_id
        AND x.player_id = ANY(sp.ids)
        AND x.team_id <> om.opp_team_id
        AND x.minutes_played > 0
      OFFSET 0
    ) s
    GROUP BY s.player_id, om.side
  ),
  player_bundle AS (
    SELECT
      api.public_id('player', sc.player_id) AS player_id,
      sc.side,
      sc.appearances,
      sc.starts,
      sc.minutes,
      coalesce(stm.team_matches, 0) AS team_matches,
      sc.goals_sum AS goals,
      sc.assists_sum AS assists,
      sc.xg_sum AS xg,
      sc.xg_min,
      sc.xa_sum AS xa,
      sc.xa_min,
      pr.role AS probable_role,
      pr.share AS probable_share,
      pr.replaces_id,
      coalesce(pd.departed, false) AS departed,
      coalesce(rs.recent_starts, 0) AS recent_starts,
      coalesce(rc.recent_matches, 0) AS recent_matches,
      vo.matches AS vs_matches,
      vo.minutes AS vs_minutes,
      vo.goals AS vs_goals,
      vo.assists AS vs_assists,
      vo.xg AS vs_xg,
      vo.xa AS vs_xa,
      vo.xgi_minutes AS vs_xgi_minutes
    FROM squad_candidates sc
    LEFT JOIN squad_team_matches stm ON stm.team_id = sc.team_id
    LEFT JOIN probable_rows pr ON pr.team_id = sc.team_id AND pr.player_id = sc.player_id
    LEFT JOIN player_departed pd ON pd.team_id = sc.team_id AND pd.player_id = sc.player_id
    LEFT JOIN recent_starts rs ON rs.team_id = sc.team_id AND rs.player_id = sc.player_id
    LEFT JOIN recent_counts rc ON rc.team_id = sc.team_id
    LEFT JOIN vs_opp vo ON vo.player_id = sc.player_id AND vo.side = sc.side
  )
  SELECT coalesce(jsonb_agg(to_jsonb(pb) ORDER BY pb.side, pb.player_id), '[]'::jsonb)
  INTO v_players
  FROM player_bundle pb;

  RETURN jsonb_build_object(
    'match', jsonb_build_object(
      'match_id', v_match_public_id,
      'match_key', p_match_key,
      'season_id', v_season_id,
      'competition_season_id', v_cs_id,
      'comp_kind', coalesce(v_comp_kind, CASE WHEN v_is_flat_table THEN 'league' END),
      'comp_name', v_comp_name,
      'home_team_id', v_home_public_id,
      'away_team_id', v_away_public_id,
      'home_team_key', v_home_id,
      'away_team_key', v_away_id,
      'home_name', v_home_name,
      'away_name', v_away_name,
      'kickoff_at', v_kickoff,
      'status', v_status,
      'revision', v_revision
    ),
    'forecast', v_forecast,
    'xpos', v_xpos,
    'congestion', v_congestion,
    'attacking_zones', v_att_zones,
    'defensive_weak_spots', v_def_spots,
    'style_percentiles', v_style_pct,
    'style_advanced', v_style_adv,
    'edition_matches', v_edition_matches,
    'players', v_players
  );
END;
$$;
REVOKE ALL ON FUNCTION api.match_preview_bundle(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.match_preview_bundle(integer) TO vega_read;

-- 5. The squad of a past season ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api.club_squad(season_key smallint, club_key integer)
RETURNS TABLE(squad_value_eur bigint, top18_value_eur bigint, average_age float8, squad_size integer, read_on date,
  league_rank integer, league_clubs integer, league_valued integer)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH current_season AS MATERIALIZED (
    SELECT coalesce(max(cs.season_id), season_key) AS max_season
    FROM core.competition_seasons cs
    WHERE cs.archive_key IS NULL AND cs.cup_key IS NULL
  ), league AS MATERIALIZED (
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
    SELECT season_key >= (SELECT max_season FROM current_season) AS current_flag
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

-- 6. The absences (243): a nation's players without their clubs ----------------------------------------------------------
CREATE OR REPLACE VIEW api.team_absence_players AS
WITH settings AS (SELECT 45 AS fresh_days),
clubs AS (
  SELECT i.entity_id AS team_key, i.provider_key AS club_key,
    (SELECT max(q.season_year) FROM core.provider_squads q
     WHERE q.provider = 'transfermarkt' AND q.club_key = i.provider_key AND q.absent_since IS NULL) AS season_year
  FROM core.provider_ids i
  WHERE i.entity_type = 'team' AND i.provider = 'transfermarkt' AND i.is_current
    AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type = 'team' AND l.provider = 'transfermarkt'
                    AND l.provider_key = i.provider_key AND l.quarantined_at IS NOT NULL)
),
members AS (
  SELECT c.team_key, false AS is_national, q.player_key AS provider_key, m.player_key
  FROM clubs c
  JOIN core.provider_squads q ON q.provider = 'transfermarkt' AND q.club_key = c.club_key AND q.season_year = c.season_year
    AND q.absent_since IS NULL
  LEFT JOIN LATERAL (
    SELECT i.entity_id AS player_key FROM core.provider_ids i
    WHERE i.entity_type = 'player' AND i.provider = 'transfermarkt' AND i.provider_key = q.player_key AND i.is_current
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type = 'player' AND l.provider = 'transfermarkt'
                      AND l.provider_key = q.player_key AND l.quarantined_at IS NOT NULL)
  ) m ON true
  UNION ALL
  SELECT t.id, true, k.provider_key, CASE WHEN k.provider_key IS NOT NULL THEN n.player_key END
  FROM core.teams t
  CROSS JOIN LATERAL (SELECT DISTINCT api.internal_id('player', api.public_id('player', np.player_key)) AS player_key
                      FROM api.nation_squad(t.id) np) n
  LEFT JOIN LATERAL (
    SELECT i.provider_key FROM core.provider_ids i
    WHERE i.entity_type = 'player' AND i.provider = 'transfermarkt' AND i.entity_id = n.player_key AND i.is_current
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type = 'player' AND l.provider = 'transfermarkt'
                      AND l.provider_key = i.provider_key AND l.quarantined_at IS NOT NULL)
    LIMIT 1
  ) k ON true
  WHERE t.is_national IS TRUE
    AND NOT EXISTS (SELECT 1 FROM core.provider_ids i WHERE i.entity_type = 'team' AND i.provider = 'transfermarkt'
                    AND i.entity_id = t.id AND i.is_current)
)
SELECT q.team_key, q.is_national, q.provider_key, q.player_key, api.public_id('player', q.player_key) AS player_id, p.name,
  ph.source_url AS image_url, w.role, ri.read_at AS injuries_read_at, rs.read_at AS suspensions_read_at,
  (ri.read_at >= current_date - st.fresh_days AND rs.read_at >= current_date - st.fresh_days) IS TRUE AS is_read,
  CASE WHEN (ri.read_at >= current_date - st.fresh_days AND rs.read_at >= current_date - st.fresh_days) IS TRUE
       THEN least(ri.read_at, rs.read_at)::date END AS read_on
FROM members q
CROSS JOIN settings st
LEFT JOIN core.players p ON p.id = q.player_key
LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
LEFT JOIN LATERAL (
  SELECT w.position AS role
  FROM agg.player_level w
  WHERE w.player_id = q.player_key
  ORDER BY w.season_id DESC
  LIMIT 1
) w ON true
LEFT JOIN ops.transfermarkt_reads ri ON q.player_key IS NOT NULL AND ri.kind = 'injuries' AND ri.provider_key = q.provider_key
  AND ri.read_at IS NOT NULL
LEFT JOIN ops.transfermarkt_reads rs ON q.player_key IS NOT NULL AND rs.kind = 'suspensions' AND rs.provider_key = q.provider_key
  AND rs.read_at IS NOT NULL;

CREATE OR REPLACE VIEW api.match_absence_players AS
WITH settings AS (SELECT 45 AS fresh_days)
SELECT m.id AS match_key, m.day, s.side, s.team_key, q.is_national, q.provider_key, q.player_key,
  api.public_id('player', q.player_key) AS player_id, p.name, ph.source_url AS image_url, w.role,
  ri.read_at AS injuries_read_at, rs.read_at AS suspensions_read_at,
  (q.player_key IS NOT NULL AND ri.read_at::date >= m.day - st.fresh_days) IS TRUE AS is_read
FROM (SELECT mm.id, mm.season_id, coalesce(mm.match_date, (mm.kickoff_at AT TIME ZONE 'UTC')::date) AS day, mm.home_team_id,
        mm.away_team_id
      FROM core.matches mm) m
CROSS JOIN settings st
CROSS JOIN LATERAL (VALUES ('home'::text, m.home_team_id), ('away'::text, m.away_team_id)) s(side, team_key)
CROSS JOIN LATERAL (
  SELECT false AS is_national, q.player_key AS provider_key, l.player_key
  FROM core.provider_ids i
  CROSS JOIN LATERAL (
    SELECT max(y.season_year) AS season_year FROM core.provider_squads y
    WHERE y.provider = 'transfermarkt' AND y.club_key = i.provider_key AND y.season_year IN (m.season_id, m.season_id - 1)
      AND (y.absent_since IS NULL OR y.absent_since > m.day)
  ) c
  JOIN core.provider_squads q ON q.provider = 'transfermarkt' AND q.club_key = i.provider_key AND q.season_year = c.season_year
    AND (q.absent_since IS NULL OR q.absent_since > m.day)
  LEFT JOIN LATERAL (
    SELECT j.entity_id AS player_key FROM core.provider_ids j
    WHERE j.entity_type = 'player' AND j.provider = 'transfermarkt' AND j.provider_key = q.player_key AND j.is_current
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links k WHERE k.entity_type = 'player' AND k.provider = 'transfermarkt'
                      AND k.provider_key = q.player_key AND k.quarantined_at IS NOT NULL)
  ) l ON true
  WHERE i.entity_type = 'team' AND i.provider = 'transfermarkt' AND i.is_current AND i.entity_id = s.team_key
    AND NOT EXISTS (SELECT 1 FROM ops.provider_links k WHERE k.entity_type = 'team' AND k.provider = 'transfermarkt'
                    AND k.provider_key = i.provider_key AND k.quarantined_at IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM (SELECT x.to_team_id FROM core.player_transfers x
                     WHERE x.player_id = l.player_key AND x.source = 'transfermarkt' AND NOT x.pending AND x.absent_since IS NULL
                       AND x.transfer_date <= m.day
                     ORDER BY x.transfer_date DESC, x.id DESC LIMIT 1) last
      WHERE last.to_team_id IS NOT NULL AND last.to_team_id <> s.team_key)
    AND NOT (
      EXISTS (SELECT 1 FROM core.player_transfers x
              WHERE x.player_id = l.player_key AND x.source = 'transfermarkt' AND NOT x.pending AND x.absent_since IS NULL
                AND x.to_team_id = s.team_key AND x.transfer_date > m.day)
      AND NOT EXISTS (SELECT 1 FROM core.player_transfers x
                      WHERE x.player_id = l.player_key AND x.source = 'transfermarkt' AND NOT x.pending AND x.absent_since IS NULL
                        AND x.to_team_id = s.team_key AND x.transfer_date <= m.day))
  UNION ALL
  SELECT true, k.provider_key, CASE WHEN k.provider_key IS NOT NULL THEN n.player_key END
  FROM core.teams t
  CROSS JOIN LATERAL (SELECT DISTINCT api.internal_id('player', api.public_id('player', np.player_key)) AS player_key
                      FROM api.nation_squad(t.id) np) n
  LEFT JOIN LATERAL (
    SELECT j.provider_key FROM core.provider_ids j
    WHERE j.entity_type = 'player' AND j.provider = 'transfermarkt' AND j.entity_id = n.player_key AND j.is_current
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links x WHERE x.entity_type = 'player' AND x.provider = 'transfermarkt'
                      AND x.provider_key = j.provider_key AND x.quarantined_at IS NOT NULL)
    LIMIT 1
  ) k ON true
  WHERE t.id = s.team_key AND t.is_national IS TRUE
    AND NOT EXISTS (SELECT 1 FROM core.provider_ids j WHERE j.entity_type = 'team' AND j.provider = 'transfermarkt'
                    AND j.entity_id = t.id AND j.is_current)
) q
LEFT JOIN core.players p ON p.id = q.player_key
LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
LEFT JOIN LATERAL (
  SELECT w.position AS role
  FROM agg.player_level w
  WHERE w.player_id = q.player_key
  ORDER BY w.season_id DESC
  LIMIT 1
) w ON true
LEFT JOIN ops.transfermarkt_reads ri ON q.player_key IS NOT NULL AND ri.kind = 'injuries' AND ri.provider_key = q.provider_key
  AND ri.read_at IS NOT NULL
LEFT JOIN ops.transfermarkt_reads rs ON q.player_key IS NOT NULL AND rs.kind = 'suspensions' AND rs.provider_key = q.provider_key
  AND rs.read_at IS NOT NULL;

-- 7. Tables -------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW api.standings AS
WITH excluded AS (
  SELECT competition_season_id FROM api.j1_standings_exclusion()
), verdict AS NOT MATERIALIZED (
  -- api.standings_rank_conflicts()'s rule, per edition, by windows partitioned by (edition, stage, group):
  -- a condition on the edition reaches the scan of core.standings_official (§43.4, 43t).
  SELECT r.competition_season_id, bool_or(r.conflict) AS conflicted
  FROM (
    SELECT o.competition_season_id,
      min(o.points) OVER (PARTITION BY o.competition_season_id, o.stage, o.group_name, o.position)
        <> max(o.points) OVER (PARTITION BY o.competition_season_id, o.stage, o.group_name, o.position)
      OR (bool_and(o.group_name IS NULL) OVER (PARTITION BY o.competition_season_id, o.stage)
          AND max(o.position) OVER (PARTITION BY o.competition_season_id, o.stage)
              > count(*) OVER (PARTITION BY o.competition_season_id, o.stage))
        AS conflict
    FROM core.standings_official o
    WHERE o.source = 'sportscore'
      AND (o.stage IS NULL OR o.stage IN ('regular', 'playoffs', 'apertura', 'clausura'))
  ) r
  GROUP BY r.competition_season_id
), authority AS NOT MATERIALIZED (
  -- A table whose ranks contradict themselves is no authority: Vega's own table, if any, is served.
  SELECT o.* FROM core.standings_official o
  JOIN verdict v ON v.competition_season_id = o.competition_season_id AND NOT v.conflicted
  WHERE o.source = 'sportscore'
    AND (o.stage IS NULL OR o.stage IN ('regular', 'playoffs', 'apertura', 'clausura'))
    AND NOT EXISTS (SELECT 1 FROM excluded x WHERE x.competition_season_id = o.competition_season_id)
), unqualified AS NOT MATERIALIZED (
  SELECT e.competition_season_id
  FROM (SELECT DISTINCT o.competition_season_id FROM authority o) e
  WHERE EXISTS (SELECT 1 FROM agg.standings a WHERE a.competition_season_id = e.competition_season_id)
    AND EXISTS (
      WITH counted AS (
        SELECT team_id, results FROM core.table_results(e.competition_season_id)
      ), calculated AS (
        SELECT a.team_id, ARRAY[sum(a.played), sum(a.won), sum(a.drawn), sum(a.lost),
                                sum(a.goals_for), sum(a.goals_against)] AS results
        FROM agg.standings a WHERE a.competition_season_id = e.competition_season_id
        GROUP BY a.team_id
      ), officials AS (
        -- e is an edition of authority, whose filters hold for a whole edition: read once per edition
        -- with competition_season_id pushed down (§43.4, 43t).
        SELECT * FROM core.standings_official o
        WHERE o.competition_season_id = e.competition_season_id
          AND o.source = 'sportscore'
          AND (o.stage IS NULL OR o.stage IN ('regular', 'playoffs', 'apertura', 'clausura'))
      )
      SELECT 1
      -- Verified multi-phase official tables (regular + playoffs, or apertura + clausura + playoffs)
      -- cannot be superseded by a flat ungrouped agg.standings that mixes all phases together.
      WHERE NOT EXISTS (SELECT 1 FROM officials o WHERE o.stage IS NOT NULL)
      -- An aggregate built before a finished or corrected result is not a current fallback.
      AND NOT EXISTS (
        SELECT 1 FROM counted c FULL JOIN calculated a USING (team_id)
        WHERE (c.results::bigint[]) IS DISTINCT FROM a.results
      )
      -- Keep a table the native fixture inventory was already too short to supersede. An
      -- annulment can legitimately lower the count of a club whose earlier basis covered it.
      AND NOT EXISTS (
        SELECT 1 FROM officials o LEFT JOIN counted c USING (team_id)
        WHERE o.played > coalesce(c.results[1], 0) AND (o.basis IS NULL OR o.played > o.basis[1])
      )
      -- Keep an official grouped/conference table when Vega only computes a flat ungrouped table
      -- (e.g. MLS East/West, USL Championship Group 1/2).
      AND NOT (
        EXISTS (SELECT 1 FROM officials o WHERE o.group_name IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM agg.standings a
          WHERE a.competition_season_id = e.competition_season_id
            AND a.group_name IS NOT NULL
        )
      )
      -- Keep a completed uniform regular-season official table once verified post-season matches begin.
      AND NOT (
        NOT EXISTS (SELECT 1 FROM officials o WHERE o.group_name IS NOT NULL)
        AND (SELECT count(*) >= 2 AND min(o.played) = max(o.played) AND min(o.played) > 0 FROM officials o)
        AND NOT EXISTS (
          SELECT 1 FROM counted c FULL JOIN officials o USING (team_id)
          WHERE o.team_id IS NULL OR coalesce(c.results[1], 0) < o.played
        )
        AND EXISTS (
          SELECT 1 FROM counted c JOIN officials o USING (team_id)
          WHERE c.results[1] > o.played
        )
        AND (
          -- (a) Explicit post-regular knockout/playoff/final match strictly after latest regular/group match,
          --     with no regular/group-stage count advancing past o.played (Liga MX Liguilla, UEFA KO).
          (
            EXISTS (
              SELECT 1 FROM core.matches m
              JOIN core.rounds r ON r.id = m.round_id
              WHERE m.competition_season_id = e.competition_season_id
                AND m.status = 'finished'
                AND r.stage IN ('knockout', 'playoff', 'final')
                AND coalesce(m.kickoff_at, m.match_date::timestamptz) > (
                  SELECT max(coalesce(mr.kickoff_at, mr.match_date::timestamptz))
                  FROM core.matches mr
                  JOIN core.rounds rr ON rr.id = mr.round_id
                  WHERE mr.competition_season_id = e.competition_season_id
                    AND mr.status = 'finished'
                    AND mr.home_score IS NOT NULL AND mr.away_score IS NOT NULL
                    AND rr.stage IN ('regular', 'group')
                )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM (
                SELECT x.team_id, count(*) AS stage_played
                FROM core.matches m
                JOIN core.rounds r ON r.id = m.round_id
                CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) AS x(team_id)
                WHERE m.competition_season_id = e.competition_season_id
                  AND m.status = 'finished'
                  AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
                  AND r.stage IN ('regular', 'group')
                GROUP BY x.team_id
              ) reg
              JOIN officials o ON o.team_id = reg.team_id
              WHERE reg.stage_played > o.played
            )
          )
          -- (b) Completed full named regular season (>= 4 clubs, >= 2*(N-1), 100% covered by named
          --     regular rounds) followed strictly by unlabelled (round_id IS NULL) playoff matches,
          --     with <= N/2 clubs having upcoming fixtures (e.g. Canadian Premier League 28J + playoffs).
          OR (
            (SELECT count(*) >= 4 AND min(o.played) >= 2 * (count(*) - 1) FROM officials o)
            AND NOT EXISTS (
              SELECT 1
              FROM officials o
              LEFT JOIN (
                SELECT x.team_id, count(*) AS regular_played
                FROM core.matches m
                JOIN core.rounds r ON r.id = m.round_id
                CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) AS x(team_id)
                WHERE m.competition_season_id = e.competition_season_id
                  AND m.status = 'finished'
                  AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
                  AND r.stage = 'regular'
                GROUP BY x.team_id
              ) reg ON reg.team_id = o.team_id
              WHERE coalesce(reg.regular_played, 0) <> o.played
            )
            AND EXISTS (
              SELECT 1 FROM core.matches m
              WHERE m.competition_season_id = e.competition_season_id
                AND m.status = 'finished'
                AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
                AND m.round_id IS NULL
            )
            AND NOT EXISTS (
              SELECT 1 FROM core.matches m
              WHERE m.competition_season_id = e.competition_season_id
                AND m.status = 'finished'
                AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
                AND m.round_id IS NULL
                AND coalesce(m.kickoff_at, m.match_date::timestamptz) <= (
                  SELECT max(coalesce(mr.kickoff_at, mr.match_date::timestamptz))
                  FROM core.matches mr
                  JOIN core.rounds rr ON rr.id = mr.round_id
                  WHERE mr.competition_season_id = e.competition_season_id
                    AND mr.status = 'finished'
                    AND mr.home_score IS NOT NULL AND mr.away_score IS NOT NULL
                    AND rr.stage = 'regular'
                )
            )
            AND (
              SELECT count(DISTINCT x.team_id)
              FROM core.matches m
              CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) AS x(team_id)
              WHERE m.competition_season_id = e.competition_season_id
                AND m.status IN ('not_started', 'in_play')
                AND x.team_id IS NOT NULL
            ) <= (SELECT count(*) / 2 FROM officials)
          )
          -- (c) Completed full double round-robin in a >= 14-club league (e.g. LigaPro Serie A 30J + hexagonal,
          --     Brasileirão Serie B 38J + playoffs).
          OR (
            SELECT count(*) >= 14 AND min(o.played) >= 2 * (count(*) - 1)
            FROM officials o
          )
        )
      )
      AND EXISTS (
        SELECT 1 FROM counted c FULL JOIN officials o USING (team_id)
        WHERE o.team_id IS NULL
          OR (
            -- An official row already reflects the current results when all its known fields agree.
            EXISTS (
              SELECT 1 FROM unnest(
                ARRAY[o.played, o.won, o.drawn, o.lost, o.goals_for, o.goals_against],
                coalesce(c.results, '{0,0,0,0,0,0}')
              ) AS s(official, native)
              WHERE s.official IS NOT NULL AND s.official <> s.native
            )
            AND ((o.basis IS NOT NULL AND o.basis IS DISTINCT FROM coalesce(c.results, '{0,0,0,0,0,0}'))
              OR (o.basis IS NULL AND EXISTS (
                SELECT 1 FROM core.matches m LEFT JOIN core.rounds r ON r.id = m.round_id
                WHERE m.competition_season_id = e.competition_season_id AND m.first_finished_at > o.as_of
                  AND m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
                  AND coalesce(r.stage, 'regular') IN ('regular', 'group'))))
          )
      )
    )
), own AS NOT MATERIALIZED (
  -- The editions whose own table is served, decided once for the edition: HAVING keeps the tests above the grouping. As
  -- conditions on the rows of agg.standings they were worked out again for each club of the table.
  SELECT a.competition_season_id FROM agg.standings a
  GROUP BY a.competition_season_id
  HAVING NOT EXISTS (SELECT 1 FROM excluded x WHERE x.competition_season_id = a.competition_season_id)
    AND (NOT EXISTS (SELECT 1 FROM authority o WHERE o.competition_season_id = a.competition_season_id)
         OR EXISTS (SELECT 1 FROM unqualified u WHERE u.competition_season_id = a.competition_season_id))
), merged AS (
  SELECT o.competition_season_id, o.stage, o.group_name, o.team_id, o.position, o.played, o.won, o.drawn,
    o.lost, o.goals_for, o.goals_against, o.points, o.source::text, o.as_of
  FROM authority o
  WHERE NOT EXISTS (SELECT 1 FROM unqualified u WHERE u.competition_season_id = o.competition_season_id)
  UNION ALL
  SELECT a.competition_season_id, a.stage, a.group_name, a.team_id, a.position, a.played, a.won, a.drawn,
    a.lost, a.goals_for, a.goals_against, a.points, 'vega', a.updated_at
  FROM own w JOIN agg.standings a ON a.competition_season_id = w.competition_season_id
)
SELECT merged.*, api.public_id('team', merged.team_id) AS team_public_id, t.name AS team_name,
  cr.s3_key AS crest_key, z.zone::text AS zone
FROM merged
JOIN core.teams t ON t.id = merged.team_id
LEFT JOIN core.assets cr ON cr.id = t.crest_asset_id
LEFT JOIN core.competition_zones z ON z.competition_season_id = merged.competition_season_id
  AND merged.position BETWEEN z.position_from AND z.position_to
  AND merged.group_name IS NULL
  AND (merged.stage IS NULL OR merged.stage = 'regular');
