"""Run strict walk-forward Post-Shot xGOT & Trajectory Finishing evaluation on Opta parquets."""

from __future__ import annotations

import argparse
from dataclasses import asdict
import json
import math
from pathlib import Path
import sys

_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from vega.postshot_xgot import (  # noqa: E402
    TRAJECTORY_FEATURES,
    evaluate_walkforward_xgot,
    extract_framed_shot_features,
)
from vega.shot_trajectory import iter_parquet_dir_events  # noqa: E402


def format_evaluation_markdown(ev) -> str:
    bm, fm = ev.base_metrics, ev.full_metrics
    ll = ev.logloss_delta_ci95
    br = ev.brier_delta_ci95
    sw = ev.swerve_subset_delta
    lines = [
        "# Agonetic — Évaluation Walk-Forward Post-Shot xGOT (+ Trajectoire Opta)",
        "",
        f"- **Train** : `{ev.train_shots}` tirs cadrés non bloqués (saisons `< {ev.split_season_year}`)",
        f"- **Test hors-échantillon** : `{ev.test_shots}` tirs cadrés non bloqués (saisons `>= {ev.split_season_year}`)",
        "",
        "## 1. Performance hors-échantillon (Baseline géométrique vs + Trajectoire)",
        "",
        "| Modèle | Log-Loss | Brier | ROC-AUC | ECE (calib.) |",
        "| --- | ---: | ---: | ---: | ---: |",
        f"| Baseline géométrique (`x, y, goal_y, goal_z, pied, situation`) | `{bm['log_loss']:.6f}` | `{bm['brier']:.6f}` | `{bm['roc_auc']:.5f}` | `{bm['ece']:.5f}` |",
        f"| **+ Trajectoire (`swerve`, `volley`, `lob`, `deflected`)** | **`{fm['log_loss']:.6f}`** | **`{fm['brier']:.6f}`** | **`{fm['roc_auc']:.5f}`** | **`{fm['ece']:.5f}`** |",
        "",
        f"- **Δ Log-Loss (candidat − baseline)** : `{ll['mean_delta']:+.6f}` · IC 95 % bootstrap : `[{ll['ci95_low']:+.6f}, {ll['ci95_high']:+.6f}]`",
        f"- **Δ Brier (candidat − baseline)** : `{br['mean_delta']:+.6f}` · IC 95 % bootstrap : `[{br['ci95_low']:+.6f}, {br['ci95_high']:+.6f}]`",
        f"- **Sous-ensemble tirs enroulés/flottants (`n = {sw['n_shots']}`)** : Log-Loss `{sw['base_log_loss']:.6f}` → `{sw['full_log_loss']:.6f}` (Δ `{sw['delta_ci95']['mean_delta']:+.6f}`, IC 95 % `[{sw['delta_ci95']['ci95_low']:+.6f}, {sw['delta_ci95']['ci95_high']:+.6f}]`)",
        "",
        "## 2. Effet marginal des features de trajectoire (log-odds & odds ratio)",
        "",
        "| Feature | Coeff (log-odds) | Odds Ratio `exp(β)` |",
        "| --- | ---: | ---: |",
    ]
    for feat in TRAJECTORY_FEATURES:
        beta = ev.coefficients_full[feat]
        lines.append(f"| `{feat}` | `{beta:+.4f}` | `{math.exp(beta):.3f}×` |")

    lines.extend(
        [
            "",
            "## 3. Taux de conversion par trajectoire (tirs cadrés test)",
            "",
            "| Trajectoire | Tirs cadrés | Buts | Taux de but | xGOT base | xGOT + traj | Dist. moy. (m) |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ]
    )
    for key, stats in ev.trajectory_conversion_summary.items():
        lines.append(
            f"| `{key}` | {stats['framed_shots']} | {stats['goals']} | {stats['goal_rate'] * 100:.1f}% | "
            f"{stats['mean_xgot_base']:.3f} | {stats['mean_xgot_full']:.3f} | {stats['mean_distance_m']:.1f} |"
        )

    lines.extend(
        [
            "",
            f"## 4. Top spécialistes de l’enroulé (saisons `>= {ev.split_season_year}`, min. 12 enroulés cadrés, régularisés EB)",
            "",
            "| Joueur | Cadrés | Enroulés cadrés | Part enroulés | Buts enroulés | xGOT base | Buts − xGOT | Surperf. EB / tir | Effet dominant |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for row in ev.top_curlers[:15]:
        lines.append(
            f"| {row['player_name']} | {row['framed_shots']} | {row['curled_framed']} | "
            f"{row['curl_share'] * 100:.1f}% | {row['curled_goals']} | {row['curled_xgot_base']:.2f} | "
            f"{row['goals_minus_base_xgot']:+.2f} | `{row['eb_overperf_per_shot']:+.4f}` | `{row['dominant_swerve']}` |"
        )
    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Evaluate walk-forward Post-Shot xGOT with Opta trajectory features.")
    parser.add_argument("--parquet-dir", type=Path, required=True, help="Directory with Opta events_*.parquet files.")
    parser.add_argument("--out-dir", type=Path, required=True, help="Directory to write JSON & Markdown reports.")
    parser.add_argument("--test-min-season-year", type=int, default=2024, help="First test season starting year (default: 2024).")
    parser.add_argument("--l2", type=float, default=10.0, help="L2 regularization strength.")
    parser.add_argument("--bootstrap-resamples", type=int, default=1000, help="Bootstrap resamples for 95%% CI.")
    args = parser.parse_args(argv)

    fixtures, events = iter_parquet_dir_events(args.parquet_dir)
    rows = []
    for ev in events:
        if not ev.get("season"):
            fx = fixtures.get(str(ev.get("match_id") or ""))
            if fx and fx.get("season"):
                ev["season"] = fx["season"]
        feat = extract_framed_shot_features(ev)
        if feat is not None:
            rows.append(feat)

    result = evaluate_walkforward_xgot(
        rows,
        test_min_season_year=args.test_min_season_year,
        l2=args.l2,
        bootstrap_resamples=args.bootstrap_resamples,
    )
    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / "postshot_xgot_eval.json").write_text(
        json.dumps(asdict(result), indent=2, sort_keys=True, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    md = format_evaluation_markdown(result)
    (args.out_dir / "postshot_xgot_eval.md").write_text(md, encoding="utf-8")
    print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
