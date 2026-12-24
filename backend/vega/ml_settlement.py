"""Evaluator-only paired settlement for the frozen J2 and T60 experiment.

--evidence accepts a JSON object with optional outcomes, odds and predictions
arrays. Each row uses the corresponding ml_ledger.record_* keywords with UTC
timestamps. Without it, settle the already ingested prefix. Use the independent
V2_ML_EVALUATOR_DATABASE_URL, V2_ML_EVALUATOR_KEY_ID, V2_ML_EVALUATOR_KEY_HEX
and V2_ML_ARCHIVE_BUCKET, or --archive-dir for a disposable archive.
"""

import argparse
from collections import defaultdict
from datetime import date, datetime, timezone
import json
import math
from pathlib import Path
from uuid import UUID

from psycopg.rows import dict_row

from . import ml_archive, ml_evaluation as evaluation, ml_grid, ml_ledger, ml_registry, ml_runtime

VERSION = "common_0_10_plus_v1"
SYSTEMS = ml_ledger.FORECAST_SYSTEMS

# Query only the current primary page. An event links the precise earlier J2
# record. Neither a different schedule nor an unrelated missed arm is eligible.
FALLBACK_SQL = """
    SELECT DISTINCT ON (t.opportunity_id,i.system_id)
           t.opportunity_id,i.system_id,i.grid_rows,i.grid_cols,i.grid_sha256,i.grid_payload,
           i.p_home,i.p_draw,i.p_away,i.p_over_25,i.p_btts
    FROM ml_shadow.forecast_opportunities t
    JOIN ml_shadow.forecast_opportunity_events ev ON ev.opportunity_id=t.opportunity_id
      AND ev.event_type='missed' AND ev.reason_code='MISSING_CONFIRMED_XI' AND ev.recorded_at<=%(asof)s
    JOIN ml_shadow.forecast_issues i ON i.record_sha256=ev.evidence_sha256 AND i.system_id=ev.system_id
      AND i.experiment_id=t.experiment_id AND i.season_id=t.season_id AND i.match_id=t.match_id
      AND i.horizon='J2' AND i.is_canonical_primary AND i.fallback_code IS NULL AND i.fallback_model_id IS NULL
    JOIN ml_shadow.forecast_opportunities j ON j.opportunity_id=i.opportunity_id
      AND j.schedule_revision=t.schedule_revision AND j.schedule_snapshot_sha256=t.schedule_snapshot_sha256
      AND j.scheduled_kickoff_at=t.scheduled_kickoff_at
    WHERE t.opportunity_id=ANY(%(ids)s) AND t.horizon='T60'
      AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events e WHERE e.opportunity_id=j.opportunity_id
                      AND e.recorded_at<=%(asof)s AND e.event_type=ANY(%(exclude)s))
    ORDER BY t.opportunity_id,i.system_id,ev.event_id
"""

# Keep closing snapshots strictly before kickoff and separate from both issue-time benchmarks.
BENCHMARK_SQL = """
    SELECT o.opportunity_id,b.*
    FROM ml_shadow.forecast_opportunities o
    CROSS JOIN LATERAL (
        (SELECT DISTINCT ON (bookmaker) 'odds' AS kind,bookmaker AS provider,
                p_home_novig AS ph,p_draw_novig AS pd,p_away_novig AS pa,
                NULL::float8 AS p_over_25,NULL::float8 AS p_btts
         FROM ml_shadow.forecast_benchmark_odds
         WHERE season_id=o.season_id AND match_id=o.match_id AND horizon=o.horizon
           AND captured_at<=o.target_issue_at AND recorded_at<=%(asof)s
         ORDER BY bookmaker,captured_at DESC)
        UNION ALL
        (SELECT DISTINCT ON (bookmaker) 'closing' AS kind,bookmaker AS provider,
                p_home_novig AS ph,p_draw_novig AS pd,p_away_novig AS pa,
                NULL::float8 AS p_over_25,NULL::float8 AS p_btts
         FROM ml_shadow.forecast_benchmark_odds
         WHERE season_id=o.season_id AND match_id=o.match_id AND horizon='closing'
           AND captured_at<o.scheduled_kickoff_at AND recorded_at<=%(asof)s
         ORDER BY bookmaker,captured_at DESC)
        UNION ALL
        (SELECT DISTINCT ON (provider) 'predictions',provider,p_home,p_draw,p_away,p_over_25,p_btts
         FROM ml_shadow.forecast_benchmark_predictions
         WHERE season_id=o.season_id AND match_id=o.match_id AND horizon=o.horizon
           AND captured_at<=o.target_issue_at AND recorded_at<=%(asof)s
         ORDER BY provider,captured_at DESC)
    ) b WHERE o.opportunity_id=ANY(%(ids)s)
    ORDER BY o.target_issue_at,o.opportunity_id,b.kind,b.provider
"""


def _now(conn):
    return conn.execute("SELECT clock_timestamp()").fetchone()[0].astimezone(timezone.utc)


def _ingest(conn, evidence, now):
    if not isinstance(evidence, dict) or evidence.keys() - {"outcomes", "odds", "predictions"}:
        raise ValueError("Unexpected settlement evidence")
    for key, stamp, record in (("outcomes", "observed_at", ml_ledger.record_match_outcome),
                               ("odds", "captured_at", ml_ledger.record_benchmark_odds),
                               ("predictions", "captured_at", ml_ledger.record_benchmark_prediction)):
        for row in evidence.get(key, []):
            at = datetime.fromisoformat(row[stamp])
            if at.utcoffset() is None or at > now:
                raise ValueError("Future or undated evaluator evidence")
            if any(isinstance(v, float) and not math.isfinite(v) for v in row.values()):
                raise ValueError("Non-finite settlement evidence")
            record(conn, **dict(row, **{stamp: at}))


class Benchmark:
    """Independent 1X2 calibration and proper scores on the available markets."""
    def __init__(self):
        self.stats = evaluation.CohortScores(("ll_1x2", "brier_1x2"))
        self.binary = defaultdict(lambda: [0., 0])
        self.market = evaluation.CohortScores(("ll_1x2", "brier_1x2"))
        self.models = {s: evaluation.CohortScores(("ll_1x2", "brier_1x2")) for s in SYSTEMS}
        self.blocks = {s: [evaluation.CalendarBlocks(b) for b in (14, 7)] for s in SYSTEMS}

    def add(self, row, outcome, pair=None):
        h, a = outcome["home_goals_90"], outcome["away_goals_90"]
        raw = [max(evaluation.MARKET_EPS, row[k]) for k in ("ph", "pd", "pa")]
        p = tuple(v / sum(raw) for v in raw)
        losses = (ml_grid.outcome_1x2_log_loss(*p, h, a), ml_grid.brier_1x2(*p, h, a))
        self.stats.add(dict(outcome, scoring_1x2=p), losses)
        if pair is not None:
            self.market.add(dict(outcome, scoring_1x2=p), losses)
            for model in pair:
                system = model["system_id"]
                self.models[system].add(model, model["paired_1x2"])
                for block in self.blocks[system]:
                    block.add(model["scheduled_kickoff_at"], model["paired_1x2"][0] - losses[0])
        for key, field, actual in (("ll_ou25", "p_over_25", h+a >= 3), ("ll_btts", "p_btts", h*a > 0)):
            if row[field] is not None:
                p_yes = min(1. - evaluation.MARKET_EPS, max(evaluation.MARKET_EPS, row[field]))
                self.binary[key][0] += ml_grid.binary_log_loss(p_yes, actual)
                self.binary[key][1] += 1

    def summary(self):
        result = self.stats.summary()
        result["paired"] = {
            s: dict(n=self.market.n, market=self.market.summary(), model=self.models[s].summary(),
                    delta_ll_1x2={f"b{b.days}d": b.interval() for b in self.blocks[s]})
            for s in SYSTEMS
        }
        for key, (total, count) in self.binary.items():
            result[key] = total / count
            result[key + "_n"] = count
        return result


def _validate_pair(pair):
    for row, dimension, tail in zip(pair, (17, 11), ("truncate_and_renormalize", "tail_bin_lumped")):
        if row["issue_id"] and (row["grid_rows"], row["grid_cols"], row["tail_policy"]) != (dimension, dimension, tail):
            raise ValueError("Unexpected native support or tail policy")
    left, right = pair
    if all(r["issue_id"] for r in pair) and any(left[k] != right[k] for k in (
            "latest_observation_at", "latest_available_at", "lineup_snapshot_sha256")):
        raise ValueError("Unequal evidence cutoffs for paired primary issues")


def _inventory(pair):
    """Keep schedule exclusions and both arms, including published issues later withdrawn."""
    def stamp(t):
        return t.astimezone(timezone.utc).isoformat(timespec="microseconds")

    first = pair[0]
    arms = {}
    for row in pair:
        reason = row["classification"]
        arm = dict(eligible=reason not in ("EXCLUDED_POSTPONED_OR_REPLACED", "EXCLUDED_CANCELLED"),
                   reason=reason, issue_id=None)
        if row["issue_id"] is not None:
            arm.update(issue_id=str(row["issue_id"]), release_id=str(row["release_id"]),
                       issued_at=stamp(row["issued_at"]), available_at=stamp(row["latest_available_at"]),
                       observed_at=stamp(row["latest_observation_at"]),
                       record_sha256=bytes(row["record_sha256"]).hex(), grid_sha256=bytes(row["grid_sha256"]).hex())
        arms[row["system_id"]] = arm
    return dict(opportunity_id=str(first["opportunity_id"]), season_id=first["season_id"],
                match_id=first["match_id"], competition=str(first["competition_id"]),
                opened=stamp(first["window_open_at"]), deadline=stamp(first["target_issue_at"]),
                kickoff=stamp(first["scheduled_kickoff_at"]), paired=all("paired_1x2" in row for row in pair), arms=arms)


def _horizon(conn, experiment, horizon, asof, batch_size):
    benchmarks = {key: defaultdict(Benchmark) for key in ("odds", "closing", "predictions")}
    fallback = {system: evaluation.CohortScores() for system in SYSTEMS}
    bounds = {"first": None, "last": None}
    inventory = []

    def visit(page):
        outcomes = {}
        matched = {}
        missing = set()
        for pair in page:
            _validate_pair(pair)
            inventory.append(_inventory(pair))
            day = pair[0]["scheduled_kickoff_at"].astimezone(timezone.utc).date().isoformat()
            bounds["first"] = min(bounds["first"] or day, day)
            bounds["last"] = max(bounds["last"] or day, day)
            if all("paired_1x2" in row for row in pair):
                matched[pair[0]["opportunity_id"]] = pair
            for row in pair:
                if (row["status"] != "finished" or not row["regulation_complete"]
                        or row["event_type"] not in (None, "closed", "missed")):
                    continue
                oid = row["opportunity_id"]
                outcomes[oid] = {k: row[k] for k in ("regulation_complete", "home_goals_90", "away_goals_90")}
                if row["issue_id"] is None and row["reason_code"] == ml_ledger.MISSING_CONFIRMED_XI_FALLBACK:
                    missing.add((oid, row["system_id"]))
        if not outcomes:
            return
        params = dict(ids=list(outcomes), asof=asof)
        with conn.cursor(row_factory=dict_row) as cur:
            for row in cur.execute(BENCHMARK_SQL, params):
                oid = row["opportunity_id"]
                benchmarks[row["kind"]][row["provider"]].add(row, outcomes[oid], matched.get(oid))
            if missing and horizon == "T60":
                for row in cur.execute(FALLBACK_SQL, dict(params, exclude=list(ml_ledger.SCHEDULE_EXCLUSIONS))):
                    key = (row["opportunity_id"], row["system_id"])
                    if key in missing:
                        row.update(outcomes[key[0]])
                        fallback[key[1]].add(row, evaluation._losses(row))

    report = evaluation.settle(conn, experiment, horizon, VERSION, asof, SYSTEMS, batch_size, visit_page=visit)
    cohorts = {}
    for system in SYSTEMS:
        scores, counts = report["scores"][system], report["denominators"][system]
        cohorts[system] = dict(all_issued=scores["all_successful_issues"],
                               confirmed_xi_t60=scores["confirmed_xi_t60_cases"],
                               operational_fallback=fallback[system].summary(),
                               paired_common=scores["paired_common_cases"], missed=counts["missed_cases"],
                               postponed_superseded=counts["postponed_or_superseded_cases"])
        counts["operational_fallback_cases"] = counts["fallback"] = fallback[system].n
    return dict(inventory=inventory, cohorts=cohorts, paired=report["paired"], denominators=report["denominators"], kickoff_dates=bounds,
                benchmarks={kind: {k: stat.summary() for k, stat in group.items()}
                            for kind, group in benchmarks.items()})


def run(conn, *, experiment_id, archive, evidence=None, batch_size=128, as_of=None, digest_date=None):
    ml_runtime.require_service(conn, "evaluator")
    exp = ml_registry.parse_uuid(experiment_id)
    systems = conn.execute("""SELECT challenger_system_id,incumbent_system_id
                              FROM ml_shadow.forecast_experiments WHERE experiment_id=%s""", (exp,)).fetchone()
    if systems != SYSTEMS or not 1 <= batch_size <= 256:
        raise ValueError("Invalid experiment or batch size")
    if evidence is not None:
        _ingest(conn, evidence, _now(conn))
    now = _now(conn)
    cutoff = ml_ledger._require_utc(as_of or now, "as_of")
    if cutoff > now or (digest_date and digest_date >= cutoff.date()):
        raise ValueError("Cannot settle a future prefix or seal a partial day")
    horizons = {h: _horizon(conn, exp, h, cutoff, batch_size) for h in ("J2", "T60")}
    report = dict(experiment_id=str(exp), as_of=cutoff.isoformat(), common_support_version=VERSION,
                  native_support=dict(zip(SYSTEMS, (17, 11))), horizons=horizons)
    sha = ml_registry.compute_manifest_sha256(report)
    key = f"replay-results/{exp}/settlements/{sha.hex()}.json"
    ml_archive.put_verified(archive, key, ml_registry.canonical_manifest_bytes(report))
    result = dict(archive_key=key, sha256=sha.hex(), archive_uri=archive.uri(key))
    if digest_date:
        result["daily_digest"] = ml_ledger.seal_daily_digest(conn, archive, digest_date, now)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", type=UUID, required=True)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--archive-dir", type=Path)
    parser.add_argument("--digest-date", type=date.fromisoformat)
    parser.add_argument("--as-of", type=datetime.fromisoformat)
    parser.add_argument("--batch-size", type=int, default=128)
    args = parser.parse_args(argv)
    with ml_runtime.connect("evaluator") as conn:
        result = run(conn, experiment_id=args.experiment_id, archive=ml_runtime.archive(args.archive_dir, evaluator=True),
                     evidence=json.loads(args.evidence.read_bytes()) if args.evidence else None,
                     digest_date=args.digest_date, batch_size=args.batch_size, as_of=args.as_of)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
