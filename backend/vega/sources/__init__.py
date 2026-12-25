"""Adapters of the sources other than PitchAPI: call -> validate -> match -> write.

Each adapter exposes SCOPES (scope -> period) and run(conn, get, scope, now) returning
(rows_written, unmatched), with a SourceError after them when it wrote only a part (open_matchday); one
that reads for long also has prepare(conn, get, scope, now), called with no transaction open, whose result
run receives as `prepared`; one whose scopes read one file has prepare_due(conn, get, scopes, now), called
once for the scopes due together ({scope: prepared}, or None).
A run that still calls `get` never waits for the provider with its transaction open (run_ahead).
`due` and `run_due` schedule them from ops.source_runs; the worker calls run_due once a day. Responses are
processed in memory, never stored; adapters can record narrow source evidence for their decisions.
"""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import re
import unicodedata

import psycopg

from ..store import StoreError


_TRANSLITERATE = str.maketrans({
    "ø": "o", "Ø": "O",
    "æ": "ae", "Æ": "AE",
    "œ": "oe", "Œ": "OE",
    "ß": "ss", "ẞ": "SS",
    "đ": "d", "Đ": "D",
    "ł": "l", "Ł": "L",
    "ð": "d", "Ð": "D",
    "þ": "th", "Þ": "TH",
    "ı": "i",
})


def normalize(name):
    """Comparison form of a name: ASCII, lower case, letters and digits only."""
    folded = unicodedata.normalize("NFKD", (name or "").translate(_TRANSLITERATE)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", folded)


def adapters():
    from . import cups, curated, fifa, footballdata, honours, odds, open_matchday, sportscore, tm_history, uefa, wikidata, worldcup

    # Keys are core.provider values (ops.source_runs.source). Curated names first: the
    # UEFA links read the reviewed aliases.
    return {"vega": curated, "uefa": uefa, "fifa": fifa, "sportscore": sportscore, "wikidata": wikidata, "wikimedia": honours,
            # Cup editions: one adapter per source provider of ops.source_runs.
            "openfootball": cups.For("open-cups"), "openligadb": cups.For("openligadb"),
            "international_results": cups.For("nations-results"), "open_matchday": open_matchday,
            # Bookmakers' odds of the coming matches (needs V2_ODDS_API_KEY).
            "oddsapi": odds,
            # The World Cups' line-ups, scorers, referees and stadiums (the Fjelstul World Cup Database). After the cup
            # editions: its matches pair with the archived ones.
            "fjelstul": worldcup,
            # The archived league seasons' half-time scores, statistics and prices (football-data.co.uk). Its matches
            # pair with the archived ones, which the archive task loads.
            "football_data": footballdata,
            # The five big leagues' player seasons of 2012/13 to 2020/21 (transfermarkt-datasets, CC0-1.0). The Transfermarkt
            # process (vega/transfermarkt.py) writes no source run: this key is the files' reader alone.
            "transfermarkt": tm_history}


# A failed scope is tried again after this delay (or its period, if shorter), not at every round.
RETRY_AFTER = timedelta(hours=1)
# A scope waits this long, at most, for rows another transaction holds, then fails and
# retries at RETRY_AFTER: the sources run first in the daily pass, before the rankings and
# the models, which a scope waiting on another writer would hold up as long as that writer
# (on 14 November 2026 a merge of teams held them for five hours).
LOCK_WAIT = "30s"
# A run starts again for each page it asks for and does not have (run_ahead), its whole transaction played again: an adapter
# that reads more pages than this, or writes between them, reads them in `prepare`.
MAX_PAGES = 20
# The codes of a provider that gave no answer at all (http.json_getter: four tries of 30 s; the Node reader: 120 s). After
# MAX_SILENT scopes in a row, the adapter's others wait for the next pass, so that it cannot hold the daily pass for hours.
SILENT = frozenset({"TRANSPORT_ERROR", "BRIDGE_TIMEOUT"})
MAX_SILENT = 3
# The code of what was not asked for that reason. It waits RETRY_AFTER like a failure: a scope left due starts the daily task
# again at each check (worker.daily_work_due).
NOT_ASKED = "PROVIDER_SILENT"


def due(conn, now, adapter_name, adapter, scopes=None):
    """The adapter's scopes whose period has elapsed; those of `scopes` ({scope: period}) alone when it is given."""
    rows = {
        scope: (success, attempt, code, updated)
        for scope, success, attempt, code, updated in conn.execute(
            "SELECT scope, last_success_at, last_attempt_at, error_code, updated_at FROM ops.source_runs WHERE source=%s", (adapter_name,)
        ).fetchall()
    }
    never = (None, None, None, None)
    retry_after = getattr(adapter, "retry_after", None)

    def is_due(scope, period):
        success, attempt, code, updated = rows.get(scope, never)
        if success is not None and success > now - period:
            return False
        delay = retry_after(code, period, RETRY_AFTER) if retry_after else min(period, RETRY_AFTER)
        last = updated if code == NOT_ASKED else attempt
        return last is None or last <= now - delay

    def turn(scope):
        # Those a silent provider left without an answer come last, the one asked longest ago first: three of them never
        # keep the others from their turn.
        _, attempt, code, _ = rows.get(scope, never)
        waited = code in SILENT or code == NOT_ASKED
        return waited, attempt.timestamp() if waited and attempt else 0

    out = [scope for scope, period in (adapter.scopes(now) if scopes is None else scopes).items() if is_due(scope, period)]
    return sorted(out, key=turn)


class _Unread(BaseException):
    """The page a run asks for and that is not read yet; no adapter's `except Exception` catches it."""


def run_ahead(get, attempt):
    """`attempt(read)`, one transaction, with every page it asks for read before it: at a page not read yet, the
    transaction is rolled back, the page is read with none open, and the attempt starts again with the pages it has.

    The base ends a session left idle in a transaction for 60 s (infra/aws/database.yaml), and one page can take
    4 x 30 s (http.json_getter): a slow provider used to end the connection, and with it the rest of the daily pass."""
    pages = {}

    def read(url, **how):
        key = (url, repr(sorted(how.items())))
        if key not in pages:
            raise _Unread(key, how)
        if isinstance(pages[key], Exception):
            raise pages[key]
        return deepcopy(pages[key])

    while True:
        try:
            return attempt(read)
        except _Unread as asked:
            key, how = asked.args
        if len(pages) >= MAX_PAGES:
            raise SourceError("TOO_MANY_PAGES", f"a run asked for more than {MAX_PAGES} pages: {key[0].split('?', 1)[0]}")
        try:
            pages[key] = get(key[0], **how)
        except Exception as error:  # the adapter's to judge, as if `get` had raised it in the run
            pages[key] = error


def run_due(conn, get, now=None, *, names=None, retry_scope=None, scopes=None):
    """Run every adapter scope whose period has elapsed; one failure never stops the others.
    `scopes` ({scope: period}) narrows one adapter, the only one of `names`, to these scopes at these periods."""
    instant = now or datetime.now(timezone.utc)
    results = {}
    for name, adapter in adapters().items():
        if names and name not in names:
            continue
        due_scopes = due(conn, instant, name, adapter, scopes)
        if retry_scope is not None:
            if retry_scope not in due_scopes or not conn.execute(
                "SELECT 1 FROM ops.source_runs WHERE source=%s AND scope=%s AND status='error'",
                (name, retry_scope),
            ).fetchone():
                continue
            due_scopes = [retry_scope]
        # An adapter whose scopes due together read the same file reads it once for them, outside any transaction
        # (prepare_due: {scope: what its run receives as `prepared`}, or None); a failure of that read is each scope's.
        shared, shared_error = None, None
        if due_scopes and hasattr(adapter, "prepare_due"):
            try:
                shared = adapter.prepare_due(conn, get, due_scopes, instant)
            except (SourceError, StoreError, ValueError, KeyError, TypeError, psycopg.Error) as error:
                shared_error = error
        silent = 0
        for scope in due_scopes:
            if silent >= MAX_SILENT:
                results[(name, scope)] = NOT_ASKED
                try:
                    leave(conn, name, scope, instant)
                except psycopg.Error:
                    results[(name, scope)] = "STATUS_NOT_RECORDED"
                continue
            code, detail, refusal, written, unmatched = None, None, None, 0, 0
            atomic_status = getattr(adapter, "ATOMIC_RUN_STATUS", False)
            try:
                if shared_error is not None:
                    raise shared_error
                # An adapter that reads for long (football-data.co.uk's 294 files) reads before its transaction: the
                # base ends a session left idle in a transaction for 60 s (infra/aws/database.yaml).
                extra = ({"prepared": shared[scope]} if shared is not None and scope in shared
                         else {"prepared": adapter.prepare(conn, get, scope, instant)} if hasattr(adapter, "prepare") else {})

                def attempt(read):
                    with conn.transaction():
                        conn.execute(f"SET LOCAL lock_timeout = '{LOCK_WAIT}'")
                        done = adapter.run(conn, read, scope, instant, **extra)
                        if atomic_status:
                            record_run(conn, name, scope, instant, None, *done)
                    return done

                written, unmatched, *left = run_ahead(get, attempt)
                if left:  # what was read is written; the rest is due like a failure
                    code, detail = left[0].code, left[0].detail
            except (SourceError, StoreError, ValueError, KeyError, TypeError, psycopg.Error) as error:
                # The scope's writes are rolled back; the other scopes still run.
                code = (
                    error.code if isinstance(error, SourceError)
                    else "DATABASE_ERROR" if isinstance(error, psycopg.Error)
                    else "INVALID_SOURCE_RESPONSE"
                )
                if isinstance(error, SourceError):
                    detail = error.detail
                    refusal = getattr(error, "record_refusal", None)
            if (not atomic_status or code) and code != "STALE_OBSERVATION":
                try:
                    record_run(conn, name, scope, instant, code, written, unmatched, detail, refusal=refusal)
                except psycopg.Error:
                    # A status that cannot be written must not stop the other scopes.
                    code = code or "STATUS_NOT_RECORDED"
            results[(name, scope)] = code or "ok"
            silent = silent + 1 if code in SILENT else 0
    return results


def lock_scope(conn, name, scope):
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"source-run:{name}:{scope}",))


def leave(conn, name, scope, instant):
    """A scope that was not asked (NOT_ASKED). `last_attempt_at` stays that of its last real run, which gives the order of
    `due`; a run another process made meanwhile stands."""
    with conn.transaction():
        conn.execute(f"SET LOCAL lock_timeout = '{LOCK_WAIT}'")
        conn.execute(
            """INSERT INTO ops.source_runs AS run (source, scope, status, error_code, updated_at) VALUES (%s, %s, 'error', %s, %s)
               ON CONFLICT (source, scope) DO UPDATE SET status='error', error_code=EXCLUDED.error_code, rows_written=0, unmatched=0,
                 detail=NULL, repeats=0, updated_at=EXCLUDED.updated_at
               WHERE run.last_attempt_at IS NULL OR run.last_attempt_at < EXCLUDED.updated_at""",
            (name, scope, NOT_ASKED, instant))


def record_run(conn, name, scope, instant, code, written, unmatched, detail=None, *, refusal=None):
    refusal_detail = detail[:2000] if name in ("sportscore", "open_matchday") and code and detail else None
    with conn.transaction():
        if name == "sportscore":
            conn.execute(f"SET LOCAL lock_timeout = '{LOCK_WAIT}'")
            lock_scope(conn, name, scope)
        recorded = conn.execute(
            """INSERT INTO ops.source_runs(source, scope, last_attempt_at, last_success_at, status, error_code,
                                            rows_written, unmatched, detail, repeats, updated_at)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,now())
               ON CONFLICT (source, scope) DO UPDATE SET last_attempt_at=EXCLUDED.last_attempt_at,
                 last_success_at=coalesce(EXCLUDED.last_success_at, ops.source_runs.last_success_at),
                 status=EXCLUDED.status, error_code=EXCLUDED.error_code, rows_written=EXCLUDED.rows_written,
                 unmatched=EXCLUDED.unmatched, detail=EXCLUDED.detail, updated_at=now(),
                 repeats=CASE WHEN EXCLUDED.detail IS NOT NULL
                   AND (ops.source_runs.error_code, ops.source_runs.detail) = (EXCLUDED.error_code, EXCLUDED.detail)
                   THEN ops.source_runs.repeats + 1 ELSE EXCLUDED.repeats END
               WHERE EXCLUDED.source <> 'sportscore'
                  OR ops.source_runs.last_attempt_at IS NULL OR EXCLUDED.last_attempt_at > ops.source_runs.last_attempt_at
                  OR (EXCLUDED.last_attempt_at = ops.source_runs.last_attempt_at AND ops.source_runs.status <> 'ok')
               RETURNING repeats""",
            (name, scope, instant, None if code else instant, "error" if code else "ok", code, written, unmatched,
             refusal_detail, int(refusal_detail is not None)),
        ).fetchone()
        if recorded is not None and code and detail and recorded[0] <= 1:
            # What a refused snapshot would have changed (snapshot.py): the scope's status says that it
            # failed, this says which matches.
            failure(conn, code, f"{name}:{scope}: {detail}")
        if refusal:
            refusal(conn)


def failure(conn, code, message, edition=None):
    """One ops.parse_failures row: a source response that was not written (its code and why)."""
    conn.execute("INSERT INTO ops.parse_failures(competition_season_id, error_code, message, at) VALUES (%s,%s,%s,now())",
                 (edition, code, message[:2000]))


def failure_once(conn, code, message, edition=None):
    """failure(), unless the same row (edition, code, message) is already there: a refusal a source keeps in the same
    state at each read stays visible once instead of adding a row at each read (FAILURE_MODES.md §37, §36 m3). Looked up
    by 157's index (code, edition, md5 of the message; §46): the edition compared by `=`, or `IS NULL` without one."""
    text = message[:2000]
    where, params = ("competition_season_id IS NULL", ()) if edition is None else ("competition_season_id = %s", (edition,))
    if not conn.execute(
        f"""SELECT EXISTS (SELECT 1 FROM ops.parse_failures WHERE error_code = %s AND {where}
              AND md5(message) = md5(%s) AND message = %s)""", (code, *params, text, text)
    ).fetchone()[0]:
        failure(conn, code, message, edition)


class SourceError(RuntimeError):
    """A source answer that is not written; `detail` (optional) names what it would have changed."""

    def __init__(self, code, detail=None):
        super().__init__(code)
        self.code = code
        self.detail = detail
