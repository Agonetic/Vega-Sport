"""Aggregate coverage of the Agonetic registry with no dependency on a remote release.

Count current keys, not provider rows or name matches. The registry has a unique
current key per (type, entity, provider). Provenance records describe direct
claims only. Upstream attributes may themselves be derived from other sources.
"""
from .reep import _has_reep_links_table, _load_entity_guard_state

TARGETS = {
    "team": ("pitchapi", "transfermarkt", "uefa", "fifa", "wikidata", "fbref", "understat"),
    "player": ("pitchapi", "transfermarkt", "wikidata", "fbref", "understat"),
    "match": ("pitchapi", "fbref", "understat"),
}

CURRENT = """SELECT entity_id, provider::text, provider_key FROM core.provider_ids
             WHERE entity_type = %s AND provider = ANY(%s::core.provider[]) AND is_current"""


def _cohort(conn, kind, targets):
    guard = _load_entity_guard_state(conn, kind)

    def lineage(eid, provider, key):
        pair = provider, key
        if eid in guard.blocked_entity_ids or pair in guard.ignored_review_keys:
            return "withheld"
        return "reep" if pair in guard.reep_created_keys else "unattributed_to_reep"

    with conn.cursor(name="coverage_base") as cur:
        cur.execute(CURRENT, (kind, ["opta"]))
        opta = {eid: lineage(eid, provider, key) for eid, provider, key in cur}
    counts = {p: dict(unattributed_to_reep=0, reep=0, withheld=0, absent=len(opta)) for p in targets}
    with conn.cursor(name="coverage_targets") as cur:
        cur.execute(CURRENT, (kind, list(targets)))
        for eid, provider, key in cur:
            if eid not in opta:
                continue
            sides = (opta[eid], lineage(eid, provider, key))
            status = "withheld" if "withheld" in sides else "reep" if "reep" in sides else "unattributed_to_reep"
            counts[provider][status] += 1
            counts[provider]["absent"] -= 1
    return {"current_opta": len(opta), "providers": counts}


def snapshot(conn):
    """Report only counts, in one consistent snapshot, without claiming links or recording a sync."""
    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        conn.execute("SET LOCAL lock_timeout = '2s'")
        if not _has_reep_links_table(conn):
            raise RuntimeError("Missing identity provenance ledger")
        return {"event": "opta_coverage",
                "entities": {kind: _cohort(conn, kind, targets) for kind, targets in TARGETS.items()}}
