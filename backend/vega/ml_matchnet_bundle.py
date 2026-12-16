"""Verify the frozen 5.1 export before import, then admit its complete inventory."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
from typing import Any, Mapping, Sequence
from uuid import UUID

from . import ml_registry

MATCHNET_V51_COMMIT_SHA = "db5a8c6a4e68ff5be601e3d0889c0015ac250af4"
MATCHNET_V51_MANIFEST_SHA256 = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
MATCHNET_V51_STAGE_SHA256 = "e28e7bf88d67fe507742927fe1a990b2144a6ed877b1fb98d0c173f536e61e52"
# Independent pin for registry 232's canonical payload, including the stage report.
MATCHNET_V51_REGISTRY_SHA256 = "9eae5ded2c5b0577b87a8c4886e097314a298441fdd1cfd247f51d80ffefc354"
MATCHNET_V51_BUNDLE_URI = (
    "modal://vega-runs/02_vega_matchnet_v5_1/"
    "dbb03020539654ab6526f1c1529c93810fe741d515c31a41d6338159b7ecda53/bundle"
)
MATCHNET_V51_TRAINED_THROUGH = "2026-12-07"  # terminal filter state, distinct from model fit
MATCHNET_V51_NATIVE_MODELS = 27
MATCHNET_V51_RUNTIME_PINS = {"numpy": "2.5.5", "scipy": "1.18.1", "lightgbm": "4.7.0"}
_FROZEN = datetime(2026, 12, 12, 2, 45, tzinfo=timezone.utc)
_STAGE = "v5_1_stage6b.json"
_PACKAGE = "programs/p02_vega_matchnet/v5_1"
_ERRORS = {f"{kind}_{h}" for kind in ("archive", "predictor", "restart") for h in ("J2", "T60")}
_REQUIRED = {
    "hist.pkl", "archive.pkl", "predictor.pkl", "filters.pkl", "tm.pkl", "score_grids.npz",
    "replay.pkl", "offline_restart.json", "provenance.json", "requirements.txt",
    "shadow_schema.json", "receipt.schema.json", f"{_PACKAGE}/shadow.py",
}
_NATIVE = {f"native/{e}_{i}_{s}.txt" for e in ("t", "club", "xi") for i in range(3)
           for s in ("home", "away", "result")}


class MatchNetBundleError(ValueError):
    """The release, its independent evidence or the installed runtime failed verification."""


def _pinned_json(path, expected):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise MatchNetBundleError(f"Untrusted SHA-256 for {path.name}")
    return json.loads(raw)


def _inventory(root: Path, stage: Path) -> tuple[dict, dict]:
    """The whole import tree must be trusted, even before starting Python with cwd=root."""
    try:
        entries = list(root.rglob("*"))
        if any(p.is_symlink() or not (p.is_dir() or p.is_file()) for p in entries):
            raise MatchNetBundleError("Unexpected link or special file in MatchNet bundle")
        meta = _pinned_json(root / "release.json", MATCHNET_V51_MANIFEST_SHA256)
        report = _pinned_json(stage, MATCHNET_V51_STAGE_SHA256)
        files = meta["files"]
        if (meta["version"] != "5.1" or meta["shadow"] != "2027-H1" or meta["odds"] is not False
                or meta["through"] != MATCHNET_V51_TRAINED_THROUGH or meta["fit_through"] != "2025-12-28"
                or meta["runtime"] != MATCHNET_V51_RUNTIME_PINS or not meta["python"].startswith("3.12.")):
            raise MatchNetBundleError("Wrong MatchNet release, cutoff or runtime")
        actual = {p.relative_to(root).as_posix() for p in entries if p.is_file()}
        if (actual != set(files) | {"release.json"} or not _REQUIRED <= files.keys()
                or {p for p in files if p.startswith("native/")} != _NATIVE):
            raise MatchNetBundleError("Unexpected or incomplete release inventory")
        evidence = {f"bundle/{name}": sha for name, sha in files.items()}
        evidence["bundle/release.json"] = MATCHNET_V51_MANIFEST_SHA256
        if (report["sha256"] != MATCHNET_V51_MANIFEST_SHA256 or report["files"] != evidence
                or "modal://" + report["bundle"] != MATCHNET_V51_BUNDLE_URI
                or report["runtime"] != meta["runtime"] or report["through"] != meta["through"]
                or report["native_models"] != MATCHNET_V51_NATIVE_MODELS or report["grids_per_horizon"] != 32732):
            raise MatchNetBundleError("Unbound stage 6b evidence")
        _check_replay(report["replay"], exact=True)
        for name, digest in files.items():
            ml_registry.verify_artifact_sha256(root / name, digest)
        return meta, report
    except (OSError, KeyError, TypeError, ValueError, AttributeError) as exc:
        raise MatchNetBundleError(f"Invalid MatchNet bundle or stage report: {exc}") from exc


def _check_replay(replay, *, exact):
    # Stage 6b is exact. shadow.verify permits sub-1e-10 cross-platform roundoff.
    # A new receipt replayed on the serving host must be exact (see the adapter).
    errors = replay.get("max_abs", {})
    if (replay.get("n") != 32732 or replay.get("through") != MATCHNET_V51_TRAINED_THROUGH
            or set(errors) != _ERRORS or any(type(v) not in (int, float) or not math.isfinite(v)
                                             or v < 0 or v >= 1e-10 or (exact and v != 0)
                                             for v in errors.values())):
        raise MatchNetBundleError("Invalid six-way MatchNet replay evidence")


def runtime_argv(python_executable=None, runner_argv=None):
    if runner_argv is not None and (python_executable is not None or not runner_argv
                                    or isinstance(runner_argv, (str, bytes))):
        raise MatchNetBundleError("Choose one Python executable or a nonempty argument vector")
    args = tuple(map(os.fspath, runner_argv or [python_executable or "python3.12"]))
    return args if args[-1] == "-B" else (*args, "-B")


def _run(root, argv, args, timeout):
    # Do not expose service credentials or an ambient PYTHONPATH to the model.
    env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "UV_CACHE_DIR", "UV_OFFLINE",
                                      "UV_PYTHON_INSTALL_DIR") if k in os.environ}
    env.update(PYTHONNOUSERSITE="1", PYTHONDONTWRITEBYTECODE="1", OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
    proc = subprocess.run([*argv, *args], cwd=root, env=env, text=True, capture_output=True,
                          stdin=subprocess.DEVNULL, timeout=timeout, check=False)
    if proc.returncode:
        raise MatchNetBundleError(f"MatchNet runtime exited {proc.returncode}: {proc.stderr[-1200:]}")
    try:
        return json.loads(proc.stdout)
    except ValueError as exc:
        raise MatchNetBundleError("Expected one JSON result from MatchNet") from exc


def _command(op, *paths):
    return ["-m", "programs.p02_vega_matchnet.v5_1.shadow", op,
            "--root", ".", "--digest", MATCHNET_V51_MANIFEST_SHA256, *paths]


@dataclass(frozen=True)
class VerifiedMatchNetBundle:
    bundle_root: Path
    stage_report_path: Path
    manifest_sha256_hex: str
    stage_sha256_hex: str
    trained_through: str
    fit_through: str
    runtime_pins: dict[str, str]
    file_hashes: dict[str, str]
    native_models: int
    replay_max_abs: dict[str, float]
    runtime_replay: dict
    runner_argv: tuple[str, ...]

    def run(self, args, timeout):
        # Recheck on every cold launch. Python imports the module before it can
        # call shadow.validate_release(), and -B alone would still load stray pyc.
        meta, _ = _inventory(self.bundle_root, self.stage_report_path)
        if self.manifest_sha256_hex != MATCHNET_V51_MANIFEST_SHA256 or self.file_hashes != meta["files"]:
            raise MatchNetBundleError("Release changed after verification")
        return _run(self.bundle_root, self.runner_argv, args, timeout)

    def cli(self, op, ledger, source, timeout):
        return self.run(_command(op, "--ledger", str(ledger), "--input", str(source)), timeout)


def verify_matchnet_bundle(
    bundle_root: Path | str, *, stage_report_path: Path | str | None = None,
    expected_manifest_sha256: str | None = None, python_executable: Path | str | None = None,
    runner_argv: Sequence[str] | None = None, timeout_seconds: float = 180,
) -> VerifiedMatchNetBundle:
    """Authenticate local bytes, then run the released verifier under the selected Python."""
    if expected_manifest_sha256 is not None and expected_manifest_sha256 != MATCHNET_V51_MANIFEST_SHA256:
        raise MatchNetBundleError("Expected digest does not identify the frozen release")
    root = Path(bundle_root).resolve()
    path = stage_report_path or os.getenv("VEGA_MATCHNET_V51_STAGE_REPORT")
    if not path:
        path = root.parent / _STAGE
        if not path.is_file():
            siblings = Path(__file__).resolve().parents[3]
            path = siblings / "Agonetic-Research" / _PACKAGE / _STAGE
            if not path.is_file():
                path = siblings / "Vega-Prediction" / _PACKAGE / _STAGE
    stage = Path(path).resolve()
    meta, report = _inventory(root, stage)
    argv = runtime_argv(python_executable, runner_argv)
    version = _run(root, argv, ["-c", "import json,sys; print(json.dumps(sys.version_info[:2]))"], timeout_seconds)
    if version != [3, 12]:
        raise MatchNetBundleError("MatchNet requires a dedicated Python 3.12 runtime")
    # validate_release inside verify checks importlib.metadata.version for each pin.
    replay = _run(root, argv, _command("verify"), timeout_seconds)
    _check_replay(replay, exact=False)
    return VerifiedMatchNetBundle(
        root, stage, MATCHNET_V51_MANIFEST_SHA256, MATCHNET_V51_STAGE_SHA256,
        meta["through"], meta["fit_through"], meta["runtime"], meta["files"],
        report["native_models"], report["replay"]["max_abs"], replay, argv)


def build_matchnet_v51_release_manifest(
    verified: VerifiedMatchNetBundle, *, release_id: UUID,
    scientific_status: str = "prospective_active", permitted_uses: Sequence[str] = ("prospective_shadow",),
) -> ml_registry.ReleaseManifest:
    """Bind the unmodified export as the root artifact of a separate 232 manifest."""
    if (scientific_status, tuple(permitted_uses)) not in (
        ("registered", ()), ("prospective_active", ("prospective_shadow",)),
    ):
        raise MatchNetBundleError("Only staged registration or prospective shadow admission is allowed")
    schema = verified.file_hashes["shadow_schema.json"]
    fit = datetime.fromisoformat(verified.fit_through).replace(tzinfo=timezone.utc)
    header = dict(program="m2_matchnet", model_version="5.1", git_sha=MATCHNET_V51_COMMIT_SHA,
                  schema_version="5.1", artifact_uri=MATCHNET_V51_BUNDLE_URI + "/release.json",
                  artifact_sha256=verified.manifest_sha256_hex, feature_schema_sha256=schema,
                  registry_sha256=verified.file_hashes["provenance.json"],
                  runtime_digest="sha256:" + verified.file_hashes["requirements.txt"], parent_release_ids=[])
    inventory = {}
    artifacts = []
    for name, digest in (verified.file_hashes | {_STAGE: verified.stage_sha256_hex}).items():
        uri = f"{MATCHNET_V51_BUNDLE_URI}/{name}"
        version = verified.manifest_sha256_hex
        if name == _STAGE:
            version = MATCHNET_V51_COMMIT_SHA
            # This URI is part of the frozen release digest, independent of the current checkout name.
            uri = f"git:Vega-Prediction@{version}/{_PACKAGE}/{name}"
        fields = dict(object_uri=uri, object_version=version, sha256=digest, schema_sha256=schema,
                      regime="production_frozen", row_count=None, minimum_date=None, maximum_date=None)
        inventory[name] = dict(fields, available_after=_FROZEN.isoformat())
        artifacts.append(ml_registry.ArtifactSpec(artifact_name=name, available_after=_FROZEN, **fields))
    payload = dict(header, artifacts=inventory, trained_through=fit.isoformat(), frozen_at=_FROZEN.isoformat(),
                   required_gates={"prospective_shadow": ["gate_a", "gate_b", "gate_c", "gate_d"]})
    return ml_registry.ReleaseManifest(
        **header, release_id=release_id, trained_through=fit, frozen_at=_FROZEN,
        manifest_payload=payload, manifest_sha256=ml_registry.compute_manifest_sha256(payload),
        scientific_status=scientific_status, permitted_uses=tuple(permitted_uses), artifacts=tuple(artifacts))


def admit_matchnet_v51_release(
    conn: Any, verified: VerifiedMatchNetBundle, *, release_id: UUID,
    gate_results: Sequence[Mapping[str, Any]] = (), scientific_status: str = "prospective_active",
    permitted_uses: Sequence[str] = ("prospective_shadow",),
) -> UUID:
    """Run as vega_ml_release_admin. The caller supplies real, independently evaluated gates."""
    manifest = build_matchnet_v51_release_manifest(verified, release_id=release_id,
                                                  scientific_status=scientific_status, permitted_uses=permitted_uses)
    paths = {name: verified.bundle_root / name for name in verified.file_hashes}
    paths[_STAGE] = verified.stage_report_path
    ml_registry.admit_release(
        conn, manifest, expected_manifest_sha256=MATCHNET_V51_REGISTRY_SHA256,
        bundle_path=verified.bundle_root / "release.json", artifact_paths=paths,
        gate_results=gate_results, evidence_sha256=MATCHNET_V51_STAGE_SHA256, reason="verified MatchNet 5.1 stage 6b")
    return release_id
