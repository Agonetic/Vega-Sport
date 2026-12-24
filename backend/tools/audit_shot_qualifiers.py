"""CLI to audit Opta post-shot trajectory qualifiers and export a stratified Golden Set.

Supports three offline/read-only inputs without requiring production RDS credentials:
  1. `--feed-dir /path/to/feed`     Modal `vega-sport-feed` volume (`current.json` + `*.gz`)
  2. `--parquet-dir /path/to/dir`   Directory holding `opta_fixtures.parquet` + `events_*.parquet`
  3. `--events-json /path/to/file`  JSON array or JSONL of raw Opta shot events (for quick tests)

Also prints an RDS-safe SQL query (`--print-rds-sql`) bound on `season_id::smallint` for
auditing `core.match_actions` + `core.match_highlights` directly if needed.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

# Allow running directly via `python3 backend/tools/audit_shot_qualifiers.py` or `python3 -m tools.audit_shot_qualifiers`.
_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from vega.shot_trajectory import (  # noqa: E402
    audit_shot_records,
    iter_feed_volume_events,
    iter_parquet_dir_events,
    select_golden_set,
)

# Strictly scoped to one season_id::smallint for RDS db.t4g.medium partition pruning (W3).
RDS_AUDIT_SQL = r"""-- Audit Opta post-shot trajectory qualifiers for a single season (partition-pruned).
-- Usage: psql "$DATABASE_URL" -v season_id=2025 -f audit.sql
WITH shot_actions AS (
  SELECT
    a.season_id,
    a.match_id,
    a.type_code,
    a.qualifiers,
    (a.qualifiers ~ '(^|[{,;])\s*"?120"?\s*([:,;]|$)') AS has_swerve_left,
    (a.qualifiers ~ '(^|[{,;])\s*"?121"?\s*([:,;]|$)') AS has_swerve_right,
    (a.qualifiers ~ '(^|[{,;])\s*"?122"?\s*([:,;]|$)') AS has_swerve_moving,
    (a.qualifiers ~ '(^|[{,;])\s*"?115"?\s*([:,;]|$)') AS has_rising,
    (a.qualifiers ~ '(^|[{,;])\s*"?116"?\s*([:,;]|$)') AS has_dipping,
    (a.qualifiers ~ '(^|[{,;])\s*"?117"?\s*([:,;]|$)') AS has_lob,
    (a.qualifiers ~ '(^|[{,;])\s*"?133"?\s*([:,;]|$)') AS has_deflected,
    (a.qualifiers ~ '(^|[{,;])\s*"?102"?\s*([:,;]|$)') AS has_goalmouth_y
  FROM core.match_actions a
  WHERE a.season_id = :season_id::smallint
    AND a.type_code IN (13, 14, 15, 16)
    AND a.qualifiers IS NOT NULL
)
SELECT
  count(*)::bigint AS total_opta_shots,
  count(*) FILTER (WHERE type_code = 16)::bigint AS goals,
  count(*) FILTER (WHERE has_swerve_left)::bigint AS swerve_left_120,
  count(*) FILTER (WHERE has_swerve_right)::bigint AS swerve_right_121,
  count(*) FILTER (WHERE has_swerve_moving)::bigint AS swerve_moving_122,
  count(*) FILTER (WHERE has_rising)::bigint AS rising_115,
  count(*) FILTER (WHERE has_dipping)::bigint AS dipping_116,
  count(*) FILTER (WHERE has_lob)::bigint AS lob_117,
  count(*) FILTER (WHERE has_deflected)::bigint AS deflected_133,
  count(*) FILTER (WHERE has_goalmouth_y)::bigint AS with_goalmouth_102,
  count(*) FILTER (
    WHERE EXISTS (
      SELECT 1 FROM core.match_highlights h WHERE h.match_id = shot_actions.match_id
    )
  )::bigint AS shots_with_youtube_highlight
FROM shot_actions;
"""


def _iter_json_events(path: Path):
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        return
    if text.startswith("["):
        data = json.loads(text)
        if not isinstance(data, list):
            raise ValueError("JSON root must be a list of shot events")
        yield from data
        return
    for line in text.splitlines():
        line = line.strip()
        if line:
            yield json.loads(line)


def format_markdown_report(report: dict[str, Any], golden_set: list[dict[str, Any]]) -> str:
    """Format a concise Markdown audit report for Opta post-shot qualifiers and Golden Set."""
    ov = report["overall"]
    lines = [
        "# Agonetic — Audit des qualifiers Opta post-shot (trajectoire de tir)",
        "",
        "## 1. Couverture globale",
        "",
        f"- **Tirs analysés (hors CSC)** : `{ov['shots_total']}` (dont `{ov['goals']}` buts, `{ov['on_target']}` cadrés, `{ov['penalties']}` pénaltys)",
        f"- **Ancres ligne de but (`102`/`103`)** : `{ov['goalmouth_coord_rate'] * 100:.1f}%`",
        f"- **Ancres tirs bloqués (`146`/`147`)** : `{ov['blocked_coord_rate'] * 100:.1f}%`",
        f"- **Tirs déviés (`133`)** : `{ov['deflected_count']}` (`{ov['deflected_rate'] * 100:.1f}%`)",
        "",
        "### Distribution latérale (`120` / `121` / `122`)",
        "",
        "| Classe | Tous les tirs | % | Buts uniquement | % buts |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for cls in ("swerve_left", "swerve_right", "swerve_moving", "straight"):
        cnt = ov["curve_counts"].get(cls, 0)
        rate = ov["curve_rates"].get(cls, 0.0) * 100.0
        gcnt = ov["goal_curve_counts"].get(cls, 0)
        grate = ov["goal_curve_rates"].get(cls, 0.0) * 100.0
        lines.append(f"| `{cls}` | {cnt} | {rate:.2f}% | {gcnt} | {grate:.2f}% |")

    lines.extend(
        [
            "",
            "### Profil vertical (`115` / `116` / `117`) & technique (`108`–`111`)",
            "",
            f"- Vertical : `{json.dumps(ov['vertical_counts'], sort_keys=True)}`",
            f"- Technique : `{json.dumps(ov['technique_counts'], sort_keys=True)}`",
            "",
            "## 2. Couverture par compétition",
            "",
            "| Compétition | Tirs | Buts | `120` swerve_left | `121` swerve_right | `122` moving | `117` lob | Goalmouth (`102`) |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        ]
    )
    for comp, bucket in sorted(report["by_competition"].items()):
        fc = bucket["flag_counts"]
        lines.append(
            f"| `{comp}` | {bucket['shots_total']} | {bucket['goals']} | "
            f"{fc.get('swerve_left', 0)} | {fc.get('swerve_right', 0)} | "
            f"{fc.get('swerve_moving', 0)} | {fc.get('lob', 0)} | "
            f"{bucket['goalmouth_coord_rate'] * 100:.1f}% |"
        )

    lines.extend(
        [
            "",
            "## 3. Contrôle physique Magnus (Pied × Couloir terrain)",
            "",
            "| Pied : Couloir | `swerve_left` | `swerve_right` | `swerve_moving` | `straight` |",
            "| --- | ---: | ---: | ---: | ---: |",
        ]
    )
    for key, counts in sorted(report["magnus_sanity_crosstab"].items()):
        lines.append(
            f"| `{key}` | {counts.get('swerve_left', 0)} | {counts.get('swerve_right', 0)} | "
            f"{counts.get('swerve_moving', 0)} | {counts.get('straight', 0)} |"
        )

    prior = report.get("geometric_prior_benchmark")
    if prior:
        lines.extend(
            [
                "",
                "## 4. Baseline nulle sans vidéo (prior géométrique pied + couloir)",
                "",
                f"- Évaluée sur `{prior['covered']}` tirs non-pénalty (`swerve_left` / `swerve_right` / `straight`)",
                f"- **Accuracy** : `{prior['accuracy'] * 100:.2f}%` · **Macro-F1** : `{prior['macro_f1']:.4f}` · **Cohen's κ** : `{prior['cohen_kappa']:.4f}`",
                "- Tout modèle vidéo (VLM ou tracking ballon) devra battre nettement ce Macro-F1 et ce κ sur le Golden Set.",
            ]
        )

    gs_counts: dict[str, int] = {}
    for row in golden_set:
        label = "lob" if row.get("opta_vertical_label") == "lob" else row.get("opta_curve_label", "straight")
        gs_counts[label] = gs_counts.get(label, 0) + 1
    lines.extend(
        [
            "",
            f"## 5. Golden Set sélectionné ({len(golden_set)} tirs)",
            "",
            f"- Répartition stratifiée : `{json.dumps(gs_counts, sort_keys=True)}`",
            "",
            "| ID | Match | Date | Joueur | Min | Issue | Pied | Opta Curve | Vertical | Dist (m) | Prior |",
            "| --- | --- | --- | --- | ---: | --- | --- | --- | --- | ---: | --- |",
        ]
    )
    for row in golden_set[:50]:
        match_label = (
            f"{row.get('home_team') or '?'} vs {row.get('away_team') or '?'}"
            if row.get("home_team") or row.get("away_team")
            else str(row.get("match_id") or "")
        )
        player_label = row.get("player_name") or row.get("player_id") or "—"
        dist = row.get("anchors_m", {}).get("distance_m")
        dist_txt = f"{dist:.1f}" if isinstance(dist, (int, float)) else "—"
        minute_val = row.get("minute")
        minute_txt = f"{int(round(float(minute_val)))}'" if isinstance(minute_val, (int, float)) else "—"
        date_txt = str(row.get("match_date") or "—").removesuffix("Z")
        lines.append(
            f"| `{row['golden_id']}` | {match_label} | {date_txt} | {player_label} | "
            f"{minute_txt} | {row.get('outcome')} | {row.get('body_part') or '—'} | "
            f"`{row.get('opta_curve_label')}` | `{row.get('opta_vertical_label')}` | "
            f"{dist_txt} | `{row.get('prior_curve_pred')}` |"
        )
    lines.append("")
    return "\n".join(lines)


def run_audit(
    *,
    feed_dir: Path | None = None,
    parquet_dir: Path | None = None,
    events_json: Path | None = None,
    out_dir: Path,
    target_size: int = 40,
    seed: int = 20261217,
    min_date: str | None = None,
) -> dict[str, Any]:
    chosen = [p is not None for p in (feed_dir, parquet_dir, events_json)]
    if sum(chosen) != 1:
        raise ValueError("Provide exactly one of --feed-dir, --parquet-dir, or --events-json")

    if feed_dir is not None:
        fixtures, events = iter_feed_volume_events(feed_dir)
    elif parquet_dir is not None:
        fixtures, events = iter_parquet_dir_events(parquet_dir)
    else:
        assert events_json is not None
        fixtures, events = {}, _iter_json_events(events_json)

    report, candidates = audit_shot_records(
        events,
        fixture_index=fixtures,
        collect_candidates=True,
        min_candidate_date=min_date,
    )
    golden_set = select_golden_set(candidates, target_size=target_size, seed=seed, min_date=min_date)

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "audit_report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    (out_dir / "golden_set.json").write_text(
        json.dumps(golden_set, indent=2, sort_keys=True, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    md = format_markdown_report(report, golden_set)
    (out_dir / "audit_report.md").write_text(md, encoding="utf-8")

    return {
        "shots_total": report["overall"]["shots_total"],
        "goals": report["overall"]["goals"],
        "curve_counts": report["overall"]["curve_counts"],
        "golden_set_size": len(golden_set),
        "out_dir": str(out_dir),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit Opta F24 post-shot trajectory qualifiers.")
    parser.add_argument("--feed-dir", type=Path, default=None, help="Path to Modal vega-sport-feed dump.")
    parser.add_argument("--parquet-dir", type=Path, default=None, help="Path to directory of Opta parquets.")
    parser.add_argument("--events-json", type=Path, default=None, help="Path to JSON/JSONL shot events.")
    parser.add_argument("--out-dir", type=Path, default=Path("scratch/shot_trajectory_audit"), help="Output directory.")
    parser.add_argument("--target-size", type=int, default=40, help="Stratified Golden Set size (default: 40).")
    parser.add_argument("--seed", type=int, default=20261217, help="Deterministic sampling seed.")
    parser.add_argument("--min-date", type=str, default=None, help="Minimum ISO match date for Golden Set (e.g. 2025-08-01).")
    parser.add_argument("--print-rds-sql", action="store_true", help="Print guardrail-safe RDS audit SQL and exit.")
    args = parser.parse_args(argv)

    if args.print_rds_sql:
        print(RDS_AUDIT_SQL)
        return 0

    summary = run_audit(
        feed_dir=args.feed_dir,
        parquet_dir=args.parquet_dir,
        events_json=args.events_json,
        out_dir=args.out_dir,
        target_size=args.target_size,
        seed=args.seed,
        min_date=args.min_date,
    )
    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
