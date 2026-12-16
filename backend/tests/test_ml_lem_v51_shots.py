"""PR 507 failure cases and PG18 workflow.

Reject an unpinned file or mapping, incompatible head, outcome leakage, invalid
placement and duplicate keys (including excluded rows across batches). Exercise
missing clocks, receipts later than the pinned snapshot, reassigned identities,
overlapping periods, partial commits, conflicting retries, competing writers
and release revocation. A failed attempt must never legitimize a changed
prediction by swallowing a natural-key conflict on recovery. Check real
bulk plans, archive probes and unchanged row versions. Only the sibling cache
test needs Vega-Prediction. Its clock/identity fixtures are synthetic.
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import resource
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import urlparse
from uuid import uuid4

import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from vega import ml_lem_ingest, ml_registry  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
_VP = ROOT.parents[1] / "Agonetic-Research" / "programs"
if not _VP.is_dir():
    _VP = ROOT.parents[1] / "Vega-Prediction" / "programs"
_RELEASE = _VP / "p01_vega_lem/v5"
_CACHE = _VP / "p03_vega_tactic_rl/v3_worldmodel/.cache/lem51"
_HISTORY = "matchnet_bridge_shots_v5_1"
_REAL = _CACHE / (_HISTORY + ".parquet")
_MAP = "lem_identity_snapshot_v5_1"
_MAP_HEADER = ("provider", "entity_type", "provider_key", "valid_from", "valid_until", "entity_id",
               "season_id", "match_date", "status", "match_final_at", "source_receipt_at", "evidence_sha256")
_GEOMETRY = "rolling_geometry_EB_51"
_FROZEN = "v4_stack_xg__v5_nested_stack_psxg"
_LEM_GIT_SHA = "e510585ea656d7a96c18cb42b9f7124a1f6bd1db"


def _sha(label: str) -> bytes:
    return hashlib.sha256(label.encode("utf-8")).digest()


def _write_shot_parquet(path: Path, rows: list[dict], *, regime: str = "production_frozen", schema_version: str = "5.1", is_strict_asof: bool = True) -> dict:
    # Fixed release layout, independent of the consumer's projection.
    cols_order = [
        "match_id", "event_id", "team_id", "shooter_id", "gk_player_id", "period_id", "minute", "second",
        "is_goal", "is_penalty", "is_on_target", "has_valid_gm102", "match_date", "competition", "split",
        "starting_gk_id", "schema_version", "shooter_placement_enabled", "gk_adjustment", "available_after",
        "xg_v5_stack", "psxg_v5_stack", "fit_end", "is_strict_asof", "is_strictly_chronological_head",
        "model_id", "regime", "xg_v5_1", "psxg_v5_1",
    ]
    data = {col: [r.get(col) for r in rows] for col in cols_order}
    data["xg_v5_stack"] = data["xg_v5_1"]
    data["psxg_v5_stack"] = data["psxg_v5_1"]
    table = pa.table(data)
    pq.write_table(table, path)
    file_sha = hashlib.sha256(path.read_bytes()).hexdigest()
    return {
        "artifact_name": _HISTORY if regime == "historical_asof" else f"{_HISTORY}_{regime}",
        "parquet_path": str(path),
        "sha256": file_sha,
        "schema_version": schema_version,
        "scientific_status": "VALIDATED",
        "n_rows": len(rows),
        "primary_key": ["match_id", "event_id"],
        "columns": cols_order,
        "regime": regime,
        "is_strict_asof": is_strict_asof,
        "model": _GEOMETRY if regime == "historical_asof" else _FROZEN,
    }


def _sample_shot_rows(*, regime="production_frozen", schema_version="5.1", is_strict_asof=True):
    shot = dict(
        match_id="opta_m_1001", event_id="ev_1", team_id="opta_t_1", shooter_id="opta_p_10",
        gk_player_id="opta_p_1", period_id=1, minute=12, second=30, is_goal=True,
        is_penalty=False, is_on_target=True, has_valid_gm102=True, match_date=date(2026, 1, 15),
        schema_version=schema_version, shooter_placement_enabled=False, gk_adjustment="shadow_only",
        available_after="match_end", fit_end=date(2025, 12, 31), is_strict_asof=is_strict_asof,
        is_strictly_chronological_head=is_strict_asof, model_id=_FROZEN, regime=regime, xg_v5_1=0.24, psxg_v5_1=0.62,
    )
    return [
        shot,
        dict(shot, event_id="ev_2", shooter_id=None, gk_player_id=None, period_id=2, minute=67, second=5,
             is_goal=False, is_on_target=False, has_valid_gm102=False, xg_v5_1=0.08, psxg_v5_1=None),
        dict(shot, match_id="opta_m_unresolved", event_id="ev_99", team_id="opta_t_missing",
             shooter_id="opta_p_missing", minute=44, second=0, is_goal=False, xg_v5_1=0.14, psxg_v5_1=0.31),
    ]


class LemGateAOfflineTest(unittest.TestCase):
    def test_gate_a_rejects_bad_sha_old_schema_and_denied_regimes(self):
        with tempfile.TemporaryDirectory() as tmp:
            fp = Path(tmp) / "shots.parquet"
            manifest = _write_shot_parquet(fp, _sample_shot_rows())
            meta = ml_lem_ingest.validate_v51_manifest(
                manifest,
                fp,
                required_columns=ml_lem_ingest.SHOT_BRIDGE_REQUIRED_COLUMNS,
                allowed_regimes=ml_lem_ingest.ALLOWED_SHOT_REGIMES,
            )
            self.assertEqual(meta["n_rows"], 3)

            # Tampered SHA-256 rejected.
            bad_sha = {**manifest, "sha256": "0" * 64}
            with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                ml_lem_ingest.validate_v51_manifest(bad_sha, fp, required_columns=ml_lem_ingest.SHOT_BRIDGE_REQUIRED_COLUMNS)

            # Old v3.1 bundle rejected where v5.1 required.
            v31 = _write_shot_parquet(Path(tmp) / "v31.parquet", _sample_shot_rows(schema_version="3.1"), schema_version="3.1")
            with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                ml_lem_ingest.validate_v51_manifest(v31, Path(tmp) / "v31.parquet", required_columns=ml_lem_ingest.SHOT_BRIDGE_REQUIRED_COLUMNS)

            # research_oof & legacy regimes denied for chronological inputs.
            for denied_reg in ("research_oof", "legacy"):
                m_den = _write_shot_parquet(
                    Path(tmp) / f"{denied_reg}.parquet",
                    _sample_shot_rows(regime=denied_reg, is_strict_asof=False),
                    regime=denied_reg,
                    is_strict_asof=False,
                )
                with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                    ml_lem_ingest.validate_v51_manifest(
                        m_den,
                        Path(tmp) / f"{denied_reg}.parquet",
                        required_columns=ml_lem_ingest.SHOT_BRIDGE_REQUIRED_COLUMNS,
                        require_chronological=True,
                        allowed_regimes=ml_lem_ingest.ALLOWED_SHOT_REGIMES,
                    )

    def test_streamed_iter_batches_yields_bounded_chunks_without_is_goal(self):
        with tempfile.TemporaryDirectory() as tmp:
            fp = Path(tmp) / "shots.parquet"
            _write_shot_parquet(fp, _sample_shot_rows())
            batches = list(ml_lem_ingest.iter_parquet_column_batches(fp, ml_lem_ingest._SHOT_READ_COLUMNS, batch_size=2))
            self.assertEqual([len(b["event_id"]) for b in batches], [2, 1])
            self.assertNotIn("is_goal", batches[0])


@required(DSN and psycopg, "requires disposable local agg DB (VEGA_V2_AGG_TEST_DSN) and psycopg")
class LemPgFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        from template_base import fresh

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.writer = psycopg.connect(DSN, autocommit=True)
        cls.addClassCleanup(cls.writer.close)
        cls.writer.execute("SET ROLE vega_ml_writer")

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.shots = self.directory / "shots.parquet"
        self.mapping = self.directory / "snapshot.csv"
        self.db.execute("RESET ROLE")

    def tearDown(self):
        self.db.execute("RESET ROLE")

    def write_bindings(self, bindings, *, extra=()):
        with self.mapping.open("w", newline="") as out:
            writer = csv.writer(out)
            writer.writerow(_MAP_HEADER)
            count = 0
            for kind, key, eid, *evidence in bindings:
                if evidence:
                    day, final, receipt = evidence
                    facts = (91, day, "finished", final, receipt, _sha(key).hex())
                else:
                    facts = (None,) * 6
                writer.writerow(("opta", kind, key, "2018-01-01", None, eid, *facts))
                count += 1
            for row in extra:
                writer.writerow(row)
                count += 1
        self.map_rows = count

    def admit_files(self, files, *, program="m1_lem", uses=("historical_asof", "completed_match_serving"),
                    stamp=None):
        self.rid = uuid4()
        stamp = stamp or datetime.now(timezone.utc) - timedelta(minutes=5)
        spec = {}
        for name, digest, count, columns, pk, regime in (
            *((m["artifact_name"], m["sha256"], m["n_rows"], m["columns"], m["primary_key"],
               m.get("regime", "historical_asof")) for m, _ in files),
            (_MAP, ml_registry.compute_file_sha256(self.mapping).hex(), self.map_rows, _MAP_HEADER,
             ["provider", "entity_type", "provider_key", "valid_from"], "historical_asof"),
        ):
            schema = ml_registry.compute_manifest_sha256(dict(schema_version="5.1", columns=columns, primary_key=pk))
            spec[name] = dict(object_uri="file:///" + name, object_version="1", sha256=digest, row_count=count,
                              schema_sha256=schema.hex(), regime=regime, available_after=stamp.isoformat(),
                              minimum_date=None, maximum_date=None)
        bundle = self.directory / "test_receipt.json"
        bundle.write_bytes(ml_registry.canonical_manifest_bytes(spec))
        payload = dict(program=program, model_version="vega-lem-v5.1", git_sha=_LEM_GIT_SHA, schema_version="5.1",
                       trained_through=stamp.isoformat(), frozen_at=stamp.isoformat(), artifact_uri=bundle.as_uri(),
                       artifact_sha256=ml_registry.compute_file_sha256(bundle).hex(), feature_schema_sha256=_sha("s").hex(),
                       registry_sha256=_sha("registry").hex(), runtime_digest="sha256:" + _sha("runtime").hex(),
                       parent_release_ids=[], artifacts=spec, required_gates={use: ["gate_a"] for use in uses})
        artifacts = [ml_registry.ArtifactSpec(artifact_name=name, **(item | {"available_after": stamp}))
                     for name, item in spec.items()]
        release = ml_registry.ReleaseManifest(
            release_id=self.rid, manifest_sha256=ml_registry.compute_manifest_sha256(payload),
            manifest_payload=payload, scientific_status="shadow_admitted", permitted_uses=uses,
            **{k: v for k, v in payload.items() if k != "required_gates"} | {
                "trained_through": stamp, "frozen_at": stamp, "artifacts": artifacts})
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.admit_release(
                self.db, release, expected_manifest_sha256=release.manifest_sha256, bundle_path=bundle,
                artifact_paths={m["artifact_name"]: path for m, path in files} | {_MAP: self.mapping},
                gate_results=[dict(gate_name="gate_a", scope="global", result="pass", metric="fixture",
                                   evaluated_at=stamp, evidence_sha256=_sha("test"))])


class MlLemV51ShotsPgTest(LemPgFixture):
    def setUp(self):
        super().setUp()
        self.bindings = [
            ("match", "opta_m_1001", 95501, "2026-01-15", "2026-01-15T21:59:00Z", "2026-01-15T22:09:00Z"),
            ("match", "opta_m_1002", 95502, "2026-01-15", "2026-01-15T19:00:00Z", "2026-01-15T18:55:00Z"),
            ("match", "no_final", 95503, "2026-01-15", None, "2026-01-15T22:09:00Z"),
            ("match", "no_receipt", 95504, "2026-01-15", "2026-01-15T22:09:00Z", None),
            ("team", "opta_t_1", 9511),
            ("player", "opta_p_1", 9521),
            ("player", "opta_p_10", 9522),
        ]
        self.manifest = _write_shot_parquet(self.shots, _sample_shot_rows())
        self.write_bindings(self.bindings)

    def admit(self, *, extra=(), **kwargs):
        self.admit_files([(self.manifest, self.shots), *extra], **kwargs)

    def ingest(self, size=2, **kwargs):
        return ml_lem_ingest.ingest_shot_predictions_parquet(
            self.writer, release_id=self.rid, manifest=self.manifest, parquet_path=self.shots,
            identity_snapshot_path=self.mapping, batch_size=size, **kwargs)

    def audit(self):
        return self.db.execute(
            """SELECT status,expected_rows,ingested_rows,excluded_rows,duplicate_rows,identity_map_sha256,
                      completed_at,xmin::text FROM ml_shadow.lem_import_runs WHERE release_id=%s""",
            (self.rid,)).fetchone()

    def versions(self):
        # A scalar fingerprint includes every xmin without materializing the full result in the client.
        return [self.db.execute(
            f"""SELECT count(*),bit_xor(hashtextextended({key}::text, xmin::text::bigint))
                FROM ml_shadow.{table} WHERE release_id=%s""", (self.rid,)).fetchone()
                for table, key in (("shot_predictions", "event_key"), ("ingestion_exclusions", "exclusion_id"))]

    def test_receipt_max_effective_identity_optional_diagnostics_and_retry(self):
        rows = _sample_shot_rows()
        rows += [rows[0] | {"match_id": key} for key in ("no_final", "no_receipt", "opta_m_1002")]
        rows[1]["team_id"] = "unknown"
        self.manifest = _write_shot_parquet(self.shots, rows)
        self.write_bindings(self.bindings[:-1], extra=[
            ("opta", "player", "opta_p_10", "2018-01-01", "2026-01-15", 999, *([None] * 6)),
            ("opta", "player", "opta_p_10", "2026-01-15", None, 9522, *([None] * 6))])
        self.admit()
        result = self.ingest()
        self.assertEqual((result["rows_read"], result["batches_processed"], result["rows_inserted"],
                          result["exclusions_logged"]), (6, 3, 3, 4))
        before = self.audit()
        self.assertEqual(before[:6], ("completed", 6, 3, 3, 0, ml_registry.compute_file_sha256(self.mapping)))
        self.assertIsNotNone(before[6])
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            # Refactor parity in both directions. The missing team is a diagnostic on an admitted shot.
            diff = self.db.execute("""
                WITH actual AS (
                  SELECT match_id,event_key,team_id,shooter_id,goalkeeper_id,xg,psxg,xg_recipe,psxg_recipe,
                         available_at,quality_flags FROM ml_shadow.shot_predictions WHERE release_id=%s
                ), expected AS (VALUES
                  (95501,'ev_1',9511,9522,9521,0.24::float8,0.62::float8,'v4_stack_xg','v5_nested_stack_psxg',
                    '2026-01-15 22:09Z'::timestamptz,0),
                  (95501,'ev_2',NULL,NULL,NULL,0.08,NULL,'v4_stack_xg','v5_nested_stack_psxg','2026-01-15 22:09Z',1),
                  (95502,'ev_1',9511,9522,9521,0.24,0.62,'v4_stack_xg','v5_nested_stack_psxg','2026-01-15 19:00Z',0)
                )
                (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)
                """, (self.rid,)).fetchall()
            self.assertEqual(diff, [])
        self.assertEqual(self.db.execute("""
            WITH actual AS (SELECT source_key, exclusion_reason FROM ml_shadow.ingestion_exclusions WHERE release_id=%s),
            expected AS (VALUES ('no_final:ev_1','missing_verified_match_end'),
                                ('no_receipt:ev_1','missing_verified_match_end'),
                                ('opta_m_unresolved:ev_99','UNRESOLVED_MATCH_ID'),
                                ('opta_m_1001:ev_2','UNRESOLVED_TEAM_ID'))
            (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)
            """, (self.rid,)).fetchall(), [])
        versions = self.versions()
        again = self.ingest(1)
        self.assertEqual((again["rows_inserted"], again["rows_skipped_duplicate"], again["exclusions_logged"]), (0, 3, 0))
        self.assertEqual((self.audit(), self.versions()), (before, versions))
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.writer.execute("UPDATE ml_shadow.lem_import_runs SET status='failed'")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            with self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_read")
                self.db.execute("SELECT * FROM ml_shadow.shot_predictions")

    def test_midstream_failure_hidden_then_reconciled_without_rewriting(self):
        self.admit()
        original = ml_lem_ingest.iter_parquet_column_batches

        def crash(*args, **kwargs):
            yield next(original(*args, **kwargs))
            self.assertEqual(self.audit()[:5], ("in_progress", 3, 2, 0, 0))
            with self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_ml_inference")
                self.assertEqual(self.versions()[0][0], 0)
            raise OSError("test interruption")

        with patch.object(ml_lem_ingest, "iter_parquet_column_batches", crash), self.assertRaises(OSError):
            self.ingest()
        self.assertEqual(self.audit()[:5], ("failed", 3, 2, 0, 0))
        before = self.versions()[0]
        self.assertEqual(before[0], 2)
        self.assertEqual(self.ingest(1)["rows_inserted"], 0)
        self.assertEqual(self.versions()[0], before)
        self.assertEqual(self.audit()[:5], ("completed", 3, 2, 1, 0))

    def test_reject_cross_batch_duplicate_even_when_excluded(self):
        rows = _sample_shot_rows()
        for row in (rows[0], rows[-1]):
            with self.subTest(key=row["match_id"]):
                self.manifest = _write_shot_parquet(self.shots, rows + [rows[1] | {"event_id": "extra"}, row])
                self.admit()
                with self.assertRaisesRegex(ml_lem_ingest.LemAdmissionError, "uplicate"):
                    self.ingest()
                self.assertEqual(self.audit()[0:5], ("failed", 5, 3, 1, 1))
                self.assertIsNone(self.audit()[6])

    def test_interrupted_retry_with_different_committed_payload_cannot_publish(self):
        self.admit()
        original = ml_lem_ingest.iter_parquet_column_batches

        def faulty_reader(*args, **kwargs):
            batch = next(original(*args, **kwargs))
            batch["xg_v5_1"][0] = 0.99
            yield batch
            raise OSError("interrupted previous importer")

        with patch.object(ml_lem_ingest, "iter_parquet_column_batches", faulty_reader), self.assertRaises(OSError):
            self.ingest()
        with self.assertRaisesRegex(ml_lem_ingest.LemAdmissionError, "conflict"):
            self.ingest(1)
        self.assertEqual(self.audit()[0], "failed")

    def test_active_writer_cannot_be_displaced_by_another_session(self):
        self.admit()
        original = ml_lem_ingest.iter_parquet_column_batches

        def competing_writer(*args, **kwargs):
            source = original(*args, **kwargs)
            yield next(source)
            with self.assertRaises(psycopg.errors.LockNotAvailable), self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_ml_writer")
                self.db.execute("""SELECT ml_shadow.begin_lem_import(
                      release_id,artifact_name,regime,source_artifact_sha256,identity_map_sha256,expected_rows)
                    FROM ml_shadow.lem_import_runs WHERE release_id=%s""", (self.rid,))
            yield from source

        with patch.object(ml_lem_ingest, "iter_parquet_column_batches", competing_writer):
            self.ingest()
        self.assertEqual(self.audit()[:5], ("completed", 3, 2, 1, 0))

    def test_snapshot_cutoff_is_fixed_across_batches(self):
        # A receipt after the administrator's snapshot cannot become verified
        # simply because a worker starts later or its wall clock advances.
        late = (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
        self.bindings[0] = (*self.bindings[0][:-1], late)
        self.write_bindings(self.bindings)
        self.admit()
        self.ingest(1)
        self.assertEqual(self.audit()[:5], ("completed", 3, 0, 3, 0))

    def test_no_unapproved_recipe_placement_or_clock_even_on_excluded_match(self):
        for key, value in (("available_after", "2026-01-15"), ("available_after", None), ("model_id", _GEOMETRY),
                           ("model_id", "arbitrary"), ("is_strictly_chronological_head", False),
                           ("is_strict_asof", False), ("fit_end", date(2026, 1, 15)),
                           ("shooter_placement_enabled", True), ("gk_adjustment", "primary"), ("psxg_v5_1", 0.3)):
            with self.subTest(key=key, value=value):
                rows = _sample_shot_rows()
                rows[1 if key == "psxg_v5_1" else 2][key] = value
                self.manifest = _write_shot_parquet(self.shots, rows)
                self.admit()
                with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                    self.ingest()
                self.assertEqual(self.audit()[0], "failed")
        for regime in ("research_oof", "legacy"):
            self.manifest = _write_shot_parquet(self.shots, _sample_shot_rows(regime=regime), regime=regime)
            self.admit()
            with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                self.ingest(require_chronological=False)

    def test_digest_registry_regime_and_snapshot_checks(self):
        self.admit()
        original = self.manifest
        for amendment in ({"model": "forged"}, {"scientific_status": "unknown"}, {"primary_key": ["event_id"]},
                          {"columns": None}, {"is_strict_asof": "false"}, {"n_rows": None}):
            self.manifest = original | amendment
            with self.subTest(amendment=amendment), self.assertRaises(ml_lem_ingest.LemAdmissionError):
                self.ingest()
        self.manifest = original
        self.write_bindings(self.bindings[:-1])
        with self.assertRaises(ml_lem_ingest.LemAdmissionError):
            self.ingest()
        self.write_bindings(self.bindings)
        self.manifest = _write_shot_parquet(self.shots, _sample_shot_rows()[:1])
        with self.assertRaises(ml_lem_ingest.LemAdmissionError):
            self.ingest()
        self.write_bindings(self.bindings, extra=[
            ("opta", "player", "opta_p_10", "2025-01-01", None, 999, *([None] * 6))])
        self.admit()
        with self.assertRaisesRegex(ml_lem_ingest.LemAdmissionError, "overlap"):
            self.ingest()
        self.write_bindings(self.bindings)
        self.admit(program="m2_matchnet")
        with self.assertRaises((ml_lem_ingest.LemAdmissionError, ml_registry.ReleasePermissionError)):
            self.ingest()
        self.admit(uses=("historical_asof",))
        with self.assertRaises(ml_registry.ReleasePermissionError):
            self.ingest()

    def test_digest_change_during_import_and_revocation(self):
        self.admit()
        original = ml_lem_ingest.iter_parquet_column_batches

        def tamper(*args, **kwargs):
            yield from original(*args, **kwargs)
            with self.shots.open("ab") as out:
                out.write(b"changed after streaming")

        with patch.object(ml_lem_ingest, "iter_parquet_column_batches", tamper):
            with self.assertRaises(ml_lem_ingest.LemAdmissionError):
                self.ingest()
        self.assertEqual(self.audit()[0], "failed")
        self.manifest = _write_shot_parquet(self.shots, _sample_shot_rows())
        self.ingest()
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.transition_release(self.db, release_id=self.rid, scientific_status="revoked",
                                           permitted_uses=(), reason="test", evidence_sha256=_sha("revoked"))
        with self.assertRaises(ml_registry.ReleasePermissionError):
            self.ingest()
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            self.assertEqual(self.versions()[0][0], 0)

    def test_archive_indexes_live_replay_quarantine_and_keeper_totals(self):
        # Exercise the actual archive and inference paths at CI scale even without the cache.
        shot = _sample_shot_rows()[0]
        self.manifest = _write_shot_parquet(self.shots, [dict(shot, match_id=f"game{i}") for i in range(10000)])
        self.write_bindings(self.bindings[4:] + [
            ("match", f"game{i}", 95501+i, *self.bindings[0][3:]) for i in range(10000)])
        # Exercise the raw count constraints inside an open, registered run.
        parts = {}
        for family, suffix in (("A", ""), ("B", "_neural")):
            name = "chronological_player_club_reps_v5_1" + suffix + "_contributions"
            path = self.directory / name
            path.write_text(family)
            parts[family] = (dict(artifact_name=name, sha256=_sha(family).hex(), n_rows=2,
                                  columns=["as_of_date", "p", "t", "r"], primary_key=["as_of_date", "p", "t", "r"]), path)
        self.admit(extra=parts.values())
        self.ingest(4096)
        for table in ("shot_predictions", "goalkeeper_match_evidence", "live_probability_checkpoints"):
            self.assertTrue(self.db.execute("""
                SELECT FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
                WHERE i.indrelid=%s::regclass AND a.attname='match_id' AND i.indisvalid AND i.indpred IS NULL
                """, ("ml_shadow." + table,)).fetchall())
        keeper = """INSERT INTO ml_shadow.goalkeeper_match_evidence
            (release_id,regime,universe,prior_version,season_id,match_id,goalkeeper_id,eligible_shots,
             unattributed_shots,penalty_policy,score_sum,fisher_information,score_variance,as_of,source_hash)
            SELECT %s,'production_frozen','men','frozen1',91,i,NULL,0,2,'exclude_penalties',0,0,0,now(),%s
            FROM generate_series(95501,105500) i"""
        live = """INSERT INTO ml_shadow.live_probability_checkpoints
            (release_id,season_id,match_id,arm,checkpoint_id,event_revision,serving_status,period_id,
             checkpoint_at,requested_match_minute,last_event_seq,latest_event_received_at,input_state_sha256,
             home_score,away_score,active_xi_hash,p_home,p_draw,p_away,remaining_home_rate,remaining_away_rate,
             coverage_status)
            SELECT %s,91,i,'4','ck',0,%s,1,now(),15,5,now(),%s,0,0,%s,0.4,0.4,0.2,1,1,'ok'
            FROM generate_series(95501,105500) i"""
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.writer.execute(live, (self.rid, "primary_live", _sha("x"), _sha("y")))
        self.writer.execute(live, (self.rid, "replay_only", _sha("x"), _sha("y")))
        self.writer.execute(keeper, (self.rid, _sha("gk")))
        with self.assertRaises(psycopg.errors.UniqueViolation):
            self.writer.execute(keeper, (self.rid, _sha("gk")))
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.writer.execute(keeper.replace("i,NULL,0,2", "i,55,1,2"), (self.rid, _sha("gk")))
        for table in ("shot_predictions", "goalkeeper_match_evidence", "live_probability_checkpoints"):
            self.db.execute(f"ANALYZE ml_shadow.{table}")
            self.indexed_probe(table, 95501)
        self.lookup_plans(95501)
        deps = self.db.execute("SELECT dependency FROM ops.archive_match_dependents(ARRAY[95501])").fetchall()
        for table in ("shot_predictions", "goalkeeper_match_evidence", "live_probability_checkpoints"):
            self.assertIn((f"ml_shadow.{table}.match_id",), deps)
        for family in ("A", "B"):
            run = self.writer.execute("""
                SELECT import_run_id FROM ml_shadow.begin_lem_import(%s,%s,'historical_asof',%s,%s,2)
                """, (self.rid, parts[family][0]["artifact_name"], _sha(family),
                      ml_registry.compute_file_sha256(self.mapping))).fetchone()[0]
            args = (run, self.rid, family, [1] * 16, [-1., 1.] * 4, [-0.5] * 16, _sha(family))
            insert = """INSERT INTO ml_shadow.representation_contributions
                (import_run_id,release_id,family,as_of_date,player_id,team_id,role_group,n_actions,occupancy_counts,
                 choice_sums,execution_sums,artifact_sha256,source_row)
                VALUES (%s,%s,%s,'2026-03-31',1,2,'mid',16,%s,%s,%s,%s,1)"""
            self.writer.execute(insert, args)
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.writer.execute(insert.replace("1,2,'mid',16", "3,2,'mid',15"), args)
        self.assertEqual(self.db.execute("""SELECT count(*) FROM information_schema.columns
            WHERE table_schema='ml_shadow' AND table_name IN ('goalkeeper_profiles','goalkeeper_match_evidence')
            AND column_name IN ('regime','universe','prior_version') AND is_nullable='NO'""").fetchone()[0], 6)

    def plan(self, execute, sql, args):
        root = execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, args).fetchone()[0][0]["Plan"]
        self.assertEqual(root["Temp Written Blocks"], 0, root)
        return root

    def indexed_probe(self, table, mid):
        plan = self.plan(self.db.execute, f"""SELECT DISTINCT k.id FROM unnest(%s::int[]) k(id)
            WHERE EXISTS (SELECT FROM ml_shadow.{table} t WHERE t.match_id=k.id)""", ([mid],))
        self.assertIn("Index", json.dumps(plan))
        print(f"LEM archive {table}: indexed, temp={plan['Temp Written Blocks']}", flush=True)

    def lookup_plans(self, mid):
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            lookup = self.plan(self.db.execute, """SELECT event_key,xg,psxg FROM ml_shadow.shot_predictions
                WHERE match_id=%s AND season_id=91::smallint AND release_id=%s AND regime=%s""",
                (mid, self.rid, self.manifest["regime"]))
            self.assertIn("Index", json.dumps(lookup))
            self.assertTrue(0 < lookup["Actual Rows"] < 200)
            self.db.execute("SET LOCAL ROLE vega_collect")
            archive = self.plan(self.db.execute, "SELECT * FROM ops.archive_match_dependents(%s::int[])", ([mid, mid+1],))
            self.assertGreaterEqual(archive["Actual Rows"], 2)
        return lookup, archive

    def measured_ingest(self, size):
        # Exercise the actual staging and write statements with the real parameters.
        # Roll back the instrumented copies before measuring the normal import.
        execute = self.writer.execute
        plans = {}
        def traced(sql, params=None, **kw):
            prefix = sql.strip().split(" ", 3) if isinstance(sql, str) else []
            if len(prefix) > 2 and prefix[:2] == ["INSERT", "INTO"]:
                name = prefix[2].split("(")[0].strip()
                if name not in plans:
                    with self.writer.transaction(force_rollback=True):
                        root = self.plan(execute, sql, params)
                        plans[name] = root["Temp Written Blocks"]
                        def check(node):
                            if node.get("Relation Name") in {"lem_bindings", "lem_keys", "shot_predictions"}:
                                self.assertNotEqual(node["Node Type"], "Seq Scan", node)
                            for sub in node.get("Plans", []):
                                check(sub)
                        check(root)
            return execute(sql, params, **kw)

        with patch.object(self.writer, "execute", traced):
            result = self.ingest(size)
        for name in ("pg_temp.lem_keys", "pg_temp.lem_resolved", "ml_shadow.shot_predictions",
                     "ml_shadow.ingestion_exclusions"):
            self.assertEqual(plans.get(name), 0, plans)
        return result, plans

    def test_staging_plan_and_historical_head(self):
        rows = [r | dict(regime="historical_asof", model_id=_GEOMETRY) for r in _sample_shot_rows()]
        self.manifest = _write_shot_parquet(self.shots, rows, regime="historical_asof")
        # A seven-record relation fits in one page and legitimately uses a sequential scan.
        self.write_bindings(self.bindings + [("player", f"extra-{i}", i+10000) for i in range(4096)])
        self.admit()
        self.measured_ingest(3)
        self.assertEqual(self.db.execute("""
            SELECT DISTINCT xg_recipe, psxg_recipe FROM ml_shadow.shot_predictions WHERE release_id=%s""",
            (self.rid,)).fetchall(), [(_GEOMETRY + ":xg", _GEOMETRY + ":psxg")])

    def cached_bindings(self):
        # Build a disposable identity fixture from real keys, without keeping the corpus in RAM.
        # Neither the fabricated times nor canonical IDs are evidence for a real historical simulation.
        keys = sqlite3.connect(self.directory / "fixture.sqlite")
        self.addCleanup(keys.close)
        keys.execute("CREATE TABLE ids (kind, key, day, PRIMARY KEY(kind,key)) WITHOUT ROWID")
        for batch in pq.ParquetFile(_REAL).iter_batches(
                batch_size=8192, columns=["match_id", "team_id", "shooter_id", "gk_player_id", "match_date"]):
            c = batch.to_pydict()
            distinct = {("match", k, day) for k, day in zip(c["match_id"], c["match_date"])}
            for name in ("team_id", "shooter_id", "gk_player_id"):
                distinct.update(("team" if name == "team_id" else "player", k, None) for k in c[name] if k)
            keys.executemany("INSERT OR IGNORE INTO ids VALUES(?,?,?)", distinct)
        for i, (kind, key, day) in enumerate(keys.execute("SELECT * FROM ids ORDER BY kind,key"), 1):
            if kind == "match":
                yield kind, key, i, day, None if i == 1 else day + "T18:00:00Z", day + "T18:05:00Z"
            else:
                yield kind, key, i

    @unittest.skipUnless(_REAL.is_file(), "optional Vega-Prediction v5.1 Parquet cache absent")
    def test_real_cache_bulk_pg18(self):
        self.shots = _REAL
        self.manifest = json.loads((_RELEASE / (_HISTORY + "_manifest.json")).read_text())
        digest = ml_registry.compute_file_sha256(_REAL).hex()
        self.assertEqual(digest, self.manifest["sha256"])
        self.assertEqual(digest, "3bcb6cfb63ee01a9ad972f5807bf1db7819cee2e69fa14b00973d38647d62653")
        self.write_bindings(self.cached_bindings())
        self.admit()
        wal = self.db.execute("SELECT pg_current_wal_insert_lsn()").fetchone()[0]
        started = time.monotonic()
        result, plans = self.measured_ingest(8192)
        seconds = time.monotonic() - started
        wal_bytes = self.db.execute("SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(),%s)::bigint", (wal,)).fetchone()[0]
        self.assertEqual((result["rows_read"], result["batches_processed"]), (2254813, 276))
        self.assertEqual(self.audit()[:5], ("completed", 2254813, result["rows_inserted"], result["exclusions_logged"], 0))
        self.assertGreater(result["rows_inserted"], 2254000)
        self.assertGreater(result["exclusions_logged"], 0)
        self.assertEqual(self.db.execute("""SELECT DISTINCT exclusion_reason FROM ml_shadow.ingestion_exclusions
            WHERE release_id=%s""", (self.rid,)).fetchall(), [("missing_verified_match_end",)])
        self.assertEqual(self.db.execute("""SELECT count(*) FROM ml_shadow.shot_predictions WHERE release_id=%s
            AND (match_id=1 OR available_at <> source_receipt_at OR NOT has_valid_gm102 AND psxg IS NOT NULL
                 OR identity_map_sha256 <> %s OR source_artifact_sha256 <> %s OR xg_recipe <> %s)""",
            (self.rid, ml_registry.compute_file_sha256(self.mapping), bytes.fromhex(digest), _GEOMETRY + ":xg")).fetchone()[0], 0)
        self.db.execute("ANALYZE ml_shadow.shot_predictions")
        self.indexed_probe("shot_predictions", 2)
        lookup, archive = self.lookup_plans(2)
        before = self.versions(), self.audit()
        retry = self.ingest(4096)
        self.assertEqual((retry["rows_inserted"], retry["exclusions_logged"]), (0, 0))
        self.assertEqual(before, (self.versions(), self.audit()))
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024**2 if sys.platform == "darwin" else 1024)
        print(json.dumps(dict(sha256=digest, pg=self.db.info.server_version, seconds=seconds, wal_bytes=wal_bytes,
                              peak_rss_mib=peak, temp_blocks=plans, lookup_temp=lookup["Temp Written Blocks"],
                              archive_temp=archive["Temp Written Blocks"], retry_xmin_stable=True, **result),
                         default=str), flush=True)
        self.assertLess(peak, 512)


if __name__ == "__main__":
    unittest.main()
