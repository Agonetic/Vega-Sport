"""Who is out, and since when."""

SAVE_INJURY = """
INSERT INTO core.injuries (player_id, since, until, reason)
VALUES (%(player_id)s, %(since)s, %(until)s, %(reason)s)
ON CONFLICT (player_id, since) DO UPDATE SET until = excluded.until, reason = excluded.reason
WHERE (injuries.until, injuries.reason) IS DISTINCT FROM (excluded.until, excluded.reason)
"""


def save_injuries(conn, rows):
    """Number of rows that really changed."""
    return sum(conn.execute(SAVE_INJURY, row).rowcount for row in rows)
