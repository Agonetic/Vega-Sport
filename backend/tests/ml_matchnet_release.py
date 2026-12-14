"""Opt-in Gate D integration with the independently pinned MatchNet 5.1 release.

The CLI and PostgreSQL gates use the same release. The independent predictor
check can use a dedicated VEGA_MATCHNET_V51_PYTHON interpreter instead of uv.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
from uuid import uuid4

from vega import ml_matchnet_v51 as matchnet, ml_registry as registry

PIN = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
DEFAULT_ROOT = Path("/tmp/matchnet_v51_bundle_verify/bundle")
BUNDLE_ROOT = (os.getenv("VEGA_MATCHNET_V51_BUNDLE_ROOT") or os.getenv("VEGA_MATCHNET_V51_ROOT")
               or (DEFAULT_ROOT if DEFAULT_ROOT.is_dir() else None))
UV_RUNNER = ["uv", "run", "--python", "3.12", "--no-project", "--with", "numpy==2.5.5",
             "--with", "scipy==1.18.1", "--with", "lightgbm==4.7.0", "python", "-B"]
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
data = json.loads(Path(sys.argv[2]).read_bytes())
features = shadow.observations(root, data, shadow.read(root, "predictor.pkl"))
digest = hashlib.sha256()
for key, arr in sorted(features.items()):
    digest.update(shadow.encode([key, str(arr.dtype), arr.shape, arr.tolist()]))
result = shadow.predict_one(root, data)
result["features"] = digest.hexdigest()
print(json.dumps(result, allow_nan=False))
"""


class FrozenRunner:
    def __init__(self, root: Path, interpreter: str | None):
        self.root = root.resolve()
        runtime = dict(python_executable=interpreter) if interpreter else dict(runner_argv=UV_RUNNER)
        self.bundle = matchnet.verify_matchnet_bundle(root, expected_manifest_sha256=PIN, **runtime)
        self.files = self.bundle.file_hashes
        probes = json.loads((root / "offline_restart.json").read_bytes())
        example = next(p["input"] for p in probes if p["input"]["horizon"] == "T60")
        self.fixture = example["fixture"]
        self.xi = {"home": example["h_starters"], "away": example["a_starters"]}

    def admit(self, conn):
        # Fixture gates authorize only the disposable test database.
        return matchnet.admit_matchnet_v51_release(
            conn, self.bundle, release_id=uuid4(),
            gate_results=[dict(gate_name=g, scope="prospective_shadow", result="pass", metric="fixture",
                               evidence_sha256=PIN, evaluated_at=FROZEN) for g in GATES])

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
        with tempfile.TemporaryDirectory() as td:
            path = Path(td).resolve() / "features.json"
            path.write_bytes(registry.canonical_manifest_bytes(inputs))
            return self.bundle.run(["-c", PREDICT, PIN, str(path)], timeout=90)

    def provenance(self, prediction):
        return dict(filter_state_sha256=self.files["filters.pkl"], filter_state_uri=matchnet.MATCHNET_V51_BUNDLE_URI + "/filters.pkl",
                    calibration_sha256=self.files["predictor.pkl"], feature_vector_sha256=prediction["features"])
