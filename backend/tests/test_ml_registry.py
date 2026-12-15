"""PostgreSQL regression cases for the release DAG.

An eligible sibling, earlier pass, unchanged status, empty registration, direct
UPDATE or an idempotent retry must not hide an ancestor's loss of eligibility.
Exercise both permission APIs, research boundaries, concurrent mutation, audit
atomicity and a shared DAG whose number of paths dwarfs its number of releases.
"""

from dataclasses import replace
from pathlib import Path
import sys
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_ml_shadow_registry as fixture  # noqa: E402
from test_ml_shadow_registry import (  # noqa: E402
    _GATE, _GATES, _REGISTER, _SHADOW, _TRANSITION, _digest, _gate, _gate_args, _transition_args,
)
from vega import ml_registry as registry  # noqa: E402


class ReleaseLineagePgTest(fixture.RegistryPgFixture):
    def release(self, *parents, status="prospective_active", uses=(_SHADOW,), policy=None):
        manifest = replace(self.make_manifest(parents=parents, policy=policy),
                           scientific_status=status, permitted_uses=uses)
        gates = {gate for use in uses for gate in manifest.manifest_payload["required_gates"][use]}
        self.admit(manifest, expected_manifest_sha256=manifest.manifest_sha256,
                   gate_results=[_gate(name) for name in sorted(gates)])
        return manifest.release_id

    def change(self, rid, status, uses=()):
        return registry.transition_release(self.db, release_id=rid, scientific_status=status,
                                           permitted_uses=uses, reason=status, evidence_sha256=_digest(status))

    def late_loss(self, *, depth, failure=None, terminal=None):
        ancestor = self.release()
        parent = ancestor
        for _ in range(depth - 1):
            parent = self.release(parent)
        sibling = self.release()
        self.rid = child = self.release(sibling, parent)
        staged = self.release(parent, status="registered", uses=())
        for gate in _GATES:
            self.x(_GATE, _gate_args(staged, name=gate))
        self.verify(allowed=True, rid=child)
        before = self.state()
        if failure:
            result = _gate(failure, "fail", "late_cohort")
            for expected in ("recorded", "already_recorded"):
                self.assertEqual(registry.record_gate_result(self.db, release_id=ancestor, **result), expected)
            event = ("gate_recorded", f"{failure}:late_cohort=fail", "prospective_active", [_SHADOW])
        else:
            self.assertTrue(self.change(ancestor, terminal))
            self.assertFalse(self.change(ancestor, terminal))
            event = (terminal, terminal, terminal, [])
        self.assertEqual(self.x("""
            SELECT event_type,reason,scientific_status,permitted_uses FROM ml_shadow.release_events
            WHERE release_id=%s AND reason=%s""", (ancestor, event[1])).fetchall(), [event])
        self.assertEqual(self.x("SELECT scientific_status FROM ml_shadow.model_releases WHERE release_id=%s",
                                (ancestor,)).fetchone(), (event[2],))
        with self.db.transaction():
            self.x("SET LOCAL ROLE vega_ml_inference")
            self.verify(allowed=True, rid=sibling)
            self.verify(rid=child)
            self.assertEqual(self.x("SELECT blocked,invalid_parents FROM ml_shadow.release_evidence(%s,%s)",
                                    (child, _SHADOW)).fetchone(), (False, True))
        self.reject_sql(_TRANSITION, _transition_args(child))  # same-state retry
        self.reject_sql(_TRANSITION, _transition_args(staged))  # actual promotion
        with self.assertRaises(registry.ReleasePermissionError):
            self.change(staged, "prospective_active", [_SHADOW])
        with self.db.transaction():
            self.x("RESET ROLE")
            self.reject_sql("""UPDATE ml_shadow.model_releases SET scientific_status='prospective_active',
                               permitted_uses='{prospective_shadow}' WHERE release_id=%s""", (staged,))
        self.assertEqual(self.state(), before)
        fresh = self.make_manifest(parents=(parent,))
        self.reject_sql(_REGISTER, self.register_args(fresh))
        with self.assertRaises(registry.GateAValidationError):
            self.admit(fresh, expected_manifest_sha256=fresh.manifest_sha256)
        self.reject_sql(_GATE, _gate_args(child, scope="new_pass"))
        # A broken dependency must never suppress negative evidence or retirement.
        self.assertTrue(self.x(_GATE, _gate_args(child, result="fail", scope="new_fail")).fetchone()[0])
        self.assertTrue(self.change(child, "revoked"))

    def test_parent_fails_required_gate_without_status_change(self):
        self.late_loss(depth=1, failure="gate_b")

    def test_grandparent_fails_required_gate_without_status_change(self):
        self.late_loss(depth=2, failure="gate_a")

    def test_grandparent_deprecated(self):
        self.late_loss(depth=2, terminal="deprecated")

    def test_grandparent_revoked(self):
        self.late_loss(depth=2, terminal="revoked")

    def test_explicit_historical_and_replay_uses_cannot_authorize_each_other_or_serving(self):
        for use, other in (("historical_asof", "retrospective_research"),
                           ("retrospective_research", "historical_asof")):
            with self.subTest(use=use):
                root = self.release(status="retrospective_only", uses=[use], policy={use: ["gate_a"]})
                mid = self.release(root, status="retrospective_only", uses=[use])
                rid = self.release(mid, status="retrospective_only", uses=[use])
                self.verify(use, True, rid)
                for gate in (*_GATES[1:], "gate_e"):
                    self.x(_GATE, _gate_args(rid, name=gate))
                for status, uses in (("retrospective_only", [other]), ("prospective_active", [_SHADOW]),
                                     ("prospective_active", [_SHADOW, "live_inference"]),
                                     ("shadow_admitted", ["completed_match_serving"]),
                                     ("promoted", ["public_serving"])):
                    self.reject_sql(_TRANSITION, _transition_args(rid, status, uses))
                    self.verify(uses[-1], False, rid)
                self.verify(use, True, rid)
                # Even a gate outside the narrow historical policy cannot launder a known failure.
                self.x(_GATE, _gate_args(root, name="gate_d", result="fail"))
                self.verify(use, False, rid)
                self.reject_sql(_TRANSITION, _transition_args(rid, "retrospective_only", [use]))

    def test_ungranted_parent_rejected_and_withdrawal_invalidates_descendants(self):
        use = "completed_match_serving"
        root = self.release(status="registered", uses=())
        with self.assertRaises(registry.ReleasePermissionError):
            self.release(root, status="shadow_admitted", uses=[use])
        self.x(_GATE, _gate_args(root))
        self.assertTrue(self.change(root, "shadow_admitted", [use]))
        mid = self.release(root, status="shadow_admitted", uses=[use])
        child = self.release(mid, status="shadow_admitted", uses=[use])
        self.verify(use, True, child)
        self.assertTrue(self.change(root, "retrospective_only", ["historical_asof"]))
        self.verify(use, False, child)
        self.reject_sql(_TRANSITION, _transition_args(child, "shadow_admitted", [use]))

    def test_manifest_specific_failure_and_staged_retry(self):
        policy = {"historical_asof": ["gate_a", "replay_integrity"]}
        root = self.release(status="retrospective_only", uses=["historical_asof"], policy=policy)
        mid = self.release(root, status="retrospective_only", uses=["historical_asof"])
        child = self.make_manifest(parents=(mid,))
        self.x(_REGISTER, self.register_args(child))
        self.x(_GATE, _gate_args(root, name="replay_integrity", result="fail", scope="audit"))
        self.reject_sql(_REGISTER, self.register_args(child))
        self.reject_sql(_TRANSITION, _transition_args(child.release_id, "registered", []))
        self.verify("historical_asof", False, mid)

    def test_public_and_live_permissions_are_independent_even_with_all_passes(self):
        public = "public_serving"
        live = "live_inference"
        uses = [public, _SHADOW]
        root = self.release(status="promoted", uses=uses)
        child = self.release(root, status="promoted", uses=uses)
        self.verify(public, True, child)
        self.reject_sql(_TRANSITION, _transition_args(child, "promoted", [*uses, live]))
        self.assertTrue(self.change(root, "promoted", [*uses, live]))
        self.assertTrue(self.change(child, "promoted", [*uses, live]))
        self.verify(live, True, child)
        self.x(_GATE, _gate_args(root, name="gate_e", result="fail", scope="audit"))
        for use in (public, live, _SHADOW):
            self.verify(use, False, child)

    def test_duplicate_self_and_missing_edges_rejected_by_sql(self):
        parent = self.release()
        for parents in ((parent, parent), (uuid4(),), (self.rid,)):
            m = replace(self.make_manifest(parents=parents), release_id=self.rid)
            self.reject_sql(_REGISTER, self.register_args(m))
            self.assertIsNone(self.state())

    def test_raw_staging_insert_cannot_skip_ancestry_or_create_cycle(self):
        root = self.release()
        mid = self.release(root)
        self.change(root, "revoked")
        self.x("RESET ROLE")
        # Both rows are visible to AFTER INSERT. A cyclic graph must fail, not loop forever.
        statement = """
            INSERT INTO ml_shadow.model_releases
            SELECT (jsonb_populate_record(r, jsonb_build_object(
                'release_id', edge.id, 'parent_release_ids', ARRAY[edge.parent],
                'scientific_status', 'registered', 'permitted_uses', '{}'::text[],
                'manifest_payload', uuid_send(edge.id), 'manifest_sha256', sha256(uuid_send(edge.id))
            ))).* FROM ml_shadow.model_releases r, unnest(%s::uuid[], %s::uuid[]) edge(id,parent)
            WHERE r.release_id=%s"""
        left, right = uuid4(), uuid4()
        with self.db.transaction():
            self.x("SET LOCAL statement_timeout='2s'")
            self.reject_sql(statement, ([left], [mid], root))
            self.reject_sql(statement, ([left, right], [right, left], root))

    def test_concurrent_grandparent_failure_serializes_with_promotion(self):
        root = self.release()
        child = self.release(self.release(root), status="registered", uses=())
        for gate in _GATES:
            self.x(_GATE, _gate_args(child, name=gate))
        with fixture.psycopg.connect(fixture.DSN, autocommit=True) as other:
            other.execute("SET ROLE vega_ml_release_admin")
            other.execute("SET lock_timeout='150ms'")
            with self.db.transaction():
                self.assertTrue(self.change(child, "prospective_active", [_SHADOW]))
                with self.assertRaises(fixture.psycopg.errors.LockNotAvailable):
                    other.execute(_GATE, _gate_args(root, result="fail", scope="concurrent"))
            other.execute(_GATE, _gate_args(root, result="fail", scope="concurrent"))
        self.verify(rid=child)

    def test_shared_ancestors_once_parity_no_spills_and_noop_xmin(self):
        with self.db.transaction():
            parents = [self.release()]
            expected = parents.copy()
            for _ in range(12):
                parents = [self.release(*parents), self.release(*parents)]
                expected.extend(parents)
            self.rid = self.release(*parents)
        # Compare across transactions so even a same-value UPDATE would change xmin.
        before = self.state()
        self.assertFalse(self.change(self.rid, "prospective_active", [_SHADOW]))
        self.assertEqual(self.state(), before)
        with self.db.transaction(force_rollback=True):
            self.x("SET LOCAL work_mem='4MB'")
            self.x("RESET ROLE")
            # Fill unrelated pages so scanning the entire registry per edge would
            # exceed the buffer budget. Only the graph above uses real admissions.
            self.x("""INSERT INTO ml_shadow.model_releases
                    (release_id,program,model_version,git_sha,schema_version,trained_through,frozen_at,
                     manifest_sha256,manifest_payload,required_gates,artifact_uri,artifact_sha256,
                     feature_schema_sha256,registry_sha256,runtime_digest,parent_release_ids,
                     scientific_status,permitted_uses)
                SELECT gen_random_uuid(),'unrelated',model_version,git_sha,schema_version,trained_through,frozen_at,
                       sha256(int4send(n)),int4send(n),required_gates,artifact_uri,artifact_sha256,
                       feature_schema_sha256,registry_sha256,runtime_digest,'{}','registered','{}'
                FROM ml_shadow.model_releases, generate_series(1,10000) n WHERE release_id=%s""", (self.rid,))
            self.x("""INSERT INTO ml_shadow.release_gate_results
                    (release_id,gate_name,scope,result,metric,evidence_sha256,evaluated_at)
                SELECT r.release_id,g.gate_name,g.scope,CASE WHEN g.gate_name='gate_b' THEN 'fail' ELSE 'pass' END,
                       g.metric,g.evidence_sha256,g.evaluated_at
                FROM ml_shadow.model_releases r CROSS JOIN ml_shadow.release_gate_results g
                WHERE r.program='unrelated' AND g.release_id=%s""", (self.rid,))
            self.x("ANALYZE ml_shadow.model_releases")
            self.x("ANALYZE ml_shadow.release_gate_results")
            self.x("SET LOCAL ROLE vega_ml_inference")
            self.verify(allowed=True)
            walk = "SELECT id FROM ml_shadow.release_ancestors(%s::uuid[])"
            self.assertEqual(self.x(f"""
                WITH actual AS ({walk}), expected AS (SELECT unnest(%s::uuid[]))
                (TABLE actual EXCEPT ALL TABLE expected)
                UNION ALL (TABLE expected EXCEPT ALL TABLE actual)""", (parents, expected)).fetchall(), [])
            for query, params, count in (
                (walk, (parents,), len(expected)),
                ("SELECT ml_shadow.release_permitted(%s,%s)", (self.rid, _SHADOW), 1),
            ):
                plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]["Plan"]
                self.assertEqual(plan["Actual Rows"], count)
                self.assertEqual(plan["Temp Written Blocks"], 0)
                self.assertLess(plan["Shared Hit Blocks"] + plan["Shared Read Blocks"], 2000)
