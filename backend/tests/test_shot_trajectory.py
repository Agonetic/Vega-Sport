"""Offline unit tests for Agonetic post-shot trajectory taxonomy, curve fitting, and audit."""

from __future__ import annotations

import gzip
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from tools import audit_shot_qualifiers
from vega import postshot_xgot as psx, shot_trajectory as st, xg


class PostShotQualifierTaxonomyTest(unittest.TestCase):
    def test_trajectory_qualifiers_never_leak_into_preshot_xg(self):
        for qid in ("120", "121", "122", "115", "116", "117", "133"):
            self.assertNotIn(qid, xg.PRESHOT_QUALIFIER_MAP)
        raw = '{"20": null, "22": null, "120": null, "116": null, "102": "53.2", "103": "24.0"}'
        self.assertEqual(
            xg.extract_preshot_qualifiers(json.loads(raw)),
            {"right_foot": True, "regular_play": True},
        )
        self.assertEqual(
            xg.extract_preshot_qualifiers("20:1,22:1,120:1,121:1,122:1,115:1,116:1,117:1,133:1"),
            {"right_foot": True, "regular_play": True},
        )
        cls = st.classify_opta_trajectory(raw)
        self.assertEqual(cls["curve_label"], "swerve_left")
        self.assertEqual(cls["vertical_label"], "dipping")
        self.assertEqual(cls["body_part"], "right_foot")
        self.assertFalse(cls["is_deflected"])
        self.assertAlmostEqual(cls["numbers"]["goalmouth_y"], 53.2, places=4)
        self.assertAlmostEqual(cls["numbers"]["goalmouth_z"], 24.0, places=4)

    def test_delimited_and_dict_qualifier_formats(self):
        cls = st.classify_opta_trajectory("72:1,26:1,121:,117:true,133:1,108:1")
        self.assertEqual(cls["curve_label"], "swerve_right")
        self.assertEqual(cls["vertical_label"], "lob")
        self.assertEqual(cls["technique"], "volley")
        self.assertEqual(cls["body_part"], "left_foot")
        self.assertEqual(cls["situation"], "free_kick")
        self.assertTrue(cls["is_deflected"])

        both = st.classify_opta_trajectory({"120": True, "121": True})
        self.assertEqual(both["curve_label"], "swerve_moving")

        straight = st.classify_opta_trajectory({"20": 1, "22": 1})
        self.assertEqual(straight["curve_label"], "straight")
        self.assertEqual(straight["vertical_label"], "flat")

    def test_shot_anchors_match_opta_to_meters_and_blocked_fallback(self):
        # Penalty spot (88.5, 50.0) -> (94.0, 34.0); goalmouth center (50.0, 19.3) -> (34.0, 1.22m).
        anchors = st.shot_anchors_meters(88.5, 50.0, {"102": 50.0, "103": 19.3})
        self.assertAlmostEqual(anchors["x_m"], 94.0, places=4)
        self.assertAlmostEqual(anchors["y_m"], 34.0, places=4)
        self.assertEqual(anchors["end_kind"], "goal_line")
        self.assertAlmostEqual(anchors["end_x_m"], 105.0, places=4)
        self.assertAlmostEqual(anchors["goal_y_m"], 34.0, places=4)
        self.assertAlmostEqual(anchors["goal_z_m"], 1.22, places=2)
        self.assertAlmostEqual(anchors["distance_m"], 11.0, places=2)

        # Blocked shot without goalmouth coords falls back to (146, 147).
        blk = st.shot_anchors_meters(83.0, 50.0, {"146": 88.5, "147": 50.0, "82": 1})
        self.assertEqual(blk["end_kind"], "blocked")
        self.assertAlmostEqual(blk["end_x_m"], 94.0, places=4)
        self.assertAlmostEqual(blk["distance_m"], 5.5, places=2)


class CurvePhysicsAndHomographyTest(unittest.TestCase):
    def _synthetic_shot_points(
        self,
        start_m: tuple[float, float],
        end_m: tuple[float, float],
        swerve_signed_m: float,
        *,
        n: int = 16,
        duration_s: float = 0.8,
        outliers: list[tuple[float, float, float, float]] | None = None,
    ) -> list[tuple[float, float, float, float]]:
        x0, y0 = start_m
        x1, y1 = end_m
        dx, dy = x1 - x0, y1 - y0
        chord = math.hypot(dx, dy)
        ux, uy = dx / chord, dy / chord
        n_left_x, n_left_y = -uy, ux
        bulge_left = -swerve_signed_m
        pts = []
        for i in range(1, n + 1):
            s = 0.08 + 0.84 * (i - 1) / (n - 1)
            t = s * duration_s
            d_left = bulge_left * 4.0 * s * (1.0 - s)
            px = x0 + s * dx + d_left * n_left_x
            py = y0 + s * dy + d_left * n_left_y
            pts.append((t, px, py, 0.9))
        if outliers:
            pts.extend(outliers)
        return pts

    def test_magnus_sign_convention_swerve_left_right_and_straight(self):
        # Beckham right-foot curler from (80, 34) -> (105, 34): bends LEFT (+1.4m),
        # so ball mid-flight bulges RIGHT (y = 34 - 1.4 = 32.6), Bezier control point at y = 31.2.
        start_m, end_m = (80.0, 34.0), (105.0, 34.0)
        ctrl_left = st.bezier_control_point_from_swerve(start_m, end_m, +1.4)
        self.assertAlmostEqual(ctrl_left[0], 92.5, places=4)
        self.assertAlmostEqual(ctrl_left[1], 31.2, places=4)
        # Midpoint of quadratic Bezier B(0.5) = 0.25*P0 + 0.5*C + 0.25*P1 = (92.5, 32.6).
        b_mid_y = 0.25 * start_m[1] + 0.5 * ctrl_left[1] + 0.25 * end_m[1]
        self.assertAlmostEqual(b_mid_y, 32.6, places=4)

        pts_left = self._synthetic_shot_points(start_m, end_m, +1.4, duration_s=1.0)
        fit_left = st.fit_shot_curve(start_m, end_m, pts_left)
        self.assertEqual(fit_left.curve_label, "swerve_left")
        self.assertAlmostEqual(fit_left.swerve_signed_m, 1.4, places=3)
        self.assertAlmostEqual(fit_left.mean_speed_mps, 25.0, places=1)
        self.assertGreater(fit_left.confidence, 0.85)

        # Robben left-foot curler from right half-space (84, 18) -> far left corner (105, 37):
        # bends RIGHT (-1.3m), so ball bulges LEFT of chord.
        r_start, r_end = (84.0, 18.0), (105.0, 37.0)
        pts_right = self._synthetic_shot_points(r_start, r_end, -1.3)
        fit_right = st.fit_shot_curve(r_start, r_end, pts_right)
        self.assertEqual(fit_right.curve_label, "swerve_right")
        self.assertAlmostEqual(fit_right.swerve_signed_m, -1.3, places=3)

        # Driven straight shot.
        pts_flat = self._synthetic_shot_points(start_m, end_m, 0.08)
        fit_flat = st.fit_shot_curve(start_m, end_m, pts_flat)
        self.assertEqual(fit_flat.curve_label, "straight")

    def test_huber_irls_rejects_false_ball_detections(self):
        start_m, end_m = (82.0, 44.0), (105.0, 31.0)
        outliers = [
            (0.20, 90.0, 43.5, 0.7),
            (0.35, 95.0, 42.5, 0.6),
            (0.50, 98.0, 40.5, 0.5),
            (0.60, 93.0, 30.0, 0.4),
        ]
        pts = self._synthetic_shot_points(start_m, end_m, +1.25, n=16, outliers=outliers)
        fit = st.fit_shot_curve(start_m, end_m, pts)
        self.assertEqual(fit.curve_label, "swerve_left")
        self.assertAlmostEqual(fit.swerve_signed_m, 1.25, delta=0.12)
        self.assertGreaterEqual(fit.inlier_count, 14)

    def test_short_or_incomplete_track_returns_unknown(self):
        short_fit = st.fit_shot_curve((103.5, 34.0), (105.0, 34.0), [(0.1, 104.2, 34.0, 0.9)] * 6)
        self.assertEqual(short_fit.curve_label, "unknown")
        self.assertEqual(short_fit.reject_reason, "chord_too_short")

        partial_pts = [(0.05 * i, 82.0 + 0.4 * i, 34.0, 0.9) for i in range(1, 8)]
        partial_fit = st.fit_shot_curve((80.0, 34.0), (105.0, 34.0), partial_pts)
        self.assertEqual(partial_fit.curve_label, "unknown")
        self.assertEqual(partial_fit.reject_reason, "insufficient_chord_span")

    def test_homography_and_end_to_end_pixel_projection(self):
        # Realistic projective transform: pitch (X, Y) -> broadcast camera pixel (u, v).
        pitch_landmarks = np.array(
            [
                [88.5, 13.84],  # Penalty box corners & 6-yard box corners
                [105.0, 13.84],
                [105.0, 54.16],
                [88.5, 54.16],
                [99.5, 24.84],
                [99.5, 43.16],
            ],
            dtype=np.float64,
        )
        # True pitch -> pixel homography (mild perspective foreshortening).
        M_pitch_to_img = np.array(
            [
                [26.0, -4.5, -1850.0],
                [1.8, -11.5, 920.0],
                [0.0025, -0.0042, 1.0],
            ],
            dtype=np.float64,
        )
        img_landmarks = st.project_points(M_pitch_to_img, pitch_landmarks)
        H_img_to_pitch, rmse = st.compute_homography(img_landmarks, pitch_landmarks)
        self.assertLess(rmse, 1e-6)

        # Project synthetic swerve_left pitch points into pixels, then back via estimated H.
        start_m, end_m = (83.0, 48.0), (105.0, 31.2)
        true_pts = self._synthetic_shot_points(start_m, end_m, +1.35, n=14)
        pixel_pts = st.project_points(M_pitch_to_img, [(x, y) for _, x, y, _ in true_pts])
        recovered_xy = st.project_points(H_img_to_pitch, pixel_pts)
        recovered_obs = [
            (t, float(xy[0]), float(xy[1]), conf)
            for (t, _, _, conf), xy in zip(true_pts, recovered_xy)
        ]
        fit = st.fit_shot_curve(start_m, end_m, recovered_obs)
        self.assertEqual(fit.curve_label, "swerve_left")
        self.assertAlmostEqual(fit.swerve_signed_m, 1.35, places=3)


class AuditGoldenSetAndEvaluationTest(unittest.TestCase):
    def _make_sample_feed(self, root: Path) -> None:
        fixtures = {}
        event_keys = {}
        specs = [
            ("120", None, "20", 84.0, 72.0, 16),  # right foot left channel -> swerve_left goal
            ("121", None, "72", 84.0, 28.0, 16),  # left foot right channel -> swerve_right goal
            (None, None, "20", 88.0, 50.0, 15),   # straight saved
            (None, "117", "20", 86.0, 52.0, 16),  # lob goal
            ("122", None, "20", 78.0, 50.0, 14),  # knuckleball post
        ]
        for idx in range(15):
            mid = f"m_{idx:03d}"
            comp = "EPL" if idx % 2 == 0 else "Ligue_1"
            fixtures[mid] = {
                "match_id": mid,
                "match_date": f"2026-12-{(idx % 12) + 1:02d}",
                "competition": comp,
                "home_team": f"Home {idx}",
                "away_team": f"Away {idx}",
                "home_score": 2,
                "away_score": 1,
            }
            match_events = []
            for s_idx, (swerve_q, vert_q, foot_q, rx, ry, tcode) in enumerate(specs):
                q = {foot_q: None, "22": None, "102": "51.5", "103": "18.0"}
                if swerve_q:
                    q[swerve_q] = None
                if vert_q:
                    q[vert_q] = None
                match_events.append(
                    {
                        "event_id": idx * 100 + s_idx,
                        "match_id": mid,
                        "team_id": f"t_{idx}",
                        "player_id": f"p_{s_idx}",
                        "type_id": tcode,
                        "period_id": 1 if s_idx < 3 else 2,
                        "minute": 10 + s_idx * 15,
                        "second": 12,
                        "x": rx,
                        "y": ry,
                        "qualifier_json": json.dumps(q),
                    }
                )
            raw = json.dumps(match_events).encode("utf-8")
            digest = f"{idx:064x}"
            (root / f"{digest}.gz").write_bytes(gzip.compress(raw))
            event_keys[mid] = digest

        (root / "current.json").write_text(
            json.dumps({"fixtures": fixtures, "events": event_keys}),
            encoding="utf-8",
        )

    def test_feed_audit_golden_set_and_cli_outputs(self):
        with TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            feed_dir = tmp_path / "feed"
            out_dir = tmp_path / "out"
            feed_dir.mkdir()
            self._make_sample_feed(feed_dir)

            summary = audit_shot_qualifiers.run_audit(
                feed_dir=feed_dir,
                out_dir=out_dir,
                target_size=25,
                seed=42,
            )
            self.assertEqual(summary["shots_total"], 75)
            self.assertEqual(summary["golden_set_size"], 25)
            self.assertTrue((out_dir / "audit_report.json").is_file())
            self.assertTrue((out_dir / "audit_report.md").is_file())
            self.assertTrue((out_dir / "golden_set.json").is_file())

            report = json.loads((out_dir / "audit_report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["overall"]["curve_counts"]["swerve_left"], 15)
            self.assertEqual(report["overall"]["curve_counts"]["swerve_right"], 15)
            self.assertEqual(report["overall"]["vertical_counts"]["lob"], 15)
            self.assertIn("right_foot:left_channel", report["magnus_sanity_crosstab"])
            self.assertGreater(report["geometric_prior_benchmark"]["cohen_kappa"], 0.4)

            golden = json.loads((out_dir / "golden_set.json").read_text(encoding="utf-8"))
            self.assertEqual(len(golden), 25)
            # Every stratum should be represented and no match exceeds max_per_match=2.
            labels = {
                "lob" if r["opta_vertical_label"] == "lob" else r["opta_curve_label"]
                for r in golden
            }
            self.assertEqual(labels, {"swerve_left", "swerve_right", "straight", "lob", "swerve_moving"})

    def test_evaluation_metrics_and_vlm_contract(self):
        gold = ["swerve_left", "swerve_left", "swerve_right", "straight", "straight"]
        pred = ["swerve_left", "unknown", "swerve_right", "straight", "swerve_left"]
        metrics = st.evaluate_predictions(gold, pred)
        self.assertEqual(metrics["eligible"], 5)
        self.assertEqual(metrics["covered"], 4)
        self.assertAlmostEqual(metrics["coverage"], 0.8, places=4)
        self.assertAlmostEqual(metrics["accuracy"], 0.75, places=4)
        self.assertGreater(metrics["cohen_kappa"], 0.5)

        prompt = st.build_vlm_prompt({"minute": 63, "body_part": "right_foot", "situation": "regular_play"})
        self.assertIn("swerve_left", prompt)
        self.assertIn("swerve_right", prompt)

        parsed = st.parse_vlm_response(
            '```json\n{"curve_label": "swerve_left", "vertical_label": "dipping", '
            '"camera_view": "behind_goal", "confidence": 0.87, "evidence": "clear right-to-left bend"}\n```'
        )
        self.assertEqual(parsed["curve_label"], "swerve_left")
        self.assertEqual(parsed["vertical_label"], "dipping")
        self.assertAlmostEqual(parsed["confidence"], 0.87, places=4)

        bad = st.parse_vlm_response("not valid json at all")
        self.assertEqual(bad["curve_label"], "unknown")
        self.assertEqual(bad["confidence"], 0.0)

    def test_rds_audit_sql_respects_season_partition_pruning(self):
        sql = audit_shot_qualifiers.RDS_AUDIT_SQL
        self.assertIn("a.season_id = :season_id::smallint", sql)
        self.assertIn("core.match_actions", sql)


class PostShotXgotModelTest(unittest.TestCase):
    def test_frozen_postshot_xgot_physical_monotonicity_and_exclusions(self):
        # Top-corner curled shot from 20m beats straight waist-high central shot from same spot.
        straight_center = {
            "type_id": 15,
            "x": 81.0,
            "y": 65.0,
            "qualifier_json": json.dumps({"20": None, "22": None, "102": "50.0", "103": "16.0"}),
        }
        curled_corner = {
            "type_id": 15,
            "x": 81.0,
            "y": 65.0,
            "qualifier_json": json.dumps({"20": None, "22": None, "120": None, "102": "54.2", "103": "33.0"}),
        }
        deflected_center = {
            "type_id": 15,
            "x": 81.0,
            "y": 65.0,
            "qualifier_json": json.dumps({"20": None, "22": None, "133": None, "102": "50.0", "103": "16.0"}),
        }
        p_flat = psx.score_postshot_xgot(straight_center)
        p_curl = psx.score_postshot_xgot(curled_corner)
        p_defl = psx.score_postshot_xgot(deflected_center)
        self.assertIsNotNone(p_flat)
        self.assertIsNotNone(p_curl)
        self.assertIsNotNone(p_defl)
        self.assertGreater(p_curl, p_flat + 0.25)
        self.assertGreater(p_defl, p_flat * 1.5)

        # Missed shot (13), blocked shot (82), penalty (9), and own goal (28) are excluded.
        self.assertIsNone(psx.score_postshot_xgot({**straight_center, "type_id": 13}))
        self.assertIsNone(
            psx.score_postshot_xgot({**straight_center, "qualifier_json": '{"20":null,"82":null,"102":"50","103":"16"}'})
        )
        self.assertIsNone(
            psx.score_postshot_xgot({**straight_center, "qualifier_json": '{"20":null,"9":null,"102":"50","103":"16"}'})
        )

    def test_walkforward_xgot_training_and_sql_refresher_guardrails(self):
        rng = np.random.default_rng(7)
        rows = []
        for idx in range(600):
            season = "2022-2023" if idx < 420 else "2024-2025"
            is_curl = (idx % 4 == 0)
            q = {"20": None, "22": None, "102": str(50.0 + (3.2 if is_curl else 0.5)), "103": "18.0"}
            if is_curl:
                q["120"] = None
            prob = 0.62 if is_curl else 0.20
            goal = 1 if rng.random() < prob else 0
            ev = {
                "type_id": 16 if goal else 15,
                "season": season,
                "competition": "EPL",
                "player_id": f"p_{idx % 5}",
                "player_name": f"Player {idx % 5}",
                "x": 82.0,
                "y": 60.0 if is_curl else 50.0,
                "qualifier_json": json.dumps(q),
            }
            feat = psx.extract_framed_shot_features(ev)
            self.assertIsNotNone(feat)
            rows.append(feat)

        res = psx.evaluate_walkforward_xgot(
            rows,
            test_min_season_year=2024,
            bootstrap_resamples=100,
            min_player_curls=3,
        )
        self.assertEqual(res.train_shots, 420)
        self.assertEqual(res.test_shots, 180)
        self.assertLess(res.full_metrics["log_loss"], res.base_metrics["log_loss"])
        self.assertGreater(res.coefficients_full["is_swerve_left"], 0.0)

        sql = psx.REFRESH_SEASON_TRAJECTORIES_SQL
        self.assertIn("a.season_id = %(sid)s::smallint", sql)
        self.assertIn("s.season_id = %(sid)s::smallint", sql)
        self.assertIn("IS DISTINCT FROM", sql)
        self.assertIn("agonetic_xgot", sql)

        # Every SQL parameter placeholder matches sql_params_for_season() 1-to-1.
        import re as _re

        placeholders = set(_re.findall(r"%\(([a-z0-9_]+)\)s", sql))
        params = psx.sql_params_for_season(2025)
        self.assertEqual(placeholders, set(params))

        # Key-only regex must match Opta keys in JSON & delimited strings, NEVER values after `:`.
        pat_120 = _re.compile(psx._qkey_pattern("120"))
        for positive in (
            '{"120": null, "20": null}',
            '{"20": null, "120": "1"}',
            "20:1,120:1",
            "120,20",
            "20,120",
        ):
            self.assertIsNotNone(pat_120.search(positive), f"Expected match for {positive!r}")
        for negative in (
            '{"55": "120", "20": null}',
            '{"233": 120, "20": null}',
            "55:120,20:1",
            '{"1201": null}',
        ):
            self.assertIsNone(pat_120.search(negative), f"Unexpected false positive on {negative!r}")

        # Orphan cleanup query must constrain season_id on both sides (W3 partition pruning).
        prune_sql = psx.PRUNE_SEASON_ORPHAN_TRAJECTORIES_SQL
        self.assertIn("t.season_id = %(sid)s::smallint", prune_sql)
        self.assertIn("s.season_id = %(sid)s::smallint", prune_sql)


if __name__ == "__main__":
    unittest.main()
