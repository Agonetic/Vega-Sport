"""Failure cases for the frozen adapter, before implementing the repair.

Reject a changed learner, code, runtime or stage proof before inference. Reject
unknown fields, missing dates, reordered same-day matches, dirty stints, stale
public data and invalid XIs. A slow runner, duplicate delivery, missed deadline
or lost mirror cannot create a new canonical forecast or change its timestamp.
Run the PG lifecycle even without Modal. Only the native CLI test needs Modal.
Hold calendar and source pin fixed while changing a numeric mark or a stint.
Re-pin histories with individually plausible but cumulatively false minutes.
Rehash receipts with missing or forged fixed markets and verify without a pin.
On a T60 miss, settle the referenced J2 record and exclude superseded schedules.
Keep every key unique and syntactically valid while swapping two, inventing
one, or moving one binding a microsecond beyond publication. No CLI may run.
"""

from contextlib import contextmanager
from copy import deepcopy
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import resource
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlparse
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required
from ml_matchnet_release import BUNDLE_ROOT, UV_RUNNER
from test_ml_shadow_registry import ReleaseFixture, _gate, _GATES
from vega import ml_archive, ml_grid, ml_ledger, ml_matchnet_inputs, ml_matchnet_v51 as mn, ml_observations, ml_registry, ml_settlement

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")
UTC = timezone.utc
DAY = timedelta(days=1)
WIRE = ml_registry.canonical_manifest_bytes
HASH = ml_registry.compute_manifest_sha256
PIN = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
STAGE = "e28e7bf88d67fe507742927fe1a990b2144a6ed877b1fb98d0c173f536e61e52"
KEYS = {f"{name}_{h}" for name in ("archive", "predictor", "restart") for h in ("J2", "T60")}
FIXTURE = dict(home_team_id="atorutoyacajxs4yc56spylso", away_team_id="n8hjroixjb18vav5jwpn933s",
               competition="AFC_Champions_League_Elite", is_neutral=False)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def coverage(data):
    """Independent synthetic calendar. Zero-match dates must be explicit."""
    end = date.fromisoformat(data["history_through"])
    start = date(2026, 12, 8)
    days = {(start + DAY * i).isoformat(): [] for i in range((end - start).days + 1)}
    for row in data["completed"]:
        days[row["match"]["match_date"]].append(row["match"]["match_id"])
    return dict(days=days, available_at=data["latest"], history_content_sha256=HASH(data["completed"]).hex(),
                public_snapshot_sha256=HASH(data["public_snapshot"]).hex() if "public_snapshot" in data else None)


def evidence(data):
    inventory = coverage(data)
    return dict(coverage=inventory, expected_coverage_sha256=HASH(inventory))


def xi(side):
    return [[f"{side}{i:023d}", "Goalkeeper" if i == 0 else "Defender"] for i in range(11)]


def completed(mid):
    m = dict(FIXTURE, match_id=mid, match_date="2026-12-09", home_goals_90=2, away_goals_90=1,
             h_starters=xi("h"), a_starters=xi("a"), h_subs=[], a_subs=[],
             stints=[dict(t0=0., t1=93., dur=93., n_h=11, n_a=11,
                          h_players=[p[0] for p in xi("h")], a_players=[p[0] for p in xi("a")])])
    return dict(match=m, available_at="2026-12-09T22:00:00Z", stint_xg_clean=[[1.24, 0.6]])


def inputs(h="J2"):
    data = dict(match_id="990001", horizon=h, kickoff="2027-01-03T14:00:00Z",
                latest="2026-12-31T12:00:00Z" if h == "J2" else "2027-01-02T12:00:00Z", fixture_asof="2026-12-09T12:00:00Z",
                fixture=FIXTURE.copy(), completed=[completed("game-z"), completed("game-a")],
                history_through="2026-12-31" if h == "J2" else "2027-01-02")
    if h == "T60":
        data.update(h_starters=xi("h"), a_starters=xi("a"), xi_published="2026-12-10T11:00:00Z")
    return data


def refreshed():
    rec = dict(valuations=[["2026-12-20", 500000]], injuries=[["2026-12-21", None, "ankle"]],
               transfers=[["2026-12-22", None, None, ["old"], ["new"]]])
    bundle = dict(injury_feed_through="2026-12-31", tm_payload_by_id={"42": rec},
                  links_by_cutoff={"2026-12-30": {xi("h")[0][0]: 42}},
                  club_tokens_by_tid={FIXTURE["home_team_id"]: ["new"], FIXTURE["away_team_id"]: ["old"]})
    return dict(available_at="2027-01-01T10:00:00Z", bundle=bundle)


def fake_files(base):
    """Small files only. The CLI boundary is mocked for offline and PG cases."""
    root = base / "release"
    root.mkdir()
    names = ["hist.pkl", "filters.pkl", "archive.pkl", "predictor.pkl", "replay.pkl", "tm.pkl",
             "score_grids.npz", "requirements.txt", "provenance.json", "offline_restart.json",
             "shadow_schema.json", "receipt.schema.json", "programs/p02_vega_matchnet/v5_1/shadow.py"]
    names.extend(f"native/{e}_{i}_{side}.txt" for e in ("t", "club", "xi")
                 for i in range(3) for side in ("home", "away", "result"))
    files = {}
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((name + base.name).encode())
        files[name] = sha(path.read_bytes())
    runtime = dict(numpy="2.5.5", scipy="1.18.1", lightgbm="4.7.0")
    release = dict(files=files, through="2026-12-07", fit_through="2025-12-28", version="5.1",
                   shadow="2027-H1", odds=False, runtime=runtime, python="3.12.10")
    (root / "release.json").write_bytes(WIRE(release))
    digest = HASH(release).hex()
    replay = dict(through=release["through"], n=32732, max_abs=dict.fromkeys(KEYS, 0.0))
    report = dict(sha256=digest, native_models=27, replay=replay, grids_per_horizon=32732,
                  runtime=runtime, through=release["through"], bundle=mn.MATCHNET_V51_BUNDLE_URI[8:],
                  files={"bundle/" + k: v for k, v in (files | {"release.json": digest}).items()})
    stage = base / "v5_1_stage6b.json"
    stage.write_bytes(WIRE(report))
    return root, stage, digest


class CliFixture:
    """Emulate only the subprocess protocol. Do not provide a production bypass."""

    def make_adapter(self):
        self.release, self.stage, self.digest = fake_files(self.directory)
        self.enterContext(patch("vega.ml_matchnet_bundle.MATCHNET_V51_MANIFEST_SHA256", self.digest))
        self.enterContext(patch("vega.ml_matchnet_bundle.MATCHNET_V51_STAGE_SHA256", sha(self.stage.read_bytes())))
        self.calls = []
        self.version = [3, 12]
        self.error = 0.
        self.late = False
        self.enterContext(patch("vega.ml_matchnet_bundle.subprocess.run", side_effect=self.cli))
        self.verified = self.verify()
        return mn.MatchNetSubprocessAdapter(self.verified)

    def verify(self):
        return mn.verify_matchnet_bundle(self.release, stage_report_path=self.stage,
                                         python_executable="/isolated/bin/python")

    def cli(self, cmd, *, cwd, **options):
        self.assertEqual(cwd, self.release)
        self.assertEqual(cmd[:2], ["/isolated/bin/python", "-B"])
        self.assertNotIn("PYTHONPATH", options["env"])
        if "-c" in cmd:
            value = self.version if "version_info" in cmd[cmd.index("-c")+1] else "7a"*32
        else:
            self.assertEqual(cmd[2:4], ["-m", "programs.p02_vega_matchnet.v5_1.shadow"])
            op = cmd[4]
            self.calls.append(op)
            self.assertEqual(cmd[5:9], ["--root", ".", "--digest", self.digest])
            if op == "verify":
                value = json.loads(self.stage.read_bytes())["replay"]
            else:
                ledger = Path(cmd[cmd.index("--ledger")+1])
                data = json.loads(Path(cmd[cmd.index("--input")+1]).read_bytes())
                if op == "issue":
                    key = HASH([data["match_id"], data["horizon"]]).hex()
                    obj = ml_archive.LocalReceiptArchive(ledger, key_id="test", secret=b"x"*32)
                    digest, _ = ml_archive.archive_input(obj, data)
                    grid = [[0.] * 17 for _ in range(17)]
                    grid[1][0] = 1.
                    # A certain 1-0 result. At -1 the entire stake pushes,
                    # so the frozen runner clips zero to the lower bound.
                    fixed = {str(line): 1e-6 if line <= -1 else 1.-1e-6
                             for line in (-1.5, -1., -.75, -.5, -.25, 0., .25, .5, .75, 1., 1.5)}
                    markets = dict(result=[1., 0., 0.], btts=0., over=0., fixed=fixed)
                    stamp = datetime.now(UTC)
                    if self.late:
                        stamp = datetime.fromisoformat(data["kickoff"]) - ml_ledger.HORIZON_OFFSETS[data["horizon"]]
                        stamp += timedelta(seconds=1)
                    value = {k: data.get(k) for k in ("match_id", "kickoff", "latest", "horizon", "xi_published")}
                    value.update(status="issued", issued=stamp.isoformat(), release=self.digest,
                                 archive=digest.hex(), grid=grid, markets=markets, incumbent=None)
                    path = ledger / "records" / (key + ".json")
                    path.parent.mkdir(exist_ok=True)
                    with path.open("xb") as file:
                        file.write(WIRE(dict(record=value, sha256=HASH(value).hex())) + b"\n")
                elif op == "replay":
                    value = dict(max_abs=self.error, match_id=data["record"]["match_id"])
                else:
                    self.fail(f"unexpected command {op}")
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(value), stderr="")


class RehearsalClock(datetime):
    """Simulated H1 issuance clock. Keep all calendar days observable in the test."""

    @classmethod
    def now(cls, tz=None):
        return cls(2027, 1, 1, 12, 0, 0, tzinfo=UTC).astimezone(tz)


def rehearsal_cli(bundle, op, ledger, source, timeout):
    # The frozen runner samples its own wall clock. Supply only the controlled
    # issue instant in the child. Replay and settlement still run unmodified.
    stamp = json.loads(source.read_bytes())["latest"]
    program = f"""
from programs.p02_vega_matchnet.v5_1 import shadow
class Clock(shadow.datetime):
    @classmethod
    def now(cls, tz):
        return cls.fromisoformat({stamp!r}).astimezone(tz)
shadow.datetime = Clock
shadow.main()
"""
    return bundle.run(["-c", program, op, "--root", ".", "--digest", bundle.manifest_sha256_hex,
                       "--ledger", str(ledger), "--input", str(source)], timeout)


class Offline(CliFixture, unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(mn, "datetime", RehearsalClock))
        self.enterContext(patch(__name__ + ".datetime", RehearsalClock))
        self.ledger = self.directory / "ledger"
        self.adapter = self.make_adapter()

    def test_release_and_independent_report_bound_before_execution(self):
        self.assertEqual(self.calls, ["verify"])
        manifest = mn.build_matchnet_v51_release_manifest(self.verified, release_id=uuid4())
        norm = ml_registry.validate_release_manifest(manifest, expected_manifest_sha256=manifest.manifest_sha256)
        self.assertEqual(norm["artifact_sha256"].hex(), self.digest)
        self.assertEqual(set(norm["observed"]["artifacts"]), set(self.verified.file_hashes) | {self.stage.name})
        self.assertEqual(norm["trained_through"].date(), date(2025, 12, 28))
        for name in ["hist.pkl", "native/xi_1_away.txt", "programs/p02_vega_matchnet/v5_1/shadow.py",
                     "release.json", "offline_restart.json", "score_grids.npz"]:
            path = self.release / name
            original = path.read_bytes()
            path.write_bytes(b"modified")
            with self.subTest(name=name), self.assertRaises(mn.MatchNetBundleError):
                self.verify()
            path.write_bytes(original)
        (self.release / "sitecustomize.py").write_text("raise AssertionError()")
        with self.assertRaises(mn.MatchNetBundleError):
            self.adapter.issue(inputs(), ledger=self.ledger, **evidence(inputs()))
        self.assertEqual(self.calls, ["verify"])

    def test_wrong_report_digest_count_zero_keys_and_runtime_rejected(self):
        self.version = [3, 14]
        with self.assertRaises(mn.MatchNetBundleError):
            self.verify()
        self.version = [3, 12]
        report = json.loads(self.stage.read_bytes())
        altered = dict(report["replay"]["max_abs"], archive_J2=1e-16)
        for bad in (dict(report, sha256="0"*64), dict(report, native_models=26),
                    dict(report, replay=dict(report["replay"], max_abs=altered)),
                    dict(report, replay=dict(report["replay"], max_abs={"restart_J2": 0.0}))):
            self.stage.write_bytes(WIRE(bad))
            with self.assertRaises(mn.MatchNetBundleError):
                self.verify()
            with patch("vega.ml_matchnet_bundle.MATCHNET_V51_STAGE_SHA256", HASH(bad).hex()):
                with self.assertRaises(mn.MatchNetBundleError):
                    self.verify()
        self.assertEqual(self.calls, ["verify"])

    def test_receipt_replay_refuses_even_one_ulp_and_archive_changes(self):
        data = inputs()
        result = self.adapter.issue(data, ledger=self.ledger, **evidence(data))
        args = dict(ledger=self.ledger, match_id=data["match_id"], horizon="J2",
                    expected_receipt_sha256=result.receipt_sha256, expected_input_sha256=result.input_sha256)
        self.assertEqual(result.injury_feed_through, "2026-09-15")
        self.assertEqual(self.adapter.replay(**args)["max_abs_diff"], 0.)
        self.error = 1e-16
        with self.assertRaises(ml_ledger.ReplayMismatchError):
            self.adapter.replay(**args)
        self.error = 0.
        with self.assertRaises(ml_archive.ArchiveIntegrityError):
            self.adapter.replay(**dict(args, expected_receipt_sha256="1"*64))
        path = self.ledger / "inputs" / (result.input_sha256 + ".json")
        path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaises(ml_archive.ArchiveIntegrityError):
            self.adapter.replay(**args)
        self.assertEqual(self.calls, ["verify", "issue", "replay", "replay"])

    def test_unpinned_receipt_requires_complete_grid_derived_markets(self):
        data = inputs()
        issued = self.adapter.issue(data, ledger=self.ledger, **evidence(data))
        path = mn._record_path(self.ledger, data["match_id"], "J2")
        # Half-stake settlement matters for the four quarter-goal lines.
        grid = [[0.] * 17 for _ in range(17)]
        grid[1][0], grid[0][0], grid[0][1] = .5, .3, .2
        fixed = {"-1.5": 1e-6, "-1.0": 1e-6, "-0.75": 1/3, "-0.5": .5, "-0.25": .5/.85,
                 "0.0": .5/.7, "0.25": .65/.85, "0.5": .8, "0.75": .8/.9, "1.0": 1.-1e-6, "1.5": 1.-1e-6}
        markets = dict(result=[.5, .3, .2], btts=0., over=0., fixed=fixed)

        def verify(value):
            record = dict(issued.record, grid=grid, markets=value)
            path.write_bytes(WIRE(dict(record=record, sha256=HASH(record).hex())) + b"\n")
            return mn._read_receipt(self.ledger, data["match_id"], "J2", issued.input_sha256, self.digest)

        self.assertEqual(verify(markets).record["markets"], markets)
        for bad in ({}, dict(markets, fixed={}), dict(markets, fixed={"0.0": .5/.7}),
                    dict(markets, fixed=fixed | {"0": .5/.7}), dict(markets, fixed=fixed | {"0.25": .65}),
                    dict(markets, fixed=fixed | {"0.75": True}), dict(markets, result=[]),
                    dict(markets, btts=1e-11), dict(markets, over=.1)):
            with self.subTest(markets=bad), self.assertRaises(ml_archive.ArchiveIntegrityError):
                verify(bad)

    def test_runner_cannot_finish_a_second_late_or_borrow_another_deadline(self):
        self.late = True
        data = inputs("T60")
        with self.assertRaises(mn.MatchNetFiltrationError):
            self.adapter.issue(data, ledger=self.ledger, **evidence(data))
        for horizon, offset in (("T60", 42), ("J2", 60)):
            data = inputs(horizon)
            when = datetime.fromisoformat(data["kickoff"]) - timedelta(minutes=offset)
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(data, issued_at=when, **evidence(data))


class Filtration(unittest.TestCase):
    def test_elementwise_dated_opta_binding_including_bench(self):
        publication = datetime(2026, 12, 10, 11, tzinfo=UTC)
        later = publication + timedelta(microseconds=1)
        raw = {str(i): f"p{i:023d}" for i in range(1, 13)}
        sheet = dict(starter_ids=tuple(range(1, 12)), bench_ids=(12,), source_player_ids=raw,
                     provider_published_at=publication)
        mapping = {int(k): (v, publication) for k, v in raw.items()}
        validate = ml_matchnet_inputs.validate_opta_squad
        validate(sheet, mapping, publication)
        for case, keys, evidence, cutoff in (
            ("swap", raw | {"1": raw["2"], "2": raw["1"]}, mapping, publication),
            ("unknown", raw | {"3": "z"*24}, mapping, publication),
            ("bench", raw | {"12": "z"*24}, mapping, publication),
            ("missing", raw, {k: v for k, v in mapping.items() if k != 4}, publication),
            ("late publication link", raw, mapping | {2: (raw["2"], later)}, later),
            ("late cutoff link", raw, mapping, publication - timedelta(microseconds=1)),
        ):
            with self.subTest(case=case), self.assertRaises(mn.MatchNetFiltrationError):
                validate(dict(sheet, source_player_ids=keys), evidence, cutoff)

    def test_stint_duration_and_timeline_have_one_match_wide_error_budget(self):
        for n, elapsed, declared in ((16000, 90., 60.), (6, 89.75, 89.74), (6, 90., 90.01)):
            data = inputs()
            row = data["completed"][0]
            st = row["match"]["stints"][0]
            row["match"]["stints"] = [
                dict(st, t0=i*elapsed/n, t1=(i+1)*elapsed/n, dur=declared/n) for i in range(n)]
            row["stint_xg_clean"] = [[0., 0.]] * n
            with self.subTest(n=n, elapsed=elapsed, declared=declared), self.assertRaisesRegex(
                    mn.MatchNetFiltrationError, "stint"):
                mn.validate_matchnet_issue_input(data, **evidence(data))

    def test_cancelling_stint_errors_cannot_hide_cumulative_drift(self):
        data = inputs()
        row = data["completed"][0]
        stints = [dict(row["match"]["stints"][0], t0=i*15., t1=(i+1)*15., dur=15.) for i in range(6)]
        row["match"]["stints"] = stints
        row["stint_xg_clean"] = [[0., 0.]] * len(stints)
        stints[-1]["dur"] -= .001
        mn.validate_matchnet_issue_input(data, **evidence(data))
        for i, st in enumerate(stints):
            st.update(dur=15. + (.0015 if i % 2 else -.0015))
        with self.assertRaisesRegex(mn.MatchNetFiltrationError, "stint"):
            mn.validate_matchnet_issue_input(data, **evidence(data))
        for st in stints:
            st.update(dur=15.)
        stints[1].update(t0=15.0015, dur=14.9985)
        stints[2].update(t0=29.9985, dur=15.0015)
        with self.assertRaisesRegex(mn.MatchNetFiltrationError, "stint"):
            mn.validate_matchnet_issue_input(data, **evidence(data))

    def test_pure_opta_rounding_and_short_fragments(self):
        data = inputs()
        row = data["completed"][0]
        # The builder rounds endpoints and differences independently to
        # three decimals. Four discrepancies of 0.001 minutes cancel exactly.
        times = [0, 601, 1202, 1801, 2400, 3001, 3602, 4201, 5400]
        stints = [dict(row["match"]["stints"][0], t0=round(a/60, 3), t1=round(b/60, 3),
                       dur=round((b-a)/60, 3)) for a, b in zip(times, times[1:])]
        row["match"]["stints"] = stints
        row["stint_xg_clean"] = [[0., 0.]] * len(stints)
        mn.validate_matchnet_issue_input(data, **evidence(data))
        stints[0].update(t1=.01, dur=.01)
        stints[1].update(t0=.01, dur=stints[1]["t1"] - .01)
        with self.assertRaisesRegex(mn.MatchNetFiltrationError, "stint"):
            mn.validate_matchnet_issue_input(data, **evidence(data))

    def test_empty_days_must_have_started_even_with_a_matching_pin(self):
        for horizon in ("J2", "T60"):
            data = inputs(horizon)
            inventory = coverage(data)
            inventory["available_at"] = "2026-12-10T12:00:00Z"
            with self.assertRaisesRegex(mn.MatchNetFiltrationError, "calendar"):
                mn.validate_matchnet_issue_input(data, coverage=inventory, expected_coverage_sha256=HASH(inventory))

    def test_calendar_pins_stints_and_numerical_clean_xg(self):
        for horizon in ("J2", "T60"):
            data = inputs(horizon)
            proof = evidence(data)
            mn.validate_matchnet_issue_input(data, **proof)
            changed = deepcopy(data)
            changed["completed"][0]["stint_xg_clean"][0][0] += 0.5
            with self.assertRaisesRegex(mn.MatchNetFiltrationError, "history content"):
                mn.validate_matchnet_issue_input(changed, **proof)
            with self.assertRaisesRegex(mn.MatchNetFiltrationError, "calendar digest"):
                mn.validate_matchnet_issue_input(changed, coverage=coverage(changed),
                                                 expected_coverage_sha256=proof["expected_coverage_sha256"])
            changed = deepcopy(data)
            changed["completed"][0]["match"]["stints"][0]["h_shots"] = 4
            with self.assertRaisesRegex(mn.MatchNetFiltrationError, "history content"):
                mn.validate_matchnet_issue_input(changed, **proof)
            unsigned = coverage(data)
            del unsigned["history_content_sha256"]
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(data, coverage=unsigned, expected_coverage_sha256=HASH(unsigned))

    def test_closed_objects_at_every_depth(self):
        data = inputs()
        data.update(public_snapshot=refreshed(), latest="2027-01-01T12:00:00Z")
        mn.validate_matchnet_issue_input(data, **evidence(data))
        for path in ((), ("fixture",), ("completed", 0), ("completed", 0, "match"),
                     ("completed", 0, "match", "stints", 0), ("public_snapshot",),
                     ("public_snapshot", "bundle"), ("public_snapshot", "bundle", "tm_payload_by_id", "42"),
                     ("public_snapshot", "bundle", "links_by_cutoff", "2026-12-30"),
                     ("public_snapshot", "bundle", "club_tokens_by_tid")):
            for alias in ("market_average_home", "closing_price", "pannadata", "b365", "pinnacle", "other"):
                bad = deepcopy(data)
                where = bad
                for field in path:
                    where = where[field]
                where[alias] = 42
                with self.subTest(path=path, alias=alias), self.assertRaises(mn.MatchNetFiltrationError):
                    mn.validate_matchnet_issue_input(bad, **evidence(bad))

    def test_no_invented_coverage_filtering_or_reordering(self):
        data = inputs()
        proof = evidence(data)
        mn.validate_matchnet_issue_input(data, **proof)
        for rows in ([], data["completed"][1:], data["completed"][::-1], data["completed"] * 2):
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(dict(data, completed=rows), **proof)
        del proof["coverage"]["days"]["2026-12-10"]
        for digest in (proof["expected_coverage_sha256"], HASH(proof["coverage"])):
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(data, **dict(proof, expected_coverage_sha256=digest))

    def test_chronology_public_snapshot_and_stints(self):
        data = inputs()
        for change in (dict(lineup_uncertainty=.4), dict(h_starters=[]), dict(issued=data["latest"]),
                       dict(fixture=dict(FIXTURE, is_international=False)), dict(history_through="2026-12-30"),
                       dict(fixture_asof="2027-01-01T00:00:00Z"), dict(public_snapshot=refreshed()),
                       dict(public_snapshot={"available_at": data["latest"], "latest_valuation_date": "2026-12-01"}),
                       dict(kickoff="2027-07-01T14:00:00Z", history_through="2027-06-28")):
            bad = dict(data, **change)
            with self.subTest(fields=list(change)), self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(bad, **evidence(bad))
        for mutate in (
            lambda r: r.update(available_at="2027-01-01T15:00:00Z"),
            lambda r: r.update(stint_xg_clean=[]),
            lambda r: r.update(stint_xg_clean=[[0, -0.5]]),
            lambda r: r["match"].pop("home_goals_90"),
            lambda r: r["match"].update(match_id="990001"),
            lambda r: r["match"]["stints"][0].update(dur=0),
            lambda r: (r["match"]["stints"][0].pop("t0"), r["match"]["stints"][0].pop("t1")),
            lambda r: r["match"]["stints"][0].update(h_players=["foo"]*11),
            lambda r: r["match"]["stints"][0].update(n_h=10),
            lambda r: r["match"]["stints"][0].update(a_players=[p[0] for p in xi("h")]),
            lambda r: r["match"]["h_starters"][0].append({"b365": 1}),
        ):
            bad = inputs()
            mutate(bad["completed"][0])
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(bad, **evidence(bad))
        for change in (dict(valuations=[["2026-12-28", 10]]), dict(injuries=[["2027-01-01", None, "x"]]),
                       dict(transfers=[["2026-12-23", 2, 1, [], [{"pinnacle": True}]]])):
            bad = dict(data, latest="2027-01-01T12:00:00Z", public_snapshot=refreshed())
            bad["public_snapshot"]["bundle"]["tm_payload_by_id"]["42"].update(change)
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(bad, **evidence(bad))

    def test_t60_rejects_bad_positions_repeated_ids_and_late_publication(self):
        data = inputs("T60")
        mn.validate_matchnet_issue_input(data, **evidence(data))
        for change in (dict(xi_published="2027-01-02T12:00:01Z"), dict(h_starters=xi("a")),
                       dict(h_starters=xi("h")[:-1]), dict(h_starters=xi("h")[:1]*11),
                       dict(h_starters=xi("h")[:-1]+[["H", "UNK"]]),
                       dict(a_starters=xi("a")[:-1]+[["A", {"pannadata": 2}]])):
            with self.assertRaises(mn.MatchNetFiltrationError):
                mn.validate_matchnet_issue_input(dict(data, **change), **evidence(data))


@required(DSN and psycopg, "requires disposable local agg DB and psycopg")
class Postgres(CliFixture, ReleaseFixture):
    @classmethod
    def setUpClass(cls):
        from template_base import fresh
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.addClassCleanup(cls.db.execute, "DROP SCHEMA IF EXISTS ml_shadow,api,ops,agg,core CASCADE")
        cls.secret = os.urandom(32)
        cls.db.execute("INSERT INTO ml_shadow.receipt_keys(key_id,secret) VALUES ('adapter',%s)", (cls.secret,))
        cls.db.execute("INSERT INTO core.players(id,name) SELECT p,'player'||p FROM generate_series(10100,10210) p")
        cls.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at)
            SELECT 'player','opta',side||lpad(i::text,23,'0'),base+i,now()-interval '30 days'
            FROM (VALUES ('h',10100),('a',10200)) sides(side,base) CROSS JOIN generate_series(0,10) i""")

    @contextmanager
    def role(self, group):
        with self.db.transaction():
            self.db.execute(f"SET LOCAL ROLE vega_ml_{group}")
            yield self.db

    def connection(self, role):
        conn = self.enterContext(psycopg.connect(DSN, autocommit=True))
        conn.execute(f"SET ROLE vega_ml_{role}")
        return conn

    def now(self):
        return self.db.execute("SELECT clock_timestamp()").fetchone()[0].astimezone(UTC)

    def setUp(self):
        super().setUp()
        self.assertEqual(self.db.info.server_version // 10000, 18)
        self.directory = self.directory.resolve()
        self.archive = ml_archive.LocalReceiptArchive(self.directory / "objects", key_id="adapter", secret=self.secret)
        self.ledger = self.directory / "native"
        self.writer = self.connection("writer")
        self.verifier = self.connection("receipt_verifier")
        self.adapter = self.make_adapter()
        self.exp = uuid4()
        self.release_id = uuid4()
        # The fast CLI fixture follows the live PostgreSQL test clock, including outside H1.
        self.enterContext(patch("vega.ml_matchnet_inputs.SHADOW_START", self.now().date() - 3*DAY))
        self.enterContext(patch("vega.ml_matchnet_inputs.SHADOW_END", self.now().date() + 4*DAY))
        manifest = mn.build_matchnet_v51_release_manifest(self.verified, release_id=self.release_id)
        self.enterContext(patch("vega.ml_matchnet_bundle.MATCHNET_V51_REGISTRY_SHA256", manifest.manifest_sha256.hex()))
        gates = [_gate(g, scope="prospective_shadow", evaluated_at=self.now()) for g in _GATES]
        opts = dict(release_id=self.release_id, gate_results=gates)
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            mn.admit_matchnet_v51_release(self.writer, self.verified, **opts)
        with self.role("release_admin"):
            with self.assertRaises(ml_registry.ReleasePermissionError):
                mn.admit_matchnet_v51_release(self.db, self.verified, **dict(opts, gate_results=gates[:-1]))
            mn.admit_matchnet_v51_release(self.db, self.verified, **opts)
            query = "SELECT xmin, manifest_payload FROM ml_shadow.model_releases WHERE release_id=%s"
            row = self.db.execute(query, (self.release_id,)).fetchone()
            self.assertEqual(row[1], WIRE(manifest.manifest_payload))
            mn.admit_matchnet_v51_release(self.db, self.verified, **opts)
            self.assertEqual(row, self.db.execute(query, (self.release_id,)).fetchone())
            incumbent = replace(self.manifest, scientific_status="prospective_active", permitted_uses=("prospective_shadow",))
            self.admit(incumbent, gate_results=gates)
            ml_ledger.register_experiment(
                self.db, experiment_id=self.exp, eligible_universe_sha256=HASH(["men"]),
                protocol_sha256=HASH(["h1"]), eligibility_rule_sha256=HASH(["rule"]),
                challenger_release_id=self.release_id, incumbent_release_id=incumbent.release_id,
                first_eligible_kickoff=self.now(), last_eligible_kickoff_exclusive=self.now()+4*DAY,
                issuance_tolerance=timedelta(minutes=3))

    def schedule(self, mid, ko, horizon):
        with self.role("observation_collector"):
            sched = ml_observations.record_schedule_revision(
                self.db, season_id=2026, match_id=mid, competition_season_id=None, source="opta",
                status="not_started", match_date=ko.date(), scheduled_kickoff_at=ko,
                home_team_id=101, away_team_id=102, observed_at=self.now())
        opp = ml_ledger.register_opportunity(
            self.writer, experiment_id=self.exp, season_id=2026, match_id=mid, competition_id=1,
            universe="men", schedule_revision=1, scheduled_kickoff_at=ko, kickoff_precision="exact",
            horizon=horizon, eligibility_rule_sha256=HASH(["rule"]), schedule_snapshot_sha256=sched["schedule_hash"])
        return opp["opportunity_id"]

    def observe(self, mid, received, source="opta", status="confirmed", home_keys=None):
        with self.role("observation_collector"):
            for team, side in ((101, "home"), (102, "away")):
                players = list(range(team*100, team*100+11))
                ml_observations.record_lineup_observation(
                    self.db, season_id=2026, match_id=mid, team_id=team, source=source, side=side,
                    confirmation_status=status, starter_ids=players, bench_ids=[],
                    provider_published_at=received-timedelta(seconds=2), collector_received_at=received,
                    source_player_ids={p: xi(side[0])[i][0] for i, p in enumerate(players)}
                                      | (home_keys if home_keys and side == "home" else {}),
                    positions={p: dict(team_id=team, side=side, position_id=11 if i == 0 else 34, is_goalkeeper=i == 0)
                               for i, p in enumerate(players)})

    def args(self, opp, ko, horizon, latest=None):
        cutoff = latest or self.now()
        end = ko.date() - DAY * (3 if horizon == "J2" else 1)
        return dict(adapter=self.adapter, verifier_conn=self.verifier, archive=self.archive, ledger=self.ledger,
                    opportunity_id=opp, release_id=self.release_id, input_snapshot_id=uuid4(),
                    fixture=FIXTURE, completed=[], identity_map_sha256=HASH(["map"]),
                    latest_observation_at=cutoff, latest_available_at=cutoff,
                    **evidence(dict(history_through=end.isoformat(), latest=cutoff.isoformat(), completed=[])))

    def test_j2_original_stamp_mirror_recovery_t60_miss_late_xi_and_plan(self):
        mid = 990101
        ko = self.now() + timedelta(hours=48, minutes=1)
        j2 = self.schedule(mid, ko, "J2")
        t60 = self.schedule(mid, ko, "T60")
        args = self.args(j2, ko, "J2")
        with patch.object(ml_ledger, "reconcile_archived_receipt_to_ledger", side_effect=ConnectionError):
            with self.assertRaises(ConnectionError):
                mn.issue_matchnet_v51_challenger(self.writer, **args)
        native = next((self.ledger / "records").glob("*.json")).read_bytes()
        stamp = datetime.fromisoformat(json.loads(native)["record"]["issued"])
        result = mn.issue_matchnet_v51_challenger(self.writer, **args)
        self.assertEqual((result["status"], result["issued_at"]), ("issued", stamp))
        self.assertEqual(mn.issue_matchnet_v51_challenger(self.writer, **args)["status"], "duplicate_noop")
        with self.assertRaises(ml_ledger.DuplicateConflictError):
            mn.issue_matchnet_v51_challenger(self.writer, **dict(args, identity_map_sha256=HASH(["other"])))
        self.assertEqual(self.calls.count("issue"), 1)
        issue = result["issue_id"]
        row = self.db.execute("""SELECT i.issued_at,m.mirrored_at,i.xmin,i.grid_payload,i.input_manifest_sha256
                                 FROM ml_shadow.forecast_issues i JOIN ml_shadow.forecast_receipt_mirrors m
                                 USING(issue_id) WHERE issue_id=%s""", (issue,)).fetchone()
        self.assertEqual(row[0], stamp)
        self.assertGreaterEqual(row[1], stamp)
        self.assertEqual(len(row[3]), 2312)
        self.assertEqual(row[4].hex(), json.loads(native)["record"]["archive"])
        # Advance only the test scheduler to the other horizon. DB admission and
        # publication above used their real clocks and unmodified SQL constraints.
        deadline = ko - timedelta(hours=1)
        missing = self.args(t60, ko, "T60", deadline)
        with patch.object(mn, "_database_now", return_value=deadline):
            first = mn.issue_matchnet_v51_challenger(self.writer, **missing)
        self.assertEqual((first["status"], first["reason_code"], first["operational_fallback_issue_id"]),
                         ("missed", "MISSING_CONFIRMED_XI", issue))
        self.assertEqual(first["operational_fallback_horizon"], "J2")
        late = ko - timedelta(minutes=42)
        self.observe(mid, late)
        with patch.object(mn, "_database_now", return_value=late):
            again = mn.issue_matchnet_v51_challenger(self.writer, **self.args(t60, ko, "T60", late))
        self.assertEqual(again, first)
        events = self.db.execute("""SELECT event_type,system_id,reason_code,evidence_sha256 FROM ml_shadow.forecast_opportunity_events
                                    WHERE opportunity_id=%s AND event_type='missed'""", (t60,)).fetchall()
        self.assertEqual(events, [("missed", "matchnet_v51", "MISSING_CONFIRMED_XI", result["record_sha256"])])
        self.assertEqual(self.db.execute("SELECT issue_id,xmin FROM ml_shadow.forecast_issues WHERE match_id=%s",
                                         (mid,)).fetchall(), [(issue, row[2])])
        self.assertEqual(self.calls.count("issue"), 1)
        self.assertEqual(len(list((self.ledger / "records").glob("*.json"))), 1)
        with self.role("evaluator"):
            ml_ledger.record_match_outcome(self.db, season_id=2026, match_id=mid, source="opta", status="finished",
                home_goals_90=2, away_goals_90=1, regulation_complete=True, observed_at=ko+timedelta(hours=2))
            report = ml_settlement._horizon(self.db, self.exp, "T60", ko+DAY, 1)
            cohort = report["cohorts"]["matchnet_v51"]
            self.assertEqual((cohort["missed"], cohort["operational_fallback"]["n"], cohort["paired_common"]["n"]),
                             (1, 1, 0))
            replay = mn.replay_and_verify_matchnet_issue(
                self.db, archive=self.archive, issue_id=issue, adapter=mn.MatchNetSubprocessAdapter(self.verified))
            self.assertEqual((replay["verified"], replay["grid_size"], replay["max_abs_diff"]), (True, 17, 0.))
            self.assertEqual(replay["native_receipt_sha256"], json.loads(native)["sha256"])
        params = dict(oid=t60, system="matchnet_v51", exclude=list(ml_ledger.SCHEDULE_EXCLUSIONS))
        plan = self.writer.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + ml_ledger.FALLBACK_SQL,
                                   params).fetchone()[0][0]
        self.assertEqual(plan["Plan"]["Temp Written Blocks"], 0)
        self.assertEqual(plan["Plan"]["Actual Rows"], 1)
        self.assertLessEqual(plan["Plan"]["Actual Loops"], 1)
        if path := os.getenv("VEGA_MATCHNET_V51_EVIDENCE"):
            (Path(path) / "fallback-plan.json").write_text(json.dumps(plan, indent=2))
            (Path(path) / "fallback-settlement.json").write_text(json.dumps(dict(
                j2_issue_id=str(issue), j2_record_sha256=result["record_sha256"].hex(),
                t60_opportunity_id=str(t60), miss_evidence_sha256=events[0][3].hex(), cohort=cohort), indent=2))
        for event in ("postponed", "cancelled", "superseded_schedule", "replaced_by", "non_exact_kickoff_excluded"):
            with self.subTest(event=event), self.writer.transaction(force_rollback=True):
                ml_ledger.record_opportunity_event(self.writer, opportunity_id=j2, event_type=event,
                    reason_code=event, evidence_sha256=HASH([event]))
                self.assertIsNone(self.writer.execute(ml_ledger.FALLBACK_SQL, params).fetchone())

    def test_excluded_j2_is_never_recorded_as_a_fallback(self):
        mid, ko = 990107, self.now() + timedelta(hours=48, minutes=1)
        j2 = self.schedule(mid, ko, "J2")
        t60 = self.schedule(mid, ko, "T60")
        issued = mn.issue_matchnet_v51_challenger(self.writer, **self.args(j2, ko, "J2"))
        ml_ledger.record_opportunity_event(self.writer, opportunity_id=j2, event_type="superseded_schedule",
            reason_code="changed", evidence_sha256=HASH(["changed"]))
        deadline = ko - timedelta(hours=1)
        with patch.object(mn, "_database_now", return_value=deadline):
            miss = mn.issue_matchnet_v51_challenger(self.writer, **self.args(t60, ko, "T60", deadline))
        self.assertIsNone(miss["operational_fallback_issue_id"])
        self.assertNotEqual(self.writer.execute("""SELECT evidence_sha256 FROM ml_shadow.forecast_opportunity_events
            WHERE opportunity_id=%s AND event_type='missed'""", (t60,)).fetchone()[0], issued["record_sha256"])

    def test_bad_opta_pairs_cannot_reach_the_native_publisher(self):
        home = xi("h")
        for i, change in enumerate(({10100: home[1][0], 10101: home[0][0]}, {10100: "z"*24}, {})):
            mid = 990120 + i
            ko = self.now() + timedelta(minutes=61)
            opp = self.schedule(mid, ko, "T60")
            # The honest player links are dated 30 days ago. An otherwise
            # valid sheet published before that date cannot use them.
            self.observe(mid, self.now() if change else self.now()-31*DAY, home_keys=change)
            args = self.args(opp, ko, "T60")
            with self.subTest(change=change):
                result = mn.issue_matchnet_v51_challenger(self.writer, **args)
                self.assertEqual(result["status"], "pending")
                self.assertFalse(self.db.execute("SELECT FROM ml_shadow.input_snapshots WHERE snapshot_id=%s",
                                                 (args["input_snapshot_id"],)).fetchall())
        self.assertEqual(self.calls, ["verify"])

    def test_existing_map_cannot_be_substituted_at_direct_preparation(self):
        mid, ko = 990124, self.now() + timedelta(minutes=61)
        opp = self.schedule(mid, ko, "T60")
        self.observe(mid, self.now())
        args = self.args(opp, ko, "T60")
        args["identity_map_sha256"] = HASH(["prior"])
        self.db.execute("""INSERT INTO ml_shadow.opta_identity_mappings
            (identity_map_sha256,canonical_id,provider_key,valid_from)
            VALUES (%s,10100,%s,now()-interval '1 day')""", (args["identity_map_sha256"], "z"*24))
        self.assertEqual(mn.issue_matchnet_v51_challenger(self.writer, **args)["status"], "pending")
        self.assertEqual(self.calls, ["verify"])

    def test_live_t60_observations_and_unresolved_misses(self):
        mid = 990102
        ko = self.now() + timedelta(minutes=61)
        opp = self.schedule(mid, ko, "T60")
        args = self.args(opp, ko, "T60")
        self.assertEqual(mn.issue_matchnet_v51_challenger(self.writer, **args)["status"], "pending")
        self.observe(mid, self.now(), source="pitchapi")
        self.assertEqual(mn.issue_matchnet_v51_challenger(self.writer, **self.args(opp, ko, "T60"))["status"], "pending")
        self.observe(mid, self.now())
        result = mn.issue_matchnet_v51_challenger(self.writer, **self.args(opp, ko, "T60"))
        self.assertEqual(result["status"], "issued")
        data = json.loads(next((self.ledger / "inputs").glob("*.json")).read_bytes())
        self.assertEqual((data["h_starters"], data["a_starters"]), (xi("h"), xi("a")))
        self.assertLessEqual(data["xi_published"], data["latest"])
        self.assertLessEqual(datetime.fromisoformat(data["latest"]), result["issued_at"])
        self.assertLessEqual(result["issued_at"], ko - timedelta(hours=1))
        with self.role("evaluator"):
            replay = mn.replay_and_verify_matchnet_issue(self.db, archive=self.archive,
                                                       issue_id=result["issue_id"], adapter=self.adapter)
        self.assertEqual(replay["max_abs_diff"], 0.)
        # No J2, withdrawn XI. Exercise the real DB deadline without a clock double.
        expired = self.now() + timedelta(minutes=57)
        for h in ("J2", "T60"):
            missing = self.schedule(mid+1, expired, h)
            if h == "T60":
                self.observe(mid+1, self.now()-timedelta(minutes=4))
                self.observe(mid+1, self.now()-timedelta(minutes=3), status="withdrawn")
            miss = mn.issue_matchnet_v51_challenger(self.writer, **self.args(missing, expired, h))
            self.assertEqual(miss["status"], "missed")
            self.assertIsNone(miss["operational_fallback_issue_id"])
        self.assertEqual(self.calls.count("issue"), 1)

    def test_premature_and_supplemental_calls_cannot_publish(self):
        ko = self.now() + timedelta(hours=4)
        oid = self.schedule(990105, ko, "T60")
        self.observe(990105, self.now())
        with self.assertRaises(ml_ledger.LedgerValidationError):
            mn.issue_matchnet_v51_challenger(self.writer, **self.args(oid, ko, "T60"))
        supp = ml_ledger.register_supplemental_confirmed_xi_opportunity(
            self.writer, primary_t60_opportunity_id=oid, confirmed_xi_received_at=ko-timedelta(minutes=42),
            evidence_sha256=HASH(["late"]))
        with self.assertRaises(ml_ledger.LedgerValidationError):
            mn.issue_matchnet_v51_challenger(self.writer, **self.args(supp["opportunity_id"], ko, "T60"))
        self.assertEqual(self.calls, ["verify"])


@unittest.skipUnless(BUNDLE_ROOT, "requires the frozen Modal release")
class ModalRestart(unittest.TestCase):
    def test_real_cli_verify_issue_cold_replay_and_settle(self):
        root = Path(BUNDLE_ROOT).resolve()
        verified = mn.verify_matchnet_bundle(root, runner_argv=UV_RUNNER)
        self.assertEqual(verified.manifest_sha256_hex, PIN)
        self.assertEqual(verified.stage_sha256_hex, STAGE)
        self.assertEqual(len(verified.file_hashes), 66)
        self.assertEqual(verified.native_models, 27)
        self.assertEqual(verified.replay_max_abs, dict.fromkeys(KEYS, 0.))
        manifest = mn.build_matchnet_v51_release_manifest(verified, release_id=uuid4())
        ml_registry.validate_release_manifest(manifest, expected_manifest_sha256=
                                              "9eae5ded2c5b0577b87a8c4886e097314a298441fdd1cfd247f51d80ffefc354")
        adapter = mn.MatchNetSubprocessAdapter(verified, runner_argv=UV_RUNNER)
        metrics = dict(clock="synthetic", release_sha256=PIN, stage_sha256=STAGE, cli_verify=verified.runtime_replay,
                       registry_sha256=manifest.manifest_sha256.hex(), receipts={})
        probes = json.loads((root / "offline_restart.json").read_bytes())
        with tempfile.TemporaryDirectory() as td:
            ledger = Path(td)
            receipts = {}
            day = date(2027, 1, 3)
            kickoff = day.isoformat() + "T18:00:00Z"
            for probe in probes:
                data = probe["input"]
                h = data["horizon"]
                # Controlled empty post-freeze calendar, not real prospective evidence.
                data.update(match_id="fixture-511", kickoff=kickoff, latest=inputs(h)["latest"],
                            history_through=(day - DAY * (3 if h == "J2" else 1)).isoformat())
                if h == "T60":
                    data["xi_published"] = "2026-12-10T11:58:00Z"
                clock = datetime.fromisoformat(data["latest"])
                with (patch.object(mn, "datetime", wraps=datetime) as wall,
                      patch.object(type(verified), "cli", rehearsal_cli)):
                    wall.now.return_value = clock
                    result = adapter.issue(data, ledger=ledger, **evidence(data))
                receipts[h] = result
                self.assertEqual((ledger / "inputs" / (result.input_sha256 + ".json")).read_bytes(), WIRE(data))
                self.assertEqual(result.input_sha256, HASH(data).hex())
                self.assertEqual(result.receipt_sha256, HASH(result.record).hex())
                self.assertEqual(result.record["release"], PIN)
                self.assertEqual(result.record["archive"], result.input_sha256)
                self.assertEqual(result.record["horizon"], h)
                self.assertEqual(len(ml_grid.encode_score_grid(result.record["grid"], expected_size=17)[0]), 2312)
            self.assertEqual(set(receipts), {"J2", "T60"})
            self.assertEqual(len(list((ledger / "records").glob("*.json"))), 2)
            del adapter
            wall = self.enterContext(patch.object(mn, "datetime", wraps=datetime))
            wall.now.return_value = datetime.fromisoformat(kickoff)
            restarted = mn.MatchNetSubprocessAdapter(verified)
            for h, result in receipts.items():
                replay = restarted.replay(ledger=ledger, match_id="fixture-511", horizon=h,
                                          expected_input_sha256=result.input_sha256,
                                          expected_receipt_sha256=result.receipt_sha256)
                self.assertEqual(replay["max_abs_diff"], 0.0)
                self.assertEqual(replay["cells"], 289)
                self.assertEqual((replay["input_sha256"], replay["receipt_sha256"]),
                                 (result.input_sha256, result.receipt_sha256))
                key = HASH(["fixture-511", h]).hex()
                raw = (ledger / "records" / (key + ".json")).read_bytes()
                self.assertEqual(raw, WIRE(dict(record=result.record, sha256=result.receipt_sha256)) + b"\n")
                metrics["receipts"][h] = dict(replay, receipt_file_sha256=sha(raw), issued=result.record["issued"])
            schedule = [dict(match_id="fixture-511", kickoff=kickoff, goals=[1, 0], fallback_J2=False, fallback_T60=False)]
            stats = restarted.settle(ledger=ledger, schedule=schedule)
            self.assertEqual([stats[h]["issued"] for h in receipts], [1, 1])
            metrics["peak_child_rss_bytes"] = int(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss *
                                                    (1 if sys.platform == "darwin" else 1024))
            if path := os.getenv("VEGA_MATCHNET_V51_EVIDENCE"):
                import shutil
                shutil.copytree(ledger, Path(path) / "ledger")
                (Path(path) / "replay.json").write_text(json.dumps(metrics, indent=2))
            print("MatchNet native restart", json.dumps(metrics, sort_keys=True))


if __name__ == "__main__":
    unittest.main()
