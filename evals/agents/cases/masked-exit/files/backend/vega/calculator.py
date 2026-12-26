"""Aggregates of one season, from the actions of the matches picked."""

PRESSURES = """
WITH picked_matches AS (SELECT match_id FROM core.matches WHERE season_id = %(sid)s AND finished)
SELECT team_id, count(*) FILTER (WHERE kind = 'pressure') AS pressures
FROM core.match_actions
WHERE season_id = %(sid)s AND match_id = ANY(ARRAY(SELECT match_id FROM picked_matches))
GROUP BY team_id
"""


def pressures(conn, season):
    return dict(conn.execute(PRESSURES, {"sid": season}).fetchall())
