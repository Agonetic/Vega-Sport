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

_KEYS = """
SELECT count(*) FILTER(WHERE b.entity_id IS NOT NULL),
 count(*) FILTER(WHERE k.entity_id IS NOT NULL),
 count(*) FILTER(WHERE k.entity_id IS NULL),
 count(*) FILTER(WHERE b.entity_id<>k.entity_id),
 count(*) FILTER(WHERE b.is_current AND NOT k.is_current),
 count(*) FILTER(WHERE NOT b.is_current AND k.is_current),
 count(*) FILTER(WHERE b.is_current AND NOT b.withheld AND k.withheld),
 count(*) FILTER(WHERE b.is_current AND b.withheld AND NOT k.withheld),
 count(*) FILTER(WHERE b.entity_id IS NULL AND a.batch IS NOT NULL),
 count(*) FILTER(WHERE b.entity_id IS NULL AND a.batch IS NULL)
FROM ops.identity_baseline_keys b FULL JOIN ops.identity_live_keys k USING(entity_type,provider,provider_key)
LEFT JOIN ops.native_identity_additions a ON (a.entity_type,a.provider,a.provider_key,a.entity_id)
    =(k.entity_type,k.provider,k.provider_key,k.entity_id)
"""
_FIELDS = ("baseline_keys", "current_keys", "missing", "reassigned", "demoted", "reactivated",
           "hidden", "unblocked", "batch_additions", "concurrent_additions")
_DECISIONS = """
SELECT count(*), count(*) FILTER(WHERE d.decision IS DISTINCT FROM b.decision)
FROM ops.identity_baseline_decisions b LEFT JOIN ops.identity_live_decisions d USING(family,k)
"""
_NAMES = """
SELECT count(*),count(*) FILTER(WHERE n.entity_id IS NULL)
FROM ops.identity_baseline_names b LEFT JOIN core.entity_names n USING(entity_type,entity_id,normalized)
"""
_BATCH = """
SELECT count(*) FILTER(WHERE a.retired_at IS NULL AND
       (p.entity_id IS DISTINCT FROM a.entity_id OR NOT p.is_current)),
       count(*) FILTER(WHERE a.retired_at IS NOT NULL AND p.is_current),
       count(*) FILTER(WHERE a.retired_at IS NOT NULL),count(DISTINCT a.batch)
FROM ops.native_identity_additions a LEFT JOIN core.provider_ids p USING(entity_type,provider,provider_key)
"""


def baseline_report(conn, *, create=False):
    """Seal once with a single consistent DB snapshot. No refresh or replacement."""
    result = {"event": "identity_baseline" if create else "identity_verify", "version": 1, "ok": False}
    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ" if create else
                     "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        conn.execute("SET LOCAL lock_timeout='2s'")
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
        result["held_proposals"] = conn.execute("SELECT count(*) FROM ops.native_identity_conflicts").fetchone()[0]
        result["by_kind"] = {k: {"total": n, "current": c, "withheld": w} for k, n, c, w in conn.execute(
            """SELECT entity_type::text,count(*),count(*) FILTER(WHERE is_current),
                      count(*) FILTER(WHERE withheld AND is_current) FROM ops.identity_baseline_keys GROUP BY entity_type""")}
        result["ledger"] = dict(conn.execute(
            "SELECT family,count(*) FROM ops.identity_baseline_decisions GROUP BY family"))
        result["ok"] = not any(result[k] for k in (
            "missing", "reassigned", "demoted", "reactivated", "hidden", "unblocked", "decisions_changed",
            "names_lost", "batch_losses", "batch_reactivated"))
        return result


class IdentityChanged(RuntimeError):
    def __init__(self, report):
        super().__init__("identity baseline missing or changed; native identity publication stopped")
        self.report = report


def require_preserved(conn):
    """Check before and after the sync. Keep the same batch across commits."""
    report = baseline_report(conn)
    if not report["ok"]:
        raise IdentityChanged(report)
    current = conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'')").fetchone()[0]
    if not current:
        current = str(uuid4())
        conn.execute("SELECT set_config('vega.native_identity_batch',%s,false)", (current,))
    return {**report, "batch": current}
