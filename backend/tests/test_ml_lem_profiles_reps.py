"""PR 508 failure modes and reproducible PG18 evidence (VEGA_V2_AGG_TEST_DSN).

A missing/non-boolean outcome must never become a save. Reject a wrong event
source, unfinished match, early observation, pooling across overlapping regimes,
universes or priors, and repeated unattributed totals. A2 must fail closed on
wrong permissions, arm, date, label, regime, value, key or duplicate across batches.
Reject orphan/duplicate contributions, invalid exposure, bad vintages and either
half of an interrupted pair. M3 must never use March A, the same day, low support,
a different role, an older club fallback or an unverified profile. Real-cache
IDs are disposable stand-ins, not evidence for the production identity map.
"""

import json
import math
import resource
import sqlite3
import subprocess
import sys
import time
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_ml_lem_v51_shots as shots  # noqa: E402
from vega import ml_lem_ingest as ingest  # noqa: E402
from vega import ml_lem_profiles as lem
from vega import ml_registry as registry

STEM = "chronological_player_club_reps_v5_1"
FILES = tuple(shots._CACHE / (STEM + suffix + ".parquet") for suffix in ("", "_contributions"))
OCC = [f"occ_pc{i}" for i in range(16)]
CHOICE = [f"choice_{i}" for i in range(8)]
STATE = [f"state_prob_{i}" for i in range(16)]
EXEC = [f"q_exec_state_{i}" for i in range(16)]
STAMP = datetime(2026, 1, 16, tzinfo=timezone.utc)
CUT = datetime(2026, 12, 9, tzinfo=timezone.utc)
ERROR = ingest.LemAdmissionError


def parquet(directory, name, rows, key, **meta):
    table = pa.Table.from_pylist(rows)
    path = directory / (name + ".parquet")
    pq.write_table(table, path)
    return dict(
        artifact_name=name,
        schema_version="5.1",
        scientific_status="VALIDATED",
        sha256=registry.compute_file_sha256(path).hex(),
        columns=table.column_names,
        primary_key=key,
        n_rows=len(rows),
        **meta,
    ), path


def raw(n, cell=0):
    return dict(
        n=float(n),
        occ_counts=np.eye(16)[cell] * n,
        choice_sums=np.arange(-4, 4) * n / 8,
        exec_sums=np.eye(16)[cell] * -n / 4,
    )


def pair(directory, family="A", day="2026-03-31", remaining=50, mutate=None):
    """The focal player also has history in another role/team. Group players by ID only."""
    parts, profiles = [], []
    for pid, team, role, n, cell in (
        ("x", "c", "ATT", 20, 1),
        ("y", "c", "ATT", remaining, 0),
        ("x", "d", "MID", 30, 2),
        ("z", "d", "UNK", 80, 2),
    ):
        a = raw(n, cell)
        parts.append(
            dict(
                p=pid,
                t=team,
                r=role,
                n=float(n),
                **dict(zip(OCC, a["occ_counts"])),
                **dict(zip(CHOICE, a["choice_sums"])),
                **dict(zip(EXEC, a["exec_sums"])),
                as_of_date=day,
            )
        )
    for kind, key, role in (
        ("player", "x", "ATT"),
        ("player", "y", "ATT"),
        ("player", "z", "UNK"),
        ("club_role", "c", "ATT"),
        ("club_role", "d", "MID"),
        ("club_role", "d", "UNK"),
    ):
        subset = [p for p in parts if (p["p"] == key if kind == "player" else (p["t"], p["r"]) == (key, role))]
        n = int(sum(p["n"] for p in subset))

        def totals(names):
            return np.array([sum(p[k] for p in subset) for k in names])

        occ, ex = totals(OCC), totals(EXEC)
        profiles.append(
            dict(
                **dict(zip(OCC, occ / (n + 50))),
                **dict(zip(CHOICE, totals(CHOICE) / (n + 50))),
                **dict(zip(STATE, (occ + 0.5) / (n + 8))),
                **dict(zip(EXEC, ex / (occ + 30))),
                exec_per_100=100 * ex.sum() / (n + 50),
                n_actions_prior=n,
                posterior_se_bound=0.5 / math.sqrt(n),
                entity_id=key,
                role_group=role,
                entity_type=kind,
                as_of_date=day,
                as_of_utc=day + "T23:59:59Z",
                latest_source_event_utc=day + "T22:00:00Z",
                role_as_of=day,
                encoder_train_end=None if family == "A" else "2025-06-30",
                basis_fit_end=None if family == "A" else "2025-12-31",
                baseline_fit_end="2025-12-31",
                encoder_version="football_grid_4x4" if family == "A" else "v4_36m_2seed_H10_prev",
                family=family,
                schema_version="5.1",
                coverage_status="unknown_role" if role == "UNK" else ("low_support" if n < 50 else "observed"),
                is_strict_asof=True,
            )
        )
    if mutate:
        mutate(profiles, parts)
    stem = STEM + ("_neural" if family == "B" else "")
    return (
        parquet(
            directory,
            stem,
            profiles,
            ["as_of_date", "entity_type", "entity_id", "role_group"],
            as_of_snapshots=[day],
            family=family,
            is_strict_asof=True,
            n_club_role_rows=3,
            n_player_rows=3,
        ),
        parquet(
            directory, stem + "_contributions", parts, ["as_of_date", "p", "t", "r"], family=family, is_strict_asof=True
        ),
    )


def atomic(directory, **change):
    row = dict(
        split="dev",
        arm="opp_adj__atomic_a2_split50",
        player_id="x",
        player_name="Test",
        position_group="ATT",
        n_spadl_actions=420,
        atomic_lem_vaep_raw_per_100=0.42,
        atomic_lem_vaep_eb_per_100=0.31,
        atomic_lem_vaep_mveb_per_100=0.2,
        off_pass_eb_per_100=0.1,
        off_receive_eb_per_100=0.1,
        off_carry_dribble_eb_per_100=0.1,
        off_shot_eb_per_100=0.1,
        def_eb_per_100=-0.09,
        A2=0.31,
        rating_label="receiving contribution",
        schema_version="5.1",
        regime="research_replay",
    )
    return parquet(
        directory,
        "atomic_a2_v5_1",
        [row, row | {"split": "dev2"} | change, row | {"split": "locked_test_v3", "player_id": "unmapped"}],
        ["split", "player_id"],
        is_strict_asof=False,
    )


# Frozen 09A/B sufficient statistics, before rounding to the displayed six places.
BENCHMARKS = (
    ("Donnarumma", 196, -1.414806492626667, 22.72657897811753, -0.031635922822924274),
    ("Courtois", 160, 0.4508002484217286, 17.414734346801293, -0.003536432332080665),
    ("Safonov", 161, 0.5873205168172717, 18.734108487811778, -0.0012493472093451196),
)


class LemMathTest(unittest.TestCase):
    def test_v31_goal_minus_psxg_nonzero_mean_and_legacy_opt_in(self):
        self.assertEqual(lem.CANONICAL_GK_PRIOR_VERSION, "gk_fisher_eb_v3_1_dev")
        self.assertEqual(lem.CANONICAL_GK_PRIOR_ID, "v31_dev_919")
        self.assertEqual(lem.CANONICAL_GK_PRIOR_PRECISION, 1 / 0.023257)
        self.assertEqual(lem.CANONICAL_GK_PRIOR_MEAN, -0.015453)
        for name, _, score, info, expected in BENCHMARKS:
            result = lem.shrink_goalkeeper_fisher_eb(score_sum=score, fisher_information=info)
            self.assertLess(abs(result["theta_eb"] - expected), 1e-12, name)
        for invalid in (math.inf, -math.inf, math.nan, True):
            with self.assertRaises(ValueError):
                lem.shrink_goalkeeper_fisher_eb(score_sum=0, fisher_information=0, prior_mean=invalid)
        zero = lem.shrink_goalkeeper_fisher_eb(score_sum=0, fisher_information=0)
        self.assertAlmostEqual(zero["theta_eb"], -0.015453)
        self.assertEqual(zero["coverage_status"], "unmeasured")

    def test_realized_boolean_sign_and_single_null_bucket(self):
        shot = dict(goalkeeper_id=101, psxg=0.4, is_on_target=True, has_valid_gm102=True, is_penalty=False)
        for override in ({}, {"is_goal": None}, {"is_goal": 0}, {"is_goal": 1}, {"is_goal": "false"}):
            with self.assertRaisesRegex(ValueError, "is_goal"):
                lem.compute_goalkeeper_match_evidence([shot | override])
        save = shot | {"is_goal": False}
        ev = lem.compute_goalkeeper_match_evidence(
            [
                save,
                save | {"psxg": 0.2},
                save | {"is_penalty": True},
                save | {"is_on_target": False},
                save | {"goalkeeper_id": None},
                save | {"goalkeeper_id": 102, "is_goal": True},
            ]
        )
        self.assertEqual((ev[101]["eligible_shots"], ev[None]["unattributed_shots"]), (2, 1))
        self.assertEqual(sum(r["unattributed_shots"] for r in ev.values()), 1)
        self.assertAlmostEqual(ev[101]["score_sum"], -0.6)
        self.assertAlmostEqual(ev[102]["score_sum"], 0.6)
        self.assertAlmostEqual(ev[101]["fisher_information"], 0.4)
        # Legacy zero-centred prior.
        eb = lem.shrink_goalkeeper_fisher_eb(score_sum=-0.6, fisher_information=0.4, prior_precision=10, prior_mean=0.0)
        self.assertAlmostEqual(eb["theta_eb"], -0.6 / 10.4)
        self.assertAlmostEqual(eb["posterior_sd"], 1 / math.sqrt(10.4))
        self.assertEqual(eb["coverage_status"], "low_information")

    def test_signed_sums_and_invalid_counts_before_support(self):
        compute = lem.compute_leave_player_out_club_profile
        for n in (0, 49, 50):
            rep = compute(club_stats=raw(n + 20), player_contrib=raw(20))
            if n < 50:
                self.assertIsNone(rep)
                continue
            self.assertEqual(rep["n_actions_prior"], 50)
            self.assertEqual(rep["exec_per_100"], -12.5)
            np.testing.assert_allclose(rep["state_prob_vec"], (raw(50)["occ_counts"] + 0.5) / 58)
            np.testing.assert_allclose(rep["choice_vec"], raw(50)["choice_sums"] / 100)
        for bad in (
            raw(20, 1),
            raw(101),
            raw(20) | {"n": 21},
            raw(20.5),
            raw(20) | {"exec_sums": [math.nan] * 16},
            raw(20) | {"occ_counts": [1]},
        ):
            with self.assertRaises(ValueError):
                compute(club_stats=raw(100), player_contrib=bad)


class MlLemProfilesRepsPgTest(shots.LemPgFixture):
    def setUp(self):
        super().setUp()
        self.write_bindings(
            [("player", "x", 1), ("player", "y", 2), ("player", "z", 3), ("team", "c", 11), ("team", "d", 12)]
        )
        self.assertGreaterEqual(self.db.info.server_version, 180000)

    def snapshot(self, at=CUT):
        sid = uuid4()
        registry.register_input_snapshot(
            self.writer,
            registry.InputSnapshotSpec(
                sid, at, at, registry.compute_file_sha256(self.mapping), shots._sha("source"), "file:///test"
            ),
        )
        return sid

    def plan(self, execute, sql, args):
        plan = execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, args).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"], 0, plan)
        return plan

    def test_completed_shots_join_goalkeeper_profiles_and_frozen_prior(self):
        base = shots._sample_shot_rows()[0]
        self.write_bindings(
            [
                ("match", base["match_id"], 100, "2026-01-15", "2026-01-15T20:00:00Z", "2026-01-15T21:00:00Z"),
                ("player", "x", 1),
                ("player", "y", 2),
            ]
        )
        rows = [
            base | dict(event_id=str(i), gk_player_id=g, is_goal=(g == "y"), psxg_v5_1=0.25)
            for i, g in enumerate(("x", "y", None))
        ]
        manifest = shots._write_shot_parquet(self.shots, rows)
        self.admit_files([(manifest, self.shots)])
        opts = dict(release_id=self.rid, identity_snapshot_path=self.mapping, parquet_path=self.shots)
        ingest.ingest_shot_predictions_parquet(self.writer, manifest=manifest, **opts)
        cohort = dict(release_id=self.rid, regime="production_frozen", universe="men", prior_version="v1", as_of=STAMP)
        with lem.verified_goalkeeper_outcomes(self.writer, regime="production_frozen", **opts) as run:

            def write(**kwargs):
                return lem.persist_goalkeeper_match_evidence(
                    self.writer, outcome_run_id=run, season_id=91, match_id=100, **(cohort | kwargs)
                )

            for bad in (dict(as_of=datetime(2026, 1, 15, 20, 45, tzinfo=timezone.utc)), dict(regime="historical_asof")):
                with self.assertRaises(ERROR):
                    write(**bad)
            self.assertEqual(write(), 3)
            self.assertEqual(write(), 0)
        self.assertEqual(
            self.db.execute(
                """SELECT goalkeeper_id,eligible_shots,unattributed_shots,score_sum
            FROM ml_shadow.goalkeeper_match_evidence WHERE release_id=%s ORDER BY goalkeeper_id""",
                (self.rid,),
            ).fetchall(),
            [(1, 1, 0, -0.25), (2, 1, 0, 0.75), (None, 0, 1, 0)],
        )
        # Same events also have overlapping historic scores and separate population priors.
        self.writer.execute(
            """INSERT INTO ml_shadow.goalkeeper_match_evidence
            (release_id,season_id,match_id,regime,universe,prior_version,goalkeeper_id,eligible_shots,
             penalty_policy,score_sum,fisher_information,score_variance,as_of,source_hash)
            SELECT %s,91,100,r,u,v,1,99,p,10,5,5,%s,%s FROM (VALUES
                ('historical_asof','men','v1','exclude_penalties'), ('production_frozen','women','v1','exclude_penalties'),
                ('production_frozen','men','v2','exclude_penalties'), ('production_frozen','men','v1','include_penalties')
            ) t(r,u,v,p)""",
            (self.rid, STAMP, shots._sha("test")),
        )
        args = dict(**cohort, snapshot_id=self.snapshot(STAMP), prior_id="pop", prior_precision=10.0, prior_mean=0.0)
        self.assertEqual(
            lem.build_goalkeeper_profiles(self.writer, **args), {"goalkeepers_evaluated": 2, "profiles_inserted": 2}
        )

        def profiles():
            return self.db.execute(
                """SELECT player_id,eligible_shots,theta_eb,regime,universe,prior_version,xmin::text
                FROM ml_shadow.goalkeeper_profiles WHERE release_id=%s ORDER BY player_id""",
                (self.rid,),
            ).fetchall()

        before = profiles()
        self.assertEqual(before[0][:-1], (1, 1, -0.25 / 10.1875, "production_frozen", "men", "v1"))
        self.assertEqual(lem.build_goalkeeper_profiles(self.writer, **args)["profiles_inserted"], 0)
        self.assertEqual(before, profiles())
        with self.assertRaises(ERROR):
            lem.build_goalkeeper_profiles(self.writer, **(args | {"prior_precision": 11.0}))
        with self.assertRaises(ERROR):
            lem.build_goalkeeper_profiles(self.writer, **(args | {"prior_mean": 0.01}))
        self.shots.write_bytes(b"changed")
        with (
            self.assertRaises(ERROR),
            lem.verified_goalkeeper_outcomes(self.writer, regime="production_frozen", **opts),
        ):
            pass

    def test_missing_realized_parquet_label(self):
        self.write_bindings(
            [("match", "opta_m_1001", 100, "2026-01-15", "2026-01-15T20:00:00Z", "2026-01-15T21:00:00Z")]
        )
        manifest = shots._write_shot_parquet(self.shots, [shots._sample_shot_rows()[0] | {"is_goal": None}])
        self.admit_files([(manifest, self.shots)])
        opts = dict(release_id=self.rid, identity_snapshot_path=self.mapping, parquet_path=self.shots)
        ingest.ingest_shot_predictions_parquet(self.writer, manifest=manifest, **opts)
        with self.assertRaisesRegex(ERROR, "is_goal"):
            with lem.verified_goalkeeper_outcomes(self.writer, regime="production_frozen", **opts) as run:
                lem.persist_goalkeeper_match_evidence(
                    self.writer,
                    outcome_run_id=run,
                    release_id=self.rid,
                    season_id=91,
                    match_id=100,
                    regime="production_frozen",
                    universe="men",
                    prior_version="v1",
                    as_of=STAMP,
                )

    def test_canonical_gk_posteriors_survive_sql_and_score_v12_replay(self):
        from vega import ml_score_v12_scouting as score

        self.admit_files([], stamp=STAMP)
        sid = self.snapshot(STAMP)
        key = dict(release_id=self.rid, snapshot_id=sid, regime="production_frozen", universe="men")
        for i, (name, shots_faced, total, info, _) in enumerate(BENCHMARKS, 1):
            self.writer.execute("""
                INSERT INTO ml_shadow.goalkeeper_match_evidence
                (release_id,season_id,match_id,regime,universe,prior_version,goalkeeper_id,eligible_shots,
                 penalty_policy,score_sum,fisher_information,score_variance,as_of,source_hash)
                VALUES (%s,91,100,'production_frozen','men','gk_fisher_eb_v3_1_dev',%s,%s,
                        'exclude_penalties',%s,%s,%s,%s,%s)""",
                (self.rid, i, shots_faced, total, info, info, STAMP, shots._sha(name)))
        for count in (3, 0):
            self.assertEqual(lem.build_goalkeeper_profiles(self.writer, **key, as_of=STAMP)["profiles_inserted"], count)
        for i, (name, _, _, _, expected) in enumerate(BENCHMARKS, 1):
            profile = score.load_fisher_profile(self.writer, player_id=i, **key)
            self.assertLess(abs(profile.theta_eb - expected), 1e-12, name)
            self.assertEqual(profile.prior_version, "gk_fisher_eb_v3_1_dev")
        for change in (dict(prior_mean=0), dict(prior_id="other"), dict(prior_precision=42),
                       dict(penalty_policy="include_penalties")):
            with self.assertRaises(ERROR):
                lem.build_goalkeeper_profiles(self.writer, **key, **change, as_of=STAMP)
        for mean in (0.0, math.nan, math.inf, -math.inf):
            with self.assertRaises(shots.psycopg.errors.CheckViolation):
                self.writer.execute("""INSERT INTO ml_shadow.goalkeeper_profiles
                    SELECT (jsonb_populate_record(g,jsonb_build_object('player_id',123,'prior_mean',%s::float8))).*
                    FROM ml_shadow.goalkeeper_profiles g WHERE release_id=%s LIMIT 1""", (mean, self.rid))

    def test_large_gk_plan_and_bidirectional_parity(self):
        self.admit_files([], stamp=STAMP)
        for first in range(0, 120000, 5000):
            self.writer.execute(
                """INSERT INTO ml_shadow.goalkeeper_match_evidence
                (release_id,season_id,match_id,regime,universe,prior_version,goalkeeper_id,eligible_shots,
                 penalty_policy,score_sum,fisher_information,score_variance,as_of,source_hash)
                SELECT %s,91,i+1,'historical_asof','women','v1',1+i%%2000,2,'exclude_penalties',-.5,.25,.25,%s,%s
                FROM generate_series(%s::integer,%s::integer) i""",
                (self.rid, STAMP, shots._sha("large"), first, first + 4999),
            )
        self.db.execute("ANALYZE ml_shadow.goalkeeper_match_evidence")
        args = (self.rid, "historical_asof", "women", "v1", "exclude_penalties", STAMP)
        plan = self.plan(self.writer.execute, lem.GK_AGGREGATE, args)
        self.assertEqual(plan["Actual Rows"], 2000)
        self.assertEqual(
            self.writer.execute(
                f"""
            WITH actual AS ({lem.GK_AGGREGATE}), expected AS (
                SELECT i,120,-30::float8,15::float8 FROM generate_series(1,2000) i)
            (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)
            """,
                args,
            ).fetchall(),
            [],
        )
        result = lem.build_goalkeeper_profiles(
            self.writer,
            release_id=self.rid,
            regime="historical_asof",
            universe="women",
            prior_version="v1",
            prior_id="frozen",
            prior_precision=10.0,
            prior_mean=0.0,
            snapshot_id=self.snapshot(STAMP),
            as_of=STAMP,
        )
        self.assertEqual(result["profiles_inserted"], 2000)
        print("GK 120000 evidence rows, 2000 keepers, temp blocks", plan["Temp Written Blocks"], flush=True)

    def a2(self, file, sid, **override):
        manifest, path = file
        return lem.ingest_atomic_a2_parquet(
            self.writer,
            release_id=self.rid,
            snapshot_id=sid,
            manifest=manifest | override,
            parquet_path=path,
            identity_snapshot_path=self.mapping,
            batch_size=1,
        )

    def admit_a2(self, file, uses=("retrospective_research",), regime="research_replay"):
        self.admit_files([(file[0] | {"regime": regime}, file[1])], uses=uses, stamp=STAMP)

    def test_atomic_research_only_exact_receipt_split_cutoffs_and_retry(self):
        file = atomic(self.directory)
        self.admit_a2(file)
        for early in (STAMP, datetime(2026, 12, 7, 23, 59, tzinfo=timezone.utc)):
            with self.assertRaises(ERROR):
                self.a2(file, self.snapshot(early))
        sid = self.snapshot()
        for bad in (
            dict(regime="production_frozen"),
            dict(is_strict_asof=True),
            dict(is_strict_asof=0),
            dict(primary_key=["player_id"]),
            dict(artifact_name="wrong"),
        ):
            with self.assertRaises(ERROR):
                self.a2(file, sid, **bad)
        self.assertEqual(self.a2(file, sid), {"rows_read": 3, "rows_inserted": 2, "exclusions_logged": 1})
        query = """SELECT research_arm,research_regime,research_split,research_available_at,metric_id,
                   shrunken_value,is_strict_asof,evidence_status,xmin::text
                   FROM ml_shadow.player_contributions WHERE release_id=%s ORDER BY research_split"""
        before = self.db.execute(query, (self.rid,)).fetchall()
        for row, split, at in zip(
            before, ["dev", "dev2"], [STAMP, datetime(2026, 7, 1, tzinfo=timezone.utc)], strict=True
        ):
            self.assertEqual(
                row[:-1],
                (
                    "opp_adj__atomic_a2_split50",
                    "research_replay",
                    split,
                    at,
                    "atomic_receiving_contribution",
                    0.31,
                    False,
                    "descriptive_research_only",
                ),
            )
        self.assertEqual(self.a2(file, sid)["rows_inserted"], 0)
        self.assertEqual(before, self.db.execute(query, (self.rid,)).fetchall())
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), [])
            self.db.execute("SET LOCAL ROLE vega_ml_evaluator")
            self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), before)
        self.admit_a2(file, uses=("historical_asof",))
        with self.assertRaises(registry.ReleasePermissionError):
            self.a2(file, sid)
        self.admit_a2(file, regime="historical_asof")
        with self.assertRaises(ERROR):
            self.a2(file, sid)

    def test_scouting_atomic_full_split_retry_uses_bounded_source_lookups(self):
        # A LIMIT above a left join can rescan a spilled 50k-row source once
        # per player on the all-matching retry, especially before autoanalyze.
        from vega import ml_score_v12_scouting as score

        n = 50411
        sample = pq.read_table(atomic(self.directory)[1]).slice(0, 1).to_pylist()[0]
        rows = [dict(sample, player_id=str(i), split=("dev", "dev2", "locked_test_v3")[i % 3])
                for i in range(1, n + 1)]
        file = parquet(self.directory, lem.A2, rows, ["split", "player_id"], is_strict_asof=False)
        self.write_bindings([("player", str(i), i) for i in range(1, n + 1)])
        self.admit_a2(file)
        sid = self.snapshot()
        files = dict(manifest=file[0], parquet_path=file[1], identity_snapshot_path=self.mapping)
        result = lem.ingest_atomic_a2_parquet(self.writer, release_id=self.rid, snapshot_id=sid, **files)
        self.assertEqual(result["rows_inserted"], n)
        execute, plans, writes = self.writer.execute, [], []

        def measured(sql, params=None, **kw):
            if "FROM pg_temp.lem_atomic a" in sql and "ml_shadow.player_contributions" in sql:
                plans.append(self.plan(execute, sql, params))
            if "INSERT INTO ml_shadow.scouting_atomic_contributions" in sql:
                # The plan executes the original insert exactly once.
                plan = self.plan(execute, sql, params)
                writes.append(plan)
                return type("InsertResult", (), {"rowcount": plan["Tuples Inserted"]})()
            return execute(sql, params, **kw)

        with self.writer.transaction(), patch.object(self.writer, "execute", measured):
            execute("SET LOCAL work_mem='4MB'")
            execute("SET LOCAL statement_timeout='45s'")
            count = score.persist_scouting_atomic_contributions(
                self.writer, atomic_release_id=self.rid, atomic_snapshot_id=sid, **files
            )
            self.assertEqual(count, n)
        self.assertEqual(len(writes), 1)
        self.assertEqual(writes[0]["Plans"][0]["Actual Rows"], n)
        print(f"Atomic insert: {n} rows in {writes[0]['Actual Total Time']}ms, temp=0", flush=True)
        self.assertEqual(len(plans), 1)
        pending, lookups = plans[:], []
        while pending:
            node = pending.pop()
            pending.extend(node.get("Plans", []))
            if node.get("Relation Name") == "player_contributions":
                lookups.append(node)
                self.assertIn("Index", node["Node Type"])
                self.assertLessEqual(node["Actual Rows"] + node.get("Rows Removed by Filter", 0), 1)
                self.assertLessEqual(node["Actual Loops"], n)
        self.assertTrue(lookups)
        self.assertEqual(plans[0]["Actual Rows"], 0)

    def test_scouting_atomic_bound_to_verified_parquet_and_research_gate(self):
        from vega import ml_score_v12_scouting as score

        file = atomic(self.directory)
        self.admit_a2(file)
        sid = self.snapshot()
        args = dict(atomic_release_id=self.rid, atomic_snapshot_id=sid, manifest=file[0], parquet_path=file[1],
                    identity_snapshot_path=self.mapping)
        publish = score.persist_scouting_atomic_contributions
        with self.assertRaises(TypeError):
            publish(self.writer, **args, atomic_receiving_contribution=0.11)
        with self.assertRaises(ERROR):
            publish(self.writer, **(args | dict(manifest=dict(file[0], sha256="0" * 64))))
        self.assertEqual(publish(self.writer, **args), 2)
        query = """SELECT research_split,atomic_receiving_contribution,source_artifact_sha256,xmin::text
                   FROM ml_shadow.scouting_atomic_contributions WHERE atomic_release_id=%s ORDER BY research_split"""
        before = self.db.execute(query, (self.rid,)).fetchall()
        self.assertEqual([r[:3] for r in before], [(s, 0.31, registry.compute_file_sha256(file[1])) for s in ("dev", "dev2")])
        self.assertEqual(publish(self.writer, **args), 0)
        self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), before)
        self.plan(self.writer.execute, query, (self.rid,))
        self.assertEqual(self.writer.execute("""
            WITH original AS (SELECT research_split,shrunken_value,fixture_set_sha256 FROM ml_shadow.player_contributions
                 WHERE release_id=%s AND snapshot_id=%s AND metric_id='atomic_receiving_contribution'),
            projected AS (SELECT research_split,atomic_receiving_contribution,source_artifact_sha256
                 FROM ml_shadow.scouting_atomic_contributions WHERE atomic_release_id=%s AND atomic_snapshot_id=%s)
            (TABLE original EXCEPT ALL TABLE projected) UNION ALL (TABLE projected EXCEPT ALL TABLE original)""",
            (self.rid, sid, self.rid, sid)).fetchall(), [])
        for bad in (dict(atomic_receiving_contribution=0.11), dict(player_id=2),
                    dict(source_artifact_sha256="\\x" + "0" * 64), dict(atomic_snapshot_id=str(self.snapshot()))):
            with self.assertRaises(shots.psycopg.errors.CheckViolation):
                self.writer.execute("""
                    INSERT INTO ml_shadow.scouting_atomic_contributions
                    SELECT (jsonb_populate_record(c,%s::jsonb)).* FROM ml_shadow.scouting_atomic_contributions c
                    WHERE atomic_release_id=%s LIMIT 1 ON CONFLICT DO NOTHING""", (json.dumps(bad), self.rid))
        for role in ("vega_read", "vega_ml_inference"):
            with self.assertRaises(shots.psycopg.errors.InsufficientPrivilege), self.db.transaction():
                self.db.execute(f"SET LOCAL ROLE {role}")
                self.db.execute(query, (self.rid,))
        with self.db.transaction(force_rollback=True):
            # RLS must also quarantine the data if SELECT is accidentally granted.
            self.db.execute("GRANT SELECT ON ml_shadow.scouting_atomic_contributions TO vega_ml_inference")
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), [])
            self.db.execute("SET LOCAL ROLE vega_ml_evaluator")
            self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), before)
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            registry.transition_release(self.db, release_id=self.rid, scientific_status="revoked", permitted_uses=(),
                                        reason="test withdrawal", evidence_sha256=shots._sha("withdraw"))
            self.db.execute("SET LOCAL ROLE vega_ml_evaluator")
            self.assertEqual(self.db.execute(query, (self.rid,)).fetchall(), [])
            # Even a direct duplicate must pass today's gate before conflict
            # resolution. A warmed connection cannot reuse an earlier grant.
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            with self.assertRaises((shots.psycopg.errors.InsufficientPrivilege,
                                    shots.psycopg.errors.CheckViolation)), self.db.transaction():
                self.db.execute("""
                    INSERT INTO ml_shadow.scouting_atomic_contributions
                    SELECT * FROM ml_shadow.scouting_atomic_contributions
                    WHERE atomic_release_id=%s LIMIT 1 ON CONFLICT DO NOTHING""", (self.rid,))
        file[1].write_bytes(b"substituted artifact")
        with self.assertRaises((ERROR, registry.GateAValidationError)):
            publish(self.writer, **args)

    def test_atomic_bad_rows_and_cross_batch_duplicate_roll_back(self):
        sid = self.snapshot()
        for bad in (
            dict(split="dev"),
            dict(split="test_2026"),
            dict(arm="A2"),
            dict(regime="historical_asof"),
            dict(rating_label="execution"),
            dict(A2=0.31 + 1e-12),
            dict(A2=math.nan),
            dict(is_strict_asof=True),
        ):
            with self.subTest(bad=bad):
                file = atomic(self.directory, **bad)
                if "is_strict_asof" in bad:
                    # Arrow infers column names from the first record.
                    m, path = file
                    t = pq.read_table(path).append_column("is_strict_asof", pa.array([False, True, False]))
                    pq.write_table(t, path)
                    m.update(columns=t.column_names, sha256=registry.compute_file_sha256(path).hex())
                self.admit_a2(file)
                with self.assertRaises(ERROR):
                    self.a2(file, sid)
                self.assertIsNone(
                    self.db.execute(
                        "SELECT FROM ml_shadow.player_contributions WHERE release_id=%s", (self.rid,)
                    ).fetchone()
                )

    def load_pair(self, files, size=2, **changes):
        (m, path), (sub, raw_path) = files
        args = dict(
            release_id=self.rid,
            manifest=m,
            parquet_path=path,
            expected_family=m["family"],
            contribution_manifest=sub,
            contribution_path=raw_path,
            identity_snapshot_path=self.mapping,
            batch_size=size,
        )
        return lem.ingest_representation_snapshots_parquet(self.writer, **(args | changes))

    def versions(self):
        return [
            self.db.execute(
                f"""SELECT count(*),bit_xor(hashtextextended(t::text,xmin::text::bigint))
                FROM ml_shadow.{table} t WHERE release_id=%s""",
                (self.rid,),
            ).fetchone()
            for table in ("lem_import_runs", "representation_snapshots", "representation_contributions")
        ]

    def club(self, day, team=11, role="FWD", player=1):
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            return lem.get_m3_club_role(
                self.db,
                release_id=self.rid,
                team_id=team,
                role_group=role,
                decision_date=date.fromisoformat(day),
                exclude_player_id=player,
            )

    def test_both_families_signed_sums_cutoffs_and_no_fallback(self):
        a = pair(self.directory, day="2026-06-30")
        b = pair(self.directory, "B")
        self.admit_files([*a, *b])
        for files in (b, a):
            result, _ = self.measured_pair(files)
            self.assertEqual(
                (
                    result["rows_inserted"],
                    result["contributions_inserted"],
                    result["players_reconciled"],
                    result["club_roles_reconciled"],
                ),
                (6, 4, 3, 3),
            )
        self.assertEqual(
            self.db.execute(
                """WITH actual AS (
            SELECT family,player_id,team_id,role_group,n_actions,occupancy_counts[2],choice_sums[1],execution_sums[2]
            FROM ml_shadow.representation_contributions WHERE release_id=%s AND player_id=1 AND team_id=11),
            expected AS (VALUES ('A',1,11,'ATT',20,20,-10::float8,-5::float8),('B',1,11,'ATT',20,20,-10,-5))
            (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)
            """,
                (self.rid,),
            ).fetchall(),
            [],
        )
        self.assertIsNone(self.club("2026-06-30"))  # no same-day evidence, no B fallback
        for role, team in (("UNK", 12), ("other", 11), ("ATT", 12), ("MID", 12), ("ATT", 99)):
            self.assertIsNone(self.club("2026-07-01", team, role))
        rep = self.club("2026-07-01")
        self.assertEqual(
            (rep["as_of_date"], rep["n_actions_prior"], rep["exec_per_100"]), (date(2026, 6, 30), 50, -12.5)
        )
        np.testing.assert_allclose(rep["occupancy_vec"], raw(50)["occ_counts"] / 100)
        self.assertEqual(self.club("2026-07-01", player=3)["n_actions_prior"], 70)
        self.assertIsNone(self.club("2026-07-01", player=2))  # 20 remaining
        versions = self.versions()
        for files in (a, b):
            self.assertEqual(self.load_pair(files)["contributions_inserted"], 0)
        self.assertEqual(self.versions(), versions)
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            registry.transition_release(
                self.db,
                release_id=self.rid,
                scientific_status="revoked",
                permitted_uses=(),
                reason="test",
                evidence_sha256=shots._sha("withdraw"),
            )
        self.assertEqual(self.visible_counts(), (0, 0))

    def visible_counts(self):
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_evaluator")
            return tuple(
                self.db.execute(f"SELECT count(*) FROM ml_shadow.{table} WHERE release_id=%s", (self.rid,)).fetchone()[
                    0
                ]
                for table in ("representation_snapshots", "representation_contributions")
            )

    def test_digest_family_coverage_and_real_exposure_errors(self):
        files = pair(self.directory)
        self.admit_files(files)
        for kwargs in (
            dict(expected_family="B"),
            dict(contribution_manifest=files[1][0] | {"sha256": "0" * 64}),
            dict(manifest=files[0][0] | {"regime": "legacy"}),
            dict(contribution_manifest=files[1][0] | {"primary_key": ["p"]}),
        ):
            with self.assertRaises(ERROR):
                self.load_pair(files, **kwargs)
        for mutate in (
            lambda x, y: y[-1].update(n=79),
            lambda x, y: y[-1].update(occ_pc0=-1.0, occ_pc2=81.0),
            lambda x, y: y[-1].update(choice_1=math.inf),
            lambda x, y: y[-1].update(t="missing"),
            lambda x, y: y[-1].update(y[0]),
            lambda x, y: x[-1].update(x[0]),
            lambda x, y: x[0].update(n_actions_prior=52),
            lambda x, y: x[3].update(n_actions_prior=81),
            lambda x, y: x[3].update(entity_id="d"),
            lambda x, y: x[0].update(latest_source_event_utc="2026-07-01T00:00:00Z"),
            lambda x, y: x[0].update(baseline_fit_end="2026-06-30"),
            lambda x, y: x[0].update(family="B"),
            lambda x, y: x[0].update(as_of_utc="2026-03-31T23:59:59Z"),
            lambda x, y: x[0].update(is_strict_asof=False),
        ):
            with self.subTest(line=mutate.__code__.co_firstlineno):
                files = pair(self.directory, day="2026-06-30", mutate=mutate)
                self.admit_files(files)
                with self.assertRaises(ERROR):
                    self.load_pair(files)
                self.assertEqual(self.visible_counts(), (0, 0))
        files = pair(self.directory, "B", "2025-12-31")
        self.admit_files(files)
        with self.assertRaises(ERROR):
            self.load_pair(files)

    def test_interruption_after_committed_batches_retry_and_quarantine(self):
        files = pair(self.directory)
        self.admit_files(files)
        original = ingest.iter_parquet_column_batches

        def fail(path, *args, **kwargs):
            for batch in original(path, *args, **kwargs):
                yield batch
                if Path(path) == files[1][1]:
                    raise OSError("interrupted")

        with patch.object(ingest, "iter_parquet_column_batches", fail), self.assertRaises(OSError):
            self.load_pair(files)
        self.assertEqual(self.visible_counts(), (0, 0))

        def partial():
            return self.db.execute(
                """SELECT player_id,xmin::text FROM ml_shadow.representation_contributions
                WHERE release_id=%s AND team_id=11 ORDER BY player_id""",
                (self.rid,),
            ).fetchall()

        before = partial()
        self.assertEqual(len(before), 2)
        self.assertEqual(
            self.db.execute(
                """SELECT count(*) FROM ml_shadow.lem_import_runs
            WHERE release_id=%s AND status='failed'""",
                (self.rid,),
            ).fetchone()[0],
            2,
        )
        self.load_pair(files, 3)
        self.assertEqual(before, partial())
        self.assertEqual(self.visible_counts(), (6, 4))
        self.assertIsNone(self.club("2026-04-01"))

    def test_divergent_partial_retry_must_not_publish(self):
        files = pair(self.directory)
        self.admit_files(files)
        original = ingest.iter_parquet_column_batches

        def corrupt(path, *args, **kwargs):
            for batch in original(path, *args, **kwargs):
                if Path(path) == files[1][1]:
                    batch["choice_1"][0] += 1
                    yield batch
                    raise OSError("interrupted")
                yield batch

        with patch.object(ingest, "iter_parquet_column_batches", corrupt), self.assertRaises(OSError):
            self.load_pair(files)
        with self.assertRaises(ERROR):
            self.load_pair(files)
        self.assertEqual(self.visible_counts(), (0, 0))

    def cached_bindings(self):
        db = sqlite3.connect(self.directory / "fixture.sqlite")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE ids (kind, key, PRIMARY KEY(kind,key))")
        with pq.ParquetFile(FILES[0]) as pf:
            for batch in pf.iter_batches(batch_size=4096, columns=["entity_type", "entity_id"]):
                cols = batch.to_pydict()
                db.executemany(
                    "INSERT OR IGNORE INTO ids VALUES(?,?)",
                    (
                        ("player" if t == "player" else "team", k)
                        for t, k in zip(cols["entity_type"], cols["entity_id"])
                    ),
                )
        self.write_bindings(db.execute("SELECT kind,key,rowid FROM ids"))
        return db

    def measured_pair(self, files):
        execute = self.writer.execute
        plans = {}

        def traced(sql, params=None, **kw):
            if isinstance(sql, str) and sql.strip().startswith("INSERT INTO ml_shadow.representation_"):
                name = sql.strip().split()[2]
                if name not in plans:
                    with self.writer.transaction(force_rollback=True):
                        root = self.plan(execute, sql, params)
                        plans[name] = root["Temp Written Blocks"]
            return execute(sql, params, **kw)

        with patch.object(self.writer, "execute", traced):
            result = self.load_pair(files, 4096)
        self.assertEqual(len(plans), 2)
        return result, plans

    @unittest.skipUnless(all(p.is_file() for p in FILES), "optional Vega-Prediction Family A cache absent")
    def test_real_cache_bulk_pg18(self):
        files = [(json.loads((shots._RELEASE / (p.stem + "_manifest.json")).read_text()), p) for p in FILES]
        hashes = [registry.compute_file_sha256(p).hex() for p in FILES]
        self.assertEqual(hashes, [m["sha256"] for m, _ in files])
        self.assertEqual(
            hashes,
            [
                "5c1e48596ca1dd040fc8c3e5ae69a4a007796ffaf18cc2ca9220682ac41116cc",
                "032fd3cc5629921f363390f3acec64e81ceffe192dc29a3f3715c1bf89879dc3",
            ],
        )
        ids = self.cached_bindings()
        self.admit_files(files)
        started = time.monotonic()
        result, plans = self.measured_pair(files)
        seconds = time.monotonic() - started
        self.assertEqual(
            (
                result["rows_inserted"],
                result["contributions_inserted"],
                result["players_reconciled"],
                result["club_roles_reconciled"],
            ),
            (527674, 545591, 444197, 83477),
        )
        self.assertEqual(self.visible_counts(), (527674, 545591))
        for table in ("representation_snapshots", "representation_contributions"):
            self.db.execute("ANALYZE ml_shadow." + table)
        march = self.db.execute(
            """SELECT count(*),count(*) FILTER(WHERE coverage_status='observed')
            FROM ml_shadow.representation_snapshots WHERE release_id=%s AND family='A'
              AND as_of_utc='2026-03-31 23:59:59Z'""",
            (self.rid,),
        ).fetchone()
        self.assertEqual(march[1], 22893)
        for kind in ("player", "club_role"):
            sql, params = lem.reconciliation_query(self.rid, "A", date(2026, 3, 31), kind)
            plan = self.plan(self.writer.execute, sql, params)
            plans[kind] = plan["Temp Written Blocks"]

            def bounded(node):
                if node.get("Relation Name", "").startswith("representation_"):
                    scanned = node["Actual Rows"] + node.get("Rows Removed by Filter", 0)
                    self.assertLess(scanned * node["Actual Loops"], 50000, node)
                for child in node.get("Plans", []):
                    bounded(child)

            bounded(plan)
        before = self.versions()
        retry = self.load_pair(files)
        self.assertEqual((retry["rows_inserted"], retry["contributions_inserted"]), (0, 0))
        self.assertEqual(before, self.versions())
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024**2 if sys.platform == "darwin" else 1024)
        self.assertLess(peak, 512)
        # Compare with the real frozen pandas bridge in a separate process. Its full-frame allocations
        # must not inflate either the streaming importer's RSS or the subsequent shot test's RSS.
        out = subprocess.run(
            [sys.executable, "-B", "-c", BRIDGE_REFERENCE, str(shots._VP.parent)],
            check=True,
            text=True,
            capture_output=True,
            timeout=180,
        )
        cases = json.loads(out.stdout)

        def resolve(kind, raw_id):
            return ids.execute("SELECT rowid FROM ids WHERE kind=? AND key=?", (kind, raw_id)).fetchone()[0]

        worst = 0.0
        for day, pid, tid, role, vintage, n, ref in cases:
            team, player = resolve("team", tid), resolve("player", pid)
            actual = self.club(day, team, role, player)
            self.assertEqual(actual["as_of_date"].isoformat(), vintage)
            self.assertEqual(actual["n_actions_prior"], n)
            self.assertNotEqual(vintage, "2026-03-31")
            got = [
                actual["exec_per_100"],
                *actual["occupancy_vec"],
                *actual["choice_vec"],
                *actual["state_prob_vec"],
                *actual["exec_vec"],
            ]
            np.testing.assert_allclose(got, ref, rtol=0, atol=1e-12)
            worst = max(worst, float(np.max(np.abs(np.subtract(got, ref)))))
        self.assertEqual(worst, 0.0, "preserve pandas accumulation order even with reassigned player IDs")
        self.assertEqual([x[4] for x in cases], ["2025-12-31"] * 16 + ["2026-06-30"] * 8 + ["2026-09-30"] * 8)
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            for key, sql, args in (
                ("vintage", lem.M3_VINTAGE, (self.rid, date(2026, 4, 1))),
                ("subtraction", lem.M3_PARTS, (self.rid, actual["as_of_date"], team, role)),
            ):
                plan = self.plan(self.db.execute, sql, args)
                self.assertIn("Index", json.dumps(plan))
                if key == "vintage":
                    self.assertLessEqual(plan["Plans"][0].get("Rows Removed by Filter", 0), 1)
                plans[key] = plan["Temp Written Blocks"]
        print(
            json.dumps(
                dict(
                    pg=self.db.info.server_version,
                    sha256=hashes,
                    peak_rss_mib=peak,
                    seconds=seconds,
                    temp_blocks=plans,
                    retry_xmin_stable=True,
                    march=march,
                    max_error=worst,
                    bridge_cases=len(cases),
                    decision_vintages={x[0]: x[4] for x in cases},
                    **result,
                ),
                default=str,
            ),
            flush=True,
        )


BRIDGE_REFERENCE = """
import sys, json
sys.path.insert(0,sys.argv[1])
from programs.p03_vega_tactic_rl.v3_worldmodel.v5_bridges import LEMv5RepBridge
b = LEMv5RepBridge()
results = []
for day in ("2026-04-01","2026-06-30","2026-07-01","2026-10-01"):
    snap = b.latest_valid_snapshot(day)
    count = 0
    for t, r, p in b._parts.loc[snap].index:
        row = b.get_club_role(t,r,day,exclude_player_id=p)
        if row is not None and row.n_actions_prior < b._clubs.loc[(snap,t,r)].n_actions_prior:
            results.append([day,p,t,r,row.as_of_date,row.n_actions_prior,
                [row.exec_per_100,*row.occ_pc,*row.choice,*row.state_prob,*row.q_exec_state]])
            count += 1
            if count == 8:
                break
print(json.dumps(results))
"""

if __name__ == "__main__":
    unittest.main()
