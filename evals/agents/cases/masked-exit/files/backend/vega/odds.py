"""The market odds of a match."""

SAVE_ODDS = """
INSERT INTO core.market_odds (season_id, match_id, captured_at, home, draw, away)
VALUES (%(season_id)s, %(match_id)s, %(captured_at)s, %(home)s, %(draw)s, %(away)s)
ON CONFLICT (season_id, match_id, captured_at) DO UPDATE SET home = excluded.home, draw = excluded.draw, away = excluded.away
WHERE (market_odds.home, market_odds.draw, market_odds.away) IS DISTINCT FROM (excluded.home, excluded.draw, excluded.away)
"""


def save_odds(conn, rows):
    """Number of rows that really changed."""
    return sum(conn.execute(SAVE_ODDS, row).rowcount for row in rows)
