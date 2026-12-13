"""Opt-in Gate D integration with the independently pinned MatchNet 5.1 release.

Set VEGA_MATCHNET_V51_ROOT to the unmodified serving bundle and
VEGA_MATCHNET_V51_PYTHON to its Python 3.12 interpreter. No downloads or
service provisioning are performed by this test fixture.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
from uuid import uuid4

from vega import ml_registry as registry

PIN = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
COMMIT = "db5a8c6a4e68ff5be601e3d0889c0015ac250af4"
FROZEN = datetime(2026, 12, 12, 2, 45, tzinfo=timezone.utc)
GATES = ["gate_a", "gate_b", "gate_c", "gate_d"]

# Sport owns the issue clock. Run the exact research predictor without asking
# the research CLI to publish a second, independent forecast.
PREDICT = """
import hashlib, json, sys
from pathlib import Path
if sys.version_info[:2] != (3, 12):
    raise RuntimeError("Python 3.12 required")
root = Path.cwd()
sys.path.insert(0, str(root))
from programs.p02_vega_matchnet.v5_1 import shadow
shadow.validate_release(root, sys.argv[1])
data = json.load(sys.stdin)
features = shadow.observations(root, data, shadow.read(root, "predictor.pkl"))
digest = hashlib.sha256()
for key, arr in sorted(features.items()):
    digest.update(shadow.encode([key, str(arr.dtype), arr.shape, arr.tolist()]))
result = shadow.predict_one(root, data)
result["features"] = digest.hexdigest()
print(json.dumps(result, allow_nan=False))
"""


class FrozenRunner:
    def __init__(self, root: Path, interpreter: str):
        self.root = root.resolve()
        self.python = interpreter
        self.manifest = self.root / "release.json"
        registry.verify_artifact_sha256(self.manifest, PIN)
        self.meta = json.loads(self.manifest.read_bytes())
        self.files = self.meta["files"]
        # An extra executable in the import path could shadow a verified module.
        entries = list(self.root.rglob("*"))
        if any(p.is_symlink() for p in entries) or (
            {str(p.relative_to(self.root)) for p in entries if p.is_file()} != set(self.files) | {"release.json"}
        ):
            raise ValueError("Unexpected release inventory")
        for name, digest in self.files.items():
            registry.verify_artifact_sha256(self.root / name, digest)
        probes = json.loads((root / "offline_restart.json").read_bytes())
        example = next(p["input"] for p in probes if p["input"]["horizon"] == "T60")
        self.fixture = example["fixture"]
        self.xi = {"home": example["h_starters"], "away": example["a_starters"]}

    def admit(self, conn):
        # Map the verified bundle inventory to 232. Gate evidence here is
        # deliberately scoped to the disposable test DB.
        schema = self.files["shadow_schema.json"]
        artifacts = [registry.ArtifactSpec(name, (self.root / name).as_uri(), PIN, digest, schema,
                                           "production_frozen", FROZEN) for name, digest in self.files.items()]
        inventory = {a.artifact_name: dict(object_uri=a.object_uri, object_version=PIN, sha256=a.sha256,
                     schema_sha256=schema, regime=a.regime, available_after=FROZEN.isoformat(),
                     row_count=None, minimum_date=None, maximum_date=None) for a in artifacts}
        fit = datetime.fromisoformat(self.meta["fit_through"]).replace(tzinfo=timezone.utc)
        release = dict(program="m2_matchnet", model_version=self.meta["version"], git_sha=COMMIT,
                       schema_version="5.1", artifact_uri=self.manifest.as_uri(), artifact_sha256=PIN,
                       feature_schema_sha256=schema, registry_sha256=self.files["provenance.json"],
                       runtime_digest="sha256:" + self.files["requirements.txt"], parent_release_ids=[])
        payload = dict(release, trained_through=fit.isoformat(), frozen_at=FROZEN.isoformat(), artifacts=inventory,
                       required_gates={"prospective_shadow": GATES})
        digest = registry.compute_manifest_sha256(payload)
        manifest = registry.ReleaseManifest(
            **release, release_id=uuid4(), scientific_status="prospective_active", permitted_uses=["prospective_shadow"],
            frozen_at=FROZEN, trained_through=fit, manifest_payload=payload, manifest_sha256=digest, artifacts=artifacts)
        registry.admit_release(conn, manifest, expected_manifest_sha256=digest, bundle_path=self.manifest,
            artifact_paths={name: self.root / name for name in self.files},
            gate_results=[dict(gate_name=g, scope="prospective_shadow", result="pass", metric="fixture",
                               evidence_sha256=PIN, evaluated_at=FROZEN) for g in GATES])
        return manifest.release_id

    def inputs(self, opp, info, cutoff):
        # Synthetic calendar with no intervening matches. Exercise the frozen
        # restart teams and map the observed canonical starter IDs back to Opta.
        horizon = opp["horizon"]
        through = opp["ko"].date() - timedelta(days=3 if horizon == "J2" else 1)
        data = dict(match_id=str(opp["match_id"]), horizon=horizon, kickoff=opp["ko"].isoformat(),
                    latest=cutoff.isoformat(), fixture_asof=cutoff.isoformat(), fixture=self.fixture,
                    completed=[], history_through=through.isoformat())
        if horizon == "T60":
            for side, base in (("home", 10100), ("away", 10200)):
                data[side[0] + "_starters"] = [self.xi[side][p-base] for p in info[side + "_starters"]]
            data["xi_published"] = max(info["home_xi_published_at"], info["away_xi_published_at"]).isoformat()
        return data

    def predict(self, inputs):
        proc = subprocess.run([self.python, "-I", "-B", "-c", PREDICT, PIN], cwd=self.root, timeout=90,
                              input=registry.canonical_manifest_bytes(inputs), capture_output=True,
                              env={"PATH": os.environ["PATH"], "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"})
        if proc.returncode:
            raise RuntimeError(proc.stderr.decode())
        return json.loads(proc.stdout)

    def provenance(self, prediction):
        return dict(filter_state_sha256=self.files["filters.pkl"], filter_state_uri=(self.root / "filters.pkl").as_uri(),
                    calibration_sha256=self.files["predictor.pkl"], feature_vector_sha256=prediction["features"])
