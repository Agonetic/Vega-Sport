"""PR 509 failure cases, offline parity and PG18 replay.

Exercise duplicate IDs, wrong dimensions, cross-basis and cross-role leakage,
ties across the K boundary and singleton, zero and ineligible players. The
historical cohort must not acquire a position filter or treat UCL as domestic.
An opaque caller digest must not hide a changed input, future receipt or event.
No arm may go live, even via direct SQL after all ordinary registry gates pass.
Check batch boundaries, divergent retries, unchanged xmin and bounded plans.
External reference modules are optional and run read-only in a child process.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import hashlib
import json
import resource
import subprocess
import time
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_ml_lem_v51_shots as shots  # noqa: E402
import test_ml_shadow_registry as registry_tests  # noqa: E402
from vega import forecast, ml_lem_atlas_livewp as atlas, ml_registry  # noqa: E402

V5 = shots._RELEASE
SERVING = V5 / "livewp_v2_1_serving.json"
RECEIPT = V5 / "v5_1_release_receipt.json"
REPORT = V5 / "v5_1_live_report.json"
EMBEDDINGS = V5.parent / "v3_1/micro_exp1_embeddings_v31.py"
CACHE = shots._CACHE / "chronological_player_club_reps_v5_1.parquet"
PIN = "be288d5afa0cebc83aa3d58d5a4381bd53c8a8842366f3bf3c032095c839bae2"
REPORT_PIN = "b68488240b1aaceae866166663e7c5e0882ad5fbf87ef92b879cee27705afbbc"
RECEIPT_PIN = "25a113bacf6d2175383d39ce0611da68b64c8c6aa5aac6ec3c78e50763cd5ee7"
ARCHIVE_PIN = "f313640bf59b1c6b16bc2ebd9a968bb4308f3a8edccaa32ce30f831ac6831608"
NOW = datetime(2026, 10, 1, tzinfo=timezone.utc)


def _sha(label: str) -> bytes:
    return hashlib.sha256(label.encode("utf-8")).digest()


def _synthetic_livewp_bundle() -> dict:
    m1 = [0.5 * i for i in range(125)]
    rem1 = [max(0.5, 47.9 - x) for x in m1]
    m2 = [45.0 + 0.5 * i for i in range(135)]
    rem2 = [max(0.5, 95.7 - x) for x in m2]
    arms = {}
    for arm, dim in atlas.LIVEWP_ARM_DIMS.items():
        arms[arm] = {
            "mean": [0.0] * dim,
            "scale": [1.0] * dim,
            "weights": [
                [0.02 if i % 2 == 0 else -0.01 for i in range(dim)],
                [-0.015 if i % 2 == 0 else 0.015 for i in range(dim)],
            ],
        }
    return {
        "schema_version": "5.1",
        "primary": "4",
        "shadow": "5",
        "survival": {
            "mean_t1": 47.9,
            "mean_t2_dur": 50.7,
            "r0": 98.6,
            "m1_grid": m1,
            "rem1": rem1,
            "m2_grid": m2,
            "rem2": rem2,
        },
        "analytical": {
            "a_m2": 0.085,
            "a_m1": 0.133,
            "a_p1": 0.052,
            "a_p2": 0.099,
            "delta_own": -0.521,
            "delta_opp": 0.444,
        },
        "arms": arms,
    }


class AtlasAndLiveWpOfflineTest(unittest.TestCase):
    def test_exact_cosine_neighbors_separates_gk_and_never_synthesizes_missing(self):
        pool = [
            {"family": "A", "entity_id": 10, "role_group": "FW", "vector": [1.0, 0.0, 0.0, 0.0] + [0.0] * 52},
            {"family": "A", "entity_id": 11, "role_group": "FW", "vector": [0.9, 0.43588989, 0.0, 0.0] + [0.0] * 52},
            {"family": "A", "entity_id": 12, "role_group": "MF", "vector": [1.0, 0.0, 0.0, 0.0] + [0.0] * 52},
            {"family": "A", "entity_id": 20, "role_group": "GK", "vector": [1.0, 0.0, 0.0, 0.0] + [0.0] * 52},
            {"family": "A", "entity_id": 21, "role_group": "GK", "vector": [0.8, 0.6, 0.0, 0.0] + [0.0] * 52},
        ]
        # Same-role only: FW 10 matches ONLY FW 11 (never GK 20 or MF 12).
        same = atlas.compute_exact_cosine_neighbors(pool, top_k=5, same_role_only=True)
        self.assertEqual([n["neighbor_entity_id"] for n in same[10]], [11])
        self.assertEqual([n["neighbor_entity_id"] for n in same[20]], [21])
        self.assertAlmostEqual(same[20][0]["cosine_similarity"], 0.8, places=6)
        self.assertNotIn(999, same)  # Absent player never gets a synthetic neighbor!

        # Cross-role outfield still NEVER mixes goalkeepers into outfield pool!
        cross = atlas.compute_exact_cosine_neighbors(pool, top_k=5, same_role_only=False)
        self.assertEqual([n["neighbor_entity_id"] for n in cross[10]], [12, 11])
        self.assertNotIn(20, [n["neighbor_entity_id"] for n in cross[10]])

    def test_livewp_v21_kickoff_parity_halftime_scores_2h_invariance_and_pca_ban(self):
        bundle = _synthetic_livewp_bundle()
        with tempfile.TemporaryDirectory() as tmp:
            fp = Path(tmp) / "livewp.json"
            fp.write_text(json.dumps(bundle), encoding="utf-8")
            sha = hashlib.sha256(fp.read_bytes()).digest()
            # A caller cannot admit a third scorer by supplying its own digest.
            with self.assertRaises(atlas.LiveWpContractError):
                atlas.load_livewp_serving_bundle(fp, expected_sha256=sha)
            self.assertEqual(atlas.validate_livewp_bundle(bundle)["schema_version"], "5.1")

            # Permanently reject PCA bundles.
            bad_pca = Path(tmp) / "livewp_pca.json"
            bad_pca.write_text(json.dumps({**bundle, "pca_components": [[1.0]]}), encoding="utf-8")
            with self.assertRaises(atlas.LiveWpContractError):
                atlas.validate_livewp_bundle(json.loads(bad_pca.read_bytes()))

        # Kickoff pinning: period=1, minute=0, 0-0 -> tau == 1.0 -> exact pre-match Dixon-Coles 1X2!
        lh, la, rho = 1.45, 1.10, -0.06
        ko_pred = atlas.predict_livewp_checkpoint(
            model=bundle,
            arm="4",
            period_id=1,
            minute=0.0,
            home_score=0,
            away_score=0,
            red_cards_home=0,
            red_cards_away=0,
            lam_h_pre=lh,
            lam_a_pre=la,
            rho=rho,
            features=[0.25] * 43,
        )
        self.assertAlmostEqual(ko_pred["tau"], 1.0, places=12)
        dc_grid = forecast.score_grid(lh, la, rho)
        dc_h, dc_d, dc_a = forecast.outcome(dc_grid)
        self.assertAlmostEqual(ko_pred["p_home"], dc_h, places=5)
        self.assertAlmostEqual(ko_pred["p_draw"], dc_d, places=5)
        self.assertAlmostEqual(ko_pred["p_away"], dc_a, places=5)
        self.assertAlmostEqual(ko_pred["p_home"] + ko_pred["p_draw"] + ko_pred["p_away"], 1.0, places=12)

        # Halftime score accounting across 0-0, 1-0, 0-1, 1-1, 3-2: leading team has higher win prob & simplex holds!
        ht_probs = {}
        for hs, as_ in ((0, 0), (1, 0), (0, 1), (1, 1), (3, 2)):
            p = atlas.predict_livewp_checkpoint(
                model=bundle,
                arm="4",
                period_id=1,
                minute=45.0,
                home_score=hs,
                away_score=as_,
                red_cards_home=0,
                red_cards_away=0,
                lam_h_pre=lh,
                lam_a_pre=la,
                rho=rho,
                features=[0.1] * 43,
                is_halftime=True,
            )
            self.assertAlmostEqual(p["p_home"] + p["p_draw"] + p["p_away"], 1.0, places=12)
            ht_probs[(hs, as_)] = p
        self.assertGreater(ht_probs[(1, 0)]["p_home"], ht_probs[(0, 0)]["p_home"])
        self.assertGreater(ht_probs[(0, 1)]["p_away"], ht_probs[(0, 0)]["p_away"])
        self.assertGreater(ht_probs[(3, 2)]["p_home"], ht_probs[(1, 1)]["p_home"])

        # Gate C: appending any second-half event leaves first-half state digest byte-identical!
        p1_events = [
            {"period_id": 1, "seq": 1, "minute": 10, "second": 5, "event_type": "shot", "team_id": 1, "is_goal": True},
            {
                "period_id": 1,
                "seq": 2,
                "minute": 41,
                "second": 20,
                "event_type": "pass",
                "team_id": 2,
                "is_goal": False,
            },
        ]
        d_before = atlas.compute_first_half_state_digest(p1_events)
        d_after = atlas.compute_first_half_state_digest(
            p1_events
            + [
                {
                    "period_id": 2,
                    "seq": 3,
                    "minute": 60,
                    "second": 0,
                    "event_type": "goal",
                    "team_id": 2,
                    "is_goal": True,
                },
                {
                    "period_id": 2,
                    "seq": 4,
                    "minute": 88,
                    "second": 40,
                    "event_type": "red_card",
                    "team_id": 1,
                    "is_red": True,
                },
            ]
        )
        self.assertEqual(d_before, d_after)

    def test_exact_blocks_match_dense_including_tied_cutoff_and_short_tail(self):
        for family in ("A", "B"):
            pool = _pool(family, 263)
            for item in pool[:9]:
                item["vector"] = np.eye(1, 56)[0]
            pool[-2]["role_group"] = "GK"
            pool[-1]["vector"] = np.zeros(56)
            expected = _brute(pool[:-1], 5)
            got = atlas.compute_exact_cosine_neighbors(pool[::-1], top_k=5)
            self.assertEqual(expected.keys(), got.keys())
            self.assertEqual(got[262], [])
            self.assertEqual([x["neighbor_entity_id"] for x in got[7]], [1, 2, 3, 4, 5])
            for i, rows in got.items():
                self.assertEqual([x["neighbor_entity_id"] for x in rows], [k for k, _ in expected[i]])
                np.testing.assert_allclose(
                    [x["cosine_similarity"] for x in rows], [s for _, s in expected[i]], rtol=0, atol=1e-15
                )

    def test_strict_family_dimension_identity_and_panel(self):
        a, b = _pool("A", 2)
        for other in (
            dict(b, family="B"),
            dict(b, family="unknown"),
            dict(b, family="embedding_1024"),
            dict(b, family="club_pca"),
            dict(b, entity_id=1),
            dict(b, entity_type="club_role"),
            dict(b, vector=np.zeros(55)),
            dict(b, vector=np.full(56, np.nan)),
            {k: v for k, v in b.items() if k != "family"},
        ):
            with self.assertRaises(ValueError):
                atlas.compute_exact_cosine_neighbors([a, other])
        for family, dim in (("A", 3), ("B", 55), ("embedding_1024", 512), ("club_pca", 1024)):
            with self.assertRaises(ValueError):
                atlas.compute_exact_cosine_neighbors([dict(x, vector=np.ones(dim)) for x in _pool(family, 2)])
        clubs = _pool("club_pca", 2)
        self.assertEqual(atlas.compute_exact_cosine_neighbors(clubs)[1][0]["neighbor_entity_id"], 2)
        with self.assertRaises(ValueError):
            atlas.compute_exact_cosine_neighbors([clubs[0], dict(clubs[1], role_group="defense")], same_role_only=False)

    def test_1024_dev2_domestic_cohort_zero_self_and_scaling(self):
        # dev2 non-warm counts. Top-5 domestic excludes UCL, even with an EPL primary club.
        p = _pool("embedding_1024", 8)
        for item, (total, dom) in zip(
            p,
            [(400, 250), (399, 399), (420, 249), (501, 250), (500, 250), (600, 300), (600, 301), (600, 400)],
            strict=True,
        ):
            item.update(n_actions=total, top5_dom_actions=dom, competition="EPL")
        p[0].update(vector=np.zeros(1024), role_group="GK")
        p[4].update(vector=np.eye(1, 1024)[0] * 1e-14)
        p[5].update(vector=np.eye(1, 1024)[0])
        p[6].update(role_group="DEF")
        result = atlas.compute_exact_cosine_neighbors(p[::-1])
        self.assertEqual(sorted(result), [1, 5, 6, 7, 8])
        self.assertEqual([x["neighbor_entity_id"] for x in result[1]], [5, 6, 7, 8])
        self.assertTrue(all(x["cosine_similarity"] == 0 for x in result[1]))
        self.assertAlmostEqual(
            next(x["cosine_similarity"] for x in result[5] if x["neighbor_entity_id"] == 6), 0.01, places=8
        )
        self.assertEqual(atlas.compute_exact_cosine_neighbors([p[0]]), {1: []})
        for i, rows in result.items():
            self.assertNotIn(i, [x["neighbor_entity_id"] for x in rows])
        # The published Parquet only has the cohort marker (non-null mean), not counts by competition.
        exported = [dict(x, mean_top5_cos_sim=0.97 if x["entity_id"] in result else np.nan) for x in p]
        for x in exported:
            del x["top5_dom_actions"]
        self.assertEqual(atlas.compute_exact_cosine_neighbors(exported), result)
        del exported[0]["mean_top5_cos_sim"]
        with self.assertRaises(ValueError):
            atlas.compute_exact_cosine_neighbors(exported)

    @unittest.skipUnless(EMBEDDINGS.is_file(), "optional Vega-Prediction v3.1 reference absent")
    def test_committed_1024_two_seed_embedding_and_exact_neighbors(self):
        _child("_check_reference_embedding()")

    def test_10496_peak_rss(self):
        for family in ("embedding_1024", "A"):
            with self.subTest(family=family):
                stats = _child(f"_bench({family!r})")
                self.assertEqual(stats["edges"], 52480)
                self.assertLess(stats["peak_bytes"], 512 * 1024**2)
                self.assertLess(stats["delta_bytes"], 200 * 1024**2)

    @unittest.skipUnless(
        CACHE.is_file() and (V5 / (CACHE.stem + "_manifest.json")).is_file(),
        "optional Vega-Prediction Family A cache absent",
    )
    def test_verified_parquet_atlas(self):
        stats = _child("_bench('A', cached=True)")
        self.assertEqual(stats["edges"], 52480)
        self.assertLess(stats["peak_bytes"], 512 * 1024**2)


def _pool(family, size):
    dim = {"embedding_1024": 1024, "A": 56, "B": 56, "club_pca": 2}[family]
    vectors = np.random.default_rng(509).standard_normal((size, dim), dtype=np.float32)
    extra = dict(n_actions=500, top5_dom_actions=250) if family == "embedding_1024" else {}
    club = family == "club_pca"
    return [
        dict(
            family=family,
            entity_type="club" if club else "player",
            entity_id=i + 1,
            role_group="attack" if club else "ATT",
            vector=v,
            **extra,
        )
        for i, v in enumerate(vectors)
    ]


def _brute(items, k):
    matrix = np.array([x["vector"] for x in items], dtype=np.float64)
    matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
    scores = np.clip(matrix @ matrix.T, -1, 1)
    return {
        a["entity_id"]: sorted(
            (
                (b["entity_id"], scores[i, j])
                for j, b in enumerate(items)
                if i != j and a["role_group"] == b["role_group"]
            ),
            key=lambda x: (-x[1], x[0]),
        )[:k]
        for i, a in enumerate(items)
    }


def _child(call):
    # Isolate each high-water mark. Never write bytecode into the reference checkout.
    code = f"import sys; sys.path[:0]={list(map(str, [ROOT / 'tests', ROOT, shots._VP.parent]))!r}; import test_ml_lem_atlas_livewp as t; t.{call}"
    job = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=180)
    if job.returncode:
        raise AssertionError(job.stderr or f"child exit {job.returncode}")
    print(job.stdout.strip())
    return json.loads(job.stdout.splitlines()[-1])


def _check_reference_embedding():
    from programs.p01_vega_lem.v3_1 import micro_exp1_embeddings_v31 as ref

    rng = np.random.default_rng(509)
    a, b = rng.normal(size=(2, 141, 512))
    a *= 100
    a[0] = 0
    b[1] *= 1e-16
    expected = ref.combine_multiseed_unit_embeddings([a, b])
    vectors = [atlas.combine_lem_embedding(x, y) for x, y in zip(a, b, strict=True)]
    np.testing.assert_array_equal(vectors, expected)
    idx, sim, _ = ref.compute_cosine_neighbors_and_uniqueness(expected)
    pool = _pool("embedding_1024", len(vectors))
    for i, row in enumerate(pool):
        row.update(vector=vectors[i], role_group="GK" if i % 5 == 0 else "MID")
    result = atlas.compute_exact_cosine_neighbors(pool)
    np.testing.assert_array_equal([[x["neighbor_entity_id"] - 1 for x in result[i + 1]] for i in range(len(pool))], idx)
    got = np.array([[x["cosine_similarity"] for x in result[i + 1]] for i in range(len(pool))])
    np.testing.assert_allclose(got, sim, atol=1e-15, rtol=0)
    print(json.dumps(dict(neural_neighbors=sim.size, max_abs_diff=float(np.abs(got - sim).max()))))


def _cached_pool(size):
    import pyarrow.parquet as pq
    from vega import ml_lem_profiles as profiles

    manifest = json.loads((V5 / (CACHE.stem + "_manifest.json")).read_text())
    ml_registry.verify_artifact_sha256(CACHE, manifest["sha256"])
    names = [*profiles.OCC_COLS, *profiles.CHOICE_COLS, *profiles.STATE_COLS, *profiles.EXEC_COLS]
    out = []
    with pq.ParquetFile(CACHE) as pf:
        for batch in pf.iter_batches(
            batch_size=4096, use_threads=False, columns=["as_of_date", "entity_type", "role_group", "family", *names]
        ):
            dates = batch.column("as_of_date").to_pylist()
            if "2026-09-30" not in dates:
                continue
            vectors = np.column_stack([batch.column(c).to_numpy() for c in names])
            for i, day in enumerate(dates):
                if day == "2026-09-30" and batch.column("entity_type")[i].as_py() == "player":
                    # Local ordinal IDs suffice here. The vectors and roles are from one real vintage.
                    out.append(
                        dict(
                            entity_id=len(out) + 1,
                            family=batch.column("family")[i].as_py(),
                            role_group=batch.column("role_group")[i].as_py(),
                            vector=vectors[i],
                        )
                    )
                    if len(out) == size:
                        return out
    raise AssertionError("incomplete Family A cohort")


def _bench(family, cached=False):
    def peak():
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)

    baseline = peak()
    items = _cached_pool(10496) if cached else _pool(family, 10496)
    before = peak()
    start = time.monotonic()
    got = atlas.compute_exact_cosine_neighbors(items, top_k=5)
    elapsed = time.monotonic() - start
    after = peak()
    # Independent row-wise reference on the first, boundary, and final queries.
    for i in (0, 127, 128, 10495):
        q = items[i]["vector"].astype(float)
        q /= np.linalg.norm(q)
        refs = []
        for j, it in enumerate(items):
            if j != i and it["role_group"] == items[i]["role_group"]:
                x = it["vector"].astype(float)
                refs.append((j + 1, q @ (x / np.linalg.norm(x))))
        best = sorted(refs, key=lambda t: (-t[1], t[0]))[:5]
        np.testing.assert_equal([x["neighbor_entity_id"] for x in got[i + 1]], [k for k, _ in best])
        np.testing.assert_allclose(
            [x["cosine_similarity"] for x in got[i + 1]], [v for _, v in best], rtol=0, atol=2e-15
        )
    print(
        json.dumps(
            dict(
                family=family,
                dim=len(items[0]["vector"]),
                cached=cached,
                anchors=len(got),
                edges=sum(map(len, got.values())),
                baseline_bytes=baseline,
                pre_compute_bytes=before,
                peak_bytes=after,
                delta_bytes=after - before,
                seconds=round(elapsed, 4),
            )
        )
    )


def _checkpoint(arm="4"):
    events = [
        dict(
            seq=1,
            period_id=1,
            event_type="shot",
            team_id=10,
            player_id=8,
            minute=18,
            second=5,
            shot=dict(xg=0.17, psxg=0.42, on_target=True),
            is_goal=True,
            received_at=NOW,
        ),
        dict(seq=2, period_id=1, event_type="card", team_id=20, player_id=15, is_red=False, is_yellow=True),
        dict(seq=3, period_id=1, event_type="substitution", team_id=20, player_off=16, player_on=23),
        dict(seq=4, period_id=1, event_type="pass", qualifiers=[{"end_x": 82.1}]),
    ]
    state = dict(
        events=events,
        active_xi_home=list(range(1, 12)),
        active_xi_away=[*range(12, 16), 23, *range(17, 23)],
        players_home=11,
        players_away=11,
        elapsed_seconds=2801,
        is_halftime=True,
        yellow_cards_home=0,
        yellow_cards_away=1,
        features=[0.05] * atlas.LIVEWP_ARM_DIMS[arm],
        lam_h_pre=1.5,
        lam_a_pre=1.1,
        rho=-0.06,
    )
    return dict(
        season_id=91,
        match_id=97001,
        arm=arm,
        checkpoint_id="45m_HT",
        event_revision=1,
        period_id=1,
        checkpoint_at=NOW,
        requested_match_minute=45.0,
        last_event_seq=4,
        latest_event_received_at=NOW,
        active_xi_hash=_sha("xi"),
        home_score=1,
        away_score=0,
        red_cards_home=0,
        red_cards_away=0,
        input_state=state,
    )


def _predict(cp):
    return atlas.predict_livewp_checkpoint(
        model=_synthetic_livewp_bundle(),
        minute=cp["requested_match_minute"],
        **{k: cp[k] for k in ("arm", "period_id", "home_score", "away_score", "red_cards_home", "red_cards_away")},
        **{k: cp["input_state"][k] for k in ("is_halftime", "features", "lam_h_pre", "lam_a_pre", "rho")},
    )


def _real_replay():
    import pandas as pd
    from programs.p01_vega_lem.v5 import livewp_v2 as ref

    ml_registry.verify_artifact_sha256(RECEIPT, RECEIPT_PIN)
    receipt = json.loads(RECEIPT.read_text())
    current = receipt["remote_hashes"]
    archive = receipt["archived_remote_hashes"]
    np.testing.assert_equal(archive[SERVING.name], ARCHIVE_PIN)
    np.testing.assert_equal(current["livewp_period_v1/" + SERVING.name], PIN)
    np.testing.assert_equal(current["livewp_period_v1/" + REPORT.name], REPORT_PIN)
    np.testing.assert_equal(set(ml_registry.LIVEWP_V21_PINS), {bytes.fromhex(x) for x in (PIN, ARCHIVE_PIN)})
    ml_registry.verify_artifact_sha256(REPORT, REPORT_PIN)
    np.testing.assert_equal(json.loads(REPORT.read_text())["scientific_status"], "REPLAY_ONLY")
    model = atlas.load_livewp_serving_bundle(SERVING)
    np.testing.assert_equal(model, atlas.load_livewp_serving_bundle(SERVING, expected_sha256=PIN))
    # Feed the exact design rows from the frozen producer to the independent scalar engine.
    n = 96
    rng = np.random.default_rng(509)
    data = {
        name: rng.normal(0, 0.1, n)
        for name in (
            "D_h_all D_a_all D_h_15m D_a_15m D_h_5m D_a_5m D_from_K_net T_h T_a T_net v10_mean_10m "
            "d_xi_eta_h d_xi_eta_a d_xi_loglam_h d_xi_loglam_a xg_diff_10m"
        ).split()
    }
    for side in "ha":
        data["s_" + side] = rng.integers(0, 4, n)
        data["reds_" + side] = rng.integers(0, 3, n)
        data["cum_sh_" + side] = rng.integers(3, 14, n)
        data["cum_sot_" + side] = rng.integers(0, 4, n)
        data["n_sub_" + side] = rng.integers(0, 6, n)
        for key in ("cum_xg_" + side, "cum_psxg_" + side, "lam_" + side + "_a0"):
            data[key] = rng.uniform(0.3, 2.4, n)
    data.update(
        period=np.tile([1] * 6 + [2] * 6, 8),
        req_minute=np.tile([0, 5, 21, 34, 45, 49, 45, 57, 79, 90, 98, 113], 8),
        is_ht=np.arange(n) % 12 == 4,
        score_diff=data["s_h"] - data["s_a"],
        rho_a0=rng.uniform(-0.14, 0.04, n),
        sh_diff_10m=rng.integers(-3, 4, n),
        sec_since_last_action=rng.integers(0, 121, n),
    )
    df = pd.DataFrame(data)
    diffs = {}
    for arm in ("1", "4", "5"):
        expected = ref.predict_live(df, model, arm)
        tau, lh, la, rho, x = ref.design(df, model, arm)
        actual = []
        for i, row in enumerate(df.itertuples()):
            p = atlas.predict_livewp_checkpoint(
                model=model,
                arm=arm,
                period_id=row.period,
                minute=row.req_minute,
                home_score=row.s_h,
                away_score=row.s_a,
                red_cards_home=row.reds_h,
                red_cards_away=row.reds_a,
                lam_h_pre=lh[i],
                lam_a_pre=la[i],
                rho=rho[i],
                features=x[i],
                is_halftime=row.is_ht,
            )
            np.testing.assert_equal(p["tau"], tau[i])
            actual.append([p[k] for k in ("p_home", "p_draw", "p_away")])
        diffs[arm] = float(np.max(np.abs(expected - actual)))
    print(json.dumps(dict(sha256=ml_registry.compute_file_sha256(SERVING).hex(), checkpoints=3 * n, max_abs_diff=diffs)))


class LiveWpReplayTest(unittest.TestCase):
    @unittest.skipUnless(
        all(p.is_file() for p in (SERVING, RECEIPT, REPORT, V5 / "livewp_v2.py", V5.parent / "v4_1/vega_livewp_v1.py")),
        "optional Vega-Prediction LiveWP reference absent",
    )
    def test_receipt_report_and_real_arms(self):
        actual = _child("_real_replay()")
        self.assertEqual(actual["sha256"], PIN)
        self.assertEqual(actual["checkpoints"], 288)
        self.assertLessEqual(max(actual["max_abs_diff"].values()), 3.33e-16)

    def test_reject_live_and_forged_hash_before_sql(self):
        for arm in ("1", "4", "5"):
            cp = _checkpoint(arm)
            for args in (
                dict(serving_status="primary_live"),
                dict(serving_status="public_serving"),
                dict(input_state_sha256=_sha("forged")),
            ):
                with self.subTest(arm=arm, args=args), self.assertRaises(atlas.LiveWpContractError):
                    atlas.persist_livewp_checkpoint(None, release_id=uuid4(), prediction=_predict(cp), **cp, **args)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bundle.json"
            path.write_text(json.dumps(_synthetic_livewp_bundle()))
            with self.assertRaises(atlas.LiveWpContractError):
                atlas.load_livewp_serving_bundle(path, expected_sha256=PIN)

    def test_input_state_sensitivity_canonicalization_and_first_half_invariance(self):
        cp = _checkpoint()
        state = cp["input_state"]
        events = state["events"]
        digest = atlas.compute_livewp_state_digest(**cp)
        self.assertEqual(len(digest), 32)
        other = deepcopy(cp)
        other["input_state"]["events"][0] = dict(reversed(list(events[0].items())))
        other["active_xi_hash"] = cp["active_xi_hash"].hex()
        other["checkpoint_at"] = NOW.astimezone(timezone(timedelta(hours=2)))
        self.assertEqual(atlas.compute_livewp_state_digest(**other), digest)
        first = atlas.compute_first_half_state_digest(events)
        self.assertEqual(atlas.compute_first_half_state_digest(events + [dict(period_id=2, seq=5)]), first)
        variants = []
        for key, value in dict(
            home_score=2,
            away_score=1,
            red_cards_home=1,
            red_cards_away=1,
            period_id=2,
            requested_match_minute=45.01,
            event_revision=2,
            last_event_seq=5,
            active_xi_hash=_sha("xi2"),
            match_id=97002,
            season_id=90,
            checkpoint_at=NOW + timedelta(seconds=1),
        ).items():
            variants.append((key, dict(cp, **{key: value})))
        for key, value in dict(
            active_xi_home=[*range(1, 11), 27],
            active_xi_away=[*range(12, 23)],
            players_home=10,
            players_away=10,
            yellow_cards_home=1,
            yellow_cards_away=2,
            elapsed_seconds=2802,
            is_halftime=False,
            lam_h_pre=1.4,
            lam_a_pre=1.0,
            rho=0.0,
            features=[0.06] * 43,
            events=events[1:],
            pressure={"D_h_5m": 0.7},
        ).items():
            variants.append((key, dict(cp, input_state=dict(state, **{key: value}))))
        for i, changes in (
            (0, dict(shot={**events[0]["shot"], "xg": 0.18})),
            (0, dict(is_goal=False)),
            (0, dict(second=6)),
            (0, dict(team_id=20)),
            (0, dict(player_id=10)),
            (1, dict(is_red=True)),
            (1, dict(is_yellow=False)),
            (2, dict(player_on=22)),
            (2, dict(player_off=12)),
            (3, dict(qualifiers=[{"end_x": 82.2}])),
            (0, dict(seq=0)),
            (1, dict(event_type="pass")),
        ):
            changed = deepcopy(cp)
            changed["input_state"]["events"][i].update(changes)
            self.assertNotEqual(first, atlas.compute_first_half_state_digest(changed["input_state"]["events"]))
            variants.append((str(changes), changed))
        seen = {digest}
        for label, variant in variants:
            with self.subTest(label=label):
                actual = atlas.compute_livewp_state_digest(**variant)
                self.assertNotIn(actual, seen)
                seen.add(actual)
        print(f"LiveWP distinct single-input changes: {len(seen) - 1}")

    def test_reject_missing_nonfinite_ambiguous_or_late_input(self):
        cp = _checkpoint()
        state = cp["input_state"]
        for key in state:
            with self.subTest(missing=key), self.assertRaises(atlas.LiveWpContractError):
                atlas.compute_livewp_state_digest(
                    **(cp | dict(input_state={k: v for k, v in state.items() if k != key}))
                )
        for changes in (
            dict(period_id=2),
            dict(seq=5),
            dict(seq=2),
            dict(received_at=NOW + timedelta(seconds=1)),
            dict(xg=float("nan")),
        ):
            bad = deepcopy(cp)
            bad["input_state"]["events"][0].update(changes)
            with self.assertRaises(atlas.LiveWpContractError):
                atlas.compute_livewp_state_digest(**bad)
        with self.assertRaises(atlas.LiveWpContractError):
            atlas.compute_livewp_state_digest(**(cp | dict(latest_event_received_at=NOW + timedelta(seconds=1))))


def _v51_manifest(m, **overrides):
    fields = dict(program="m1_lem", model_version="vega-lem-v5.1", schema_version="5.1", git_sha=shots._LEM_GIT_SHA)
    fields.update(overrides)
    payload = m.manifest_payload | fields
    return replace(m, **fields, manifest_payload=payload, manifest_sha256=ml_registry.compute_manifest_sha256(payload))


class RegistryLockTest(registry_tests.ReleaseFixture):
    def test_deny_grants_at_admission_and_verification(self):
        for m in (
            _v51_manifest(self.manifest),
            _v51_manifest(self.manifest, model_version="vega-lem-v5.1-atlas-livewp"),
            *(_v51_manifest(self.manifest, program="renamed", model_version="other", artifact_sha256=pin)
              for pin in (ARCHIVE_PIN, PIN)),
        ):
            for status, uses in (
                ("prospective_active", ["prospective_shadow", "live_inference"]),
                ("promoted", ["public_serving"]),
            ):
                with self.assertRaises(ml_registry.GateAValidationError):
                    ml_registry.validate_release_manifest(
                        replace(m, scientific_status=status, permitted_uses=uses),
                        expected_manifest_sha256=m.manifest_sha256,
                    )
        from unittest.mock import Mock

        db = Mock()
        db.execute.return_value.fetchone.return_value = (
            self.rid,
            "m1_lem",
            "vega-lem-v5.1",
            shots._LEM_GIT_SHA,
            "prospective_active",
            ["prospective_shadow", "live_inference"],
            registry_tests._POLICY,
            registry_tests._GATES,
            False,
            False,
        )
        with self.assertRaises(ml_registry.ReleasePermissionError):
            ml_registry.verify_release_permitted(db, self.rid, "live_inference")


class MlLemAtlasLiveWpPgTest(shots.LemPgFixture):
    def setUp(self):
        super().setUp()
        self.assertGreaterEqual(self.db.info.server_version, 180000)
        self.write_bindings([("player", "p", 1)])
        self.admit_files([], uses=("historical_asof", "retrospective_research"))
        self.sid = uuid4()
        ml_registry.register_input_snapshot(
            self.writer,
            ml_registry.InputSnapshotSpec(
                snapshot_id=self.sid,
                as_of=NOW,
                observation_cutoff=NOW,
                identity_map_sha256=ml_registry.compute_file_sha256(self.mapping),
                source_manifest_sha256=_sha("src"),
                source_manifest_uri="file:///test",
            ),
        )
        self.plans = {}

    def plan(self, execute, sql, params, name, *, max_scan=None):
        root = execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params).fetchone()[0][0]["Plan"]
        self.assertEqual(root["Temp Written Blocks"], 0)
        self.plans[name] = root["Temp Written Blocks"]
        if max_scan is not None:
            self.assertIn("Index", json.dumps(root))

            def bound(node):
                if node.get("Relation Name") in ("similarity_neighbors", "live_probability_checkpoints"):
                    self.assertLessEqual(
                        (node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"], max_scan
                    )
                for child in node.get("Plans", []):
                    bound(child)

            bound(root)

    def test_renamed_bundle_and_constituent_block_both_replay_pins(self):
        for pin in (ARCHIVE_PIN, PIN):
            for constituent in (True, False):
                self.paths = {}
                m = registry_tests.ReleaseFixture.make_manifest(self)
                payload = deepcopy(m.manifest_payload)
                if constituent:
                    payload["artifacts"]["weights-research_replay"]["sha256"] = pin
                else:
                    payload["artifact_sha256"] = pin
                raw = ml_registry.canonical_manifest_bytes(payload)
                with self.db.transaction():
                    x = self.db.execute
                    x("SET LOCAL ROLE vega_ml_release_admin")
                    x(registry_tests._REGISTER, (m.release_id, raw, hashlib.sha256(raw).digest(),
                                                raw.decode(), "renamed", _sha("review")))
                    for gate in [*registry_tests._GATES, "gate_e"]:
                        x(registry_tests._GATE, registry_tests._gate_args(m.release_id, name=gate))
                    for status, uses in (("prospective_active", ["prospective_shadow", "live_inference"]),
                                         ("promoted", ["public_serving"])):
                        with self.assertRaisesRegex(shots.psycopg.errors.CheckViolation, "REPLAY_ONLY"), self.db.transaction():
                            x(registry_tests._TRANSITION, registry_tests._transition_args(m.release_id, status, uses))

    def test_registry_transition_cannot_promote_even_with_gate_evidence(self):
        self.paths = {}
        m = _v51_manifest(registry_tests.ReleaseFixture.make_manifest(self))
        bundle = self.directory / "bundle"
        bundle.write_bytes(b"frozen bundle")
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.admit_release(
                self.db,
                m,
                expected_manifest_sha256=m.manifest_sha256,
                bundle_path=bundle,
                artifact_paths=self.paths,
                gate_results=[registry_tests._gate(name=g) for g in [*registry_tests._GATES, "gate_e"]],
            )
            for status, uses in (
                ("prospective_active", ["prospective_shadow", "live_inference"]),
                ("promoted", ["public_serving"]),
            ):
                with self.assertRaises(shots.psycopg.errors.CheckViolation), self.db.transaction():
                    self.db.execute(
                        registry_tests._TRANSITION, registry_tests._transition_args(m.release_id, status, uses)
                    )
                with self.assertRaises(ml_registry.ReleasePermissionError):
                    ml_registry.transition_release(
                        self.db,
                        release_id=m.release_id,
                        scientific_status=status,
                        permitted_uses=uses,
                        reason="no promotion",
                        evidence_sha256=_sha("test"),
                    )
                self.assertFalse(
                    self.db.execute("SELECT ml_shadow.release_permitted(%s,%s)", (m.release_id, uses[-1])).fetchone()[0]
                )

    def persist(self, family, items, **overrides):
        opts = dict(
            release_id=self.rid,
            snapshot_id=self.sid,
            family=family,
            anchor_entity_kind="club" if family == "club_pca" else "player",
            items=items,
            source_embedding_sha256=_sha(family),
            top_k=5,
            batch_size=1024,
        )
        return atlas.persist_similarity_neighbors(self.writer, **(opts | overrides))

    def test_family_key_separation_and_sql_parity(self):
        for family in ("A", "B", "embedding_1024", "club_pca"):
            items = _pool(family, 7)
            r = self.persist(family, items, batch_size=4)
            self.assertEqual((r["anchors_processed"], r["neighbors_inserted"]), (7, 35))
            self.assertEqual(self.persist(family, items)["neighbors_inserted"], 0)
            expected = _brute(items, 5)
            # This single-block fixture permits an exact float8 comparison of the entire edge multiset.
            rows = [
                (family, i, rank, j, float(sim))
                for i, edges in expected.items()
                for rank, (j, sim) in enumerate(edges, 1)
            ]
            diff = self.db.execute(
                """
                WITH expected AS (SELECT * FROM unnest(%s::text[],%s::int[],%s::int[],%s::int[],%s::float8[])),
                actual AS (SELECT family,anchor_entity_id,neighbor_rank,neighbor_entity_id,cosine_similarity
                  FROM ml_shadow.similarity_neighbors WHERE release_id=%s AND snapshot_id=%s AND family=%s)
                (TABLE expected EXCEPT ALL TABLE actual) UNION ALL (TABLE actual EXCEPT ALL TABLE expected)
            """,
                (*map(list, zip(*rows)), self.rid, self.sid, family),
            ).fetchall()
            self.assertEqual(diff, [])
        with self.assertRaises(ValueError):
            self.persist("A", _pool("B", 7))
        with self.assertRaises(ValueError):
            self.persist("club_pca", _pool("club_pca", 7), anchor_entity_kind="player")
        with self.assertRaises(ValueError):
            self.persist("A", _pool("A", 7), batch_size=1_000_000)
        with self.assertRaises(ml_registry.ReleaseConflictError):
            self.persist("B", _pool("B", 7), source_embedding_sha256=_sha("changed"))
        with self.assertRaises(shots.psycopg.errors.CheckViolation):
            self.writer.execute(
                """INSERT INTO ml_shadow.similarity_neighbors
                SELECT release_id,snapshot_id,'club_pca','player',anchor_entity_id,role_group,neighbor_rank,
                       neighbor_entity_id,cosine_similarity,role_compatible,coverage_tier,source_embedding_sha256
                FROM ml_shadow.similarity_neighbors WHERE release_id=%s AND family='A' LIMIT 1""",
                (self.rid,),
            )

    def test_52480_edges_bounded_transactions_retry_xmin_and_lookup(self):
        items = _pool("A", 10496)
        execute = self.writer.execute
        batches = []

        def traced(sql, params=None, **kw):
            if sql.lstrip().startswith("INSERT INTO ml_shadow.similarity_neighbors"):
                if not batches:
                    with self.writer.transaction(force_rollback=True):
                        self.plan(execute, sql, params, "atlas_insert")
                batches.append(max(len(x) for x in params if isinstance(x, list)))
            elif (
                "ml_shadow.similarity_neighbors" in sql
                and "IS DISTINCT FROM" in sql
                and "atlas_retry" not in self.plans
            ):
                self.plan(execute, sql, params, "atlas_retry", max_scan=1024)
            return execute(sql, params, **kw)

        def versions():
            return self.db.execute(
                """SELECT count(*),bit_xor(hashtextextended(
                 (anchor_entity_id,neighbor_rank,xmin)::text,0)) FROM ml_shadow.similarity_neighbors
                 WHERE release_id=%s AND snapshot_id=%s AND family='A'""",
                (self.rid, self.sid),
            ).fetchone()

        with patch.object(self.writer, "execute", traced):
            stats = self.persist("A", items)
            self.assertEqual(stats["neighbors_inserted"], 52480)
            before = versions()
            self.assertEqual(before[0], 52480)
            self.db.execute("ANALYZE ml_shadow.similarity_neighbors")
            retry = self.persist("A", items)
            self.assertEqual(retry["neighbors_inserted"], 0)
            self.assertEqual(before, versions())
        self.assertEqual(sum(batches), 2 * 52480)
        self.assertLessEqual(max(batches), 1024)
        self.assertGreaterEqual(stats["batches_processed"], 52)
        self.assertGreater(stats["max_batch_transaction_ms"], 0)
        query = """SELECT neighbor_entity_id,cosine_similarity FROM ml_shadow.similarity_neighbors
                 WHERE release_id=%s AND snapshot_id=%s AND family=%s AND anchor_entity_kind=%s
                   AND anchor_entity_id=%s AND role_group=%s ORDER BY neighbor_rank"""
        self.plan(execute, query, (self.rid, self.sid, "A", "player", 10496, "ATT"), "atlas_lookup", max_scan=5)
        self.assertEqual(len(self.plans), 3)
        print(json.dumps(dict(pg=self.db.info.server_version, atlas=stats, retry=retry, temp_written=self.plans)))

    def test_checkpoints_all_arms_direct_sql_digest_retry_and_lookup(self):
        execute = self.writer.execute
        inserts = []

        def traced(sql, params=None, **kw):
            if sql.lstrip().startswith("INSERT INTO ml_shadow.live_probability_checkpoints"):
                inserts.append((sql, params))
                if len(inserts) <= 2:
                    with self.writer.transaction(force_rollback=True):
                        self.plan(execute, sql, params, "live_insert" if len(inserts) == 1 else "live_retry")
            return execute(sql, params, **kw)

        query = """SELECT input_state_sha256,xmin::text,p_home,p_draw,p_away FROM ml_shadow.live_probability_checkpoints
                 WHERE release_id=%s AND season_id=%s::smallint AND match_id=%s AND arm=%s
                 ORDER BY checkpoint_at DESC LIMIT 1"""
        for arm in ("1", "4", "5"):
            cp = _checkpoint(arm)
            digest = atlas.compute_livewp_state_digest(**cp)
            opts = dict(
                release_id=self.rid,
                prediction=_predict(cp),
                serving_status="shadow" if arm == "5" else "replay_only",
                **cp,
            )
            key = (self.rid, 91, 97001, arm)
            with patch.object(self.writer, "execute", traced):
                self.assertTrue(atlas.persist_livewp_checkpoint(self.writer, **opts)["inserted"])
                before = execute(query, key).fetchone()
                self.assertEqual(before[0], digest)
                self.assertFalse(
                    atlas.persist_livewp_checkpoint(self.writer, input_state_sha256=digest, **opts)["inserted"]
                )
                self.assertEqual(execute(query, key).fetchone(), before)
            sql, params = inserts[-1]
            # Bypass Python. Change key as well so ON CONFLICT cannot mask a promotion.
            with self.assertRaises(shots.psycopg.errors.CheckViolation):
                execute(
                    sql,
                    tuple(
                        "primary_live" if x == opts["serving_status"] else "new" if x == "45m_HT" else x for x in params
                    ),
                )
            changed = deepcopy(opts)
            changed["input_state"]["events"][1]["is_yellow"] = False
            with self.assertRaises(ml_registry.ReleaseConflictError):
                atlas.persist_livewp_checkpoint(self.writer, **changed)
            self.assertEqual(execute(query, key).fetchone(), before)
        # Pad the lookup with unrelated matches to catch non-indexed access.
        execute(
            """INSERT INTO ml_shadow.live_probability_checkpoints
             SELECT release_id,season_id,i,arm,checkpoint_id,event_revision,serving_status,period_id,
                    checkpoint_at,requested_match_minute,last_event_seq,latest_event_received_at,input_state_sha256,
                    prematch_issue_id,home_score,away_score,red_cards_home,red_cards_away,active_xi_hash,
                    p_home,p_draw,p_away,remaining_home_rate,remaining_away_rate,coverage_status,fallback_reason
             FROM ml_shadow.live_probability_checkpoints CROSS JOIN generate_series(200001,204096) i
             WHERE release_id=%s AND arm='4'""",
            (self.rid,),
        )
        self.db.execute("ANALYZE ml_shadow.live_probability_checkpoints")
        self.plan(execute, query, (self.rid, 91, 97001, "4"), "live_lookup", max_scan=1)
        self.assertEqual(len(self.plans), 3)
        print(json.dumps(dict(pg=self.db.info.server_version, temp_written=self.plans)))
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.transition_release(
                self.db,
                release_id=self.rid,
                scientific_status="revoked",
                permitted_uses=(),
                reason="withdrawn",
                evidence_sha256=_sha("revoked"),
            )
        with self.assertRaises(ml_registry.ReleasePermissionError):
            atlas.persist_livewp_checkpoint(self.writer, **(opts | dict(event_revision=2)))


if __name__ == "__main__":
    unittest.main()
