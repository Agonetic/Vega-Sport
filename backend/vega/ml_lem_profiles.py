"""Descriptive Agonetic-LEM 5.1 profiles. Never expose outcomes as prediction inputs.

Shot labels and representations use the same release-pinned, effective-dated
identity map as the shot bridge. Use a dedicated idle autocommit writer for
staging. A profile file and its raw subtraction file publish together.
"""

from __future__ import annotations

import math
from contextlib import ExitStack, contextmanager
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from time import monotonic
from typing import Any, Mapping, NamedTuple, Sequence
from uuid import UUID

import numpy as np
import psycopg

from . import ml_lem_ingest as ingest
from . import ml_registry
from .ml_lem_ingest import LemAdmissionError

UTC = timezone.utc
GK_MIN_SUFFICIENT_INFO = 1.5

# v31_critic_scouting_report.json, gk_psxg_persistence_v31.prior_dev.
# The producer scores PSxG - goals. Reflect the mean for Sport's goal - PSxG.
CANONICAL_GK_PRIOR_VERSION = "gk_fisher_eb_v3_1_dev"
CANONICAL_GK_PRIOR_ID = "v31_dev_919"
CANONICAL_GK_TAU2 = 0.023257
CANONICAL_GK_PRIOR_PRECISION = 1.0 / CANONICAL_GK_TAU2
CANONICAL_GK_PRIOR_MEAN = -0.015453


class GoalkeeperPrior(NamedTuple):
    prior_version: str
    prior_id: str
    prior_precision: float
    prior_mean: float
    penalty_policy: str


CANONICAL_GK_PRIOR = GoalkeeperPrior(
    CANONICAL_GK_PRIOR_VERSION, CANONICAL_GK_PRIOR_ID, CANONICAL_GK_PRIOR_PRECISION,
    CANONICAL_GK_PRIOR_MEAN, "exclude_penalties",
)

LEM_SHA = "e510585ea656d7a96c18cb42b9f7124a1f6bd1db"
BATCH_SIZE = 4096  # transition rows for a wide profile must also fit in work_mem


def _writer(conn, batch_size):
    if not conn.autocommit or conn.info.transaction_status != 0:
        raise LemAdmissionError("Use a dedicated idle autocommit LEM writer")
    if not 1 <= batch_size <= ingest.DEFAULT_BATCH_SIZE:
        raise LemAdmissionError("Expected batch size of 1..8192")


def _identity(conn, rid, path):
    digest, rows, available = ingest._inventory(
        conn, rid, ingest.IDENTITY_ARTIFACT, "historical_asof", ingest.IDENTITY_COLUMNS, ingest.IDENTITY_PRIMARY_KEY
    )
    ingest._verify(path, digest)
    return digest, rows, available


def _artifact(conn, rid, manifest, path, name, regime, key, columns):
    # The published JSONs omit regime. It is explicit on A2 rows and mandatory
    # in the administrator's inventory. Never override a contradictory value.
    if (
        manifest.get("artifact_name") != name
        or manifest.get("regime", regime) != regime
        or manifest.get("primary_key") != key
        or manifest.get("audit_quarantine")
        or manifest.get("is_strict_asof") is not (regime == "historical_asof")
        or manifest.get("columns") != list(columns)
    ):
        raise LemAdmissionError(f"Incompatible v5.1 contract for {name}")
    meta = ingest.validate_v51_manifest(
        manifest, path, required_columns=columns, require_chronological=regime == "historical_asof"
    )
    digest, expected, available = ingest._inventory(conn, rid, name, regime, columns, key)
    if (digest, expected) != (meta["sha256"], meta["n_rows"]):
        raise LemAdmissionError(f"{name} differs from the verified release")
    return digest, expected, available


def _cutoff(conn, sid, digest=None):
    row = conn.execute(
        """SELECT observation_cutoff,identity_map_sha256 FROM ml_shadow.input_snapshots
                          WHERE snapshot_id=%s""",
        (sid,),
    ).fetchone()
    if not row or (digest is not None and row[1] != digest):
        raise LemAdmissionError("Unknown input snapshot or mismatched identity map")
    return row[0]


def _shot_permission(conn, rid, regime):
    if regime not in ingest.ALLOWED_SHOT_REGIMES:
        raise LemAdmissionError("Invalid goalkeeper evidence regime")
    name, *_, permission = ingest._RECIPES[regime]
    ml_registry.verify_release_permitted(conn, rid, permission)
    return name


# Goalkeeper score is the derivative with respect to the log odds of conceding:
# goal - PSxG. A negative theta is favorable. The NULL bucket never enters EB.
def compute_goalkeeper_match_evidence(
    shots: Sequence[Mapping[str, Any]],
    *,
    penalty_policy: str = "exclude_penalties",
) -> dict[int | None, dict[str, Any]]:
    """Reduce one completed match after the event join. Never infer a save."""
    if penalty_policy not in ("exclude_penalties", "include_penalties"):
        raise ValueError("Invalid penalty policy")
    evidence = {}
    for shot in shots:
        if not shot["is_on_target"] or not shot["has_valid_gm102"] or shot.get("psxg") is None:
            continue
        if penalty_policy == "exclude_penalties" and shot["is_penalty"]:
            continue
        goal = shot.get("is_goal")
        if type(goal) is not bool:
            raise LemAdmissionError("Expected a verified boolean is_goal for each eligible shot")
        s = float(shot["psxg"])
        if not 0 <= s <= 1:
            raise LemAdmissionError("Invalid PSxG")
        keeper = shot["goalkeeper_id"]
        acc = evidence.setdefault(
            keeper,
            dict(eligible_shots=0, unattributed_shots=0, score_sum=0.0, fisher_information=0.0, score_variance=0.0),
        )
        if keeper is None:
            acc["unattributed_shots"] += 1
        else:
            acc["eligible_shots"] += 1
            acc["score_sum"] += goal - s
            acc["fisher_information"] += s * (1 - s)
            acc["score_variance"] += s * (1 - s)
    return evidence


@contextmanager
def verified_goalkeeper_outcomes(
    conn, *, release_id, regime, parquet_path, identity_snapshot_path, batch_size=BATCH_SIZE
):
    """Stage an isolated outcome projection once for any number of match joins.

    Only completed #507 runs establish a verified final whistle and receipt.
    Use the original admitted artifact's labels, never an array of caller-supplied
    saves. The temporary relation and bindings live only for this context.
    """
    _writer(conn, batch_size)
    rid = ml_registry.parse_uuid(release_id)
    name = _shot_permission(conn, rid, regime)
    mapping, rows, _ = _identity(conn, rid, identity_snapshot_path)
    run = conn.execute(
        """SELECT import_run_id,source_artifact_sha256 FROM ml_shadow.lem_import_runs
        WHERE release_id=%s AND artifact_name=%s AND identity_map_sha256=%s AND status='completed'""",
        (rid, name, mapping),
    ).fetchone()
    if not run:
        raise LemAdmissionError("Missing completed LEM shot import")
    run_id, digest = run
    ingest._verify(parquet_path, digest)
    columns = ["match_id", "event_id", "match_date", "is_goal", "is_on_target", "has_valid_gm102"]
    with conn.transaction():
        ingest._stage_identities(conn, identity_snapshot_path, mapping, rows)
        conn.execute("CREATE INDEX ON pg_temp.lem_bindings(season_id,entity_id) WHERE entity_type='match'")
        conn.execute("""CREATE TEMP TABLE lem_outcomes (
            raw_mid text, event_key text, match_date date NOT NULL, is_goal boolean, run_id uuid NOT NULL,
            PRIMARY KEY(raw_mid,event_key))""")
    try:
        for cols in ingest.iter_parquet_column_batches(parquet_path, columns, batch_size=batch_size):
            with conn.cursor() as cur, cur.copy("COPY pg_temp.lem_outcomes FROM STDIN") as stream:
                for mid, event, day, goal, on_target, valid in zip(*(cols[c] for c in columns), strict=True):
                    if on_target and valid:
                        if type(goal) is not bool:
                            raise LemAdmissionError("Missing or nonboolean realized is_goal")
                        stream.write_row((ingest._clean_opt_key(mid), ingest._clean_opt_key(event), day, goal, run_id))
        ingest._verify(parquet_path, digest)
        yield run_id
    finally:
        if not conn.closed:
            conn.execute("DROP TABLE pg_temp.lem_outcomes, pg_temp.lem_bindings")


def persist_goalkeeper_match_evidence(
    conn,
    *,
    release_id: UUID | str,
    season_id: int,
    match_id: int,
    outcome_run_id: UUID,
    regime: str,
    universe: str,
    prior_version: str = CANONICAL_GK_PRIOR_VERSION,
    as_of: datetime,
    penalty_policy: str = "exclude_penalties",
) -> int:
    """Bind the final, received shot to exactly one label using canonical match and event identity."""
    rid = ml_registry.parse_uuid(release_id)
    cutoff = ml_registry._require_tz_aware(as_of, "as_of")
    _shot_permission(conn, rid, regime)
    with conn.transaction():
        rows = conn.execute(
            """
            SELECT s.event_key,s.goalkeeper_id,s.psxg,s.is_penalty,o.is_goal,s.available_at
            FROM ml_shadow.shot_predictions s
            JOIN ml_shadow.lem_import_runs r ON r.import_run_id=s.import_run_id AND r.status='completed'
            LEFT JOIN pg_temp.lem_bindings m ON m.entity_type='match' AND m.season_id=s.season_id
              AND m.entity_id=s.match_id AND m.status='finished' AND m.evidence_sha256 IS NOT NULL
              AND m.valid_from<=m.match_date AND (m.valid_until IS NULL OR m.match_date<m.valid_until)
              AND m.match_final_at::timestamptz=s.match_final_at AND m.source_receipt_at::timestamptz=s.source_receipt_at
            LEFT JOIN pg_temp.lem_outcomes o ON o.raw_mid=m.provider_key AND o.event_key=s.event_key
              AND o.match_date=m.match_date AND o.run_id=s.import_run_id
            WHERE s.release_id=%s AND s.regime=%s AND s.season_id=%s::smallint AND s.match_id=%s
              AND s.import_run_id=%s AND s.is_on_target AND s.has_valid_gm102 AND s.psxg IS NOT NULL
            ORDER BY s.event_key""",
            (rid, regime, season_id, match_id, outcome_run_id),
        ).fetchall()
        if not rows or any(row[-1] > cutoff for row in rows):
            raise LemAdmissionError("Missing eligible completed shots at this cutoff")
        if any(a[0] == b[0] for a, b in zip(rows, rows[1:])):
            raise LemAdmissionError("Ambiguous realized event identity")
        shots = [
            dict(
                event_key=k, goalkeeper_id=g, psxg=p, is_penalty=pen, is_goal=y, has_valid_gm102=True, is_on_target=True
            )
            for k, g, p, pen, y, _ in rows
        ]
        evidence = compute_goalkeeper_match_evidence(shots, penalty_policy=penalty_policy)
        cohort = (rid, regime, universe, prior_version, season_id, match_id, penalty_policy)
        digest = ml_registry.compute_manifest_sha256(
            dict(run=str(outcome_run_id), cohort=list(map(str, cohort)), shots=shots)
        )
        inserted = 0
        for keeper, stats in evidence.items():
            inserted += conn.execute(
                """INSERT INTO ml_shadow.goalkeeper_match_evidence
                (release_id,regime,universe,prior_version,season_id,match_id,penalty_policy,goalkeeper_id,
                 eligible_shots,unattributed_shots,score_sum,fisher_information,score_variance,as_of,source_hash)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                (
                    *cohort,
                    keeper,
                    stats["eligible_shots"],
                    stats["unattributed_shots"],
                    stats["score_sum"],
                    stats["fisher_information"],
                    stats["score_variance"],
                    cutoff,
                    digest,
                ),
            ).rowcount
        if (
            inserted < len(evidence)
            and conn.execute(
                """SELECT 1 FROM ml_shadow.goalkeeper_match_evidence
            WHERE release_id=%s AND regime=%s AND universe=%s AND prior_version=%s AND season_id=%s::smallint
              AND match_id=%s AND penalty_policy=%s AND source_hash<>%s LIMIT 1""",
                (*cohort, digest),
            ).fetchone()
        ):
            raise LemAdmissionError("Conflicting immutable goalkeeper evidence")
        return inserted


def shrink_goalkeeper_fisher_eb(
    *,
    score_sum: float,
    fisher_information: float,
    prior_precision: float = CANONICAL_GK_PRIOR_PRECISION,
    prior_mean: float = CANONICAL_GK_PRIOR_MEAN,
    min_sufficient_info: float = GK_MIN_SUFFICIENT_INFO,
) -> dict[str, Any]:
    """Frozen-prior EB for the goal logit. Negative theta means goals prevented."""
    info = fisher_information
    values = (score_sum, info, prior_precision, prior_mean, min_sufficient_info)
    if not all(type(v) in (float, int) and math.isfinite(v) for v in values) or info < 0 or prior_precision <= 0:
        raise ValueError("Invalid goalkeeper evidence or prior")
    return dict(
        theta_raw=score_sum / info if info else None,
        theta_eb=(score_sum + prior_precision * prior_mean) / (info + prior_precision),
        posterior_sd=1 / math.sqrt(info + prior_precision),
        coverage_status="unmeasured" if not info else "low_information" if info < min_sufficient_info else "sufficient",
    )


GK_AGGREGATE = """
    SELECT goalkeeper_id, sum(eligible_shots)::integer AS shots, sum(score_sum) AS score, sum(fisher_information) AS info
    FROM ml_shadow.goalkeeper_match_evidence
    WHERE release_id=%s AND regime=%s AND universe=%s AND prior_version=%s AND penalty_policy=%s
      AND as_of<=%s AND goalkeeper_id IS NOT NULL
    GROUP BY goalkeeper_id"""


def build_goalkeeper_profiles(
    conn,
    *,
    release_id: UUID | str,
    snapshot_id: UUID | str,
    regime: str,
    universe: str,
    prior_version: str = CANONICAL_GK_PRIOR_VERSION,
    prior_id: str = CANONICAL_GK_PRIOR_ID,
    prior_precision: float = CANONICAL_GK_PRIOR_PRECISION,
    prior_mean: float = CANONICAL_GK_PRIOR_MEAN,
    as_of: datetime,
    penalty_policy="exclude_penalties",
) -> dict[str, int]:
    """Freeze each population prior (including penalty policy) across all snapshots."""
    rid, sid = ml_registry.parse_uuid(release_id), ml_registry.parse_uuid(snapshot_id)
    cutoff = ml_registry._require_tz_aware(as_of, "as_of")
    cohort = (rid, regime, universe, prior_version)
    if not all(type(v) in (float, int) and math.isfinite(v) for v in (prior_precision, prior_mean)) or prior_precision <= 0:
        raise LemAdmissionError("Invalid prior precision or mean")
    precision, mean = float(prior_precision), float(prior_mean)
    calibration = GoalkeeperPrior(prior_version, prior_id, precision, mean, penalty_policy)
    if (prior_version == CANONICAL_GK_PRIOR_VERSION or prior_id == CANONICAL_GK_PRIOR_ID) and calibration != CANONICAL_GK_PRIOR:
        raise LemAdmissionError("Canonical goalkeeper prior cannot be redefined")
    with conn.transaction():
        _shot_permission(conn, rid, regime)
        if cutoff > _cutoff(conn, sid):
            raise LemAdmissionError("Evidence cutoff exceeds input cutoff")
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,235))", ("|".join(map(str, cohort)),))
        prior = conn.execute(
            """SELECT prior_id,prior_precision,prior_mean,penalty_policy FROM ml_shadow.goalkeeper_profiles
            WHERE release_id=%s AND regime=%s AND universe=%s AND prior_version=%s LIMIT 1""",
            cohort,
        ).fetchone()
        if prior and prior != calibration[1:]:
            raise LemAdmissionError("Frozen population prior cannot change within a version")
        evaluated, inserted = conn.execute(
            f"""
            WITH stats AS ({GK_AGGREGATE}), written AS (
                INSERT INTO ml_shadow.goalkeeper_profiles (
                    release_id,regime,universe,prior_version,snapshot_id,player_id,eligible_shots,
                    effective_information,theta_raw,theta_eb,posterior_sd,prior_id,prior_precision,prior_mean,penalty_policy,coverage_status)
                SELECT %s,%s,%s,%s,%s,goalkeeper_id,shots,info,score/nullif(info,0),(score+%s::float8*%s::float8)/(info+%s),
                       1/sqrt(info+%s),%s,%s,%s,%s,
                       CASE WHEN info=0 THEN 'unmeasured' WHEN info<%s THEN 'low_information' ELSE 'sufficient' END
                FROM stats ON CONFLICT DO NOTHING RETURNING 1)
            SELECT (SELECT count(*) FROM stats),count(*) FROM written""",
            (
                *cohort,
                penalty_policy,
                cutoff,
                *cohort,
                sid,
                precision,
                mean,
                precision,
                precision,
                *calibration[1:],
                GK_MIN_SUFFICIENT_INFO,
            ),
        ).fetchone()
        return dict(goalkeepers_evaluated=evaluated, profiles_inserted=inserted)


# Atomic A2 is a split-level retrospective estimate. The producer's v4/hygiene_v4.py
# dates are inclusive. No artifact can be known earlier than its receipt either.
SPLIT_END = {"dev": date(2025, 12, 31), "dev2": date(2026, 6, 30), "locked_test_v3": date(2026, 12, 7)}
ATOMIC_A2_REQUIRED_COLUMNS = (
    "split",
    "arm",
    "player_id",
    "player_name",
    "position_group",
    "n_spadl_actions",
    "atomic_lem_vaep_raw_per_100",
    "atomic_lem_vaep_eb_per_100",
    "atomic_lem_vaep_mveb_per_100",
    "off_pass_eb_per_100",
    "off_receive_eb_per_100",
    "off_carry_dribble_eb_per_100",
    "off_shot_eb_per_100",
    "def_eb_per_100",
    "A2",
    "rating_label",
    "schema_version",
    "regime",
)
A2 = "atomic_a2_v5_1"
ARM = "opp_adj__atomic_a2_split50"


def _atomic_rows(cols, available, cutoff):
    for i, split in enumerate(cols["split"]):
        player = ingest._clean_opt_key(cols["player_id"][i])
        eb = cols["atomic_lem_vaep_eb_per_100"][i]
        raw = cols["atomic_lem_vaep_raw_per_100"][i]
        actions = cols["n_spadl_actions"][i]
        if (
            not player
            or split not in SPLIT_END
            or cols["arm"][i] != ARM
            or cols["regime"][i] != "research_replay"
            or cols["schema_version"][i] != "5.1"
            or cols["rating_label"][i] != "receiving contribution"
            or type(actions) is not int
            or actions < 0
            or not all(type(v) in (float, int) and math.isfinite(v) for v in (eb, raw, cols["A2"][i]))
            or cols["A2"][i] != eb
        ):
            raise LemAdmissionError("Invalid Atomic A2 split, arm, regime, label or EB value")
        end = SPLIT_END[split]
        after = max(available, datetime.combine(end + timedelta(days=1), time.min, UTC))
        if after > cutoff:
            raise LemAdmissionError(f"Atomic A2 {split} unavailable at input cutoff")
        yield (split, player, cols["position_group"][i], actions, raw, eb, end, after)


def ingest_atomic_a2_parquet(
    conn, *, release_id, snapshot_id, manifest, parquet_path, identity_snapshot_path,
    provider="opta", competition_scope="v5_1_eval", batch_size=BATCH_SIZE,
) -> dict[str, int]:
    with verified_atomic_a2(conn, release_id=release_id, snapshot_id=snapshot_id, manifest=manifest,
                            parquet_path=parquet_path, identity_snapshot_path=identity_snapshot_path,
                            provider=provider, competition_scope=competition_scope, batch_size=batch_size) as (_, stats):
        return stats


@contextmanager
def verified_atomic_a2(
    conn,
    *,
    release_id,
    snapshot_id,
    manifest,
    parquet_path,
    identity_snapshot_path,
    provider="opta",
    competition_scope="v5_1_eval",
    batch_size=BATCH_SIZE,
):
    """Expose the authenticated split rows only within the ingest transaction."""
    rid, sid = ml_registry.parse_uuid(release_id), ml_registry.parse_uuid(snapshot_id)
    release = ml_registry.verify_release_permitted(conn, rid, "retrospective_research")
    if (
        provider != "opta"
        or release["program"] != "m1_lem"
        or release["model_version"] != "vega-lem-v5.1"
        or release["git_sha"] != LEM_SHA
    ):
        raise LemAdmissionError("Unapproved Atomic A2 release")
    digest, expected, available = _artifact(
        conn, rid, manifest, parquet_path, A2, "research_replay", ["split", "player_id"], ATOMIC_A2_REQUIRED_COLUMNS
    )
    mapping, map_rows, map_at = _identity(conn, rid, identity_snapshot_path)
    cutoff = _cutoff(conn, sid, mapping)
    if map_at > cutoff:
        raise LemAdmissionError("Identity map unavailable at input cutoff")
    # Keep excluded keys in the PK check too. No source keys accumulate in Python.
    with conn.transaction():
        ingest._stage_identities(conn, identity_snapshot_path, mapping, map_rows)
        conn.execute("""CREATE TEMP TABLE lem_atomic (
            split text, raw_player text, role_group text NOT NULL, actions integer NOT NULL,
            raw float8 NOT NULL, eb float8 NOT NULL, split_end date, available timestamptz,
            player_id integer, PRIMARY KEY(split,raw_player), UNIQUE(split,player_id)
        ) ON COMMIT DROP""")
        try:
            for cols in ingest.iter_parquet_column_batches(
                parquet_path, ATOMIC_A2_REQUIRED_COLUMNS, batch_size=batch_size
            ):
                with (
                    conn.cursor() as cur,
                    cur.copy("""COPY pg_temp.lem_atomic
                    (split,raw_player,role_group,actions,raw,eb,split_end,available) FROM STDIN""") as stream,
                ):
                    for row in _atomic_rows(cols, available, cutoff):
                        stream.write_row(row)
            conn.execute("""UPDATE pg_temp.lem_atomic a SET player_id=b.entity_id FROM pg_temp.lem_bindings b
                WHERE b.entity_type='player' AND b.provider_key=a.raw_player AND b.valid_from<=a.split_end
                  AND (b.valid_until IS NULL OR a.split_end<b.valid_until)""")
        except psycopg.errors.UniqueViolation as exc:
            raise LemAdmissionError("Duplicate Atomic A2 (split, player_id)") from exc
        ingest._verify(parquet_path, digest)
        if conn.execute("SELECT count(*) FROM pg_temp.lem_atomic").fetchone()[0] != expected:
            raise LemAdmissionError("Incomplete A2 stream")
        ml_registry.verify_release_permitted(conn, rid, "retrospective_research")
        logged = conn.execute(
            """INSERT INTO ml_shadow.ingestion_exclusions
            (release_id,artifact_name,source_key,exclusion_reason,raw_entity_kind,raw_entity_key,source_artifact_sha256)
            SELECT %s,%s,split||':'||raw_player,'UNRESOLVED_PLAYER_ID','player',raw_player,%s
            FROM pg_temp.lem_atomic WHERE player_id IS NULL ON CONFLICT DO NOTHING""",
            (rid, A2, digest),
        ).rowcount
        inserted = conn.execute(
            """INSERT INTO ml_shadow.player_contributions
            (release_id,snapshot_id,player_id,club_spell_id,role_group,metric_id,eligible_actions,raw_value,
             shrunken_value,unit,denominator_kind,competition_scope,fixture_set_sha256,is_strict_asof,
             evidence_status,research_arm,research_split,research_available_at,research_regime)
            SELECT %s,%s,player_id,'split:'||split,role_group,'atomic_receiving_contribution',actions,raw,
                   eb,'per_100_actions','spadl_actions',%s,%s,false,'descriptive_research_only',
                   %s,split,available,'research_replay'
            FROM pg_temp.lem_atomic WHERE player_id IS NOT NULL ON CONFLICT DO NOTHING""",
            (rid, sid, competition_scope, digest, ARM),
        ).rowcount
        if (
            inserted + logged < expected
            and conn.execute(
                """
            -- Probe the unique A2 key even before the first autoanalyze.
            -- A plain join below the outer LIMIT can materialize and rescan the full split.
            SELECT 1 FROM pg_temp.lem_atomic a LEFT JOIN LATERAL (
              SELECT club_spell_id,role_group,raw_value,shrunken_value,eligible_actions,
                     competition_scope,fixture_set_sha256,research_available_at
              FROM ml_shadow.player_contributions
              WHERE release_id=%s AND snapshot_id=%s AND metric_id='atomic_receiving_contribution'
                AND player_id=a.player_id AND research_split=a.split
              LIMIT 1
            ) p ON true
            WHERE a.player_id IS NOT NULL AND
              (p.club_spell_id,p.role_group,p.raw_value,p.shrunken_value,p.eligible_actions,
               p.competition_scope,p.fixture_set_sha256,p.research_available_at)
              IS DISTINCT FROM ('split:'||a.split,a.role_group,a.raw,a.eb,a.actions,%s::text,%s,a.available)
            LIMIT 1""",
                (rid, sid, competition_scope, digest),
            ).fetchone()
        ):
            raise LemAdmissionError("Conflicting A2 profile")
        conn.execute("DROP TABLE pg_temp.lem_bindings")
        yield digest, dict(rows_read=expected, rows_inserted=inserted, exclusions_logged=logged)
        conn.execute("DROP TABLE pg_temp.lem_atomic")


REP_STEM = "chronological_player_club_reps_v5_1"
FAMILY_B_MIN_DATE = date(2026, 3, 31)
ROLES = ("GK", "DEF", "MID", "ATT")
OCC_COLS = tuple(f"occ_pc{i}" for i in range(16))
CHOICE_COLS = tuple(f"choice_{i}" for i in range(8))
STATE_COLS = tuple(f"state_prob_{i}" for i in range(16))
EXEC_COLS = tuple(f"q_exec_state_{i}" for i in range(16))
REP_REQUIRED_COLUMNS = (
    *OCC_COLS,
    *CHOICE_COLS,
    *STATE_COLS,
    *EXEC_COLS,
    "exec_per_100",
    "n_actions_prior",
    "posterior_se_bound",
    "entity_id",
    "role_group",
    "entity_type",
    "as_of_date",
    "as_of_utc",
    "latest_source_event_utc",
    "role_as_of",
    "encoder_train_end",
    "basis_fit_end",
    "baseline_fit_end",
    "encoder_version",
    "family",
    "schema_version",
    "coverage_status",
    "is_strict_asof",
)
PART_COLUMNS = ("p", "t", "r", "n", *OCC_COLS, *CHOICE_COLS, *EXEC_COLS, "as_of_date")
SNAPSHOT_KEY = ["as_of_date", "entity_type", "entity_id", "role_group"]
PART_KEY = ["as_of_date", "p", "t", "r"]


def _timestamps(day):
    return datetime.combine(day, time(23, 59, 59), UTC)


def _days(manifest, family):
    # The producer emits at most 20 end-of-quarter snapshots (3 for neural).
    stamps = manifest.get("as_of_snapshots")
    if not isinstance(stamps, list) or not 1 <= len(stamps) <= (20 if family == "A" else 3):
        raise LemAdmissionError("Invalid snapshot inventory")
    try:
        dates = [date.fromisoformat(d) for d in stamps]
    except (TypeError, ValueError) as exc:
        raise LemAdmissionError("Invalid snapshot date") from exc
    start = FAMILY_B_MIN_DATE if family == "B" else date(2021, 12, 31)
    if (
        dates != sorted(set(dates))
        or dates[0] < start
        or dates[-1] > date(2026, 9, 30)
        or any(d.month % 3 or (d + timedelta(days=1)).day != 1 for d in dates)
    ):
        raise LemAdmissionError("Invalid quarter or backdated family")
    return dict(zip(stamps, dates, strict=True))


def _matrix(cols, names):
    values = np.column_stack([cols[k] for k in names])
    if values.dtype.kind not in "ifu" or not np.isfinite(values).all():
        raise LemAdmissionError("Missing or non-finite representation vector")
    return values


def _profile_rows(cols, family, dates):
    occ, choice, state, ex = (_matrix(cols, keys) for keys in (OCC_COLS, CHOICE_COLS, STATE_COLS, EXEC_COLS))
    if (occ < 0).any() or (state < 0).any() or not np.allclose(state.sum(axis=1), 1.0, atol=1e-5):
        raise LemAdmissionError("Invalid occupancy or state probabilities")
    for i, raw_id in enumerate(cols["entity_id"]):
        day = dates.get(cols["as_of_date"][i])
        role, kind = cols["role_group"][i], cols["entity_type"][i]
        n = cols["n_actions_prior"][i]
        if (
            not day
            or type(n) is not int
            or n <= 0
            or role not in (*ROLES, "UNK")
            or kind not in ("player", "club_role")
            or not ingest._clean_opt_key(raw_id)
            or cols["schema_version"][i] != "5.1"
            or cols["family"][i] != family
            or cols["is_strict_asof"][i] is not True
        ):
            raise LemAdmissionError("Invalid representation key, family, exposure or strict vintage")
        stamp = _timestamps(day)
        try:
            asof = datetime.fromisoformat(cols["as_of_utc"][i])
            last = datetime.fromisoformat(cols["latest_source_event_utc"][i])
            role_date = date.fromisoformat(cols["role_as_of"][i])
            baseline = date.fromisoformat(cols["baseline_fit_end"][i])
        except (ValueError, TypeError) as exc:
            raise LemAdmissionError("Invalid representation vintage") from exc
        encoder = (cols["encoder_version"][i], cols["encoder_train_end"][i], cols["basis_fit_end"][i])
        expected = (
            ("football_grid_4x4", None, None)
            if family == "A"
            else ("v4_36m_2seed_H10_prev", "2025-06-30", "2025-12-31")
        )
        if (
            asof != stamp
            or not last.tzinfo
            or last > stamp
            or role_date > day
            or baseline >= day
            or encoder != expected
        ):
            raise LemAdmissionError("Invalid encoder, fit cutoff or future event")
        coverage = "unknown_role" if role == "UNK" else "low_support" if n < 50 else "observed"
        rate, se = cols["exec_per_100"][i], cols["posterior_se_bound"][i]
        if (
            cols["coverage_status"][i] != coverage
            or rate is None
            or se is None
            or not math.isfinite(rate)
            or not math.isfinite(se)
            or se < 0
        ):
            raise LemAdmissionError("Invalid representation coverage, rate or uncertainty")
        yield (
            raw_id,
            kind,
            role,
            day,
            stamp,
            occ[i].tolist(),
            choice[i].tolist(),
            state[i].tolist(),
            ex[i].tolist(),
            rate,
            n,
            se,
            coverage,
            role_date,
            *encoder,
            baseline,
            last,
        )


def _part_rows(cols, dates, offset):
    # Producer stores counts as doubles. Validate *before* any integer cast.
    ns = _matrix(cols, ["n"])[:, 0]
    occ, choice, ex = (_matrix(cols, keys) for keys in (OCC_COLS, CHOICE_COLS, EXEC_COLS))
    if (
        (ns <= 0).any()
        or (ns > 2147483647).any()
        or (occ < 0).any()
        or (occ != np.floor(occ)).any()
        or (occ.sum(axis=1) != ns).any()
    ):
        raise LemAdmissionError("Invalid raw exposure or occupancy counts")
    for i, pid in enumerate(cols["p"]):
        team, role = cols["t"][i], cols["r"][i]
        day = dates.get(cols["as_of_date"][i])
        if not (ingest._clean_opt_key(pid) and ingest._clean_opt_key(team) and role in (*ROLES, "UNK") and day):
            raise LemAdmissionError("Invalid raw contribution key or date")
        yield (
            pid,
            team,
            role,
            day,
            int(ns[i]),
            occ[i].astype(int).tolist(),
            choice[i].tolist(),
            ex[i].tolist(),
            offset + i + 1,
        )


# Resolve both files against one frozen identity snapshot at the actual quarter,
# never against today's provider_ids. A missing binding invalidates the pair:
# dropping a player silently changes both club and player denominators.
_PROFILE_STAGE = """
    CREATE TEMP TABLE lem_rep_stage (
        raw_id text, kind text, role_group text, day date, stamp timestamptz,
        occ float8[], choice float8[], state float8[], ex float8[], rate float8,
        n integer, se float8, coverage text, role_date date, encoder text,
        encoder_end date, basis_end date, baseline date, last_event timestamptz
    ) ON COMMIT DELETE ROWS"""
_PART_STAGE = """
    CREATE TEMP TABLE lem_rep_stage (
        raw_player text, raw_team text, role_group text, day date, n integer,
        occ integer[], choice float8[], ex float8[], source_row integer
    ) ON COMMIT DELETE ROWS"""
_PROFILE_SELECT = """
    SELECT %s::uuid,%s::uuid,%s::text,s.stamp,s.kind,b.entity_id,s.role_group,s.occ,s.choice,s.state,s.ex,
           s.rate,s.n,s.se,s.coverage,s.role_date,s.encoder,s.encoder_end,s.basis_end,s.baseline,s.last_event,%s::bytea,%s::bytea
    FROM pg_temp.lem_rep_stage s
    JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings
        WHERE entity_type=CASE s.kind WHEN 'player' THEN 'player' ELSE 'team' END AND provider_key=s.raw_id
          AND valid_from<=s.day AND (valid_until IS NULL OR s.day<valid_until) LIMIT 1
    ) b ON true"""
_PART_SELECT = """
    SELECT %s::uuid,%s::uuid,%s::text,s.day,p.entity_id,t.entity_id,s.role_group,s.n,s.occ,s.choice,s.ex,%s::bytea,s.source_row
    FROM pg_temp.lem_rep_stage s
    JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings
        WHERE entity_type='player' AND provider_key=s.raw_player AND valid_from<=s.day
          AND (valid_until IS NULL OR s.day<valid_until) LIMIT 1
    ) p ON true
    JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings
        WHERE entity_type='team' AND provider_key=s.raw_team AND valid_from<=s.day
          AND (valid_until IS NULL OR s.day<valid_until) LIMIT 1
    ) t ON true"""


@contextmanager
def _rep_stage(conn, parts, recovering):
    table = "ml_shadow.representation_contributions" if parts else "ml_shadow.representation_snapshots"
    keys = (
        "release_id,family,as_of_date,team_id,role_group,player_id"
        if parts
        else "release_id,family,as_of_utc,entity_type,entity_id,role_group"
    )
    with conn.transaction():
        conn.execute(_PART_STAGE if parts else _PROFILE_STAGE)
        if recovering:
            # Only a replay can encounter pre-existing keys. Track the full replay
            # in a session-local B-tree, never in an ever-growing Python set.
            conn.execute(f"CREATE TEMP TABLE lem_replay AS SELECT {keys} FROM {table} WITH NO DATA")
            conn.execute(f"ALTER TABLE pg_temp.lem_replay ADD PRIMARY KEY ({keys})")
            conn.execute(f"CREATE TEMP TABLE lem_expected (LIKE {table}) ON COMMIT DELETE ROWS")
    try:
        yield table, keys
    finally:
        if not conn.closed:
            conn.execute(
                "DROP TABLE pg_temp.lem_rep_stage" + (",pg_temp.lem_replay,pg_temp.lem_expected" if recovering else "")
            )


def _write_reps(conn, table, keys, rows, size, select, params, recovering):
    with conn.transaction():
        with conn.cursor() as cur, cur.copy("COPY pg_temp.lem_rep_stage FROM STDIN") as stream:
            for row in rows:
                stream.write_row(row)
        if not recovering:
            added = conn.execute(f"INSERT INTO {table} {select} ON CONFLICT DO NOTHING", params).rowcount
            if added != size:
                raise LemAdmissionError("Duplicate representation key or unresolved identity")
            return added
        if conn.execute("INSERT INTO pg_temp.lem_expected " + select, params).rowcount != size:
            raise LemAdmissionError("Unresolved identity during recovery")
        distinct = conn.execute(f"""INSERT INTO pg_temp.lem_replay SELECT {keys} FROM pg_temp.lem_expected
                                    ON CONFLICT DO NOTHING""").rowcount
        if distinct != size:
            raise LemAdmissionError("Duplicate representation key during recovery")
        added = conn.execute(f"""INSERT INTO {table} SELECT * FROM pg_temp.lem_expected
                                 ON CONFLICT DO NOTHING""").rowcount
        if added < size:
            where = " AND ".join(f"p.{k}=e.{k}" for k in keys.split(","))
            if conn.execute(f"""SELECT 1 FROM pg_temp.lem_expected e LEFT JOIN LATERAL
                (SELECT * FROM {table} p WHERE {where} LIMIT 1) s ON true
                WHERE s.* IS DISTINCT FROM e.* LIMIT 1""").fetchone():
                raise LemAdmissionError("Conflicting immutable representation during recovery")
        return added


def reconciliation_query(rid, family, day, kind):
    """Match both directions within ONE PK date range. Players pool across teams AND roles."""
    player = kind == "player"
    group = "player_id" if player else "team_id,role_group"
    key = "entity_id" if player else "entity_id,role_group"
    sql = f"""
        SELECT count(*), count(*) FILTER (WHERE a.n IS DISTINCT FROM b.n_actions_prior)
        FROM (
          SELECT {"player_id" if player else "team_id"} AS entity_id{"" if player else ",role_group"},sum(n_actions) AS n
          FROM ml_shadow.representation_contributions
          WHERE release_id=%s AND family=%s AND as_of_date=%s GROUP BY {group}
        ) a FULL JOIN (
          SELECT {key},n_actions_prior FROM ml_shadow.representation_snapshots
          WHERE release_id=%s AND family=%s AND as_of_utc=%s AND entity_type=%s
        ) b USING ({key})"""
    return sql, (rid, family, day, rid, family, _timestamps(day), kind)


def _reconcile(conn, rid, family, dates, manifest):
    counts = {}
    for kind in ("player", "club_role"):
        total = 0
        for day in dates.values():
            count, mismatch = conn.execute(*reconciliation_query(rid, family, day, kind)).fetchone()
            if mismatch or not count:
                raise LemAdmissionError(f"Unmatched {kind} denominators on {day}")
            total += count
        if total != manifest.get(f"n_{kind}_rows"):
            raise LemAdmissionError(f"Unreconciled {kind} inventory")
        counts[kind] = total
    return counts


@contextmanager
def _import_lock(conn, rid, name):
    key = f"{rid}:{name}"
    if not conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s,235))", (key,)).fetchone()[0]:
        raise LemAdmissionError("Representation import already active")
    try:
        yield
    finally:
        if not conn.closed:
            conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s,235))", (key,))


def ingest_representation_snapshots_parquet(
    conn,
    *,
    release_id: UUID | str,
    manifest: Mapping[str, Any],
    parquet_path: Path | str,
    contribution_manifest: Mapping[str, Any],
    contribution_path: Path | str,
    identity_snapshot_path: Path | str,
    expected_family: str,
    provider="opta",
    batch_size=BATCH_SIZE,
) -> dict[str, Any]:
    """Stream a registered profile/part pair. A caller-supplied digest alone is insufficient.

    Acquire both session locks in the same order. Only one COPY is in flight.
    Both finish calls commit together, after every quarter has reconciled.
    """
    _writer(conn, batch_size)
    rid = ml_registry.parse_uuid(release_id)
    family = expected_family
    if (
        provider != "opta"
        or family not in ("A", "B")
        or manifest.get("family") != family
        or contribution_manifest.get("family") != family
    ):
        raise LemAdmissionError("Mismatched representation family or provider")
    ml_registry.verify_release_permitted(conn, rid, "historical_asof")
    dates = _days(manifest, family)
    stem = REP_STEM + ("_neural" if family == "B" else "")
    files = [
        (manifest, parquet_path, stem, SNAPSHOT_KEY, REP_REQUIRED_COLUMNS),
        (contribution_manifest, contribution_path, stem + "_contributions", PART_KEY, PART_COLUMNS),
    ]
    inventory = [
        _artifact(conn, rid, m, path, name, "historical_asof", key, cols) for m, path, name, key, cols in files
    ]
    mapping, map_rows, _ = _identity(conn, rid, identity_snapshot_path)
    runs, inserted = [], [0, 0]
    batches, longest = 0, 0.0
    with ExitStack() as stack:
        for _, _, name, _, _ in files:
            stack.enter_context(_import_lock(conn, rid, name))
        try:
            with conn.transaction():
                for (_, _, name, _, _), (digest, size, _) in zip(files, inventory, strict=True):
                    runs.append(
                        conn.execute(
                            """SELECT import_run_id,status,ingested_rows
                        FROM ml_shadow.begin_lem_import(%s,%s,'historical_asof',%s,%s,%s)""",
                            (rid, name, digest, mapping, size),
                        ).fetchone()
                    )
                if (runs[0][1] == "completed") != (runs[1][1] == "completed"):
                    raise LemAdmissionError("Incomplete publication pair")
        except psycopg.errors.CheckViolation as exc:
            raise LemAdmissionError("Rejected representation inventory") from exc
        if runs[0][1] == "completed":
            return dict(
                rows_inserted=0,
                contributions_inserted=0,
                batches_processed=0,
                rows_read=0,
                contributions_read=0,
                max_batch_transaction_ms=0.0,
            )
        try:
            with conn.transaction():
                ingest._stage_identities(conn, identity_snapshot_path, mapping, map_rows)
            stack.callback(lambda: None if conn.closed else conn.execute("DROP TABLE pg_temp.lem_bindings"))
            for idx, (_, path, _, _, columns) in enumerate(files):
                run_id, _, previous = runs[idx]
                digest, expected, _ = inventory[idx]
                parts = idx == 1
                params = (run_id, rid, family, digest) if parts else (run_id, rid, family, digest, inventory[1][0])
                select = _PART_SELECT if parts else _PROFILE_SELECT
                read = 0
                with _rep_stage(conn, parts, previous > 0) as (table, keys):
                    for cols in ingest.iter_parquet_column_batches(
                        path, columns, batch_size=min(BATCH_SIZE, batch_size)
                    ):
                        size = len(cols["as_of_date"])
                        rows = _part_rows(cols, dates, read) if parts else _profile_rows(cols, family, dates)
                        started = monotonic()
                        inserted[idx] += _write_reps(conn, table, keys, rows, size, select, params, previous > 0)
                        longest = max(longest, monotonic() - started)
                        batches += 1
                        read += size
                if read != expected or previous + inserted[idx] != expected:
                    raise LemAdmissionError("Incomplete representation stream")
            counts = _reconcile(conn, rid, family, dates, manifest)
            ingest._verify(identity_snapshot_path, mapping)
            for (_, path, _, _, _), (digest, _, _) in zip(files, inventory, strict=True):
                ingest._verify(path, digest)
            with conn.transaction():
                for (run_id, _, _), (digest, size, _) in zip(runs, inventory, strict=True):
                    conn.execute(
                        "SELECT ml_shadow.finish_lem_import(%s,true,%s,%s,%s,%s,0,0)",
                        (run_id, digest, mapping, size, size),
                    )
        except Exception:
            if not conn.closed:
                with conn.transaction():
                    for run_id, _, _ in runs:
                        conn.execute("SELECT ml_shadow.finish_lem_import(%s,false,NULL,NULL,0,0,0,0)", (run_id,))
            raise
    return dict(
        rows_inserted=inserted[0],
        contributions_inserted=inserted[1],
        rows_read=inventory[0][1],
        contributions_read=inventory[1][1],
        players_reconciled=counts["player"],
        club_roles_reconciled=counts["club_role"],
        batches_processed=batches,
        max_batch_transaction_ms=round(longest * 1000, 3),
    )


def _stats(n, occ_counts, choice_sums, exec_sums):
    n = float(n)
    occ, choice, ex = (np.asarray(v, dtype=np.float64) for v in (occ_counts, choice_sums, exec_sums))
    if (
        occ.shape != (16,)
        or choice.shape != (8,)
        or ex.shape != (16,)
        or not all(np.isfinite(v).all() for v in (occ, choice, ex))
        or not n.is_integer()
        or n < 0
        or (occ < 0).any()
        or (occ != np.floor(occ)).any()
        or occ.sum() != n
    ):
        raise LemAdmissionError("Invalid representation counts, sums or exposure")
    return int(n), occ, choice, ex


def compute_smoothed_representation_from_sufficient_stats(
    *,
    n_actions: float,
    occ_counts: Sequence[float],
    choice_sums: Sequence[float],
    exec_sums: Sequence[float],
) -> dict[str, Any] | None:
    """verify51.py smoothing, including the bridge's aggregate signed execution rate."""
    n, occ, choice, ex = _stats(n_actions, occ_counts, choice_sums, exec_sums)
    if n == 0:
        return None
    return dict(
        n_actions_prior=n,
        exec_per_100=float(100 * ex.sum() / (n + 50)),
        occupancy_vec=(occ / (n + 50)).tolist(),
        choice_vec=(choice / (n + 50)).tolist(),
        state_prob_vec=((occ + 0.5) / (n + 8)).tolist(),
        exec_vec=(ex / (occ + 30)).tolist(),
    )


def compute_leave_player_out_club_profile(
    *,
    club_stats: Mapping[str, Any],
    player_contrib: Mapping[str, Any] | None,
) -> dict[str, Any] | None:
    """Arithmetic only. Use get_m3_club_role for the verified vintage and coverage rules."""
    n, occ, choice, ex = _stats(**club_stats)
    if player_contrib is not None:
        m, p_occ, p_choice, p_ex = _stats(**player_contrib)
        n, occ, choice, ex = _stats(n - m, occ - p_occ, choice - p_choice, ex - p_ex)
    if n < 50:
        return None
    return compute_smoothed_representation_from_sufficient_stats(
        n_actions=n, occ_counts=occ, choice_sums=choice, exec_sums=ex
    )


# Pick the global vintage FIRST. An absent club at that vintage must never
# backfill from an older quarter. March remains available to other M1 consumers.
M3_VINTAGE = """
    SELECT as_of_utc FROM ml_shadow.representation_snapshots
    WHERE release_id=%s AND family='A' AND as_of_utc<(%s::date::timestamp AT TIME ZONE 'UTC')
    ORDER BY as_of_utc DESC LIMIT 1"""
M3_QUARANTINE = date(2026, 3, 31)
M3_PARTS = """
    SELECT player_id,n_actions,occupancy_counts,choice_sums,execution_sums
    FROM ml_shadow.representation_contributions
    WHERE release_id=%s AND family='A' AND as_of_date=%s AND team_id=%s AND role_group=%s
    ORDER BY source_row"""


def get_m3_club_role(
    conn, *, release_id, team_id: int, role_group: str, decision_date: date, exclude_player_id: int
) -> dict[str, Any] | None:
    """Model 3 consumes only completed Family A pairs. No substitution or quarantine override."""
    rid = ml_registry.parse_uuid(release_id)
    role = (role_group or "").strip().upper()
    if role == "FWD":
        role = "ATT"
    if role not in ROLES or type(exclude_player_id) is not int or exclude_player_id <= 0:
        return None
    if type(decision_date) is not date:
        raise ValueError("Expected a decision date")
    with conn.transaction():
        # Check explicitly even for the import writer, whose RLS permits recovery reads.
        ml_registry.verify_release_permitted(conn, rid, "historical_asof")
        if (
            conn.execute(
                """SELECT count(*) FROM ml_shadow.lem_import_runs
            WHERE release_id=%s AND artifact_name IN (%s,%s) AND status='completed'""",
                (rid, REP_STEM, REP_STEM + "_contributions"),
            ).fetchone()[0]
            != 2
        ):
            return None
        vintage = conn.execute(M3_VINTAGE, (rid, decision_date)).fetchone()
        if vintage and vintage[0].astimezone(UTC).date() == M3_QUARANTINE:
            # Seek past the entire quarter instead of filtering 28,509 rows.
            vintage = conn.execute(M3_VINTAGE, (rid, M3_QUARANTINE)).fetchone()
        if not vintage:
            return None
        day = vintage[0].astimezone(UTC).date()
        club = conn.execute(
            """SELECT n_actions_prior,exec_per_100,occupancy_vec,choice_vec,state_prob_vec,exec_vec
            FROM ml_shadow.representation_snapshots
            WHERE release_id=%s AND family='A' AND as_of_utc=%s AND entity_type='club_role'
              AND entity_id=%s AND role_group=%s AND coverage_status='observed' AND n_actions_prior>=50""",
            (rid, vintage[0], team_id, role),
        ).fetchone()
        if not club:
            return None
        total = np.zeros(41)
        compensation = np.zeros(41)
        player = None
        with conn.cursor(name="lem_m3_parts") as cur:
            cur.execute(M3_PARTS, (rid, day, team_id, role))
            for pid, n, occ, choice, ex in cur:
                # Compensated addition as in the reference pandas groupby.sum.
                delta = np.array([n, *occ, *choice, *ex]) - compensation
                updated = total + delta
                compensation = (updated - total) - delta
                total = updated
                if pid == exclude_player_id:
                    player = dict(n=n, occ_counts=occ, choice_sums=choice, exec_sums=ex)
        if total[0] != club[0]:
            raise LemAdmissionError("Inconsistent club and contribution denominators")
        if player is None:
            # Absent player-club edge: return the original published (float32) profile.
            rep = dict(
                zip(
                    ("n_actions_prior", "exec_per_100", "occupancy_vec", "choice_vec", "state_prob_vec", "exec_vec"),
                    club,
                    strict=True,
                )
            )
        else:
            rep = compute_leave_player_out_club_profile(
                club_stats=dict(n=total[0], occ_counts=total[1:17], choice_sums=total[17:25], exec_sums=total[25:]),
                player_contrib=player,
            )
        if rep is None:
            return None
        return dict(as_of_date=day, entity_id=team_id, role_group=role, **rep)
