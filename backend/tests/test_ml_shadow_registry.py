"""PR 502 failure modes, checked offline and against a fresh PostgreSQL 18 migration.

* A declaration or an unrelated pass must never substitute for the required scientific evidence.
  Exercise missing, failed, out-of-scope and late evidence, terminal states and revoked parents.
* A trusted digest must bind the entire inventory, its bytes, chronology, parents and execution
  contract. Try omitted files, changed metadata and self-consistent but untrusted replacements.
* Only the release administrator may admit, record gates and change eligibility. Exercise SQL
  directly, effective grants, autocommit rollback, nested rollback and divergent evidence retries.
* Legacy direct grants and PUBLIC outcome functions must not cross the reference-data boundary.
* Archive probes must retain every dependency, even for duplicate, indirect and unindexed keys.
  A full batch against release/season-leading indexes must not repeat thousands of skip scans.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock
from urllib.parse import urlparse
from uuid import UUID, uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from vega import ml_registry as registry  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
_GIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"
_FROZEN = datetime(2024, 12, 10, 12, tzinfo=timezone.utc)
_ADMIN = "vega_ml_release_admin"
_WRITER = "vega_ml_writer"
_INFERENCE = "vega_ml_inference"
_EVALUATOR = "vega_ml_evaluator"
_SHADOW = "prospective_shadow"
_GATES = ["gate_a", "gate_b", "gate_c", "gate_d"]
_POLICY = {
    "retrospective_research": ["gate_a"],
    "historical_asof": ["gate_a"],
    "completed_match_serving": ["gate_a"],
    _SHADOW: _GATES,
    "live_inference": _GATES,
    "public_serving": [*_GATES, "gate_e"],
}
_REGIMES = ("production_frozen", "research_oof", "legacy", "research_replay",
            "historical_asof", "completed_match_serving", "prospective_shadow")
_REGISTER = "SELECT ml_shadow.register_release(%s, %s, %s, %s::jsonb, %s, %s)"
_TRANSITION = "SELECT ml_shadow.transition_release(%s, %s, %s::text[], %s, %s, %s)"
_GATE = "SELECT ml_shadow.record_gate_result(%s,%s,%s,%s,%s,%s,%s,NULL,NULL,NULL,NULL,NULL)"


def _digest(label: str) -> bytes:
    return hashlib.sha256(label.encode()).digest()


def _gate(name="gate_a", result="pass", scope="global", **kwargs):
    return dict(gate_name=name, scope=scope, result=result, metric="integrity",
                evidence_sha256=_digest(name), evaluated_at=_FROZEN + timedelta(days=1)) | kwargs


def _gate_args(rid, **kwargs):
    g = _gate(**kwargs)
    return (rid, g["gate_name"], g["scope"], g["result"], g["metric"], g["evidence_sha256"], g["evaluated_at"])


def _transition_args(rid, status="prospective_active", uses=(_SHADOW,), reason="reviewed"):
    return (rid, status, list(uses), reason, _digest("decision"), None)


class ReleaseFixture(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.bundle = self.directory / "bundle.tar"
        self.bundle.write_bytes(b"frozen bundle")
        self.paths = {}
        self.manifest = self.make_manifest()
        self.rid = self.manifest.release_id
        self.trusted = self.manifest.manifest_sha256

    def make_manifest(self, *, parents=(), policy=None, version=None):
        version = version or str(uuid4())
        artifacts, inventory = [], {}
        for regime in _REGIMES:
            name = f"weights-{regime}"
            path = self.directory / name
            path.write_bytes(name.encode())
            self.paths[name] = path
            uri = f"s3://frozen/{name}"
            artifacts.append(registry.ArtifactSpec(
                name, uri, "v1", _digest(name), _digest("schema"), regime, _FROZEN,
                row_count=289, minimum_date=date(2020, 8, 1), maximum_date=date(2024, 12, 1),
            ))
            inventory[name] = dict(
                object_uri=uri, object_version="v1", sha256=_digest(name).hex(),
                schema_sha256=_digest("schema").hex(), regime=regime, available_after=_FROZEN.isoformat(),
                row_count=289, minimum_date="2020-08-01", maximum_date="2024-12-01",
            )
        payload = dict(
            program="m2_matchnet", model_version=version, git_sha=_GIT, schema_version="1",
            trained_through="2024-12-01T00:00:00+00:00", frozen_at=_FROZEN.isoformat(),
            artifact_uri="s3://frozen/bundle.tar", artifact_sha256=_digest("frozen bundle").hex(),
            feature_schema_sha256=_digest("features").hex(), registry_sha256=_digest("registry").hex(),
            runtime_digest="sha256:" + _digest("runtime").hex(), parent_release_ids=list(map(str, parents)),
            required_gates=_POLICY if policy is None else policy, artifacts=inventory,
        )
        return registry.ReleaseManifest(
            release_id=uuid4(), program="m2_matchnet", model_version=version, git_sha=_GIT, schema_version="1",
            trained_through=datetime(2024, 12, 1, tzinfo=timezone.utc), frozen_at=_FROZEN,
            manifest_sha256=registry.compute_manifest_sha256(payload),
            artifact_uri="s3://frozen/bundle.tar", artifact_sha256=_digest("frozen bundle"),
            feature_schema_sha256=_digest("features"), registry_sha256=_digest("registry"),
            runtime_digest="sha256:" + _digest("runtime").hex(), scientific_status="registered",
            permitted_uses=(), parent_release_ids=parents, artifacts=artifacts, manifest_payload=payload,
        )

    def admit(self, manifest=None, **options):
        inputs = dict(expected_manifest_sha256=self.trusted, bundle_path=self.bundle, artifact_paths=self.paths)
        return registry.admit_release(self.db, manifest or self.manifest, **(inputs | options))


class GateAOfflineValidationTest(ReleaseFixture):
    def setUp(self):
        super().setUp()
        self.db = Mock(spec=["execute"])

    def test_hashes_and_git(self):
        for bad in ("", "abc123", "working_tree", "dirty", _GIT + "-dirty", _GIT.upper(), "g" * 40):
            with self.subTest(bad=bad), self.assertRaises(registry.GateAValidationError):
                registry.validate_clean_git_sha(bad)
        for bad in (b"too-short", "A" * 64):
            with self.assertRaises(registry.GateAValidationError):
                registry.parse_sha256(bad)
        self.assertEqual(registry.canonical_manifest_bytes({"b": 2, "a": 1}), b'{"a":1,"b":2}')
        self.assertEqual(registry.verify_artifact_sha256(self.bundle, _digest("frozen bundle").hex()),
                         _digest("frozen bundle"))

    def test_admission_requires_independent_pin_full_inventory_and_real_file_bytes(self):
        m = self.manifest
        for changes in (
            dict(manifest_payload=None), dict(manifest_sha256=_digest("wrong")), dict(program="other"),
            dict(model_version="other"), dict(schema_version="2"), dict(git_sha="0" * 40),
            dict(runtime_digest="sha256:" + "0" * 64), dict(feature_schema_sha256=_digest("x")),
            dict(registry_sha256=_digest("x")), dict(artifact_uri="s3://elsewhere"),
            dict(parent_release_ids=(uuid4(),)), dict(artifacts=()), dict(artifacts=m.artifacts[1:]),
            dict(artifacts=m.artifacts + m.artifacts[:1]), dict(frozen_at=_FROZEN.replace(tzinfo=None)),
            dict(trained_through=_FROZEN + timedelta(hours=1)),
            dict(artifacts=(replace(m.artifacts[0], regime="legacy"), *m.artifacts[1:])),
            dict(artifacts=(replace(m.artifacts[0], sha256=_digest("wrong")), *m.artifacts[1:])),
        ):
            with self.subTest(changes=list(changes)), self.assertRaises(registry.GateAValidationError):
                self.admit(replace(m, **changes))
        for options in (dict(expected_manifest_sha256=None), dict(expected_manifest_sha256=_digest("untrusted")),
                        dict(bundle_path=None), dict(artifact_paths={}), dict(artifact_paths=self.paths | {"extra": self.bundle})):
            with self.assertRaises(registry.GateAValidationError):
                self.admit(**options)
        self.bundle.write_bytes(b"changed")
        with self.assertRaises(registry.GateAValidationError):
            self.admit()
        self.bundle.write_bytes(b"frozen bundle")
        path = next(iter(self.paths.values()))
        path.write_bytes(b"tampered weights")
        with self.assertRaises(registry.GateAValidationError):
            self.admit()
        path.unlink()
        with self.assertRaises(registry.GateAValidationError):
            self.admit()
        self.db.execute.assert_not_called()

    def test_incompatible_status_and_policy_fail_before_sql(self):
        for status, uses in (
            ("retrospective_only", [_SHADOW]), ("registered", ["live_inference"]), ("registered", [_SHADOW]),
            ("registered", ["public_serving"]), ("promoted", [_SHADOW]), ("prospective_active", ["historical_asof"]),
            ("deprecated", ["retrospective_research"]), ("revoked", [_SHADOW]), ("unknown", [_SHADOW]),
            ("shadow_admitted", ["public_override"]), ("shadow_admitted", []),
        ):
            with self.subTest(status=status, uses=uses), self.assertRaises(registry.GateAValidationError):
                self.admit(replace(self.manifest, scientific_status=status, permitted_uses=uses))
        for policy in ({}, {_SHADOW: ["gate_a"]}, {"historical_asof": []}, {"public_serving": ["gate_d"]}):
            m = self.make_manifest(policy=policy)
            with self.assertRaises(registry.GateAValidationError):
                self.admit(m, expected_manifest_sha256=m.manifest_sha256)
        self.db.execute.assert_not_called()

    def test_verifier_rejects_incompatible_stored_row_even_with_passes(self):
        for status, passed, blocked in (
            ("retrospective_only", _GATES, False), ("registered", _GATES, False),
            ("revoked", _GATES, False), ("deprecated", _GATES, False),
            ("prospective_active", _GATES[:-1], False), ("prospective_active", _GATES, True),
        ):
            self.db.execute.return_value.fetchone.return_value = (
                self.rid, "m2", "v1", _GIT, status, [_SHADOW], _POLICY, passed, blocked, False,
            )
            with self.subTest(status=status, passed=passed, blocked=blocked), self.assertRaises(registry.ReleasePermissionError):
                registry.verify_release_permitted(self.db, self.rid, _SHADOW)


@required(DSN and psycopg, "requires disposable local agg DB (VEGA_V2_AGG_TEST_DSN) and psycopg")
class RegistryPgFixture(ReleaseFixture):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        from template_base import fresh

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)

    def setUp(self):
        super().setUp()
        self.x = self.db.execute
        self.x("RESET ROLE")
        self.addCleanup(self.x, "RESET ROLE")
        self.assertTrue(self.db.autocommit)
        self.x("SET ROLE vega_ml_release_admin")

    def register_args(self, manifest=None, observed=None, pin=None):
        m = manifest or self.manifest
        return (m.release_id, registry.canonical_manifest_bytes(m.manifest_payload),
                pin or m.manifest_sha256, json.dumps(m.manifest_payload if observed is None else observed),
                "review", _digest("receipt"))

    def denied(self, role, query, params=()):
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.db.transaction():
            self.x(f"SET LOCAL ROLE {role}")
            self.x(query, params)

    def reject_sql(self, query, params):
        with self.assertRaises(psycopg.errors.CheckViolation), self.db.transaction():
            self.x(query, params)

    def verify(self, use=_SHADOW, allowed=False, rid=None):
        rid = rid or self.rid
        if allowed:
            self.assertEqual(registry.verify_release_permitted(self.db, rid, use)["release_id"], rid)
        else:
            with self.assertRaises(registry.ReleasePermissionError):
                registry.verify_release_permitted(self.db, rid, use)
        self.assertEqual(self.x("SELECT ml_shadow.release_permitted(%s,%s)", (rid, use)).fetchone(), (allowed,))

    def state(self):
        return self.x("""SELECT r.xmin::text, scientific_status, permitted_uses,
                              (SELECT count(*) FROM ml_shadow.release_events e WHERE e.release_id=r.release_id)
                         FROM ml_shadow.model_releases r WHERE release_id = %s""", (self.rid,)).fetchone()


class MlShadowRegistryPgTest(RegistryPgFixture):
    def test_effective_role_allowlists_and_ordinary_writer_denials(self):
        self.x("RESET ROLE")
        refs = {"ml_shadow.input_teams", "ml_shadow.input_players", "ml_shadow.input_competitions",
                "ml_shadow.input_competition_seasons", "ml_shadow.input_seasons"}
        outcomes = {"core.matches", "core.match_odds", "core.footballdata_matches"}
        for role, expected in ((_INFERENCE, set()), (_WRITER, set()), (_EVALUATOR, outcomes), (_ADMIN, set()),
                               ("vega_read", set())):
            with self.subTest(role=role):
                if role != "vega_read":
                    self.assertEqual(self.x(
                        """SELECT rolcanlogin, rolsuper, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname=%s""",
                        (role,)).fetchone(), (False,) * 4)
                actual = self.x("""
                    SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE (n.nspname='core' OR (n.nspname='agg' AND %s::text <> 'vega_read'))
                      AND c.relkind IN ('r','p','v','m','f')
                      AND has_any_column_privilege(%s,c.oid,'SELECT')""", (role, role)).fetchall()
                self.assertEqual({name for (name,) in actual}, expected)
                with self.db.transaction():
                    self.x(f"SET LOCAL ROLE {role}")
                    for name in (expected | refs if role in (_WRITER, _INFERENCE, _EVALUATOR) else expected):
                        self.x(f"SELECT * FROM {name} LIMIT 0")
        for role in (_WRITER, _INFERENCE, "vega_read"):
            self.assertFalse(self.x("SELECT has_schema_privilege(%s,'core','USAGE')", (role,)).fetchone()[0])
            self.denied(role, "SELECT * FROM core.table_results(1)")
            for name in (*outcomes, "core.shots", "core.match_events", "agg.team_season_stats"):
                self.denied(role, f"SELECT * FROM {name} LIMIT 1")
        self.assertFalse(self.x("SELECT has_schema_privilege('vega_read','ml_shadow','USAGE,CREATE')").fetchone()[0])
        self.assertEqual(self.x("""
            SELECT relname FROM pg_class WHERE relnamespace='ml_shadow'::regnamespace
              AND relkind IN ('r','p','v','m','S') AND
                CASE WHEN relkind='S' THEN has_sequence_privilege('vega_read',oid,'USAGE,SELECT,UPDATE')
                ELSE has_table_privilege('vega_read',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
                  OR has_any_column_privilege('vega_read',oid,'SELECT,INSERT,UPDATE,REFERENCES') END""").fetchall(), [])
        self.assertEqual(self.x("""
            SELECT proname FROM pg_proc WHERE pronamespace='ml_shadow'::regnamespace
            AND (has_function_privilege('vega_read',oid,'EXECUTE')
                 OR (prosecdef AND (has_function_privilege('vega_ml_release_admin',oid,'EXECUTE')
                                     IS DISTINCT FROM (proname IN ('register_release','record_gate_result',
                                                                   'transition_release','register_forecast_experiment'))
                     OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
                     OR has_function_privilege('vega_ml_writer',oid,'EXECUTE') IS DISTINCT FROM
                        (oid IN ('ml_shadow.admit_forecast_issue(ml_shadow.forecast_issues)'::regprocedure,
                                 'ml_shadow.bind_opta_players(bytea,integer[])'::regprocedure,
                                 'ml_shadow.begin_lem_import(uuid,text,text,bytea,bytea,bigint)'::regprocedure,
                                 'ml_shadow.account_lem_batch()'::regprocedure,
                                 'ml_shadow.finish_lem_import(uuid,boolean,bytea,bytea,bigint,bigint,bigint,bigint)'::regprocedure))
                     OR has_function_privilege('vega_ml_receipt_verifier',oid,'EXECUTE') IS DISTINCT FROM
                        (oid='ml_shadow.admit_forecast_issue(bytea)'::regprocedure)
                     OR has_function_privilege('vega_ml_observation_collector',oid,'EXECUTE')
                     OR has_function_privilege('vega_ml_inference',oid,'EXECUTE')
                     OR has_function_privilege('vega_ml_evaluator',oid,'EXECUTE'))))""").fetchall(), [])
        self.denied("vega_read", "SELECT * FROM ml_shadow.model_releases")
        self.assertFalse(self.x("""SELECT has_any_column_privilege('vega_ml_writer',
                                    'ml_shadow.model_releases','UPDATE,INSERT')""").fetchone()[0])
        for role in (_WRITER, _INFERENCE, _EVALUATOR, _ADMIN):
            self.denied(role, "UPDATE ml_shadow.model_releases SET scientific_status='promoted', permitted_uses='{public_serving}'")
            for table in ("model_releases", "release_artifacts", "release_gate_results", "release_events"):
                self.denied(role, f"INSERT INTO ml_shadow.{table} DEFAULT VALUES")
                self.denied(role, f"DELETE FROM ml_shadow.{table}")
            if role != _ADMIN:
                self.denied(role, _REGISTER, self.register_args())
                self.denied(role, _TRANSITION, _transition_args(self.rid))
                self.denied(role, _GATE, _gate_args(self.rid))

    def test_direct_sql_manifest_binding_and_immutable_inventory(self):
        payload = self.manifest.manifest_payload
        for changes in (dict(runtime_digest="sha256:" + "0" * 64), dict(feature_schema_sha256="1" * 64),
                        dict(artifact_sha256="2" * 64), dict(artifacts=dict(list(payload["artifacts"].items())[1:])),
                        dict(program="other"), dict(parent_release_ids=[str(uuid4())])):
            self.reject_sql(_REGISTER, self.register_args(observed=payload | changes))
        self.reject_sql(_REGISTER, self.register_args(pin=_digest("untrusted")))
        for changes in (dict(artifacts={}), dict(required_gates={_SHADOW: ["gate_a"]}),
                        dict(trained_through="2025-01-01T00:00:00+00:00"), dict(frozen_at="infinity"),
                        dict(runtime_digest="latest"), dict(parent_release_ids=[str(uuid4())])):
            forged = payload | changes
            m = replace(self.manifest, manifest_payload=forged, manifest_sha256=registry.compute_manifest_sha256(forged))
            self.reject_sql(_REGISTER, self.register_args(m))
        self.assertIsNone(self.state())
        self.assertTrue(self.x(_REGISTER, self.register_args()).fetchone()[0])
        self.x("RESET ROLE")
        for stmt in ("UPDATE ml_shadow.model_releases SET git_sha=repeat('0',40)",
                     "DELETE FROM ml_shadow.model_releases", "UPDATE ml_shadow.release_artifacts SET regime='legacy'",
                     "DELETE FROM ml_shadow.release_artifacts", "DELETE FROM ml_shadow.release_events"):
            with self.assertRaises(psycopg.errors.RestrictViolation), self.db.transaction():
                self.x(stmt + " WHERE release_id=%s", (self.rid,))

    def test_status_checks_and_required_gate_evidence_in_sql(self):
        self.admit()
        self.x("RESET ROLE")
        for status, uses in (
            ("retrospective_only", [_SHADOW]), ("registered", [_SHADOW]), ("registered", ["public_serving"]),
            ("registered", ["live_inference"]), ("deprecated", ["completed_match_serving"]), ("revoked", [_SHADOW]),
            ("prospective_active", ["historical_asof"]), ("promoted", [_SHADOW]), ("shadow_admitted", [None]),
        ):
            self.reject_sql("UPDATE ml_shadow.model_releases SET scientific_status=%s,permitted_uses=%s WHERE release_id=%s",
                            (status, uses, self.rid))
        self.x("SET ROLE vega_ml_release_admin")
        for use in ("historical_asof", "completed_match_serving"):
            self.reject_sql(_TRANSITION, _transition_args(self.rid, "shadow_admitted", [use]))
        for instant in (_FROZEN - timedelta(seconds=1), datetime.now(timezone.utc) + timedelta(days=1)):
            self.reject_sql(_GATE, _gate_args(self.rid, evaluated_at=instant))
            with self.assertRaises(registry.GateAValidationError):
                registry.record_gate_result(self.db, release_id=self.rid, **_gate(evaluated_at=instant))
        for gate in _GATES:
            self.reject_sql(_TRANSITION, _transition_args(self.rid))
            self.x(_GATE, _gate_args(self.rid, name=gate, scope="unrelated"))
            self.reject_sql(_TRANSITION, _transition_args(self.rid))
            self.x(_GATE, _gate_args(self.rid, name=gate))
        self.reject_sql(_TRANSITION, _transition_args(self.rid, "promoted", ["public_serving"]))
        self.assertTrue(self.x(_TRANSITION, _transition_args(self.rid)).fetchone()[0])
        self.verify(allowed=True)
        self.x(_GATE, _gate_args(self.rid, name="gate_e", result="fail"))
        self.verify()
        self.reject_sql(_TRANSITION, _transition_args(self.rid))
        self.reject_sql(_TRANSITION, _transition_args(self.rid, "shadow_admitted", ["historical_asof"]))

    def test_admin_lifecycle_idempotence_and_independent_artifact_regimes(self):
        self.assertEqual(self.admit()["status"], "admitted")
        initial = self.state()
        self.assertEqual(initial[1:], ("registered", [], 1))
        self.assertEqual(self.admit()["status"], "already_admitted")
        self.assertEqual(self.state(), initial)
        with self.assertRaises(registry.ReleaseConflictError):
            self.admit(replace(self.manifest, release_id=uuid4()))
        other = replace(self.make_manifest(), release_id=self.rid)
        with self.assertRaises(registry.ReleaseConflictError):
            self.admit(other, expected_manifest_sha256=other.manifest_sha256)
        gate = _gate(threshold=1.0, estimate=1.0, ci_low=1.0, ci_high=1.0, cohort_n=1)
        for expected in ("recorded", "already_recorded"):
            self.assertEqual(registry.record_gate_result(self.db, release_id=self.rid, **gate), expected)
        with self.assertRaises(registry.ReleaseConflictError):
            registry.record_gate_result(self.db, release_id=self.rid, **_gate(result="fail"))
        args = dict(release_id=self.rid, scientific_status="retrospective_only", permitted_uses=["historical_asof"],
                    reason="approved research", evidence_sha256=_digest("gate receipt"))
        self.assertTrue(registry.transition_release(self.db, **args))
        changed = self.state()
        self.assertEqual(changed[1:], ("retrospective_only", ["historical_asof"], 3))
        self.assertFalse(registry.transition_release(self.db, **args))
        self.assertEqual(self.state(), changed)
        self.assertEqual(self.x("""SELECT event_type,reason,evidence_sha256 FROM ml_shadow.release_events
                                 WHERE release_id=%s ORDER BY event_id DESC LIMIT 1""", (self.rid,)).fetchone(),
                         ("status_changed", args["reason"], args["evidence_sha256"]))
        self.x("SET ROLE vega_ml_inference")
        self.verify("historical_asof", True)
        self.verify()
        for regime in _REGIMES:
            name = f"weights-{regime}"
            info = registry.verify_artifact_regime(self.db, self.rid, name, regime, as_of=_FROZEN)
            self.assertEqual(info["sha256"], _digest(name))
            with self.assertRaises(registry.ReleasePermissionError):
                registry.verify_artifact_regime(self.db, self.rid, name, regime, as_of=_FROZEN - timedelta(seconds=1))
        with self.assertRaises(registry.GateAValidationError):
            registry.verify_artifact_regime(self.db, self.rid, "weights-legacy", "public_serving")
        plan = self.x("""EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
                         SELECT r.release_id,r.model_version,count(e.event_id) FROM ml_shadow.model_releases r
                         LEFT JOIN ml_shadow.release_events e ON e.release_id=r.release_id
                         WHERE r.release_id=%s GROUP BY r.release_id,r.model_version""", (self.rid,)).fetchone()[0]
        self.assertEqual(plan[0]["Plan"]["Temp Written Blocks"], 0)

    def test_manifest_may_tighten_but_cannot_relax_minimum_gates(self):
        self.admit()
        for gate in _GATES:
            registry.record_gate_result(self.db, release_id=self.rid, **_gate(gate))
        promote = dict(release_id=self.rid, scientific_status="promoted", permitted_uses=["public_serving"],
                       reason="publish", evidence_sha256=_digest("publication"))
        with self.assertRaises(registry.ReleasePermissionError):
            registry.transition_release(self.db, **promote)
        registry.record_gate_result(self.db, release_id=self.rid, **_gate("gate_e", scope="public_serving"))
        self.assertTrue(registry.transition_release(self.db, **promote))
        self.verify("public_serving", True)
        self.verify("live_inference")
        # A release for which the manifest contains no prospective policy cannot acquire one.
        limited = self.make_manifest(policy={"historical_asof": ["gate_a"]})
        self.x(_REGISTER, self.register_args(limited))
        for gate in _GATES:
            self.x(_GATE, _gate_args(limited.release_id, name=gate))
        self.reject_sql(_TRANSITION, _transition_args(limited.release_id))

    def test_terminal_states_and_parent_revocation_cannot_be_bypassed(self):
        missing = self.make_manifest(parents=(uuid4(),))
        with self.assertRaises(registry.GateAValidationError):
            self.admit(missing, expected_manifest_sha256=missing.manifest_sha256)
        self.admit(replace(self.manifest, scientific_status="shadow_admitted",
                           permitted_uses=["completed_match_serving", "historical_asof"]), gate_results=[_gate()])
        child = replace(self.make_manifest(parents=(self.rid,)), scientific_status="shadow_admitted",
                        permitted_uses=["completed_match_serving"])
        self.admit(child, expected_manifest_sha256=child.manifest_sha256, gate_results=[_gate()])
        self.verify("completed_match_serving", True, child.release_id)
        for status in ("deprecated", "revoked"):
            self.assertTrue(registry.transition_release(
                self.db, release_id=self.rid, scientific_status=status, permitted_uses=(),
                reason=status, evidence_sha256=_digest(status), event_type=status,
            ))
            self.verify("retrospective_research")
            self.verify("completed_match_serving", False, child.release_id)
            self.reject_sql(_TRANSITION, _transition_args(self.rid, "registered", []))
            self.reject_sql(_TRANSITION, _transition_args(child.release_id, "retrospective_only", ["historical_asof"]))
            self.reject_sql(_REGISTER, self.register_args())
            with self.assertRaises(registry.ReleasePermissionError):
                self.admit()
            new_child = self.make_manifest(parents=(self.rid,))
            self.reject_sql(_REGISTER, self.register_args(new_child))
            with self.assertRaises(registry.GateAValidationError):
                self.admit(new_child, expected_manifest_sha256=new_child.manifest_sha256)

    def test_admission_is_atomic_on_autocommit_and_inside_caller_transaction(self):
        active = replace(self.manifest, scientific_status="prospective_active", permitted_uses=[_SHADOW])
        passes = [_gate(name) for name in _GATES]
        for evidence in ([], passes[:-1], [*passes[:-1], _gate("gate_d", "warn")],
                         [*passes, _gate("gate_e", "fail")]):
            with self.assertRaises(registry.ReleasePermissionError):
                self.admit(active, gate_results=evidence)
            self.assertIsNone(self.state())
        # Raise only at the last audit insert, after the release, artifacts and four gates were inserted.
        self.x("RESET ROLE")
        self.x("""CREATE FUNCTION ml_shadow.fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
                  BEGIN RAISE EXCEPTION 'injected audit failure'; END $$""")
        self.x("""CREATE TRIGGER fail_audit BEFORE INSERT ON ml_shadow.release_events
                  FOR EACH ROW WHEN (NEW.event_type='status_changed') EXECUTE FUNCTION ml_shadow.fail_audit()""")
        try:
            self.x("SET ROLE vega_ml_release_admin")
            with self.assertRaisesRegex(psycopg.errors.RaiseException, "injected audit failure"):
                self.admit(active, gate_results=passes)
            for table in ("model_releases", "release_artifacts", "release_gate_results", "release_events"):
                self.assertIsNone(self.x(f"SELECT 1 FROM ml_shadow.{table} WHERE release_id=%s", (self.rid,)).fetchone())
        finally:
            self.x("RESET ROLE")
            self.x("DROP TRIGGER fail_audit ON ml_shadow.release_events")
            self.x("DROP FUNCTION ml_shadow.fail_audit()")
        self.x("SET ROLE vega_ml_release_admin")
        with self.db.transaction(force_rollback=True):
            self.admit(active, gate_results=passes)
            self.verify(allowed=True)
            self.assertEqual(self.state()[3], 6)
        self.assertIsNone(self.state())
        self.admit(active, gate_results=passes)
        self.verify(allowed=True)

    def test_snapshot_sources_atomic_retry_and_noop(self):
        self.x("SET ROLE vega_ml_writer")
        sid = uuid4()
        source = registry.SnapshotSourceSpec("matches", "rev-42", _digest("matches"), coverage=1,
                                             latest_received_at=_FROZEN - timedelta(minutes=6))
        snap = registry.InputSnapshotSpec(sid, _FROZEN, _FROZEN - timedelta(minutes=5), _digest("idmap"),
                                          _digest("sources"), "s3://frozen/sources", (source,))
        with self.assertRaises((ValueError, psycopg.Error)):
            registry.register_input_snapshot(self.db, replace(snap, sources=(source, replace(source, source_kind="bad\x00"))))
        check = "SELECT xmin::text FROM ml_shadow.input_snapshots WHERE snapshot_id=%s"
        self.assertIsNone(self.x(check, (sid,)).fetchone())
        self.assertEqual(registry.register_input_snapshot(self.db, snap)["status"], "registered")
        xmin = self.x(check, (sid,)).fetchone()
        self.assertEqual(registry.register_input_snapshot(self.db, snap)["status"], "already_registered")
        self.assertEqual(self.x(check, (sid,)).fetchone(), xmin)
        with self.assertRaises(registry.ReleaseConflictError):
            registry.register_input_snapshot(self.db, replace(snap, sources=()))
        self.denied(_WRITER, "UPDATE ml_shadow.snapshot_sources SET coverage=0")

    def test_repeated_admission_cannot_silently_discard_new_or_divergent_gate_evidence(self):
        active = replace(self.manifest, scientific_status="prospective_active", permitted_uses=[_SHADOW])
        passes = [_gate(name) for name in _GATES]
        self.admit(active, gate_results=passes)
        before = self.state()
        self.assertEqual(self.admit(active, gate_results=passes)["status"], "already_admitted")
        for changed in ([_gate("gate_a", "fail")], [_gate("gate_e", "fail")]):
            with self.assertRaises(registry.ReleaseConflictError):
                self.admit(active, gate_results=changed)
        self.assertEqual(self.state(), before)
        self.verify(allowed=True)

    def test_archive_full_batch_with_release_and_season_prefix(self):
        self.x("RESET ROLE")
        with self.db.transaction(force_rollback=True):
            self.x("SET LOCAL work_mem='4MB'")
            self.x("""CREATE TABLE ml_shadow.release_facts AS
                      SELECT n%4 AS release_no, (2020+n%5)::smallint AS season_id, 800000+n%30000 AS match_id
                      FROM generate_series(1,600000) n""")
            self.x("CREATE INDEX ON ml_shadow.release_facts(release_no,season_id,match_id)")
            self.x("ANALYZE ml_shadow.release_facts")
            self.x("SET LOCAL ROLE vega_collect")
            ids = list(range(800001, 805001))
            query = "SELECT * FROM ops.archive_match_dependents(%s::integer[])"
            self.assertEqual(set(self.x(query, (ids,)).fetchall()),
                             {(i, "ml_shadow.release_facts.match_id") for i in ids})
            plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, (ids,)).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Temp Written Blocks"], 0)
            self.assertEqual(plan["Actual Rows"], 5000)
            self.assertLess(plan["Shared Hit Blocks"] + plan["Shared Read Blocks"], 15000)

    def test_archive_lookup_parity_and_bounded_probes(self):
        self.x("RESET ROLE")
        with self.db.transaction(force_rollback=True):
            self.x("""CREATE TABLE ml_shadow.archive_fact AS
                      SELECT n AS fact, 800000 + n % 30000 AS match_id, 900000 + n % 1000 AS competition_season_id,
                             910000 + n % 5000 AS round_id FROM generate_series(1,120000) n""")
            for column in ("match_id", "competition_season_id", "round_id"):
                self.x(f"CREATE INDEX ON ml_shadow.archive_fact({column})")
            self.x("ANALYZE ml_shadow.archive_fact")
            self.x("""CREATE TABLE ml_shadow.other_refs(prior_match_id bigint, entity_type text, entity_id integer,
                                                       prior_competition_season_id bigint, prior_round_id integer)""")
            self.x("""INSERT INTO ml_shadow.other_refs VALUES (800001,'match',800002,900001,910001),
                       (800001,'team',800001,900001,910001), (NULL,'team',800003,NULL,NULL)""")
            matches = "SELECT * FROM ops.archive_match_dependents(ARRAY[800001,800001,800002,NULL,830001])"
            editions = "SELECT * FROM ops.archive_edition_dependents(ARRAY[900001,900001,NULL],ARRAY[910001])"
            self.x("SET LOCAL ROLE vega_collect")
            for query, reference in (
                (matches, """VALUES (800001,'ml_shadow.archive_fact.match_id'), (800002,'ml_shadow.archive_fact.match_id'),
                             (800001,'ml_shadow.other_refs.prior_match_id'), (800002,'ml_shadow.other_refs.entity_id')"""),
                (editions, """VALUES ('edition',900001,'ml_shadow.archive_fact.competition_season_id'),
                              ('round',910001,'ml_shadow.archive_fact.round_id'),
                              ('edition',900001,'ml_shadow.other_refs.prior_competition_season_id'),
                              ('round',910001,'ml_shadow.other_refs.prior_round_id')"""),
            ):
                delta = self.x(f"""WITH actual AS ({query}), expected AS ({reference})
                                  (TABLE actual EXCEPT ALL TABLE expected)
                                  UNION ALL (TABLE expected EXCEPT ALL TABLE actual)""").fetchall()
                self.assertEqual(delta, [])
                plan = self.x(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {query}").fetchone()[0][0]["Plan"]
                self.assertEqual(plan["Temp Written Blocks"], 0)
                self.assertEqual(plan["Actual Rows"], 4)
            self.assertEqual(self.x("SELECT * FROM ops.archive_match_dependents('{}')").fetchall(), [])
            self.assertEqual(self.x("SELECT * FROM ops.archive_edition_dependents(NULL,'{}')").fetchall(), [])
            with self.assertRaises(psycopg.errors.RaiseException), self.db.transaction():
                self.x("SELECT * FROM ops.archive_match_dependents(array_fill(1,ARRAY[5001]))")
            self.x("RESET ROLE")
            for column, key in (("match_id", 800001), ("competition_season_id", 900001), ("round_id", 910001)):
                plan = self.x(f"""EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
                    SELECT DISTINCT k.id FROM unnest(ARRAY[{key},{key + 1}]) k(id)
                    WHERE EXISTS (SELECT FROM ml_shadow.archive_fact t WHERE t.{column}=k.id)""").fetchone()[0][0]["Plan"]
                self.assertEqual(plan["Temp Written Blocks"], 0)
                self.assertLess(plan["Shared Hit Blocks"] + plan["Shared Read Blocks"], 30)
                self.assertIn("Index", json.dumps(plan))


if __name__ == "__main__":
    unittest.main()
