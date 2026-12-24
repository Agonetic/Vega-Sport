"""Keep a stable Open Matchday fixture key while the source changes the scheduled day.

The date is part of a file locator. Each later locator keeps the same owner.
Only aliases with an explicit schedule decision can be used to read that file.
"""
from datetime import date
from hashlib import sha256

from . import SourceError


def _conflict():
    raise SourceError("SNAPSHOT_CHANGED", "fixture date conflicts with an existing identity")


def by_observed_date(conn, before, incoming):
    """Present the file's actual locator to the snapshot guards without rotating any identity."""
    possible = [key for m in before.values() for provider, key, current in m["keys"]
                if provider == "open_matchday" and not current]
    if not possible:
        return before
    approved = set(conn.execute(
        """SELECT p.entity_id,p.provider_key FROM ops.provider_links p
           WHERE p.entity_type='match' AND p.provider='open_matchday' AND p.provider_key=ANY(%s)
             AND p.rule='fixture_reschedule' AND p.quarantined_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM ops.identity_guard_blocks g WHERE g.entity_type='match'
                 AND g.provider='open_matchday' AND g.provider_key=p.provider_key)
             AND NOT EXISTS (SELECT 1 FROM ops.identity_review r WHERE r.entity_type='match'
                 AND r.provider='open_matchday' AND r.provider_key=p.provider_key)
           FOR SHARE OF p""", (possible,)).fetchall())
    observed = {}
    for canonical, m in before.items():
        aliases = {key for provider, key, current in m["keys"] if provider == "open_matchday" and not current}
        chosen = canonical
        if aliases:
            prefix = canonical.split(":", 2)[:2]
            def locator(day):
                return ":".join([*prefix, str(day)]) + "|" + m["home_team_name"] + "|" + m["away_team_name"]

            keys = {key for key in aliases if (m["id"], key) in approved} | {canonical}
            chosen = locator(m["match_date"])
            if chosen not in keys or any(key != locator(key.split(":", 2)[-1].split("|")[0]) for key in keys):
                _conflict()
            present = keys.intersection(incoming)
            if len(present) > 1 or (present and m["status"] != "not_started" and chosen not in present):
                _conflict()
            # A fixture can move back to an observed date. A finished result
            # cannot move or be downgraded by mentioning another locator.
            if present and m["status"] == "not_started":
                chosen, = present
            if chosen != canonical:
                m = dict(m, schedule_alias=chosen)
        if chosen in observed:
            _conflict()
        observed[chosen] = m
    return observed


def _record(conn, mid, key):
    if conn.execute(
        """SELECT 1 FROM ops.identity_guard_blocks WHERE entity_type='match'
           AND provider='open_matchday' AND provider_key=%s
           UNION ALL SELECT 1 FROM ops.identity_review WHERE entity_type='match'
           AND provider='open_matchday' AND provider_key=%s
           UNION ALL SELECT 1 FROM ops.identity_baseline_keys WHERE entity_type='match'
           AND provider='open_matchday' AND provider_key=%s LIMIT 1""", (key, key, key)
    ).fetchone():
        _conflict()
    if not conn.execute(
        """INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
           VALUES ('match','open_matchday',%s,%s,'fixture_reschedule') ON CONFLICT DO NOTHING""",
        (key, mid)
    ).rowcount:
        _conflict()


def add_date(conn, found, key):
    """Called after snapshot._claim locks the observed owner and keys."""
    mid = found["id"]
    _record(conn, mid, key)
    if not conn.execute(
        """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
           VALUES ('match','open_matchday',%s,%s,false) ON CONFLICT DO NOTHING""", (key, mid)
    ).rowcount:
        _conflict()
    return dict(found, keys=[*found["keys"], ["open_matchday", key, False]])


def restore_date(conn, proof):
    """Operator only. Reverse one legacy in-place rename on the original match.

    The proof is SHA256 of the independently reviewed pair of complete public
    locators separated by LF. Retain the new date for file lookup, with its own
    provenance. Never change the fixture, date, score, public ID or original seal.
    """
    from ..panna.identity_guard import check_snapshot

    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        conn.execute("SET LOCAL lock_timeout='2s'")
        conn.execute("SET LOCAL TIME ZONE 'UTC'")
        report = check_snapshot(conn)
        if report["ok"]:
            return "unchanged"
        if report.get("missing") != 1:
            _conflict()
        candidates = conn.execute(
            """SELECT b.provider_key,p.provider_key,m.id,cs.cup_key,m.match_date,m.home_team_name,m.away_team_name
               FROM ops.identity_baseline_keys b
               JOIN core.matches m ON m.id=b.entity_id
               JOIN core.competition_seasons cs ON cs.id=m.competition_season_id
               JOIN core.provider_ids p ON p.entity_type='match' AND p.provider=b.provider
                    AND p.entity_id=b.entity_id AND p.is_current
               WHERE b.entity_type='match' AND b.provider='open_matchday' AND b.is_current
                 AND NOT b.withheld AND NOT b.redirected AND b.provider_key<>p.provider_key
                 AND m.source='open_matchday' AND m.status='not_started'
                 AND NOT EXISTS (SELECT 1 FROM core.provider_ids k WHERE k.entity_type='match'
                     AND k.provider='open_matchday' AND k.provider_key=b.provider_key)
                 AND NOT EXISTS (SELECT 1 FROM core.provider_ids k WHERE k.entity_type='match'
                     AND k.entity_id=m.id AND (k.provider<>p.provider OR k.provider_key<>p.provider_key))
               LIMIT 2 FOR UPDATE OF m,p"""
        ).fetchall()
        if len(candidates) != 1:
            _conflict()
        old, new, mid, edition, day, home, away = candidates[0]
        if sha256((old + "\n" + new).encode()).hexdigest() != proof:
            _conflict()
        prefix = edition.removeprefix("open-matchday:")
        original_day = date.fromisoformat(old.split(":", 2)[-1].split("|")[0])
        if (prefix == edition or original_day == day or old != f"{prefix}:{original_day}|{home}|{away}"
                or new != f"{prefix}:{day}|{home}|{away}"):
            _conflict()
        if conn.execute(
            """SELECT 1 FROM ops.provider_links WHERE entity_type='match' AND provider='open_matchday'
               AND provider_key=%s AND (entity_id<>%s OR quarantined_at IS NOT NULL)
               UNION ALL SELECT 1 FROM ops.identity_guard_blocks WHERE entity_type='match'
                 AND provider='open_matchday' AND provider_key=%s
               UNION ALL SELECT 1 FROM ops.identity_review WHERE entity_type='match'
                 AND provider='open_matchday' AND provider_key=%s LIMIT 1""", (old, mid, old, old)
        ).fetchone():
            _conflict()
        _record(conn, mid, new)
        if conn.execute("""UPDATE core.provider_ids SET is_current=false,updated_at=now()
                           WHERE entity_type='match' AND provider='open_matchday' AND provider_key=%s
                             AND entity_id=%s AND is_current""", (new, mid)).rowcount != 1:
            _conflict()
        conn.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                        VALUES ('match','open_matchday',%s,%s)""", (old, mid))
        if not check_snapshot(conn)["ok"]:
            _conflict()
        return "restored"
