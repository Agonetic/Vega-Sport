"""Operational failure modes for A, B and D.

An absent password must not create or rotate a service. Refuse elevated,
cross-group or directly privileged logins even on re-provisioning. Exercise
the actual login session, both admission overloads and the evaluator boundary.

An S3 winner is permanent. A retry must distinguish absence, denied reads,
transport damage and a divergent winner. A new valid S3 checksum cannot
authenticate a changed receipt, input or daily digest. Mirror only verified
bytes, preserving the original publication clock after a failed transaction.

No imported Python, pickle, unlisted file, symlink, alternate CLI root, pin
drift, bad verifier exit or incomplete/non-finite replay may pass startup.
The ECS service must stay up after verification with a read-only release,
bounded resources, isolated secrets and append-only archive permissions.
"""

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

from botocore.exceptions import ClientError
import psycopg

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend/tests"))

from ml_matchnet_release import PIN, UV_RUNNER
from test_db_guardrails import READABLE, EVALUATOR
from test_ml_matchnet_v51 import fake_files
from test_ml_prospective_ledger import ProspectiveLedgerFixture
from vega import migrate, ml_archive as archive, ml_ledger as ledger, ml_matchnet_bundle as bundle
from vega.ml_registry import canonical_manifest_bytes as wire

RUNTIME = ROOT / "infra/ml_matchnet"
ENTRY = RUNTIME / "entrypoint.py"
TEMPLATE = ROOT / "infra/aws/ml_matchnet_shadow.yaml"
ROLES = ("release_admin", "observation_collector", "inference", "writer", "evaluator", "receipt_verifier")
BUCKET = "vega-immutable-test"
DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")


def checksum(raw):
    return base64.b64encode(hashlib.sha256(raw).digest()).decode("ascii")


class S3:
    """Single-part S3 with independent service checksums and immutable versions."""

    def __init__(self):
        self.lock = threading.Lock()
        self.objects = {}
        self.puts = []
        self.reads = []

    def put_object(self, *, Bucket, Key, Body, IfNoneMatch, ChecksumSHA256, ChecksumAlgorithm, **lock):
        assert Bucket == BUCKET and IfNoneMatch == "*"
        # Object Lock requires the SDK algorithm header when there is no Content-MD5.
        assert ChecksumAlgorithm == "SHA256"
        assert ChecksumSHA256 == checksum(Body)
        assert not lock or (lock["ObjectLockMode"] in ("COMPLIANCE", "GOVERNANCE")
                            and lock["ObjectLockRetainUntilDate"] > datetime.now(timezone.utc))
        with self.lock:
            self.puts.append(Key)
            if Key in self.objects:
                raise ClientError({"Error": {"Code": "PreconditionFailed"},
                                   "ResponseMetadata": {"HTTPStatusCode": 412}}, "PutObject")
            self.objects[Key] = dict(data=Body, ChecksumSHA256=ChecksumSHA256, VersionId=uuid4().hex, **lock)
            return dict(VersionId=self.objects[Key]["VersionId"], ChecksumSHA256=ChecksumSHA256)

    def get_object(self, *, Bucket, Key, ChecksumMode):
        assert Bucket == BUCKET and ChecksumMode == "ENABLED"
        self.reads.append(Key)
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey"},
                               "ResponseMetadata": {"HTTPStatusCode": 404}}, "GetObject")
        response = self.objects[Key].copy()
        data = response.pop("data")
        return dict(response, Body=io.BytesIO(data), ContentLength=len(data))

    def tamper(self, key, data):
        self.objects[key].update(data=data, ChecksumSHA256=checksum(data))


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.client = S3()
        self.until = datetime.now(timezone.utc) + timedelta(days=30)
        self.store = archive.S3ReceiptArchive(
            BUCKET, client=self.client, secret=b"s"*32, key_id="k",
            object_lock_mode="COMPLIANCE", retain_until=self.until)

    def test_create_once_even_on_race_and_verify_the_winner(self):
        key = "receipts/exp/2026-42/T60/matchnet_v51.json"
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda _: self.store.put(key, b"first"), range(8)))
        version = self.client.objects[key].copy()
        self.assertEqual(len(self.client.puts), 8)
        self.assertEqual(self.client.reads, [key]*8)
        self.assertEqual(version["ObjectLockMode"], "COMPLIANCE")
        self.assertEqual(version["ObjectLockRetainUntilDate"], self.until)
        self.assertEqual(self.store.uri(key), f"s3://{BUCKET}/{key}")
        with self.assertRaises(archive.ArchiveConflictError):
            self.store.put(key, b"second")
        self.assertEqual(self.client.objects[key], version)
        self.client.objects[key]["data"] = b"corrupt"
        with self.assertRaises(archive.ArchiveIntegrityError):
            self.store.put(key, b"first")
        del self.client.objects[key]["ChecksumSHA256"]
        with self.assertRaises(archive.ArchiveIntegrityError):
            self.store.read(key)

    def test_missing_is_distinct_from_denied_and_failed_uploads(self):
        key = "daily-digests/2027-01-03.json"
        with self.assertRaises(FileNotFoundError):
            self.store.read(key)
        for method, code in (("get_object", "AccessDenied"), ("put_object", "SlowDown"),
                             ("put_object", "ConditionalRequestConflict")):
            error = ClientError({"Error": {"Code": code}}, method)
            with patch.object(self.client, method, side_effect=error), self.assertRaises(ClientError):
                if method == "get_object":
                    self.store.read(key)
                else:
                    self.store.put(key, b"x")
        for bad in ("", "a//b", "/a", "a/..", "a/./b", "a\\b", "a\nb"):
            with self.assertRaises(ValueError):
                self.store.put(bad, b"x")
        for kwargs in (dict(object_lock_mode="COMPLIANCE"), dict(retain_until=self.until),
                       dict(object_lock_mode="BAD", retain_until=self.until),
                       dict(object_lock_mode="GOVERNANCE", retain_until=datetime.now())):
            with self.assertRaises(ValueError):
                archive.S3ReceiptArchive(BUCKET, client=self.client, key_id="k", secret=b"s"*32, **kwargs)
        self.assertFalse(self.client.objects)

    def test_release_input_and_daily_digest_have_independent_bindings(self):
        manifest = b'{"version":"5.1"}'
        pin = hashlib.sha256(manifest).hexdigest()
        archive.archive_release_artifact(self.store, pin, "release.json", manifest, expected_sha256=pin)
        name = "programs/p02_vega_matchnet/v5_1/shadow.py"
        archive.archive_release_artifact(self.store, pin, name, b"source",
                                         expected_sha256=hashlib.sha256(b"source").digest())
        self.assertEqual(self.store.read(f"releases/{pin}/{name}"), b"source")
        with self.assertRaises(archive.ArchiveIntegrityError):
            archive.archive_release_artifact(self.store, "0"*64, "release.json", manifest, expected_sha256=pin)
        with self.assertRaises(archive.ArchiveIntegrityError):
            archive.archive_release_artifact(self.store, pin, name, b"bad", expected_sha256=pin)
        sha, uri = archive.archive_input(self.store, {"fixture": 9})
        self.assertEqual(uri, f"s3://{BUCKET}/inputs/{sha.hex()}.json")
        day = self.until.date()
        payload = dict(date=day.isoformat(), issue_count=0, entries=[])
        digest = archive.write_daily_digest(self.store, payload)
        key = f"daily-digests/{day}.json"
        self.assertEqual(digest, archive.verify_daily_digest(self.store, day, expected_sha256=digest["digest_sha256"]))
        with self.assertRaises(archive.ArchiveIntegrityError):
            archive.verify_daily_digest(self.store, day, expected_sha256="0"*64)
        raw = self.client.objects[key]["data"]
        doc = json.loads(raw)
        self.client.tamper(key, wire(dict(doc, issue_count=1, entries=[{}])))
        with self.assertRaises(archive.ArchiveIntegrityError):
            archive.verify_daily_digest(self.store, day)
        self.client.tamper(key, raw + b" ")
        with self.assertRaises(archive.ArchiveIntegrityError):
            archive.verify_daily_digest(self.store, day)


class ServiceLogins(ProspectiveLedgerFixture):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.passwords = {f"V2_ML_{role.upper()}_PASSWORD": uuid4().hex for role in ROLES}
        cls.logins = [f"vega_v2_ml_{role}" for role in ROLES]
        if cls.db.execute("SELECT FROM pg_roles WHERE rolname=ANY(%s)", (cls.logins,)).fetchone():
            raise RuntimeError("Use a disposable cluster without existing ML logins")
        for login in cls.logins:
            cls.addClassCleanup(cls.db.execute, f"DROP ROLE IF EXISTS {login}")

    def connect(self, role):
        return psycopg.connect(DSN, user=f"vega_v2_ml_{role}",
                               password=self.passwords[f"V2_ML_{role.upper()}_PASSWORD"], autocommit=True)

    def test_a_opt_in_then_rotate_with_exact_effective_privileges(self):
        def existing():
            return [r[0] for r in self.db.execute(
                "SELECT rolname FROM pg_roles WHERE rolname=ANY(%s)", (self.logins,))]

        self.assertEqual(migrate.ensure_logins(self.db, {"V2_ML_WRITER_PASSWORD": ""}), [])
        self.assertEqual(existing(), [])
        self.assertEqual(migrate.ensure_logins(self.db, {"V2_ML_INFERENCE_PASSWORD": uuid4().hex}),
                         ["vega_v2_ml_inference"])
        self.assertEqual(existing(), ["vega_v2_ml_inference"])
        self.db.execute("ALTER ROLE vega_v2_ml_inference NOINHERIT")
        self.assertEqual(migrate.main(dict(self.passwords, V2_MIGRATION_DATABASE_URL=DSN)), 0)
        self.assertCountEqual(migrate.ensure_logins(self.db, self.passwords), self.logins)
        total = sum(migrate.CONNECTION_LIMITS.values())
        for role, name in zip(ROLES, self.logins):
            group = "vega_ml_" + role
            with self.subTest(role=role), self.connect(role) as conn:
                flags = conn.execute("""SELECT current_user,session_user,rolinherit,rolconnlimit,rolsuper,
                    rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user""").fetchone()
                self.assertEqual(flags, (name, name, True, 2, False, False, False, False, False))
                total += flags[3]
                self.assertEqual(conn.execute("""SELECT current_setting('work_mem'), current_setting('jit'),
                    current_setting('max_parallel_workers_per_gather')""").fetchone(), ("8MB", "off", "0"))
                self.assertEqual(conn.execute("""SELECT rolname,pg_has_role(oid,'USAGE') FROM pg_roles
                    WHERE rolname<>current_user AND pg_has_role(oid,'MEMBER')""").fetchall(), [(group, True)])
                self.assertEqual(conn.execute("""SELECT has_function_privilege(
                    'ml_shadow.admit_forecast_issue(bytea)','EXECUTE'),has_function_privilege(
                    'ml_shadow.admit_forecast_issue(ml_shadow.forecast_issues)','EXECUTE')""").fetchone(),
                    (role == "receipt_verifier", role == "writer"))
                for table in sorted(READABLE[EVALUATOR] | {"ml_shadow.receipt_keys"}):
                    query = f"SELECT * FROM {table} LIMIT 0"
                    if table in READABLE[group]:
                        conn.execute(query)
                    else:
                        with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=query):
                            conn.execute(query)
        self.assertLessEqual(total, 200)
        self.assertFalse(self.db.execute("SELECT has_schema_privilege('vega_read','ml_shadow','USAGE')").fetchone()[0])
        self.assertFalse(self.db.execute("""SELECT FROM pg_class WHERE relnamespace='ml_shadow'::regnamespace
            AND has_table_privilege('vega_read',oid,'SELECT,INSERT,UPDATE,DELETE')""").fetchone())

    def test_b_drift_fails_closed_even_for_noninherited_grants(self):
        migrate.ensure_logins(self.db, self.passwords)
        for statement in (
            "GRANT vega_collect TO vega_v2_ml_writer WITH INHERIT FALSE",
            "GRANT vega_calc TO vega_ml_inference",
            "ALTER ROLE vega_v2_ml_evaluator CREATEROLE",
            "GRANT SELECT(home) ON core.match_odds TO vega_v2_ml_inference",
        ):
            with self.subTest(statement=statement), self.db.transaction(force_rollback=True):
                self.db.execute(statement)
                with self.assertRaises(migrate.LoginsRefused):
                    migrate.ensure_logins(self.db, self.passwords)

    def test_c_signed_s3_publication_lost_mirror_replay_and_settlement_digest(self):
        migrate.ensure_logins(self.db, self.passwords)
        s3 = S3()
        self.archive = archive.S3ReceiptArchive(BUCKET, client=s3, key_id="local-test", secret=self.secret)
        args = self.challenger(self.opportunity("J2"))
        with self.connect("writer") as writer:
            prepared = ledger.prepare_forecast(writer, **args)
        publication = ledger.publish_external_forecast(prepared, archive=self.archive)
        key = publication["receipt_key"]

        def mirror(conn):
            return ledger.reconcile_archived_receipt_to_ledger(conn, archive=self.archive, receipt_key=key)

        with self.connect("receipt_verifier") as verifier:
            with verifier.transaction(force_rollback=True):
                self.assertEqual(mirror(verifier)["status"], "reconciled")
            raw = self.archive.read(key)
            envelope = json.loads(raw)
            for changed in (dict(envelope, signature="ff"*32), dict(envelope, unsigned=True)):
                s3.tamper(key, wire(changed))
                with self.assertRaises(archive.ArchiveIntegrityError):
                    mirror(verifier)
            s3.tamper(key, raw)
            source = "inputs/" + args["input_manifest_sha256"].hex() + ".json"
            original = self.archive.read(source)
            s3.tamper(source, b"{}")
            with self.assertRaises(archive.ArchiveIntegrityError):
                mirror(verifier)
            s3.tamper(source, original)
            result = mirror(verifier)
            self.assertEqual(result["status"], "reconciled")
            self.assertEqual(result["issued_at"], publication["issued_at"])
            self.assertEqual(result["receipt_sha256"], publication["receipt_sha256"])
            self.assertEqual(mirror(verifier)["status"], "duplicate_noop")
        with self.connect("evaluator") as evaluator:
            ledger.verify_deterministic_replay(evaluator, archive=self.archive, issue_id=result["issue_id"],
                                               replayed_grid=args["grid"], tol=0.)
            self.assertIn("replay-results/" + result["receipt_sha256"].hex() + ".json", s3.objects)
            day = result["issued_at"].date()
            digest = ledger.export_daily_ledger_digest(evaluator, for_date=day, archive=self.archive)
            self.assertEqual(digest, archive.verify_daily_digest(self.archive, day))


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root, stage, self.pin = fake_files(work)
        self.replay = json.loads(stage.read_bytes())["replay"]
        self.env = {"VEGA_MATCHNET_BUNDLE_ROOT": str(self.root), "VEGA_MATCHNET_MANIFEST_SHA256": self.pin,
                    "PYTHONPATH": str(self.root), "V2_ML_EVALUATOR_PASSWORD": "never pass to model"}
        self.enterContext(patch.dict(os.environ, self.env))
        spec = importlib.util.spec_from_file_location("entrypoint", ENTRY)
        self.entry = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.entry)
        self.assertEqual(self.entry.MANIFEST_SHA256, PIN)
        self.entry.MANIFEST_SHA256 = self.pin
        self.enterContext(patch.object(self.entry, "python_version", return_value=(3, 12)))
        self.version = self.enterContext(patch.object(self.entry.metadata, "version",
                                                     side_effect=bundle.MATCHNET_V51_RUNTIME_PINS.__getitem__))
        self.child = self.enterContext(patch.object(self.entry.subprocess, "run"))
        self.child.return_value = subprocess.CompletedProcess([], 0, json.dumps(self.replay))
        self.ledger = work / "ledger"
        self.source = work / "in.json"
        self.source.write_bytes(b"{}")
        self.paths = ["--ledger", str(self.ledger), "--input", str(self.source)]

    def test_hash_before_import_including_undeclared_bytecode_and_symlinks(self):
        for key in ("VEGA_MATCHNET_BUNDLE_ROOT", "VEGA_MATCHNET_MANIFEST_SHA256"):
            with patch.dict(os.environ, {key: ""}), self.assertRaises(ValueError):
                self.entry.run(["verify"])
        with patch.dict(os.environ, {"VEGA_MATCHNET_MANIFEST_SHA256": "0"*64}), self.assertRaises(ValueError):
            self.entry.run(["issue", *self.paths])
        for name in ("release.json", "predictor.pkl", "programs/p02_vega_matchnet/v5_1/shadow.py"):
            path = self.root / name
            raw = path.read_bytes()
            path.write_bytes(raw + b" ")
            with self.assertRaises(ValueError):
                self.entry.run(["healthcheck"])
            path.write_bytes(raw)
        extra = self.root / "startup.pyc"
        extra.write_bytes(b"surprise")
        with self.assertRaises(ValueError):
            self.entry.run(["verify"])
        extra.unlink()
        (self.root / "outside").symlink_to(self.root.parent)
        with self.assertRaises(ValueError):
            self.entry.run(["verify"])
        self.child.assert_not_called()

    def test_wrong_installed_pins_or_python_never_start_the_child(self):
        with patch.object(self.entry, "python_version", return_value=(3, 14)), self.assertRaises(ValueError):
            self.entry.run(["verify"])
        self.version.side_effect = lambda name: "0" if name == "lightgbm" else bundle.MATCHNET_V51_RUNTIME_PINS[name]
        with self.assertRaises(ValueError):
            self.entry.run(["verify"])
        self.child.assert_not_called()

    def test_strict_verification_precedes_each_operation_and_filters_credentials(self):
        data = {"match_id": "42", "horizon": "J2"}
        self.source.write_bytes(wire(data))

        def child(argv, **kwargs):
            mode = argv[argv.index("-m") + 2]
            result = {"match_id": "42", "max_abs": 0.}
            if mode == "verify":
                result = self.replay
            elif mode == "issue":
                # The CLI must never write under the published records path.
                private = Path(argv[argv.index("--ledger") + 1])
                self.assertNotEqual(private, self.ledger)
                result = dict(data, status="issued", release=self.pin, archive=hashlib.sha256(wire(data)).hexdigest())
                key = hashlib.sha256(wire(["42", "J2"])).hexdigest()
                (private / "records").mkdir(exist_ok=True, parents=True)
                (private / "records" / (key + ".json")).write_bytes(
                    wire(dict(record=result, sha256=hashlib.sha256(wire(result)).hexdigest())) + b"\n")
            return subprocess.CompletedProcess(argv, 0, json.dumps(result))

        for command in ("verify", "healthcheck", "issue", "replay", "settle"):
            self.child.reset_mock()
            self.child.side_effect = child
            args = [] if command in ("verify", "healthcheck") else self.paths
            self.entry.run([command, *args])
            calls = self.child.call_args_list
            self.assertEqual(len(calls), 2 if args else 1)
            for call, mode in zip(calls, ["verify", command]):
                argv = call.args[0]
                self.assertIn("-B", argv)
                self.assertEqual(argv[argv.index("-m")+1:][:2], ["programs.p02_vega_matchnet.v5_1.shadow", mode])
                self.assertEqual(argv[argv.index("--digest")+1], self.pin)
                self.assertEqual(call.kwargs["cwd"], self.root)
                self.assertFalse({"V2_ML_EVALUATOR_PASSWORD", "PYTHONPATH"} & call.kwargs["env"].keys())
        with self.assertRaises(ValueError):
            self.entry.run(["issue", "--ledger", str(self.root / "records"), "--input", str(self.source)])

    def test_bad_exit_malformed_incomplete_or_inexact_replay_stops_dispatch(self):
        for code, output in [(1, json.dumps(self.replay)), (0, "noise"), (0, "{}"),
                             (0, json.dumps(dict(self.replay, n=1))),
                             (0, json.dumps(dict(self.replay, max_abs={}))),
                             *((0, json.dumps(dict(self.replay, max_abs=dict(self.replay["max_abs"], archive_J2=x))))
                               for x in (True, float("nan"), -1., 1e-10))]:
            self.child.reset_mock()
            self.child.return_value = subprocess.CompletedProcess([], code, output)
            with self.assertRaises(ValueError):
                self.entry.run(["issue", *self.paths])
            self.child.assert_called_once()
        self.child.side_effect = [subprocess.CompletedProcess([], 0, json.dumps(r))
                                  for r in (self.replay, {"match_id": "42", "max_abs": 1e-16})]
        with self.assertRaises(ValueError):
            self.entry.run(["replay", *self.paths])

    def test_service_rejects_unsigned_and_wrong_key_requests_without_child(self):
        from vega import ml_runtime
        sock = self.root.parent / "runner.sock"
        key = os.urandom(32)
        with self.entry.server(self.root, self.ledger, sock, secret=key) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                with self.assertRaises((ValueError, OSError, archive.ArchiveIntegrityError)):
                    ml_runtime.SocketAdapter(sock, secret=os.urandom(32), timeout_seconds=2)
                for command in ("settle", "issue", "replay"):
                    with socket.socket(socket.AF_UNIX) as client:
                        client.settimeout(3)
                        client.connect(str(sock))
                        client.sendall(wire(dict(command=command, input={"match_id": "42"})) + b"\n")
                        with client.makefile("rb") as stream:
                            self.assertIn("error", json.loads(stream.readline()))
                self.child.assert_not_called()
            finally:
                server.shutdown()
                worker.join()


class FrozenRuntimeTests(unittest.TestCase):
    @unittest.skipUnless(os.getenv("VEGA_MATCHNET_V51_BUNDLE_ROOT"), "requires real frozen MatchNet bundle")
    def test_real_frozen_release_in_isolated_process(self):
        python = os.getenv("VEGA_MATCHNET_V51_PYTHON")
        runner = [python] if python else UV_RUNNER
        env = dict(os.environ, VEGA_MATCHNET_BUNDLE_ROOT=os.environ["VEGA_MATCHNET_V51_BUNDLE_ROOT"],
                   VEGA_MATCHNET_MANIFEST_SHA256=PIN)
        proc = subprocess.run([*runner, "-I", "-B", str(ENTRY), "verify"], text=True,
                              capture_output=True, timeout=240, env=env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        replay = json.loads(proc.stdout)
        self.assertEqual(replay["n"], 32732)
        self.assertLess(max(replay["max_abs"].values()), 1e-10)


class InfrastructureTests(unittest.TestCase):
    def test_separate_image_and_immutable_service(self):
        self.assertEqual((RUNTIME / "requirements.txt").read_text().splitlines(),
                         ["numpy==2.5.5", "scipy==1.18.1", "lightgbm==4.7.0"])
        self.assertNotRegex((ROOT / "backend/requirements.txt").read_text().lower(), r"lightgbm|scipy|torch")
        image = (RUNTIME / "Dockerfile").read_text()
        self.assertIn("FROM python:3.12-slim", image)
        self.assertIn("libgomp1", image)
        self.assertIn("USER 10001", image)
        self.assertIn('ENTRYPOINT ["python", "-I", "-B", "/app/entrypoint.py"]', image)
        template = TEMPLATE.read_text()
        for token in ("AWS::ECS::Service", "AWS::ECS::TaskDefinition", "AWS::S3::BucketPolicy",
                      "ObjectLockEnabled: true", "Mode: COMPLIANCE", "s3:if-none-match", "V2_ML_INFERENCE",
                      "VEGA_MATCHNET_BUNDLE_ROOT", "VEGA_MATCHNET_MANIFEST_SHA256", PIN):
            self.assertIn(token, template)
        self.assertNotRegex(template.lower(), r"vega_collect|vega_calc|v2_collect|v2_calc|password-\*|master-secret")

    def test_parse_fargate_resources_and_limits_on_secret_and_archive_actions(self):
        from test_vague3_infra_optimisations import yaml
        if yaml is None:
            self.skipTest("PyYAML unavailable, cfn-lint runs in the infra job")
        from test_vague3_infra_optimisations import _CfnYaml11Loader
        template = yaml.load(TEMPLATE.read_text(), Loader=_CfnYaml11Loader)
        resources = template["Resources"]

        def props(name):
            return resources[name]["Properties"]

        bucket = props("ArchiveBucket")
        self.assertEqual(resources["ArchiveBucket"]["DeletionPolicy"], "Retain")
        self.assertEqual(resources["ArchiveBucket"]["UpdateReplacePolicy"], "Retain")
        self.assertTrue(all(bucket["PublicAccessBlockConfiguration"].values()))
        self.assertEqual(len(bucket["PublicAccessBlockConfiguration"]), 4)
        self.assertEqual(bucket["VersioningConfiguration"], {"Status": "Enabled"})
        self.assertEqual(bucket["ObjectLockConfiguration"]["Rule"]["DefaultRetention"]["Mode"], "COMPLIANCE")
        self.assertIn("AES256", str(bucket["BucketEncryption"]))
        denies = props("ArchivePolicy")["PolicyDocument"]["Statement"]
        self.assertTrue(all(s["Effect"] == "Deny" for s in denies))
        self.assertIn("s3:DeleteObject", str(denies))
        self.assertIn("s3:if-none-match", str(denies))
        service = props("Service")
        self.assertEqual(service["LaunchType"], "FARGATE")
        self.assertEqual(template["Parameters"]["DesiredCount"]["Default"], 0)
        task = props(service["TaskDefinition"]["!Ref"])
        self.assertEqual((task["Cpu"], task["Memory"], task["NetworkMode"]), ("2048", "4096", "awsvpc"))
        self.assertEqual(task["TaskRoleArn"], {"!GetAtt": "WriterRole.Arn"})
        container, scheduler = task["ContainerDefinitions"]
        self.assertIn("vega.ml_scheduler", scheduler["EntryPoint"])
        self.assertIn("HEALTHY", str(scheduler["DependsOn"]))
        self.assertNotIn("PortMappings", str(task))
        self.assertEqual(container["MountPoints"], scheduler["MountPoints"])
        # Cold replay must have a writable, task-local directory even when
        # the worker's root filesystem is read-only and EFS is authoritative.
        self.assertTrue(scheduler["ReadonlyRootFilesystem"])
        self.assertIn({"Name": "TMPDIR", "Value": "/work"}, scheduler["Environment"])
        self.assertIn({"SourceVolume": "work", "ContainerPath": "/work", "ReadOnly": False},
                      scheduler["MountPoints"])
        self.assertIn("EFSVolumeConfiguration", str(task["Volumes"]))
        self.assertIn("TransitEncryption", str(task["Volumes"]))
        for part in (container, scheduler):
            self.assertIn("/work/matchnet.sock", str(part["Command"]))
            self.assertTrue(part["Essential"])
        self.assertEqual({s["Name"] for s in scheduler["Secrets"]}, {
            "V2_ML_INFERENCE_DATABASE_URL", "V2_ML_WRITER_DATABASE_URL", "V2_ML_RECEIPT_VERIFIER_DATABASE_URL",
            "V2_ML_RECEIPT_KEY_HEX", "V2_ML_SOCKET_KEY_HEX"})
        self.assertNotIn("--local", str(scheduler))
        self.assertNotIn("evaluator", str(scheduler).lower())
        self.assertEqual(props("ExportSchedule")["State"]["!If"][-1], "DISABLED")
        self.assertTrue(container["ReadonlyRootFilesystem"])
        self.assertIn("serve", container["Command"])
        self.assertIn("healthcheck", container["HealthCheck"]["Command"])
        self.assertEqual([x["Name"] for x in container["Secrets"]], ["V2_ML_SOCKET_KEY_HEX"])
        for role, prefixes in (("InferenceRole", set()), ("WriterRole", {"inputs", "receipts", "matchnet/receipts", "matchnet/staging"}),
                               ("EvaluatorRole", {"daily-digests", "replay-results"})):
            statements = [s for p in props(role)["Policies"] for s in p["PolicyDocument"]["Statement"]]
            self.assertNotIn("ssm:", str(statements))
            actual = set()
            for statement in statements:
                self.assertEqual(statement["Effect"], "Allow")
                actions = statement["Action"]
                self.assertLessEqual(set(actions), {"s3:ListBucket", "s3:GetObject", "s3:PutObject", "elasticfilesystem:ClientMount", "elasticfilesystem:ClientWrite"})
                if "s3:PutObject" in actions:
                    for resource in statement["Resource"]:
                        value = resource["!Sub"]
                        self.assertTrue(value.startswith("${ArchiveBucket.Arn}/"))
                        actual.add(value.split("/", 1)[1].removesuffix("/*"))
            self.assertEqual(actual, prefixes)


if __name__ == "__main__":
    unittest.main()
