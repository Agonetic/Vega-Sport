"""Paired settlement of immutable native score grids on fixed UTC calendar blocks."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timezone
import math
from typing import Sequence

from . import ml_grid

ANCHOR = date(2019, 1, 7)
BOOTSTRAP_DRAWS = 5000
BOOTSTRAP_SEED = 202604
MARKET_EPS = 1e-6
SCORE_EPS = 1e-12
METRICS = ("ll_1x2", "ll_score_common_11", "ll_score_native", "ll_ou25", "ll_btts", "brier_1x2")
PAIRED_METRICS = tuple(metric for metric in METRICS if metric != "ll_score_native")
COHORTS = ("all_successful_issues", "confirmed_xi_t60_cases", "operational_fallback_cases", "paired_common_cases")


class DuplicateConflictError(RuntimeError):
    """A different release, forecast, source or evaluation reused an immutable key."""


class CohortScores:
    """Regulation results only. Ten fixed bins retain the top-label calibration residuals."""

    def __init__(self, metrics=METRICS):
        self.metrics = metrics
        self.n = 0
        self.totals = [0.] * len(metrics)
        self.residuals = [0.] * 10

    def add(self, item, losses):
        self.n += 1
        for i, loss in enumerate(losses):
            self.totals[i] += loss
        probs = item["scoring_1x2"]
        h, a = item["home_goals_90"], item["away_goals_90"]
        pick = probs.index(max(probs))
        confidence = probs[pick]
        self.residuals[min(int(confidence * 10), 9)] += confidence - (h > a, h == a, h < a)[pick]

    def summary(self):
        means = {k: total / self.n if self.n else None for k, total in zip(self.metrics, self.totals)}
        ece = sum(map(abs, self.residuals)) / self.n if self.n else None
        return dict(n=self.n, top_label_ece_10=ece, **means)


class CalendarBlocks:
    """Sufficient statistics for paired resampling, independent of fixtures per week."""

    def __init__(self, days):
        self.days = days
        self.blocks = defaultdict(lambda: [0., 0])

    def add(self, kickoff, diff):
        day = kickoff.astimezone(timezone.utc).date()
        block = self.blocks[(day - ANCHOR).days // self.days]
        block[0] += diff
        block[1] += 1

    def mean(self):
        count = sum(n for _, n in self.blocks.values())
        return math.fsum(s for s, _ in self.blocks.values()) / count if count else None

    def se(self):
        k = len(self.blocks)
        if k < 2:
            return None
        mean = self.mean()
        n = sum(count for _, count in self.blocks.values())
        return math.sqrt(k / (k - 1) * sum((s - m * mean) ** 2 for s, m in self.blocks.values())) / n

    def interval(self):
        """Agonetic-Research v5 paired_both_blocks_v5 / v4 paired_cluster_bootstrap_v4."""
        import numpy as np

        k = len(self.blocks)
        mean = self.mean()
        result = dict(block_days=self.days, n_blocks=k, n=sum(count for _, count in self.blocks.values()),
                      mean_delta=round(mean, 6) if mean is not None else None, boot_available=k >= 2,
                      ci_low=None, ci_high=None)
        if k < 2:
            return result
        sums, counts = np.asarray([self.blocks[key] for key in sorted(self.blocks)], dtype=np.float64).T
        rng = np.random.default_rng(BOOTSTRAP_SEED + self.days)
        deltas = np.empty(BOOTSTRAP_DRAWS)
        # Keep the reference draw order, including for long experiments.
        for start in range(0, BOOTSTRAP_DRAWS, 128):
            batch = deltas[start:start + 128]
            draw = rng.integers(0, k, size=(len(batch), k))
            batch[:] = sums[draw].sum(axis=1) / counts[draw].sum(axis=1)
        low, high = np.percentile(deltas, [2.5, 97.5])
        return dict(result, ci_low=round(float(low), 6), ci_high=round(float(high), 6))


def paired_block_bootstrap(dated_diffs: Sequence[tuple[datetime, float]], *, block_days: int):
    blocks = CalendarBlocks(block_days)
    for kickoff, diff in dated_diffs:
        blocks.add(kickoff, diff)
    return blocks.interval()


# The due index orders primary kickoffs within a frozen horizon. Limit narrow
# keys before reading TOASTed grids. The two rows for a pair share one outcome,
# one statement snapshot and one page, even at a boundary of equal kickoff times.
EVALUATION_PAGE_SQL = """
    WITH page AS MATERIALIZED (
        SELECT opportunity_id,season_id,match_id,target_issue_at,scheduled_kickoff_at,competition_id,window_open_at
        FROM ml_shadow.forecast_opportunities
        WHERE experiment_id=%(experiment)s AND horizon=%(horizon)s AND opportunity_kind='primary'
          AND (target_issue_at,opportunity_id)>(%(after_target)s,%(after_id)s)
          AND target_issue_at < %(as_of)s AND scheduled_kickoff_at<=%(as_of)s AND registered_at<=%(as_of)s
        ORDER BY target_issue_at,opportunity_id LIMIT %(limit)s
    ), terminal AS MATERIALIZED (
        SELECT e.opportunity_id,e.system_id,e.event_type,e.reason_code,e.recorded_at,e.event_id
        FROM ml_shadow.forecast_opportunity_events e
        WHERE e.opportunity_id=ANY(ARRAY(SELECT opportunity_id FROM page))
          AND e.recorded_at<=%(as_of)s AND e.event_type NOT IN ('registered','late_confirmed_xi_received')
    )
    SELECT p.opportunity_id,p.season_id,p.match_id,p.target_issue_at,p.scheduled_kickoff_at,s.system_id,
           p.competition_id,p.window_open_at,i.record_sha256,i.issued_at,i.release_id,
           m.outcome_id,m.status,m.home_goals_90,m.away_goals_90,m.regulation_complete,
           ev.event_type,ev.reason_code,i.issue_id,i.fallback_code,i.fallback_model_id,
           i.home_xi_status,i.away_xi_status,i.grid_payload,i.grid_sha256,i.grid_rows,i.grid_cols,
           i.tail_policy,i.latest_observation_at,i.latest_available_at,i.lineup_snapshot_sha256,
           i.p_home,i.p_draw,i.p_away,i.p_over_25,i.p_btts
    FROM page p
    LEFT JOIN LATERAL (
        SELECT outcome_id,status,home_goals_90,away_goals_90,regulation_complete
        FROM ml_shadow.match_outcomes
        WHERE season_id=p.season_id AND match_id=p.match_id
          AND observed_at<=%(as_of)s AND recorded_at<=%(as_of)s
        ORDER BY outcome_revision DESC LIMIT 1
    ) m ON true
    CROSS JOIN unnest(%(systems)s::text[]) WITH ORDINALITY AS s(system_id,ord)
    LEFT JOIN LATERAL (
        SELECT event_type,reason_code FROM terminal
        WHERE opportunity_id=p.opportunity_id AND (system_id IS NULL OR system_id=s.system_id)
        ORDER BY CASE event_type WHEN 'missed' THEN 1 WHEN 'closed' THEN 2 ELSE 0 END,
                 recorded_at DESC,event_id DESC LIMIT 1
    ) ev ON true
    LEFT JOIN LATERAL (
        SELECT * FROM ml_shadow.forecast_issues
        WHERE opportunity_id=p.opportunity_id AND system_id=s.system_id AND issued_at<=%(as_of)s LIMIT 1
    ) i ON true
    ORDER BY p.target_issue_at,p.opportunity_id,s.ord
"""

_SAVE = """
    INSERT INTO ml_shadow.forecast_evaluations (
        issue_id,outcome_id,evaluation_version,included_in_primary,inclusion_reason,
        ll_1x2,ll_score_common_11,ll_score_native,ll_ou25,ll_btts,brier_1x2
    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
    ON CONFLICT (issue_id,outcome_id,evaluation_version) DO NOTHING
"""

# One indexed lookup per key in the current page, only on duplicate delivery.
# Use a fresh statement snapshot after waiting for concurrent inserts.
_RETRY_PAGE = """
    SELECT e.issue_id,e.outcome_id,e.evaluation_version,e.included_in_primary,e.inclusion_reason,
           e.ll_1x2,e.ll_score_common_11,e.ll_score_native,e.ll_ou25,e.ll_btts,e.brier_1x2
    FROM unnest(%(ids)s::uuid[], %(outcomes)s::bigint[]) k(issue_id,outcome_id)
    CROSS JOIN LATERAL (
        SELECT * FROM ml_shadow.forecast_evaluations f
        WHERE f.issue_id=k.issue_id AND f.outcome_id=k.outcome_id AND f.evaluation_version=%(version)s
        LIMIT 1
    ) e
"""


def _counts():
    return dict(all_eligible_opportunities=0, all_successful_issues=0, confirmed_xi_t60_cases=0,
                operational_fallback_cases=0, missed_cases=0, missed_by_reason={}, paired_common_cases=0,
                postponed_or_superseded_cases=0, cancelled=0, evaluated=0)


def _classify(row, counts, horizon):
    if row["event_type"] in ("postponed", "superseded_schedule", "replaced_by") or row["status"] == "postponed":
        counts["postponed_or_superseded_cases"] += 1
        return False, "EXCLUDED_POSTPONED_OR_REPLACED"
    if row["event_type"] in ("cancelled", "non_exact_kickoff_excluded") or row["status"] == "cancelled":
        counts["cancelled"] += 1
        return False, "EXCLUDED_CANCELLED"
    counts["all_eligible_opportunities"] += 1
    if row["issue_id"] is None:
        counts["missed_cases"] += 1
        reason = row["reason_code"] or "NO_ISSUE_BY_DEADLINE"
        reasons = counts["missed_by_reason"]
        reasons[reason] = reasons.get(reason, 0) + 1
        return False, reason
    counts["all_successful_issues"] += 1
    fallback = row["fallback_code"] is not None or row["fallback_model_id"] is not None
    if horizon == "T60":
        fallback |= row["home_xi_status"] != "confirmed" or row["away_xi_status"] != "confirmed"
        counts["confirmed_xi_t60_cases"] += int(not fallback)
    if fallback:
        counts["operational_fallback_cases"] += 1
        return False, "OPERATIONAL_FALLBACK"
    if not row["regulation_complete"] or row["status"] != "finished":
        return False, "EXCLUDED_OUTCOME_" + (row["status"] or "pending").upper()
    counts["evaluated"] += 1
    return True, "PRIMARY_COMPLETE"


def _losses(row):
    if not row["regulation_complete"]:
        return (None,) * 6
    h, a = row["home_goals_90"], row["away_goals_90"]
    native = ml_grid.decode_score_grid(row["grid_payload"], rows=row["grid_rows"], cols=row["grid_cols"],
                                       expected_sha256=row["grid_sha256"])
    # The common tail changes only scoreline probabilities on its two edges.
    # Never derive result, totals or BTTS markets from a collapsed distribution.
    # Match v5/evaluation_v5.py and v4/multi_market.py. Apply probability
    # floors to the scoring copy only, leaving the receipt and native grid intact.
    mass = math.fsum(map(math.fsum, native))

    def score_loss(grid):
        last = len(grid) - 1
        p = grid[min(h, last)][min(a, last)] / mass
        return -math.log(min(1., max(SCORE_EPS, p)))

    def binary_loss(p, actual):
        p = min(1. - MARKET_EPS, max(MARKET_EPS, p / mass))
        return ml_grid.binary_log_loss(p, actual)

    native_ll = score_loss(native)
    common_ll = native_ll
    if len(native) == 17 and max(h, a) >= ml_grid.COMMON_MAX_GOALS:
        common_ll = score_loss(ml_grid.collapse_grid_to_support(native))
    clipped = [min(1., max(MARKET_EPS, row[k] / mass)) for k in ("p_home", "p_draw", "p_away")]
    total = sum(clipped)
    result = row["scoring_1x2"] = tuple(p / total for p in clipped)
    return (ml_grid.outcome_1x2_log_loss(*result, h, a), common_ll, native_ll,
            binary_loss(row["p_over_25"], h+a >= 3), binary_loss(row["p_btts"], h*a > 0),
            ml_grid.brier_1x2(*result, h, a))


def settle(conn, experiment, horizon, version, as_of, systems, batch_size, *, visit_page=None):
    from psycopg.rows import dict_row
    from uuid import UUID

    counts = {name: _counts() for name in systems}
    cohorts = {name: {c: CohortScores() for c in COHORTS} for name in systems}
    blocks = {metric: [CalendarBlocks(14), CalendarBlocks(7)] for metric in PAIRED_METRICS}
    params = dict(experiment=experiment, horizon=horizon, as_of=as_of, systems=list(systems),
                  after_target="-infinity", after_id=UUID(int=0), limit=batch_size)
    pairs = 0
    while True:
        pending = []
        page = []
        with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
            cur.execute(EVALUATION_PAGE_SQL, params)
            for left in cur:
                right = next(cur)
                if left["opportunity_id"] != right["opportunity_id"]:
                    raise RuntimeError("Incomplete paired evaluation page")
                if visit_page is not None:
                    page.append((left, right))
                scores = []
                for item in (left, right):
                    include, reason = _classify(item, counts[item["system_id"]], horizon)
                    if visit_page is not None:
                        item["classification"] = reason
                    if item["issue_id"] is None or item["outcome_id"] is None:
                        continue
                    losses = _losses(item)
                    pending.append((item["issue_id"], item["outcome_id"], version, include, reason, *losses))
                    if not item["regulation_complete"] or item["status"] != "finished":
                        continue
                    stats = cohorts[item["system_id"]]
                    if include or reason == "OPERATIONAL_FALLBACK":
                        stats["all_successful_issues"].add(item, losses)
                    if reason == "OPERATIONAL_FALLBACK":
                        stats["operational_fallback_cases"].add(item, losses)
                    elif include and horizon == "T60":
                        stats["confirmed_xi_t60_cases"].add(item, losses)
                    if include:
                        scores.append(losses)
                if len(scores) == 2:
                    pairs += 1
                    for item, losses in zip((left, right), scores):
                        cohorts[item["system_id"]]["paired_common_cases"].add(item, losses)
                        if visit_page is not None:
                            # Reuse the primary inclusion decision and the exact clipped losses.
                            item["paired_1x2"] = (losses[0], losses[-1])
                    for metric in PAIRED_METRICS:
                        i = METRICS.index(metric)
                        diff = scores[0][i] - scores[1][i]
                        for summary in blocks[metric]:
                            summary.add(left["scheduled_kickoff_at"], diff)
                params.update(after_target=left["target_issue_at"], after_id=left["opportunity_id"])
            end = cur.rowcount < 2 * batch_size
            if page:
                visit_page(page)
            if pending:
                cur.executemany(_SAVE, pending)
                if cur.rowcount != len(pending):
                    keys = dict(ids=[r[0] for r in pending], outcomes=[r[1] for r in pending], version=version)
                    if set(conn.execute(_RETRY_PAGE, keys)) != set(pending):
                        raise DuplicateConflictError(f"Divergent forecast evaluation for {experiment}/{horizon}/{version}")
        if end:
            break

    for d in counts.values():
        d.update(paired_common_cases=pairs, eligible=d["all_eligible_opportunities"], issued=d["all_successful_issues"],
                 fallback=d["operational_fallback_cases"], missed=d["missed_cases"],
                 postponed=d["postponed_or_superseded_cases"])
    paired = dict(systems=list(systems), jointly_evaluated=pairs, bootstrap_seed=BOOTSTRAP_SEED, draws=BOOTSTRAP_DRAWS)
    for metric, summaries in blocks.items():
        paired[metric] = {f"b{b.days}d": b.interval() for b in summaries}
        paired[f"mean_diff_{metric}"] = summaries[0].mean()
        for b in summaries:
            paired[f"block_se_{b.days}d_{metric}"] = b.se()
    summaries = {s: {k: stat.summary() for k, stat in stats.items()} for s, stats in cohorts.items()}
    return dict(experiment_id=str(experiment), horizon=horizon, evaluation_version=version, evaluation_as_of=as_of.isoformat(),
                common_support_version=ml_grid.COMMON_SUPPORT_VERSION, denominators=counts, scores=summaries, paired=paired)
