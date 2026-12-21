"""Incremental, resumable preparation of date-filtered player appearances."""

from datetime import date

import psycopg


def _refresh(conn, season, ids):
    # One transaction and one nonblocking calculator lock per page. Leave
    # unacknowledged writes to later passes, including corrections in flight.
    with conn.transaction():
        conn.execute("SET LOCAL lock_timeout='1s'")
        conn.execute("SET LOCAL statement_timeout='5s'")
        return conn.execute(
            "SELECT agg.refresh_dated_player_facts(%s::smallint,%s::integer[])",
            (season, ids),
        ).fetchone()[0]


def _drain_page(conn, limit):
    if limit <= 0 or not conn.execute(
        "SELECT to_regprocedure('agg.refresh_dated_player_facts(smallint,integer[])') IS NOT NULL"
    ).fetchone()[0]:
        return 0
    rows = conn.execute(
        """SELECT season_id,match_id FROM ops.dated_player_pending
           WHERE due_at <= statement_timestamp()
           ORDER BY due_at,writer,season_id,match_id LIMIT %s""",
        (min(limit, 128),),
    ).fetchall()
    if not rows:
        return 0
    # Keep one season per tick to cap planning and partition work. Newer
    # corrections cannot continually jump ahead of older archived matches.
    season = rows[0][0]
    ids = sorted({mid for sid, mid in rows if sid == season})
    try:
        return _refresh(conn, season, ids)
    except psycopg.Error as error:
        # A failed page stays dirty, even while the next page is processed.
        # Keep the error visible without logging query data or credentials.
        print(f"dated_player_refresh error={type(error).__name__} matches={len(ids)}", flush=True)
        conn.execute(
            """UPDATE ops.dated_player_pending SET due_at=statement_timestamp()+interval '1 minute'
               WHERE season_id=%s::smallint AND match_id=ANY(%s::integer[]) AND due_at<=statement_timestamp()""",
            (season, ids),
        )
        return 0


def drain(conn, *, limit=64):
    """Take one bounded oldest-first page without blocking other calculator work."""
    try:
        with conn.transaction():
            conn.execute("SET LOCAL lock_timeout='1s'")
            conn.execute("SET LOCAL statement_timeout='5s'")
            return _drain_page(conn, limit)
    except psycopg.Error as error:
        # A queue lookup or retry failure must not abort the worker's cohort pass.
        print(f"dated_player_queue error={type(error).__name__}", flush=True)
        return 0


_WINDOW = """
    FROM core.matches m
    LEFT JOIN agg.dated_player_ready r ON r.season_id=m.season_id AND r.match_id=m.id
    WHERE m.season_id=%(season)s::smallint AND m.status='finished'
      AND m.match_date BETWEEN %(since)s AND %(through)s
"""


def backfill(conn, *, season: int, since: date, through: date, batch_size=64, max_batches=32):
    """Warm a bounded inclusive window. Repeat unchanged until remaining is zero."""
    if not 1900 <= season <= 2100 or not 0 <= (through - since).days < 366:
        raise ValueError("expected one season and an inclusive window of 1–366 days")
    if not 1 <= batch_size <= 128 or not 1 <= max_batches <= 128:
        raise ValueError("expected a batch size of 1–128 and 1–128 batches")
    args = {"season": season, "since": since, "through": through, "limit": batch_size * max_batches}
    rows = conn.execute(
        "SELECT m.id " + _WINDOW + " AND r.match_id IS NULL ORDER BY m.match_date,m.id LIMIT %(limit)s",
        args,
    ).fetchall()
    refreshed = 0
    for offset in range(0, len(rows), batch_size):
        ids = [mid for (mid,) in rows[offset:offset + batch_size]]
        done = _refresh(conn, season, ids)
        if not done:
            break
        refreshed += done
    # Recheck transactionally visible state. Neither in-flight corrections
    # nor a concurrent calculator should yield a misleading completion report.
    total, remaining = conn.execute(
        "SELECT count(*), count(*) FILTER (WHERE r.match_id IS NULL) " + _WINDOW,
        args,
    ).fetchone()
    return {
        "status": "more" if remaining else "ok",
        "season": season, "since": since.isoformat(), "through": through.isoformat(),
        "refreshed": refreshed, "total": total, "remaining": remaining,
    }
