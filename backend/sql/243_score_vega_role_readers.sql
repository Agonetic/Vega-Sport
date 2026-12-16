-- GitHub #467 (Lot A): rewire Score Vega role readers from legacy agg.player_power to agg.player_level.
-- Deliberately omits `-- vega:online` because CREATE INDEX acquires a SHARE lock on pre-existing agg.player_level;
-- infra/aws/deploy.sh stops worker and backfill before running vega.migrate (same contract as 196, 215, 218).
--
-- 1. Covering index agg.player_level(player_id, season_id DESC) INCLUDE (position) for 1-row Index-Only Scans in
--    latest-season role lookups (api.team_absence_players, api.match_absence_players, probable.MAIN_ROLES, returns.ROLES).
-- 2. Rewire api.player_season_roles, api.player_embedding_people, api.team_absence_players, api.match_absence_players,
--    api.player_physical_matches, api.competition_physical_peers, and api.player_pass_share to agg.player_level.
SET LOCAL lock_timeout = '3s';

-- 1. Covering index for per-player latest-season role lookups ---------------------------------------------------------
CREATE INDEX IF NOT EXISTS player_level_player_season
  ON agg.player_level (player_id, season_id DESC)
  INCLUDE (position);

-- 2. Rewired api.* views (strictly column-compatible) -----------------------------------------------------------------
CREATE OR REPLACE VIEW api.player_season_roles AS
SELECT w.season_id, w.player_id AS player_key, w.position AS role
FROM agg.player_level w;

CREATE OR REPLACE VIEW api.player_embedding_people AS
SELECT e.season_id, e.player_id AS player_key,
  coalesce(pk.provider_key, 'p_v' || lpad(e.player_id::text, 7, '0')) AS player_id,
  p.name, ph.source_url AS image_url, e.minutes, w.position AS role,
  CASE WHEN w.team_id IS NOT NULL
    THEN coalesce(tk.provider_key, 't_v' || lpad(w.team_id::text, 7, '0'))
  END AS team_id,
  t.name AS team, w.score::numeric::float8 AS score
FROM agg.player_embeddings e
JOIN core.players p ON p.id = e.player_id
LEFT JOIN core.provider_ids pk
  ON pk.entity_type = 'player' AND pk.provider = 'pitchapi' AND pk.entity_id = e.player_id AND pk.is_current
LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
LEFT JOIN agg.player_level w ON w.season_id = e.season_id AND w.player_id = e.player_id
LEFT JOIN core.teams t ON t.id = w.team_id
LEFT JOIN core.provider_ids tk
  ON tk.entity_type = 'team' AND tk.provider = 'pitchapi' AND tk.entity_id = w.team_id AND tk.is_current;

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
  CROSS JOIN LATERAL (SELECT DISTINCT api.internal_id('player', np.player_id) AS player_key FROM api.nation_players(t.id) np) n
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
  CROSS JOIN LATERAL (SELECT DISTINCT api.internal_id('player', np.player_id) AS player_key FROM api.nation_players(t.id) np) n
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

-- 3. Rewired api.* SECURITY DEFINER functions -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api.player_physical_matches(season_key smallint, player_key integer)
RETURNS TABLE(match_id integer, competition_id integer, competition_name text, match_date date, opponent_name text, role text,
  minutes integer, distance_m float8, running_m float8, sprinting_m float8, sprints integer, top_speed_kmh float8,
  walking_m float8)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.match_id, cs.competition_id, co.name, m.match_date, o.name, pp.position,
    s.minutes_played::integer, s.distance_m::float8, s.running_m::float8, s.sprinting_m::float8, s.sprints::integer,
    CASE WHEN s.top_speed_kmh <= 38 AND s.minutes_played >= 20 THEN s.top_speed_kmh::float8 END,
    s.walking_m::float8
  FROM core.player_match_stats s
  JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id AND m.status = 'finished'
  JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  LEFT JOIN core.teams o ON o.id = CASE WHEN m.home_team_id = s.team_id THEN m.away_team_id ELSE m.home_team_id END
  LEFT JOIN agg.player_level pp ON pp.season_id = s.season_id AND pp.player_id = s.player_id
  WHERE s.season_id = season_key AND s.player_id = player_key AND s.distance_m IS NOT NULL AND s.minutes_played > 0
$$;

CREATE OR REPLACE FUNCTION api.competition_physical_peers(season_key smallint, competition_key integer)
RETURNS TABLE(player_id integer, role text, matches integer, minutes integer, distance_m float8, running_m float8,
  sprinting_m float8, sprints float8, top_speed_kmh float8, tracked integer, finished integer, walking_m float8)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH matches AS MATERIALIZED (
    SELECT m.id FROM core.matches m
    JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.competition_id = competition_key
    WHERE m.season_id = season_key AND m.status = 'finished'
  ), played AS MATERIALIZED (
    SELECT s.match_id, s.player_id, s.minutes_played, s.distance_m, s.running_m, s.sprinting_m, s.walking_m, s.sprints,
      CASE WHEN s.top_speed_kmh <= 38 AND s.minutes_played >= 20 THEN s.top_speed_kmh END AS top_speed_kmh
    FROM core.player_match_stats s
    WHERE s.season_id = season_key AND s.match_id = ANY(ARRAY(SELECT id FROM matches))
      AND s.distance_m IS NOT NULL AND s.minutes_played > 0
  ), counts AS (
    SELECT (SELECT count(DISTINCT match_id)::integer FROM played) AS tracked, (SELECT count(*)::integer FROM matches) AS finished
  )
  SELECT s.player_id, pp.position, count(*)::integer, sum(s.minutes_played)::integer,
    (90 * sum(s.distance_m) / sum(s.minutes_played))::float8,
    (90 * sum(s.running_m) / nullif(sum(s.minutes_played) FILTER (WHERE s.running_m IS NOT NULL), 0))::float8,
    (90 * sum(s.sprinting_m) / nullif(sum(s.minutes_played) FILTER (WHERE s.sprinting_m IS NOT NULL), 0))::float8,
    (90.0 * sum(s.sprints) / nullif(sum(s.minutes_played) FILTER (WHERE s.sprints IS NOT NULL), 0))::float8,
    (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.top_speed_kmh))::float8,
    (SELECT tracked FROM counts), (SELECT finished FROM counts),
    (90 * sum(s.walking_m) / nullif(sum(s.minutes_played) FILTER (WHERE s.walking_m IS NOT NULL), 0))::float8
  FROM played s
  LEFT JOIN agg.player_level pp ON pp.season_id = season_key AND pp.player_id = s.player_id
  GROUP BY s.player_id, pp.position
$$;

CREATE OR REPLACE FUNCTION api.player_pass_share(season_key smallint, player_key integer)
RETURNS TABLE(competition_name text, player_id integer, role text, networks integer, received integer, total integer)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH league AS MATERIALIZED (
    SELECT cs.id, cs.competition_id
    FROM core.player_match_stats s
    JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id AND m.status = 'finished'
    JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.archive_key IS NULL AND cs.cup_key IS NULL
    JOIN agg.league_levels l ON l.competition_id = cs.competition_id
    WHERE s.season_id = season_key AND s.player_id = player_key AND s.minutes_played > 0
    GROUP BY 1, 2 ORDER BY sum(s.minutes_played) DESC, 1 LIMIT 1
  ), matches AS MATERIALIZED (
    SELECT m.id FROM core.matches m
    WHERE m.season_id = season_key AND m.competition_season_id = (SELECT id FROM league) AND m.status = 'finished'
  ), pitch_edges AS (
    SELECT e.match_id, e.team_id, e.from_player_id, e.to_player_id, coalesce(e.passes, 0)::integer AS passes
    FROM core.pass_network_edges e
    WHERE e.season_id = season_key AND e.match_id = ANY(ARRAY(SELECT id FROM matches))
      AND e.team_id IS NOT NULL AND e.from_player_id <> e.to_player_id
  ), opta_edges AS (
    SELECT mt.id AS match_id, o.team_id, o.from_player_id, o.to_player_id, o.passes
    FROM matches mt
    CROSS JOIN LATERAL (
      SELECT seq.team_id, seq.from_player_id, seq.to_player_id, count(*)::integer AS passes
      FROM (
        SELECT a.team_id, a.player_id AS from_player_id, a.type_code, a.outcome_code,
          lead(a.player_id) OVER (PARTITION BY a.period_code ORDER BY a.ordinal) AS to_player_id,
          lead(a.team_id) OVER (PARTITION BY a.period_code ORDER BY a.ordinal) AS next_team_id
        FROM core.match_actions a
        WHERE a.season_id = season_key AND a.match_id = mt.id
          AND a.team_id IS NOT NULL AND a.player_id IS NOT NULL
          AND (a.type_code IS NULL OR a.type_code NOT IN (17, 43))
      ) seq
      WHERE seq.type_code = 1 AND seq.outcome_code = 1
        AND seq.next_team_id = seq.team_id
        AND seq.to_player_id IS NOT NULL AND seq.from_player_id <> seq.to_player_id
      GROUP BY seq.team_id, seq.from_player_id, seq.to_player_id
    ) o
    WHERE NOT EXISTS (
      SELECT 1 FROM core.pass_network_edges e WHERE e.season_id = season_key AND e.match_id = mt.id
    )
  ), edges AS MATERIALIZED (
    SELECT * FROM pitch_edges
    UNION ALL
    SELECT * FROM opta_edges
  ), networks AS (
    SELECT e.match_id, e.team_id, sum(e.passes) AS total FROM edges e GROUP BY 1, 2
  ), members AS (
    SELECT e.match_id, e.team_id, e.from_player_id AS player_id FROM edges e
    UNION SELECT e.match_id, e.team_id, e.to_player_id FROM edges e
  ), received AS (
    SELECT e.match_id, e.team_id, e.to_player_id AS player_id, sum(e.passes) AS received FROM edges e GROUP BY 1, 2, 3
  )
  SELECT (SELECT co.name FROM league l JOIN core.competitions co ON co.id = l.competition_id), b.player_id,
    lv.position, count(*)::integer,
    coalesce(sum(r.received), 0)::integer, sum(n.total)::integer
  FROM members b
  JOIN networks n ON n.match_id = b.match_id AND n.team_id = b.team_id AND n.total > 0
  LEFT JOIN received r ON r.match_id = b.match_id AND r.team_id = b.team_id AND r.player_id = b.player_id
  LEFT JOIN agg.player_level lv ON lv.season_id = season_key AND lv.player_id = b.player_id
  GROUP BY b.player_id, lv.position
$$;

-- 4. Reader grants & data-version dependency tracking -----------------------------------------------------------------
GRANT SELECT ON
  api.player_season_roles,
  api.player_embedding_people,
  api.team_absence_players,
  api.match_absence_players
TO vega_read;

REVOKE ALL ON FUNCTION
  api.player_physical_matches(smallint, integer),
  api.competition_physical_peers(smallint, integer),
  api.player_pass_share(smallint, integer)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  api.player_physical_matches(smallint, integer),
  api.competition_physical_peers(smallint, integer),
  api.player_pass_share(smallint, integer)
TO vega_read;

SELECT ops.track_data_changes();
