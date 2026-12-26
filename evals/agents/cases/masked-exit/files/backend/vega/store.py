"""What the worker writes for each match."""

SAVE_REPORT = """
INSERT INTO core.match_reports (season_id, match_id, headline, body, read_at)
VALUES (%(sid)s, %(match_id)s, %(headline)s, %(body)s, now())
ON CONFLICT (season_id, match_id) DO UPDATE SET headline = excluded.headline, body = excluded.body, read_at = now()
WHERE (match_reports.headline, match_reports.body) IS DISTINCT FROM (excluded.headline, excluded.body)
"""


def save_report(conn, season, match_id, report):
    row = {"sid": season, "match_id": match_id, "headline": report["headline"].strip(), "body": report["body"].strip()}
    return conn.execute(SAVE_REPORT, row).rowcount == 1
