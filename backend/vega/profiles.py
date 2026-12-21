"""First-seen and monthly profile scheduling, transactional and provider-scoped."""

from datetime import datetime, timedelta, timezone
import re
from .jobs import enqueue, ack, fail
from .store import StoreError, digest

KINDS = ("team", "player")


def _valid(kind, entity_id):
    if (
        kind not in KINDS
        or not isinstance(entity_id, int)
        or isinstance(entity_id, bool)
        or entity_id <= 0
    ):
        raise StoreError("INVALID_PROFILE_TARGET")


def _at(value):
    value = value or datetime.now(timezone.utc)
    if (
        not isinstance(value, datetime)
        or value.tzinfo is None
        or value.utcoffset() is None
    ):
        raise StoreError("INVALID_PROFILE_TIME")
    return value.astimezone(timezone.utc)


def queue_first_seen(conn, kind, entity_id):
    _valid(kind, entity_id)
    table = "teams" if kind == "team" else "players"
    if not conn.execute(
        "SELECT 1 FROM core." + table + " WHERE id=%s", (entity_id,)
    ).fetchone():
        raise StoreError("UNRESOLVED_REFERENCE")
    row = conn.execute(
        "INSERT INTO ops.reference_state(provider,entity_type,entity_id) VALUES('pitchapi',%s,%s) ON CONFLICT DO NOTHING RETURNING entity_id",
        (kind, entity_id),
    ).fetchone()
    return (
        enqueue(conn, "reference", kind, entity_type=kind, entity_id=entity_id)
        if row
        else None
    )


def _lock_lease(conn, kind, entity_id, lease):
    if not lease:
        return
    job_id, token = lease
    if not conn.execute(
        "SELECT id FROM ops.fetch_jobs WHERE id=%s AND lease_token=%s AND state='leased' AND lease_until>clock_timestamp() AND family=%s AND entity_type=%s AND entity_id=%s FOR UPDATE",
        (job_id, token, kind, kind, entity_id),
    ).fetchone():
        raise StoreError("LEASE_LOST")


def save_profile(store, kind, provider_key, batch, lease=None, *, now=None):
    if (
        kind not in KINDS
        or not isinstance(provider_key, str)
        or not re.fullmatch(
            ("t" if kind == "team" else "p") + r"_[A-Za-z0-9]{6}", provider_key
        )
    ):
        raise StoreError("INVALID_PROFILE_TARGET")
    table = "core." + kind + "s"
    if (
        batch.coverage != "ok"
        or set(batch.rows) != {table}
        or len(batch.rows[table]) != 1
        or batch.rows[table][0].get("id") != provider_key
    ):
        raise StoreError("PROFILE_ID_MISMATCH")
    if any(
        ref.entity_type != kind
        or ref.provider_key != provider_key
        or ref.natural_name is not None
        for ref in batch.references
    ):
        raise StoreError("PROFILE_ID_MISMATCH")
    instant = _at(now)
    with store.conn.transaction():
        # A leased write must own the exact existing target before any mutation.
        if lease:
            entity_id = store.resolve(kind, provider_key)
            _lock_lease(store.conn, kind, entity_id, lease)
        store.save_references(batch, family=kind)
        entity_id = store.resolve(kind, provider_key)
        store.conn.execute(
            "INSERT INTO ops.reference_state(provider,entity_type,entity_id) VALUES('pitchapi',%s,%s) ON CONFLICT DO NOTHING",
            (kind, entity_id),
        )
        store.conn.execute(
            "UPDATE ops.reference_state SET fingerprint=%s,status='ok',last_success_at=%s,last_attempt_at=%s,next_due=%s,updated_at=%s WHERE provider='pitchapi' AND entity_type=%s AND entity_id=%s",
            (
                digest(batch),
                instant,
                instant,
                instant + timedelta(days=30),
                instant,
                kind,
                entity_id,
            ),
        )
        if lease:
            ack(store.conn, *lease)
        else:
            # Direct hydration has already completed this pending first-seen job.
            # A leased job belongs to another worker and must remain untouched.
            store.conn.execute(
                "UPDATE ops.fetch_jobs SET state='done',updated_at=%s WHERE lane='reference' AND family=%s AND entity_type=%s AND entity_id=%s AND state='pending'",
                (instant, kind, kind, entity_id),
            )
    return entity_id


def current_key(conn, kind, entity_id, *, lock=False):
    """Only the live owner may use a key. Aliases are for resolving historical reads."""
    _valid(kind, entity_id)
    table = "teams" if kind == "team" else "players"
    row = conn.execute(
        f"""SELECT p.provider_key FROM core.{table} e
            JOIN core.provider_ids p ON p.entity_id=e.id AND p.entity_type=%s
            WHERE e.id=%s AND e.merged_into IS NULL AND p.provider='pitchapi' AND p.is_current"""
        + (" FOR UPDATE OF e,p" if lock else ""),
        (kind, entity_id),
    ).fetchone()
    if not row:
        raise StoreError("UNRESOLVED_REFERENCE")
    return row[0]


def finish_unlinked(conn, kind, entity_id, lease, *, now):
    """Settle a leased profile job whose provider key can no longer be resolved."""
    _valid(kind, entity_id)
    if not lease:
        raise StoreError("LEASE_LOST")
    table = "teams" if kind == "team" else "players"
    with conn.transaction():
        _lock_lease(conn, kind, entity_id, lease)
        # A merge may have moved the key to another entity. Never write a
        # profile outcome to that survivor on behalf of the original job.
        active = conn.execute(
            "SELECT 1 FROM core." + table + " WHERE id=%s AND merged_into IS NULL",
            (entity_id,),
        ).fetchone()
        if active:
            # Keep the error visible. The planner retries failed jobs after
            # a day, so a restored key can be used without manual intervention.
            fail(conn, *lease, "UNRESOLVED_REFERENCE", now=now, retry=False)
        else:
            ack(conn, *lease, now=now)


def record_failure(store, kind, provider_key, code, lease=None, *, now=None, retry=True):
    if (
        kind not in KINDS
        or not isinstance(code, str)
        or not re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", code)
    ):
        raise StoreError("INVALID_PROFILE_FAILURE")
    explicit_time = now is not None
    instant = _at(now)
    with store.conn.transaction():
        entity_id = store.resolve(kind, provider_key)
        _lock_lease(store.conn, kind, entity_id, lease)
        store.conn.execute(
            "INSERT INTO ops.reference_state(provider,entity_type,entity_id,status,last_attempt_at,next_due) VALUES('pitchapi',%s,%s,'error',%s,%s) ON CONFLICT(provider,entity_type,entity_id) DO UPDATE SET status='error',last_attempt_at=EXCLUDED.last_attempt_at,next_due=EXCLUDED.next_due,updated_at=EXCLUDED.last_attempt_at",
            (kind, entity_id, instant, instant + timedelta(hours=1 if retry else 24 * 30)),
        )
        store.conn.execute(
            "INSERT INTO ops.parse_failures(family,entity_type,entity_id,error_code,message) VALUES(%s,%s,%s,%s,%s)",
            (kind, kind, entity_id, code, code),
        )
        if lease:
            fail(
                store.conn,
                *lease,
                code,
                now=instant if explicit_time else None,
                retry=retry,
            )
    return entity_id


def record_unavailable(store, kind, provider_key, lease=None, *, now=None):
    """The provider gives no profile of this entity under the plan in use: nothing failed.
    The job ends, the state says unavailable, and the profile is asked again in 30 days (a
    plan can change)."""
    if kind not in KINDS:
        raise StoreError("INVALID_PROFILE_TARGET")
    instant = _at(now)
    with store.conn.transaction():
        entity_id = store.resolve(kind, provider_key)
        _lock_lease(store.conn, kind, entity_id, lease)
        store.conn.execute(
            "INSERT INTO ops.reference_state(provider,entity_type,entity_id,status,last_attempt_at,next_due) VALUES('pitchapi',%s,%s,'unavailable',%s,%s) ON CONFLICT(provider,entity_type,entity_id) DO UPDATE SET status='unavailable',last_attempt_at=EXCLUDED.last_attempt_at,next_due=EXCLUDED.next_due,updated_at=EXCLUDED.last_attempt_at",
            (kind, entity_id, instant, instant + timedelta(days=30)),
        )
        if lease:
            ack(store.conn, *lease)
    return entity_id


def enqueue_due(conn, *, now=None, limit=100):
    instant = _at(now)
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 1000:
        raise StoreError("INVALID_PROFILE_LIMIT")
    rows = conn.execute(
        """SELECT r.entity_type::text,r.entity_id FROM ops.reference_state r
           WHERE r.provider='pitchapi' AND r.next_due<=%s
             AND EXISTS (SELECT 1 FROM core.provider_ids p
                         WHERE p.entity_type=r.entity_type AND p.entity_id=r.entity_id
                           AND p.provider=r.provider AND p.is_current)
             AND CASE WHEN r.entity_type='team'
                      THEN EXISTS (SELECT 1 FROM core.teams t WHERE t.id=r.entity_id AND t.merged_into IS NULL)
                      ELSE EXISTS (SELECT 1 FROM core.players p WHERE p.id=r.entity_id AND p.merged_into IS NULL)
                 END
             AND NOT EXISTS (SELECT 1 FROM ops.fetch_jobs j
                             WHERE j.family=CASE WHEN r.entity_type='team' THEN 'team'::ops.fetch_family
                                                 ELSE 'player'::ops.fetch_family END
                               AND j.entity_type=r.entity_type AND j.entity_id=r.entity_id
                               AND j.state<>'done')
           ORDER BY r.next_due,r.entity_type,r.entity_id FOR UPDATE OF r SKIP LOCKED LIMIT %s""",
        (instant, limit),
    ).fetchall()
    jobs = []
    for kind, entity_id in rows:
        job = enqueue(
            conn,
            "reference",
            kind,
            entity_type=kind,
            entity_id=entity_id,
            run_after=instant,
        )
        if job is not None:
            jobs.append(job)
    return jobs
