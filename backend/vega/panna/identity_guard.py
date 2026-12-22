"""One private identity baseline, exact key comparisons and additive native batches."""
from uuid import uuid4

# Never export names, external keys, or IDs. One row per provider key is guaranteed
# by the provider PK and the current-key partial unique index. Verify both are live
# before relying on them (including during the first capture).
_INDEXES = """
SELECT count(*)=2 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE i.indrelid='core.provider_ids'::regclass AND i.indisvalid AND i.indisunique
   AND (i.indisprimary OR (c.relname='provider_ids_current' AND i.indpred IS NOT NULL))
"""

# These public calendars name a match by a date and two teams. When the source
# withdraws a fixture, the daily job deletes the match and this key together
# (sources/snapshot.py), and only if no other provider names the match. That is
# not a lost identity. A renamed key on a match that still exists is reported.
_WITHDRAWN = """(b.entity_type='match'
  AND b.provider IN ('open_matchday','openfootball','openligadb','international_results')
  AND NOT EXISTS (SELECT 1 FROM core.matches m WHERE m.id=b.entity_id))"""

# A recorded merge moves the keys of the old entity to the surviving one.
_MERGES = """
 SELECT 'player'::core.entity_type AS entity_type,id AS old_id,merged_into AS new_id FROM core.players WHERE merged_into IS NOT NULL
 UNION ALL SELECT 'team',id,merged_into FROM core.teams WHERE merged_into IS NOT NULL
 UNION ALL SELECT 'match',old_match_id,match_id FROM core.match_redirects
"""

# An operator command approved this exact owner and status (migration 251). A
# later recorded merge of the approved owner carries the key with it.
_CORRECTED = f"""
 SELECT entity_type,provider,provider_key,entity_id,is_current FROM ops.identity_corrected_keys WHERE entity_id IS NOT NULL
 UNION SELECT c.entity_type,c.provider,c.provider_key,m.new_id,c.is_current
 FROM ops.identity_corrected_keys c JOIN ({_MERGES}) m ON m.entity_type=c.entity_type AND m.old_id=c.entity_id
"""
_REMOVED = "SELECT entity_type,provider,provider_key FROM ops.identity_corrected_keys WHERE entity_id IS NULL"


def _approved(key, owner, current):
    """SQL: the live state of a key that no longer matches its reference was approved. Hashed subplans."""
    return f"""CASE WHEN {owner} IS NULL THEN ({key}) IN ({_REMOVED})
             ELSE ({key},{owner},{current}) IN ({_CORRECTED}) END"""


_KEYS = f"""
WITH held AS MATERIALIZED (SELECT * FROM ops.identity_blocked_entities), merges AS ({_MERGES})
SELECT count(original),count(owner),
 count(*) FILTER(WHERE owner IS NULL AND NOT approved),
 count(*) FILTER(WHERE original<>owner AND NOT approved),
 count(*) FILTER(WHERE was_current AND NOT is_current AND NOT approved),
 count(*) FILTER(WHERE NOT was_current AND is_current AND NOT approved),
 count(*) FILTER(WHERE was_current AND NOT withheld AND blocked),
 count(*) FILTER(WHERE was_current AND withheld AND NOT blocked),
 count(*) FILTER(WHERE original IS NOT NULL AND owner IS NOT NULL AND redirected IS DISTINCT FROM merged),
 count(*) FILTER(WHERE original IS NULL AND registered),
 count(*) FILTER(WHERE original IS NULL AND NOT registered),
 count(*) FILTER(WHERE original IS NOT NULL AND provider='opta' AND
   (reverted OR NOT approved AND (owner IS NULL OR was_current<>is_current OR (original<>owner AND NOT followed_merge)))),
 count(*) FILTER(WHERE approved),
 count(*) FILTER(WHERE reverted)
FROM (
 SELECT provider,b.entity_id AS original,k.entity_id AS owner,b.is_current AS was_current,k.is_current,
        b.withheld,b.redirected,
        (k.entity_type,k.entity_id) IN (SELECT entity_type,entity_id FROM held)
         OR (k.entity_type,k.provider,k.provider_key) IN (
            SELECT entity_type,provider,provider_key FROM ops.identity_review WHERE status='ignored'
         ) AS blocked,
        (k.entity_type,k.entity_id) IN (SELECT entity_type,entity_id FROM held WHERE redirected) AS merged,
        CASE WHEN b.entity_id IS NULL THEN (k.entity_type,k.provider,k.provider_key,k.entity_id) IN (
            SELECT entity_type,provider,provider_key,entity_id FROM ops.native_identity_additions
        ) END AS registered,
        CASE WHEN b.entity_id<>k.entity_id THEN
            (k.entity_type,b.entity_id,k.entity_id) IN (SELECT * FROM merges) END AS followed_merge,
        CASE WHEN b.entity_id IS NOT NULL AND (b.entity_id,b.is_current) IS DISTINCT FROM (k.entity_id,k.is_current) THEN
            {_approved("entity_type,provider,provider_key", "k.entity_id", "k.is_current")}
        ELSE false END AS approved,
        -- Back in the sealed state after a correction: the wrong link returned without a command.
        CASE WHEN (b.entity_id,b.is_current)=(k.entity_id,k.is_current)
              AND (entity_type,provider,provider_key) IN (SELECT entity_type,provider,provider_key FROM ops.identity_corrected_keys)
             THEN NOT {_approved("entity_type,provider,provider_key", "k.entity_id", "k.is_current")}
        ELSE false END AS reverted
 FROM (SELECT * FROM ops.identity_baseline_keys b
       WHERE NOT {_WITHDRAWN} ORDER BY entity_type,provider,provider_key OFFSET 0) b
 FULL JOIN (SELECT * FROM core.provider_ids ORDER BY entity_type,provider,provider_key OFFSET 0) k
    USING(entity_type,provider,provider_key)
 OFFSET 0
) keys
"""
_FIELDS = ("baseline_keys", "current_keys", "missing", "reassigned", "demoted", "reactivated",
           "hidden", "unblocked", "redirects_changed", "batch_additions", "concurrent_additions",
           "opta_keys_lost", "corrected", "reverted")
_DECISIONS = """
SELECT n, n - (
  SELECT count(*) FROM ops.identity_live_decisions d
  JOIN LATERAL (
    SELECT decision FROM ops.identity_baseline_decisions b WHERE b.family=d.family AND b.k=d.k LIMIT 1
  ) original ON original.decision=d.decision
) FROM (SELECT count(*) n FROM ops.identity_baseline_decisions) snapshot
"""
_NAMES = """
SELECT count(*),count(*) FILTER(WHERE n.entity_id IS NULL)
FROM (SELECT entity_type,entity_id,normalized FROM ops.identity_baseline_names
      ORDER BY entity_type,entity_id,normalized OFFSET 0) b
LEFT JOIN (SELECT entity_type,entity_id,normalized FROM core.entity_names
           ORDER BY entity_type,entity_id,normalized OFFSET 0) n USING(entity_type,entity_id,normalized)
"""
# Mirror ops.identity_live_keys on just the additions. Joining the whole view
# here can hash the entire registry a second time. Blocked entities include
# redirects and cross-provider disputes, while ignored aliases are key-only.
_BATCH = """
SELECT count(*) FILTER(WHERE a.retired_at IS NULL AND
       (p.entity_id IS DISTINCT FROM a.entity_id OR NOT p.is_current
        OR (a.entity_type,a.entity_id) IN (SELECT entity_type,entity_id FROM ops.identity_blocked_entities)
        OR (a.entity_type,a.provider,a.provider_key) IN (
            SELECT entity_type,provider,provider_key FROM ops.identity_review WHERE status='ignored'
        ))),
       count(*) FILTER(WHERE a.retired_at IS NOT NULL AND p.is_current),
       count(*) FILTER(WHERE a.retired_at IS NOT NULL),count(DISTINCT a.batch)
FROM ops.native_identity_additions a LEFT JOIN core.provider_ids p USING(entity_type,provider,provider_key)
"""

# The bindings this import wrote, whatever their entity's later quarantine or merge.
_BATCH_KEYS = f"""
SELECT count(*) FROM ops.native_identity_additions a LEFT JOIN core.provider_ids p USING(entity_type,provider,provider_key)
WHERE (p.entity_id IS NULL OR p.is_current<>(a.retired_at IS NULL)
   OR (p.entity_id<>a.entity_id AND (a.entity_type,a.entity_id,p.entity_id) NOT IN (SELECT * FROM ({_MERGES}) merges)))
  AND NOT {_approved("a.entity_type,a.provider,a.provider_key", "p.entity_id", "p.is_current")}
"""


# Run only for failed operator audits. A missing row is already a failure. A
# NULL key on the right of a join cannot establish a second, changed redirect.
_MISSING = f"""
WITH absent AS MATERIALIZED (
 SELECT b.entity_type,b.provider,b.entity_id,b.is_current
 FROM ops.identity_baseline_keys b
 WHERE NOT {_WITHDRAWN}
   AND NOT EXISTS (SELECT 1 FROM core.provider_ids p
     WHERE (p.entity_type,p.provider,p.provider_key)=(b.entity_type,b.provider,b.provider_key))
   AND (b.entity_type,b.provider,b.provider_key) NOT IN ({_REMOVED})
 ORDER BY b.entity_type,b.provider,b.provider_key LIMIT 100
)
SELECT b.entity_type::text,b.provider::text,b.is_current,
 CASE b.entity_type
   WHEN 'competition' THEN EXISTS (SELECT 1 FROM core.competitions WHERE id=b.entity_id)
   WHEN 'match' THEN EXISTS (SELECT 1 FROM core.matches WHERE id=b.entity_id)
   WHEN 'player' THEN EXISTS (SELECT 1 FROM core.players WHERE id=b.entity_id)
   WHEN 'team' THEN EXISTS (SELECT 1 FROM core.teams WHERE id=b.entity_id)
   WHEN 'coach' THEN EXISTS (SELECT 1 FROM core.coaches WHERE id=b.entity_id)
   WHEN 'venue' THEN EXISTS (SELECT 1 FROM core.venues WHERE id=b.entity_id)
   WHEN 'referee' THEN EXISTS (SELECT 1 FROM core.referees WHERE id=b.entity_id)
   WHEN 'asset' THEN EXISTS (SELECT 1 FROM core.assets WHERE id=b.entity_id)
 END,
 EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type=b.entity_type
         AND p.entity_id=b.entity_id AND p.provider=b.provider AND p.is_current), count(*)
FROM absent b GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5
"""


def baseline_report(conn, *, create=False, inventory=True):
    """Seal once with a single consistent DB snapshot. No refresh or replacement."""
    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ" if create else
                     "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        conn.execute("SET LOCAL lock_timeout='2s'")
        conn.execute("SET LOCAL TIME ZONE 'UTC'")
        return check_snapshot(conn, create=create, inventory=inventory)


def check_snapshot(conn, *, create=False, inventory=False):
    """Use the caller's repeatable snapshot, including any still-uncommitted repair."""
    result = {"event": "identity_baseline" if create else "identity_verify", "version": 1, "ok": False}
    if not conn.execute(_INDEXES).fetchone()[0]:
        return {**result, "reason": "identity_constraints_missing"}
    if create:
        conn.execute("SELECT ops.freeze_identity()")
    snapshot = conn.execute("SELECT baseline_id::text,sealed_at FROM ops.identity_baseline").fetchone()
    if not snapshot:
        return {**result, "reason": "baseline_missing"}
    result.update(baseline_id=snapshot[0], sealed_at=snapshot[1].isoformat(), duplicates=0)
    result.update(zip(_FIELDS, conn.execute(_KEYS).fetchone(), strict=True))
    result["baseline_decisions"], result["decisions_changed"] = conn.execute(_DECISIONS).fetchone()
    result["baseline_names"], result["names_lost"] = conn.execute(_NAMES).fetchone()
    result["batch_losses"], result["batch_reactivated"], result["retired"], result["batches"] = (
        conn.execute(_BATCH).fetchone())
    # batch_additions covers every run since the seal. Count this job
    # separately in the same snapshot, including on an unchanged replay.
    result["run_additions"] = conn.execute("""
        SELECT count(*) FROM ops.native_identity_additions
        WHERE batch=nullif(current_setting('vega.native_identity_batch',true),'')::uuid
    """).fetchone()[0]
    result["held_proposals"] = conn.execute("SELECT count(*) FROM ops.native_identity_conflicts").fetchone()[0]
    if inventory:
        if result["missing"]:
            result["missing_inventory"] = [
                dict(kind=kind, provider=provider, current=current, owner_exists=owner, replacement=replacement, count=n)
                for kind, provider, current, owner, replacement, n in conn.execute(_MISSING)
            ]
            result["missing_inventory_complete"] = result["missing"] <= 100
        result["native_inventory"] = [
            {"kind": kind, "provider": provider, "added": added, "retired": retired}
            for kind, provider, added, retired in conn.execute("""
                SELECT entity_type::text,provider::text,count(*),count(retired_at)
                FROM ops.native_identity_additions
                GROUP BY entity_type,provider ORDER BY 1,2
            """)]
        result["by_kind"] = {k: {"total": n, "current": c, "withheld": w} for k, n, c, w in conn.execute(
            """SELECT entity_type::text,count(*),count(*) FILTER(WHERE is_current),
                      count(*) FILTER(WHERE withheld AND is_current) FROM ops.identity_baseline_keys GROUP BY entity_type""")}
        result["ledger"] = dict(conn.execute(
            "SELECT family,count(*) FROM ops.identity_baseline_decisions GROUP BY family"))
    result["ok"] = not any(result[k] for k in (
        "missing", "reassigned", "demoted", "reactivated", "hidden", "unblocked", "redirects_changed", "decisions_changed",
        "names_lost", "batch_losses", "batch_reactivated", "reverted"))
    return result


class IdentityChanged(RuntimeError):
    def __init__(self, report):
        super().__init__("Opta identity registry missing or changed; native identity publication stopped")
        self.report = report


def require_preserved(conn):
    """Check before and after the sync. Keep the same batch across commits.

    Stop only when Opta bindings themselves are no longer what we sealed or
    wrote. Everything else in the audit (a new Wikidata key, a Transfermarkt
    dispute, a merge) is ordinary work by other jobs. The session triggers stop
    this import from rewriting it, and native_holds withholds the entities in
    question one by one. Report that drift without losing a night of data.
    A wrong Opta key that an operator corrected with a supported command is
    expected in its corrected state (ops.identity_corrections).
    """
    report = baseline_report(conn, inventory=False)
    if "opta_keys_lost" not in report:
        raise IdentityChanged(report)
    report["batch_keys_lost"] = conn.execute(_BATCH_KEYS).fetchone()[0]
    if report["opta_keys_lost"] or report["batch_keys_lost"]:
        raise IdentityChanged(report)
    current = conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'')").fetchone()[0]
    if not current:
        current = str(uuid4())
        conn.execute("SELECT set_config('vega.native_identity_batch',%s,false)", (current,))
    return {**report, "batch": current, "drift": not report["ok"]}
