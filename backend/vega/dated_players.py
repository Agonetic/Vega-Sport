"""Incremental, resumable preparation of date-filtered player appearances."""

from datetime import date
import time

import psycopg

# The matches nobody queued: finished before the queue existed (migration 249), without a lineup or a figure, or all of
# them when a source table is stored anew. When no correction waits, the calculator goes through the seasons from the last
# match to the first: LOOK matches a pass, those not ready prepared, then a new round six hours after the end of the last.
# Until 2020/2021 the matches share the archive partition: read as they are.
FIRST_SEASON = 2021
LOOK = 2000
ROUND_EVERY = 6 * 3600
_TOP = (32767, 0)
_round = {"below": _TOP, "from": 0.0, "prepared": 0}


def start_round(at=0.0):
    """The next round starts from the last match of the last season, not before `at`."""
    _round.update({"below": _TOP, "from": at, "prepared": 0})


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


def _refresh_page(conn, season, ids):
    """The matches prepared and those that failed. One that is refused does not keep its neighbours: each is then tried alone."""
    try:
        return _refresh(conn, season, ids), []
    except psycopg.Error as error:
        # Keep the error visible without logging query data or credentials.
        print(f"dated_player_refresh error={type(error).__name__} matches={len(ids)}", flush=True)
        if conn.closed:
            raise  # nothing of this pass is kept: no match failed
        # A lock or a time limit is no match's fault: the page waits whole.
        if len(ids) == 1 or isinstance(error, psycopg.OperationalError):
            return 0, ids
    done, refused, left, stopped = 0, [], [], ""
    for place, match in enumerate(ids):
        try:
            done += _refresh(conn, season, [match])
        except psycopg.OperationalError as error:
            if conn.closed:
                raise
            left = ids[place:]
            stopped = f" stopped={type(error).__name__} at={match} left={len(left)}"
            break
        except psycopg.Error:
            refused.append(match)
    print(f"dated_player_refresh refused={len(refused)} first={refused[:5]}{stopped}", flush=True)
    return done, refused + left


def _drain_page(conn, limit):
    """The matches prepared, or None when no correction waits."""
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
        return None
    # Keep one season per tick to cap planning and partition work. Newer
    # corrections cannot continually jump ahead of older archived matches.
    season = rows[0][0]
    ids = sorted({mid for sid, mid in rows if sid == season})
    done, failed = _refresh_page(conn, season, ids)
    if failed:
        # They stay dirty, even while the next page is processed.
        conn.execute(
            """UPDATE ops.dated_player_pending SET due_at=statement_timestamp()+interval '1 minute'
               WHERE season_id=%s::smallint AND match_id=ANY(%s::integer[]) AND due_at<=statement_timestamp()""",
            (season, failed),
        )
    return done


def _round_page(conn, limit, now):
    """The next page of the round: the matches prepared."""
    if now < _round["from"]:
        return 0
    seen = conn.execute(
        """SELECT m.season_id, m.id, m.status = 'finished' AND src.season_id IS NOT NULL AND st.match_id IS NULL
             AND NOT EXISTS (SELECT FROM ops.dated_player_pending p WHERE p.season_id = m.season_id AND p.match_id = m.id)
           FROM (SELECT m.season_id, m.id, m.status FROM core.matches m
                 WHERE (m.season_id, m.id) < (%s::smallint, %s::integer) AND m.season_id >= %s::smallint
                 ORDER BY m.season_id DESC, m.id DESC LIMIT %s) m
           LEFT JOIN agg.dated_player_sources src ON src.season_id = m.season_id
           LEFT JOIN agg.dated_player_state st
             ON st.season_id = m.season_id AND st.match_id = m.id AND st.generation = src.generation
           ORDER BY m.season_id DESC, m.id DESC""",
        (*_round["below"], FIRST_SEASON, LOOK),
    ).fetchall()
    # One season a page, as for the corrections.
    below, page, page_season = _round["below"], [], None
    for season, match, missing in seen:
        if missing and page and season != page_season:
            break
        below = (season, match)
        if missing:
            page.append(match)
            page_season = season
            if len(page) == limit:
                break
    if not page:
        _round["below"] = below
        if len(seen) < LOOK:
            if _round["prepared"]:
                print(f"dated_player_round prepared={_round['prepared']}", flush=True)
            start_round(now + ROUND_EVERY)
        return 0
    done, failed = _refresh_page(conn, page_season, sorted(page))
    # Those that failed wait for the next round, and leave their place to the others. Nothing prepared and nothing failed:
    # another calculator holds the season, the same page at the next pass.
    if done or failed:
        _round["below"] = below
        _round["prepared"] += done
    return done


def drain(conn, *, limit=64, clock=time.monotonic):
    """Take one bounded page without blocking other calculator work: the oldest corrections, else the round's."""
    step = "queue"
    try:
        with conn.transaction():
            conn.execute("SET LOCAL lock_timeout='1s'")
            conn.execute("SET LOCAL statement_timeout='5s'")
            done = _drain_page(conn, limit)
            if done is None:
                step = "round"
                done = _round_page(conn, limit, clock())
            return done
    except psycopg.Error as error:
        # A queue lookup or retry failure must not abort the worker's cohort pass.
        print(f"dated_player_{step} error={type(error).__name__}", flush=True)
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
