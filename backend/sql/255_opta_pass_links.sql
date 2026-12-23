-- Who passed to whom in each Opta match, one row per match (docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, K).
-- A player's style, a club's passing and a player's partners rebuilt it from 1,600 raw actions a match on every read,
-- 190 matches for one style page. core.match_actions stays the only truth: a statement that writes a match's actions
-- marks its row stale in the same transaction, the worker fills stale rows a few at a time (vega/opta_pass_links.py), and
-- a match without a filled row is read from its actions as before.
-- Not marked online: the triggers and the foreign key take short locks on core.match_actions and core.matches.
SET LOCAL lock_timeout = '3s';

-- Two lists, each in arrays that go together: the links (one element per team, passer and receiver), and the passes each
-- member of a side's network received, 0 for one who only gave (what a league's shares add up). All NULL: stale. Empty: no
-- completed pass.
CREATE TABLE agg.opta_pass_links (
  season_id smallint NOT NULL,
  match_id integer NOT NULL,
  teams integer[], passers integer[], receivers integer[], passes smallint[],
  sides integer[], members integer[], received smallint[],
  PRIMARY KEY (season_id, match_id),
  FOREIGN KEY (match_id, season_id) REFERENCES core.matches(id, season_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CHECK (num_nulls(teams, passers, receivers, passes, sides, members, received) IN (0, 7))
);
CREATE INDEX opta_pass_links_stale ON agg.opta_pass_links (season_id DESC, match_id DESC) WHERE teams IS NULL;

-- A completed pass (type 1, outcome 1) and the next action of the same club in the same half; cards (17) and deleted
-- events (43) are no action. Read it for one match at a time: both keys go down to the actions.
CREATE VIEW agg.opta_pass_links_live AS
SELECT seq.season_id, seq.match_id, seq.team_id, seq.from_player_id, seq.to_player_id, count(*)::integer AS passes
FROM (
  SELECT a.season_id, a.match_id, a.team_id, a.player_id AS from_player_id, a.type_code, a.outcome_code,
    lead(a.player_id) OVER w AS to_player_id, lead(a.team_id) OVER w AS next_team_id
  FROM core.match_actions a
  WHERE a.team_id IS NOT NULL AND a.player_id IS NOT NULL AND (a.type_code IS NULL OR a.type_code NOT IN (17, 43))
  WINDOW w AS (PARTITION BY a.season_id, a.match_id, a.period_code ORDER BY a.ordinal)
) seq
WHERE seq.type_code = 1 AND seq.outcome_code = 1 AND seq.next_team_id = seq.team_id
  AND seq.to_player_id IS NOT NULL AND seq.from_player_id <> seq.to_player_id
GROUP BY seq.season_id, seq.match_id, seq.team_id, seq.from_player_id, seq.to_player_id;

-- One statement marks each match once, however many actions it writes. The row stays locked until the writer commits, so
-- the worker leaves it alone; a writer that meets a fill waits for it, then marks the match again.
CREATE FUNCTION ops.stale_opta_pass_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    UPDATE agg.opta_pass_links SET (teams, passers, receivers, passes, sides, members, received) = (NULL, NULL, NULL, NULL, NULL, NULL, NULL) WHERE teams IS NOT NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO agg.opta_pass_links AS k (season_id, match_id)
    SELECT c.season_id, c.match_id
    FROM (SELECT season_id, match_id FROM gone UNION SELECT season_id, match_id FROM written) c
    WHERE EXISTS (SELECT 1 FROM core.matches m WHERE m.id = c.match_id AND m.season_id = c.season_id)
    ORDER BY 1, 2
    ON CONFLICT (season_id, match_id) DO UPDATE SET (teams, passers, receivers, passes, sides, members, received) = (NULL, NULL, NULL, NULL, NULL, NULL, NULL) WHERE k.teams IS NOT NULL;
  ELSE
    INSERT INTO agg.opta_pass_links AS k (season_id, match_id)
    SELECT c.season_id, c.match_id
    FROM (SELECT DISTINCT season_id, match_id FROM written) c
    WHERE EXISTS (SELECT 1 FROM core.matches m WHERE m.id = c.match_id AND m.season_id = c.season_id)
    ORDER BY 1, 2
    ON CONFLICT (season_id, match_id) DO UPDATE SET (teams, passers, receivers, passes, sides, members, received) = (NULL, NULL, NULL, NULL, NULL, NULL, NULL) WHERE k.teams IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ops.stale_opta_pass_links() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.stale_opta_pass_links() TO vega_collect, vega_calc;
CREATE TRIGGER opta_pass_links_insert AFTER INSERT ON core.match_actions
  REFERENCING NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.stale_opta_pass_links();
CREATE TRIGGER opta_pass_links_update AFTER UPDATE ON core.match_actions
  REFERENCING OLD TABLE AS gone NEW TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.stale_opta_pass_links();
CREATE TRIGGER opta_pass_links_delete AFTER DELETE ON core.match_actions
  REFERENCING OLD TABLE AS written FOR EACH STATEMENT EXECUTE FUNCTION ops.stale_opta_pass_links();
CREATE TRIGGER opta_pass_links_truncate AFTER TRUNCATE ON core.match_actions
  FOR EACH STATEMENT EXECUTE FUNCTION ops.stale_opta_pass_links();

-- The rows are locked by the first statement and computed by the second, which sees every writer they waited for.
CREATE FUNCTION agg.refresh_opta_pass_links(wanted integer) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  seasons smallint[];
  matches integer[];
BEGIN
  SELECT array_agg(p.season_id), array_agg(p.match_id) INTO seasons, matches FROM (
    SELECT season_id, match_id FROM agg.opta_pass_links WHERE teams IS NULL
    ORDER BY season_id DESC, match_id DESC LIMIT wanted FOR UPDATE SKIP LOCKED) p;
  UPDATE agg.opta_pass_links k
  SET (teams, passers, receivers, passes, sides, members, received)
    = (n.teams, n.passers, n.receivers, n.passes, r.sides, r.members, r.received)
  FROM unnest(seasons, matches) s(season_id, match_id)
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(l.team_id), '{}') AS teams, coalesce(array_agg(l.from_player_id), '{}') AS passers,
      coalesce(array_agg(l.to_player_id), '{}') AS receivers, coalesce(array_agg(l.passes::smallint), '{}') AS passes
    FROM (SELECT * FROM agg.opta_pass_links_live v WHERE v.season_id = s.season_id AND v.match_id = s.match_id
          ORDER BY v.team_id, v.from_player_id, v.to_player_id) l) n
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(m.team_id), '{}') AS sides, coalesce(array_agg(m.player_id), '{}') AS members,
      coalesce(array_agg(m.received::smallint), '{}') AS received
    FROM (SELECT l.team_id, p.player_id, sum(p.passes) AS received
          FROM unnest(n.teams, n.passers, n.receivers, n.passes) l(team_id, passer, receiver, passes)
          CROSS JOIN LATERAL (VALUES (l.passer, 0), (l.receiver, l.passes)) p(player_id, passes)
          GROUP BY 1, 2 ORDER BY 1, 2) m) r
  WHERE k.season_id = s.season_id AND k.match_id = s.match_id;
  RETURN coalesce(cardinality(matches), 0);
END $$;
REVOKE ALL ON FUNCTION agg.refresh_opta_pass_links(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agg.refresh_opta_pass_links(integer) TO vega_calc;
GRANT SELECT, UPDATE ON agg.opta_pass_links TO vega_calc;
GRANT SELECT ON agg.opta_pass_links_live TO vega_calc;

-- The three reads of 210 and 243, with the same rows. The last condition of each source names the outer match alone, so a
-- filled match never opens its actions. The league's shares add up what each member received.
CREATE OR REPLACE VIEW api.player_pass_partners AS
WITH pitch_edges AS (
  SELECT s.season_id, s.player_id AS player_key, s.match_id,
    CASE WHEN e.from_player_id = s.player_id THEN e.to_player_id ELSE e.from_player_id END AS partner,
    CASE WHEN e.from_player_id = s.player_id THEN coalesce(e.passes, 0) ELSE 0 END AS given,
    CASE WHEN e.to_player_id = s.player_id THEN coalesce(e.passes, 0) ELSE 0 END AS received
  FROM core.player_match_stats s
  JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id AND m.status = 'finished'
  JOIN core.pass_network_edges e ON e.season_id = s.season_id AND e.match_id = s.match_id
    AND (e.from_player_id = s.player_id OR e.to_player_id = s.player_id)
  WHERE e.from_player_id <> e.to_player_id
), opta_edges AS (
  SELECT s.season_id, s.player_id AS player_key, s.match_id,
    CASE WHEN o.from_player_id = s.player_id THEN o.to_player_id ELSE o.from_player_id END AS partner,
    CASE WHEN o.from_player_id = s.player_id THEN o.passes ELSE 0 END AS given,
    CASE WHEN o.to_player_id = s.player_id THEN o.passes ELSE 0 END AS received
  FROM core.player_match_stats s
  JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id AND m.status = 'finished'
  CROSS JOIN LATERAL (
    SELECT u.from_player_id, u.to_player_id, u.passes
    FROM agg.opta_pass_links k CROSS JOIN LATERAL unnest(k.teams, k.passers, k.receivers, k.passes) u(team_id, from_player_id, to_player_id, passes)
    WHERE k.season_id = s.season_id AND k.match_id = s.match_id AND (u.from_player_id = s.player_id OR u.to_player_id = s.player_id)
    UNION ALL
    SELECT v.from_player_id, v.to_player_id, v.passes
    FROM agg.opta_pass_links_live v
    WHERE v.season_id = s.season_id AND v.match_id = s.match_id AND (v.from_player_id = s.player_id OR v.to_player_id = s.player_id)
      AND NOT EXISTS (SELECT 1 FROM agg.opta_pass_links k WHERE k.season_id = s.season_id AND k.match_id = s.match_id AND k.teams IS NOT NULL)
  ) o
  WHERE NOT EXISTS (
    SELECT 1 FROM core.pass_network_edges e WHERE e.season_id = s.season_id AND e.match_id = s.match_id
  )
), combined AS (
  SELECT * FROM pitch_edges
  UNION ALL
  SELECT * FROM opta_edges
)
SELECT c.season_id, c.player_key, c.partner AS partner_key, api.public_id('player', c.partner) AS partner_id,
  p.name AS partner_name, ph.source_url AS partner_image_url,
  sum(c.given)::integer AS given, sum(c.received)::integer AS received, count(DISTINCT c.match_id)::integer AS matches
FROM combined c
JOIN core.players p ON p.id = c.partner
LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
GROUP BY c.season_id, c.player_key, c.partner, p.name, ph.source_url;

CREATE OR REPLACE VIEW api.team_pass_edges AS
SELECT m.season_id, m.home_team_id AS team_key, e.match_id, e.from_player_id, e.to_player_id, coalesce(e.passes, 0)::integer AS passes
FROM core.matches m
JOIN core.pass_network_edges e ON e.season_id = m.season_id AND e.match_id = m.id AND e.team_id = m.home_team_id
WHERE m.status = 'finished' AND e.from_player_id <> e.to_player_id
UNION ALL
SELECT m.season_id, m.away_team_id AS team_key, e.match_id, e.from_player_id, e.to_player_id, coalesce(e.passes, 0)::integer AS passes
FROM core.matches m
JOIN core.pass_network_edges e ON e.season_id = m.season_id AND e.match_id = m.id AND e.team_id = m.away_team_id
WHERE m.status = 'finished' AND e.from_player_id <> e.to_player_id
UNION ALL
SELECT m.season_id, m.home_team_id AS team_key, m.id AS match_id, o.from_player_id, o.to_player_id, o.passes
FROM core.matches m
CROSS JOIN LATERAL (
    SELECT u.from_player_id, u.to_player_id, u.passes
    FROM agg.opta_pass_links k CROSS JOIN LATERAL unnest(k.teams, k.passers, k.receivers, k.passes) u(team_id, from_player_id, to_player_id, passes)
    WHERE k.season_id = m.season_id AND k.match_id = m.id AND u.team_id = m.home_team_id
    UNION ALL
    SELECT v.from_player_id, v.to_player_id, v.passes
    FROM agg.opta_pass_links_live v
    WHERE v.season_id = m.season_id AND v.match_id = m.id AND v.team_id = m.home_team_id
      AND NOT EXISTS (SELECT 1 FROM agg.opta_pass_links k WHERE k.season_id = m.season_id AND k.match_id = m.id AND k.teams IS NOT NULL)
  ) o
WHERE m.status = 'finished' AND m.home_team_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM core.pass_network_edges e WHERE e.season_id = m.season_id AND e.match_id = m.id AND e.team_id = m.home_team_id
  )
UNION ALL
SELECT m.season_id, m.away_team_id AS team_key, m.id AS match_id, o.from_player_id, o.to_player_id, o.passes
FROM core.matches m
CROSS JOIN LATERAL (
    SELECT u.from_player_id, u.to_player_id, u.passes
    FROM agg.opta_pass_links k CROSS JOIN LATERAL unnest(k.teams, k.passers, k.receivers, k.passes) u(team_id, from_player_id, to_player_id, passes)
    WHERE k.season_id = m.season_id AND k.match_id = m.id AND u.team_id = m.away_team_id
    UNION ALL
    SELECT v.from_player_id, v.to_player_id, v.passes
    FROM agg.opta_pass_links_live v
    WHERE v.season_id = m.season_id AND v.match_id = m.id AND v.team_id = m.away_team_id
      AND NOT EXISTS (SELECT 1 FROM agg.opta_pass_links k WHERE k.season_id = m.season_id AND k.match_id = m.id AND k.teams IS NOT NULL)
  ) o
WHERE m.status = 'finished' AND m.away_team_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM core.pass_network_edges e WHERE e.season_id = m.season_id AND e.match_id = m.id AND e.team_id = m.away_team_id
  );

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
  ), opta AS MATERIALIZED (
    SELECT mt.id, EXISTS (SELECT 1 FROM agg.opta_pass_links k WHERE k.season_id = season_key AND k.match_id = mt.id AND k.teams IS NOT NULL) AS filled
    FROM matches mt
    WHERE NOT EXISTS (SELECT 1 FROM core.pass_network_edges e WHERE e.season_id = season_key AND e.match_id = mt.id)
  ), unfilled AS (
    -- OFFSET 0 keeps the match's key going down to its actions.
    SELECT o.id AS match_id, v.team_id, v.from_player_id, v.to_player_id, v.passes
    FROM opta o CROSS JOIN LATERAL (
      SELECT l.* FROM agg.opta_pass_links_live l WHERE l.season_id = season_key AND l.match_id = o.id OFFSET 0
    ) v
    WHERE NOT o.filled
  ), received AS (
    -- The passes each member of a side's network received, 0 for one who only gave.
    SELECT e.match_id, e.team_id, p.player_id, sum(p.passes) AS passes
    FROM (SELECT * FROM pitch_edges UNION ALL SELECT * FROM unfilled) e
    CROSS JOIN LATERAL (VALUES (e.from_player_id, 0), (e.to_player_id, e.passes)) p(player_id, passes)
    GROUP BY e.match_id, e.team_id, p.player_id
    UNION ALL
    SELECT o.id, u.team_id, u.player_id, u.passes
    FROM opta o JOIN agg.opta_pass_links k ON k.season_id = season_key AND k.match_id = o.id
    CROSS JOIN LATERAL unnest(k.sides, k.members, k.received) u(team_id, player_id, passes)
  ), networks AS (
    -- Each pass has one receiver: a side's passes are those its members received.
    SELECT r.player_id, r.passes AS received, sum(r.passes) OVER (PARTITION BY r.match_id, r.team_id) AS total FROM received r
  ), shares AS (
    SELECT n.player_id, count(*)::integer AS networks, sum(n.received)::integer AS received, sum(n.total)::integer AS total
    FROM networks n WHERE n.total > 0 GROUP BY n.player_id
  )
  SELECT (SELECT co.name FROM league l JOIN core.competitions co ON co.id = l.competition_id), s.player_id,
    lv.position, s.networks, s.received, s.total
  FROM shares s
  LEFT JOIN agg.player_level lv ON lv.season_id = season_key AND lv.player_id = s.player_id
$$;

REVOKE ALL ON FUNCTION api.player_pass_share(smallint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.player_pass_share(smallint, integer) TO vega_read;

-- The matches played so far this season and the last, for the worker to fill. Older ones are read from their actions until
-- something writes them.
INSERT INTO agg.opta_pass_links(season_id, match_id)
SELECT m.season_id, m.id FROM core.matches m
WHERE m.status = 'finished' AND m.season_id >= (SELECT max(cs.season_id) - 1 FROM core.competition_seasons cs WHERE cs.is_current)
  AND EXISTS (SELECT 1 FROM core.match_actions a WHERE a.season_id = m.season_id AND a.match_id = m.id);
