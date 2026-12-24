"""Register, publish and reconcile both frozen primary horizons.

The service uses the verified task-private UDS, shared EFS ledger, signed
Object Lock archive, independently sealed daily exports and PG service logins.
--local-subprocess explicitly selects isolated test mode. Never fall back.
"""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
from queue import Empty, SimpleQueue
import time
from uuid import UUID

from psycopg import Error as DatabaseError, OperationalError
from psycopg.rows import dict_row

from . import forecast, ml_archive, ml_exporter, ml_feature_prep as prep, ml_ledger, ml_matchnet_inputs as schema
from . import ml_matchnet_v51 as matchnet, ml_observations, ml_registry, ml_runtime

SYSTEMS = ml_ledger.FORECAST_SYSTEMS
CHALLENGER, INCUMBENT = SYSTEMS
EXCLUSIONS = ml_ledger.SCHEDULE_EXCLUSIONS

# Walk the indexed kickoff range. A later date-only, withdrawn or cancelled
# revision must hide an earlier exact one, even when outside the frozen range.
DISCOVER = """
    WITH page AS MATERIALIZED (
        SELECT season_id,match_id,schedule_revision,scheduled_kickoff_at,schedule_hash,
               competition_season_id,kickoff_precision,status,observed_at,received_at,db_recorded_at
        FROM ml_shadow.fixture_schedule_revisions
        WHERE scheduled_kickoff_at >= %(first)s AND scheduled_kickoff_at < %(last)s
          AND (scheduled_kickoff_at,season_id,match_id)>(%(ko)s,%(sid)s,%(mid)s)
        ORDER BY scheduled_kickoff_at,season_id,match_id,schedule_revision DESC LIMIT %(limit)s
    )
    SELECT s.season_id,s.match_id,s.schedule_revision,s.scheduled_kickoff_at,s.schedule_hash,
           c.id AS competition_id,c.gender,c.is_international,
           s.kickoff_precision='exact' AND s.status='not_started' AND c.id=ANY(%(competitions)s::integer[])
           AND greatest(s.observed_at,s.received_at,s.db_recorded_at)<=%(now)s
           AND NOT EXISTS (SELECT FROM ml_shadow.fixture_schedule_revisions next
                           WHERE next.season_id=s.season_id AND next.match_id=s.match_id
                             AND next.schedule_revision>s.schedule_revision AND next.db_recorded_at<=%(now)s)
           AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunities o WHERE o.experiment_id=%(exp)s
                           AND o.season_id=s.season_id AND o.match_id=s.match_id
                           AND o.schedule_revision=s.schedule_revision AND o.opportunity_kind='primary'
                           OFFSET 1) AS pending
    FROM page s
    LEFT JOIN ml_shadow.input_competition_seasons cs ON cs.id=s.competition_season_id AND cs.season_id=s.season_id
    LEFT JOIN ml_shadow.input_competitions c ON c.id=cs.competition_id
    ORDER BY s.scheduled_kickoff_at,s.season_id,s.match_id
"""

_PAGE = """
    SELECT o.* FROM ml_shadow.forecast_opportunities o
    WHERE o.experiment_id=%(exp)s AND o.horizon=%(h)s AND o.opportunity_kind='primary'
      AND (o.target_issue_at,o.opportunity_id)>(%(target)s,%(oid)s)
"""
_ORDER = " ORDER BY o.target_issue_at,o.opportunity_id LIMIT %(limit)s"
DUE = _PAGE + """
    AND o.target_issue_at >= %(now)s AND o.target_issue_at<=%(until)s
    AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                    WHERE ev.opportunity_id=o.opportunity_id AND ev.system_id IS NULL
                      AND ev.event_type NOT IN ('registered','late_confirmed_xi_received'))
    AND (SELECT count(*) FROM ml_shadow.forecast_issues i
         WHERE i.opportunity_id=o.opportunity_id) < 2
""" + _ORDER
# Limit the indexed base page *before* probing the append-only event tables.
# A page containing only closed opportunities still advances the cursor.
BACKLOG = "WITH page AS MATERIALIZED (" + _PAGE + " AND o.target_issue_at < %(now)s " + _ORDER + """)
    SELECT o.*, NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                    WHERE ev.opportunity_id=o.opportunity_id AND ev.system_id IS NULL
                      AND ev.event_type NOT IN ('registered','late_confirmed_xi_received')) AS pending
    FROM page o ORDER BY o.target_issue_at,o.opportunity_id
"""
CHANGED = "WITH page AS MATERIALIZED (" + _PAGE + _ORDER + """)
    SELECT o.*, EXISTS (SELECT FROM ml_shadow.fixture_schedule_revisions s
                WHERE s.season_id=o.season_id AND s.match_id=o.match_id
                  AND s.schedule_revision>o.schedule_revision AND s.db_recorded_at<=%(now)s
                  AND s.status IN ('not_started','postponed','canceled','cancelled'))
    AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                    WHERE ev.opportunity_id=o.opportunity_id AND ev.event_type=ANY(%(exclude)s)) AS pending
    FROM page o ORDER BY o.target_issue_at,o.opportunity_id
"""

STATUS = """
    SELECT s.system_id, i.issue_id, i.latest_available_at, i.issued_at, m.mirrored_at,
           (i.home_xi_status='confirmed' AND i.away_xi_status='confirmed'
            AND i.fallback_code IS NULL AND i.fallback_model_id IS NULL) AS confirmed,
           ev.event_type,ev.reason_code, j.issue_id AS fallback_id
    FROM unnest(%(systems)s::text[]) s(system_id)
    LEFT JOIN ml_shadow.forecast_issues i ON i.opportunity_id=%(oid)s AND i.system_id=s.system_id
    LEFT JOIN ml_shadow.forecast_receipt_mirrors m ON m.issue_id=i.issue_id
    LEFT JOIN LATERAL (
        SELECT event_type,reason_code,evidence_sha256 FROM ml_shadow.forecast_opportunity_events
        WHERE opportunity_id=%(oid)s AND (system_id IS NULL OR system_id=s.system_id)
          AND event_type NOT IN ('registered','late_confirmed_xi_received')
        ORDER BY CASE event_type WHEN 'missed' THEN 1 WHEN 'closed' THEN 2 ELSE 0 END, event_id DESC LIMIT 1
    ) ev ON true
    LEFT JOIN LATERAL (
        SELECT issue_id FROM ml_shadow.forecast_issues
        WHERE ev.reason_code='MISSING_CONFIRMED_XI' AND record_sha256=ev.evidence_sha256
          AND system_id=s.system_id AND horizon='J2' AND is_canonical_primary LIMIT 1
    ) j ON true
"""

# A rejected immutable key cannot be published again. It is not a terminal
# opportunity event: the partner stays eligible and the miss waits for expiry.
# Keep this lookup off the batched health path and independent of later attempts.
RECOVERY_STATUS = """
    SELECT s.*, rejected.error_code AS rejection FROM (
""" + STATUS + """
    ) s LEFT JOIN LATERAL (
        SELECT error_code FROM ml_shadow.forecast_attempts
        WHERE opportunity_id=%(oid)s AND system_id=s.system_id
          AND worker_id='ml_scheduler' AND outcome='failed' AND starts_with(error_code,%(prefix)s)
        ORDER BY started_at DESC,attempt_id DESC LIMIT 1
    ) rejected ON true
"""


def _now(conn):
    return schema.utc(conn.execute("SELECT clock_timestamp()").fetchone()[0])


def _rows(conn, query, params):
    with conn.cursor(row_factory=dict_row) as cur:
        return cur.execute(query, params).fetchall()


def _batch(writer, query, params, cursors, budget):
    # At most two indexed pages. A saturated horizon must not starve the other one.
    rows = []
    for h in schema.LAG:
        key = (params["exp"], query, h)
        start = cursors.get(key, ("-infinity", UUID(int=0)))
        page = _rows(writer, query, dict(params, h=h, limit=budget, target=start[0], oid=start[1]))
        if len(page) < budget:
            cursors.pop(key, None)
        elif page:
            cursors[key] = (page[-1]["target_issue_at"], page[-1]["opportunity_id"])
        rows.extend(r for r in page if r.get("pending", True))
    rows.sort(key=lambda r: (r["target_issue_at"],r["opportunity_id"]))
    return rows


@contextmanager
def _lease(conn, exp, row):
    # No open transaction while the external publisher is running. A lost
    # session automatically releases the lease. Atomic archive creation and
    # 234's primary index still arbitrate writers outside this scheduler.
    key = f"{exp}/{row['season_id']}/{row['match_id']}"
    acquired = conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s,239))", (key,)).fetchone()[0]
    try:
        yield acquired
    finally:
        if acquired and not conn.closed:
            conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s,239))", (key,))


def _register(writer, exp, mapping, args, cursors, budget, *, lane="discover"):
    count = 0
    params = dict(args, first=exp["first_eligible_kickoff"], last=exp["last_eligible_kickoff_exclusive"],
                  competitions=list(map(int, mapping)), ko="-infinity", sid=0, mid=0)
    key = args["exp"], lane
    if key in cursors:
        params.update(cursors[key])
    remaining = budget
    while remaining > 0:
        params["limit"] = min(args["limit"], remaining)
        page = _rows(writer, DISCOVER, params)
        remaining -= len(page)
        for row in page:
            params.update(ko=row["scheduled_kickoff_at"], sid=row["season_id"], mid=row["match_id"])
            if not row["pending"]:
                continue
            universe = mapping[str(row["competition_id"])]["universe"]
            if universe != prep.universe_name(row):
                raise ValueError("Frozen universe disagrees with competition references")
            with _lease(writer, args["exp"], row) as acquired:
                if not acquired:
                    continue
                with writer.transaction():
                    for h in schema.LAG:
                        prior = writer.execute("""
                            SELECT o.opportunity_id,o.schedule_revision,
                              EXISTS (SELECT FROM ml_shadow.forecast_issues i WHERE i.is_canonical_primary
                                AND i.experiment_id=o.experiment_id AND i.match_id=o.match_id
                                AND i.season_id=o.season_id AND i.horizon=o.horizon),
                              EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                                WHERE ev.opportunity_id=o.opportunity_id AND ev.event_type=ANY(%s))
                            FROM ml_shadow.forecast_opportunities o
                            WHERE experiment_id=%s AND season_id=%s AND match_id=%s
                              AND horizon=%s AND opportunity_kind='primary'
                            ORDER BY schedule_revision DESC LIMIT 1
                        """, (args["exclude"], args["exp"], row["season_id"], row["match_id"], h)).fetchone()
                        if prior and (prior[1] >= row["schedule_revision"] or prior[2] or not prior[3]):
                            continue
                        result = ml_ledger.register_opportunity(
                            writer, experiment_id=args["exp"], season_id=row["season_id"], match_id=row["match_id"],
                            competition_id=row["competition_id"], universe=universe, horizon=h, kickoff_precision="exact",
                            schedule_revision=row["schedule_revision"], scheduled_kickoff_at=row["scheduled_kickoff_at"],
                            schedule_snapshot_sha256=row["schedule_hash"], eligibility_rule_sha256=exp["eligibility_rule_sha256"],
                            parent_opportunity_id=prior[0] if prior else None)
                        if result["status"] == "registered":
                            count += 1
                            if prior:
                                ml_ledger.record_opportunity_event(
                                    writer, opportunity_id=prior[0], event_type="replaced_by",
                                    replacement_opportunity_id=result["opportunity_id"], reason_code="NEW_REVISION",
                                    evidence_sha256=row["schedule_hash"])
        if len(page) < params["limit"]:
            cursors.pop(key, None)
            break
        cursors[key] = {k:params[k] for k in ("ko","sid","mid")}
    return count


def _v4(prepared, sources):
    """Use only the admitted coefficients and the matching pre-match state."""
    scope, data = prepared.scope, prepared.payload
    if prepared.incumbent:
        return prepared.incumbent["terms"], prepared.incumbent["state"]
    sources = prepared.sources
    try:
        model = sources.read("forecast-v4")
        schema.closed(model, {"home", "away", "rho", "elo_per_unit"})
        schema.require(prep.digest(model) == scope["artifact_sha256"], "Wrong Forecast-v4 release artifact")
        xi = data["horizon"] == "T60"
        state = sources.read(f"v4/{prep.fixture_key(scope)}-{data['horizon']}")
        base = {"home_elo", "away_elo", "home_scale", "away_scale"}
        usual = {"home_usual_sum", "away_usual_sum"} if xi else set()
        schema.closed(state, base | usual | {"available_at", "schedule_sha256"} | ({"player_rates"} if xi else set()))
        schema.require(state["schedule_sha256"] == scope["schedule_snapshot_sha256"].hex()
                       and schema.timestamp(state["available_at"]) <= schema.timestamp(data["latest"]),
                       "Stale Forecast-v4 state")
        terms = {k: state[k] for k in base}
        rates = state.get("player_rates", {})
        schema.require(isinstance(rates, dict) and all(k.isdigit() for k in rates), "Invalid player mapping")
        numbers = [*model["home"], *model["away"], model["rho"], model["elo_per_unit"],
                   *rates.values(), *(state[k] for k in base | usual)]
        schema.require(all(type(v) in (float, int) and math.isfinite(v) for v in numbers)
                       and min(state["home_scale"], state["away_scale"]) > 0
                       and len(model["home"]) == len(model["away"]) == 2, "Invalid Forecast-v4 terms")
        if xi:
            for side in ("home", "away"):
                players = prepared.lineup[side + "_starters"]
                terms[f"lineup_{side}_delta_elo"] = forecast.prematch_lineup_shift(
                    players, state[side + "_usual_sum"], {p: rates[str(p)] for p in players},
                    model["elo_per_unit"], confirmed=True)
        terms = dict(model=model, neutral=data["fixture"]["is_neutral"], **terms)
        prepared.incumbent.update(terms=terms,state=state)
        return terms, state
    except (ValueError, KeyError, TypeError, OSError) as exc:
        raise prep.Unavailable("INVALID_INCUMBENT_INPUT", str(exc)) from exc


def _incumbent(writer, verifier, archive, prepared, terms, state, snapshot):
    scope, data = prepared.scope, prepared.payload
    cutoff = schema.timestamp(data["latest"])
    grid = ml_ledger.compute_frozen_forecast_v4_grid(**terms)
    computed = datetime.now(timezone.utc)
    state_sha, uri = ml_archive.archive_input(archive, terms)
    inputs = dict(match_id=scope["match_id"], season_id=scope["season_id"], horizon=scope["horizon"],
                  kickoff=data["kickoff"], latest=data["latest"], state=terms, source=state)
    if scope["horizon"] == "T60":
        for side in ("home", "away"):
            inputs[side + "_starters"] = list(prepared.lineup[side + "_starters"])
    bound = ml_ledger.prepare_forecast(
        writer, archive=archive, opportunity_id=scope["opportunity_id"], system_id=INCUMBENT,
        release_id=scope["incumbent_release_id"], input_snapshot_id=snapshot, grid=grid, tail_policy="tail_bin_lumped",
        computed_at=computed, latest_observation_at=cutoff, latest_available_at=cutoff, lineup_info=prepared.lineup,
        input_manifest=inputs, input_manifest_sha256=prep.digest(inputs), identity_map_sha256=prep.digest(prepared.identity),
        filter_state_sha256=state_sha, filter_state_uri=uri, calibration_sha256=prep.digest(terms["model"]),
        feature_vector_sha256=prep.digest(dict(state=terms, lineup=prepared.lineup["lineup_snapshot_sha256"].hex())))
    publication = ml_ledger.publish_external_forecast(bound, archive=archive)
    return ml_ledger.reconcile_archived_receipt_to_ledger(
        verifier, archive=archive, receipt_key=publication["receipt_key"], opportunity_id=scope["opportunity_id"])


def _status(writer, opp):
    params = dict(oid=opp["opportunity_id"], systems=list(SYSTEMS), prefix=ml_ledger.ReceiptRejected.PREFIX)
    return {r["system_id"]: r for r in _rows(writer, RECOVERY_STATUS, params)}


def _key(archive, opp, system):
    return ml_archive.lookup_receipt_key(archive, dict(
        **ml_ledger._scope(opp), candidate=dict(system_id=system, opportunity_id=opp["opportunity_id"])))


def _attempt(writer, opp, system, started, issue=None, error=None):
    oid = opp["opportunity_id"]
    number = writer.execute("""SELECT attempt_no FROM ml_shadow.forecast_attempts
                               WHERE opportunity_id=%s AND system_id=%s
                               ORDER BY started_at DESC,attempt_id DESC LIMIT 1""", (oid, system)).fetchone()
    data = dict(opportunity_id=oid, system_id=system, release_id=opp[
        "challenger_release_id" if system == CHALLENGER else "incumbent_release_id"])
    ml_ledger._attempt(writer, data, "ml_scheduler", number[0]+1 if number else 1, started,
                       "failed" if error else "issued", issue, error)


def _error(health, opp, system, reason):
    health["error_count"] += 1
    if len(health["errors"]) >= 16:
        return
    health["errors"].append(dict(opportunity_id=str(opp["opportunity_id"]), system=system, reason=reason))


def _record_rejection(writer, opp, system, started, rejection, health):
    """Only acknowledge a rejection once its evidence commits on the writer."""
    try:
        with writer.transaction():
            writer.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s::text,234))", (opp["opportunity_id"],))
            prior = _status(writer, opp)[system]["rejection"]
            if prior is None:
                _attempt(writer, opp, system, started, error=rejection.attempt_code)
            elif prior != rejection.attempt_code:
                raise ml_archive.ArchiveIntegrityError("Conflicting receipt rejection")
    except DatabaseError as exc:
        # A lost COMMIT acknowledgement is ambiguous. Read back the outcome
        # on the next poll before attempting admission or any terminal event.
        health["mirror_pending"] += 1
        _error(health, opp, system, type(exc).__name__)
        return False
    _error(health, opp, system, rejection.reason)
    return True


def _recover(writer, verifier, archive, opp, health, adapter, ledger):
    """Only absence permits a new issue. A durable rejection permits a miss after expiry."""
    status = _status(writer, opp)
    unknown = False
    for system, row in status.items():
        if row["issue_id"] or row["event_type"] or row["rejection"]:
            continue
        started = _now(writer)
        try:
            key = _key(archive, opp, system)
            try:
                archive.read(key)
            except FileNotFoundError:
                if system != CHALLENGER:
                    continue
                result = matchnet.recover_native_publication(
                    writer, verifier_conn=verifier, adapter=adapter, ledger=ledger, archive=archive, opportunity=opp)
                if result is None:
                    continue
            else:
                result = ml_ledger.reconcile_archived_receipt_to_ledger(
                    verifier, archive=archive, receipt_key=key, opportunity_id=opp["opportunity_id"])
        except ml_ledger.ReceiptRejected as exc:
            if not _record_rejection(writer, opp, system, started, exc, health):
                unknown = True
        except ml_ledger.LedgerValidationError as exc:
            if _now(writer) <= opp["target_issue_at"]:
                unknown = True
            _error(health, opp, system, str(exc))
        except Exception as exc:
            unknown = True
            _error(health, opp, system, type(exc).__name__)
            _attempt(writer, opp, system, started, error="RECONCILIATION_FAILED")
            health["mirror_pending"] += 1
        else:
            _attempt(writer, opp, system, started, result["issue_id"])
            health["reconciled"] += 1
    return None if unknown else _status(writer, opp)


def _change(writer, verifier, archive, opp, health, adapter, ledger):
    schedule = ml_observations.get_latest_schedule_as_of(
        writer, season_id=opp["season_id"], match_id=opp["match_id"], as_of=_now(writer))
    if not schedule or schedule["schedule_revision"] <= opp["schedule_revision"]:
        return
    status = schedule["status"]
    if status in ("canceled", "cancelled"):
        event = "cancelled"
    elif status == "postponed":
        event = "postponed"
    elif schedule["kickoff_precision"] != "exact":
        event = "non_exact_kickoff_excluded"
    elif status == "not_started":
        event = "superseded_schedule"
    else:
        return
    if _now(writer) >= opp["window_open_at"] and _recover(writer, verifier, archive, opp, health, adapter, ledger) is None:
        return
    ml_ledger.record_opportunity_event(writer, opportunity_id=opp["opportunity_id"], event_type=event,
                                       reason_code=event.upper(), evidence_sha256=schedule["schedule_hash"])


def _close(writer, opp, reasons, health):
    oid = opp["opportunity_id"]
    with writer.transaction():
        writer.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s::text,234))", (oid,))
        if _now(writer) <= opp["target_issue_at"]:
            return
        rows = _status(writer, opp)
        if any(r["event_type"] in EXCLUSIONS for r in rows.values()):
            return
        for system, row in rows.items():
            if row["issue_id"] or row["event_type"]:
                continue
            if row["rejection"]:
                rejection = ml_ledger.ReceiptRejected.from_attempt(row["rejection"])
                ml_ledger.forecast_miss(writer, opp, system, rejection.miss_reason(opp["horizon"]),
                                        rejected_receipt_sha256=rejection.receipt_sha256)
            else:
                ml_ledger.forecast_miss(writer, opp, system, reasons.get(system, "DEADLINE_EXCEEDED"))
        if not writer.execute("""SELECT 1 FROM ml_shadow.forecast_opportunity_events
                                 WHERE opportunity_id=%s AND event_type='closed' AND system_id IS NULL""",
                              (oid,)).fetchone():
            ml_ledger.record_opportunity_event(writer, opportunity_id=oid, event_type="closed",
                                               reason_code="WINDOW_ELAPSED", evidence_sha256=opp["schedule_snapshot_sha256"])
            health["closed"] += 1


def _process(inference, writer, verifier, opp, sources, archive, adapter, ledger, health):
    now = _now(writer)
    deadline = opp["target_issue_at"]
    early = now < opp["window_open_at"]
    status = _status(writer, opp) if early else _recover(writer, verifier, archive, opp, health, adapter, ledger)
    if status is None:
        return
    pending = [s for s in SYSTEMS if not (status[s]["issue_id"] or status[s]["event_type"] or status[s]["rejection"])]
    if not pending:
        if now > deadline:
            _close(writer, opp, {}, health)
        return
    reasons = {}
    cutoff = next((r["latest_available_at"] for r in status.values() if r["issue_id"]), None)
    # A primary issue already establishes admissible preparation for this
    # pair. A subsequent history refresh cannot change its partner's miss.
    if now > deadline and (cutoff is not None or opp["registered_at"] > deadline):
        if INCUMBENT in pending and cutoff is not None:
            last = writer.execute("""SELECT error_code FROM ml_shadow.forecast_attempts
                                     WHERE opportunity_id=%s AND system_id=%s
                                     ORDER BY started_at DESC,attempt_id DESC LIMIT 1""",
                                  (opp["opportunity_id"], INCUMBENT)).fetchone()
            if last == ("INVALID_INCUMBENT_INPUT",):
                reasons[INCUMBENT] = last[0]
        _close(writer, opp, reasons, health)
        return
    try:
        # Reserve the second inference login for the independent scheduled
        # exporter. Serialize only preparation on the shared reader, never
        # the CPU-intensive numerical child, archive uploads or SQL mirrors.
        with sources.cache.lock:
            prepared, hit = prep.ready(inference, opp["opportunity_id"], sources=sources, cutoff=cutoff)
        health["cache_hits"] += int(hit)
        cutoff = schema.timestamp(prepared.payload["latest"])
    except prep.Unavailable as exc:
        for system in pending:
            reasons[system] = exc.reason
            if not early:
                _attempt(writer, opp, system, now, error=exc.reason)
                _error(health, opp, system, exc.reason)
    else:
        if INCUMBENT in pending:
            try:
                terms, state = _v4(prepared, sources)
            except prep.Unavailable as exc:
                pending.remove(INCUMBENT)
                reasons[INCUMBENT] = exc.reason
                if not early:
                    _attempt(writer, opp, INCUMBENT, now, error=exc.reason)
                    _error(health, opp, INCUMBENT, exc.reason)
        health["prepared"] += int(not hit)
        if early:
            return
        data = prepared.payload
        if pending and _now(writer) <= deadline:
            try:
                ml_archive.archive_input(archive, prepared.identity)
            except Exception as exc:
                for system in pending:
                    _error(health, opp, system, type(exc).__name__)
                    _attempt(writer, opp, system, now, error="ARCHIVE_UNAVAILABLE")
                return
        for system in (INCUMBENT, CHALLENGER):
            if system not in pending:
                continue
            started = _now(writer)
            if started > deadline:
                continue
            snapshot = ml_ledger.deterministic_snapshot_id(opp["opportunity_id"], system, data["latest"])
            try:
                if system == INCUMBENT:
                    result = _incumbent(writer, verifier, archive, prepared, terms, state, snapshot)
                else:
                    result = matchnet.issue_matchnet_v51_challenger(
                        writer, verifier_conn=verifier, adapter=adapter, archive=archive, ledger=ledger,
                        opportunity_id=opp["opportunity_id"], release_id=opp["challenger_release_id"],
                        input_snapshot_id=snapshot, identity_map_sha256=prep.digest(prepared.identity),
                        latest_observation_at=cutoff, latest_available_at=cutoff, fixture=data["fixture"],
                        completed=data["completed"], public_snapshot=data.get("public_snapshot"),
                        coverage=prepared.coverage, expected_coverage_sha256=prepared.coverage_sha256)
                if "issue_id" in result:
                    _attempt(writer, opp, system, started, result["issue_id"])
                    health["published"] += 1
                else:
                    reasons[system] = result["reason_code"]
                    _attempt(writer, opp, system, started, error=reasons[system])
            except ml_ledger.ReceiptRejected as exc:
                if not _record_rejection(writer, opp, system, started, exc, health):
                    return
            except Exception as exc:
                # The native publisher or S3 may already have succeeded. Never
                # re-run the model until the next authenticated recovery probe.
                code = type(exc).__name__
                _error(health, opp, system, code)
                _attempt(writer, opp, system, started, error=code)
                try:
                    ml_archive.read_receipt(archive, _key(archive, opp, system))
                except FileNotFoundError:
                    pass
                except Exception as probe:
                    _error(health, opp, system, type(probe).__name__)
                    health["mirror_pending"] += 1
                    return
                else:
                    health["mirror_pending"] += 1
    if _now(writer) > deadline:
        if _recover(writer, verifier, archive, opp, health, adapter, ledger) is not None:
            _close(writer, opp, reasons, health)


# Limit narrow opportunity keys before joining the two arms. No binary grids
# or feature blobs enter the monitoring path.
HEALTH_LIMIT = 128
HEALTH = """
    WITH page AS MATERIALIZED (
        SELECT opportunity_id,horizon,match_id,season_id,target_issue_at
        FROM ml_shadow.forecast_opportunities
        WHERE experiment_id=%(exp)s AND horizon=%(h)s AND opportunity_kind='primary'
          AND target_issue_at<=%(upper)s AND window_open_at<=%(now)s
        ORDER BY target_issue_at DESC,opportunity_id DESC LIMIT %(limit)s
    )
    SELECT p.*,r.* FROM page p CROSS JOIN LATERAL (
""" + STATUS.replace("%(oid)s", "p.opportunity_id") + """
    ) r ORDER BY p.target_issue_at DESC,p.opportunity_id DESC,r.system_id
"""


def _monitor(writer, params, health):
    systems = {s: dict(due=0, issued=0, confirmed_xi_t60=0, operational_fallback=0,
                       missed_by_reason=Counter(), elapsed=0) for s in SYSTEMS}
    health["monitor"] = dict(limit_per_horizon=HEALTH_LIMIT, truncated=False)
    for h in schema.LAG:
        page = _rows(writer, HEALTH, dict(params, systems=list(SYSTEMS), h=h, limit=HEALTH_LIMIT+1))
        if len(page) > HEALTH_LIMIT * len(SYSTEMS):
            health["monitor"]["truncated"] = True
            page = page[:HEALTH_LIMIT * len(SYSTEMS)]
        for row in page:
            if row["event_type"] in EXCLUSIONS:
                continue
            stats = systems[row["system_id"]]
            elapsed = row["target_issue_at"] < params["now"]
            stats["elapsed"] += int(elapsed)
            if row["issue_id"]:
                stats["issued"] += 1
                stats["confirmed_xi_t60"] += int(row["horizon"] == "T60" and row["confirmed"])
                if row["mirrored_at"]:
                    lag = (row["mirrored_at"] - row["issued_at"]).total_seconds()
                    health["max_mirror_lag_seconds"] = max(health["max_mirror_lag_seconds"], lag)
            elif row["event_type"] == "missed":
                stats["missed_by_reason"][row["reason_code"]] += 1
                if row["fallback_id"]:
                    stats["operational_fallback"] += 1
                    if len(health["fallbacks"]) >= 8:
                        continue
                    health["fallbacks"].append(dict(system=row["system_id"], issue_id=str(row["fallback_id"]),
                                                    opportunity_id=str(row["opportunity_id"])))
            else:
                stats["due"] += 1
    for stats in systems.values():
        stats["miss_rates"] = {k: n / stats["elapsed"] if stats["elapsed"] else None
                               for k,n in stats["missed_by_reason"].items()}
    health["systems"] = systems
    health["as_of"] = params["now"].isoformat()


def _services(inference, writer, verifier):
    for conn, role in ((inference, "inference"), (writer, "writer"), (verifier, "receipt_verifier")):
        ml_runtime.require_service(conn, role)


def _counters():
    return dict(prepared=0, cache_hits=0, error_count=0, published=0, reconciled=0, closed=0, errors=[],
                mirror_pending=0)


def run_once(inference, writer, verifier, *, experiment_id, sources, adapter, archive, ledger,
             batch_size=64, prepare_ahead=timedelta(minutes=2), max_fixtures=32,
             workers=2, connect=ml_runtime.connect):
    _services(inference, writer, verifier)
    if workers not in (1, 2):
        raise ValueError("Expected one or two issuance workers")
    if not 1 <= max_fixtures <= 64 or not 1 <= batch_size <= 256:
        raise ValueError("Expected batch_size in 1..256 and max_fixtures in 1..64")
    eid = ml_registry.parse_uuid(experiment_id)
    exp, = _rows(writer, "SELECT * FROM ml_shadow.forecast_experiments WHERE experiment_id=%s", (eid,))
    if (exp["challenger_system_id"], exp["incumbent_system_id"]) != SYSTEMS:
        raise ValueError("Unexpected frozen experiment systems")
    if hasattr(sources, "bind"):
        sources.bind(inference, exp["eligible_universe_sha256"])
    mapping = sources.universe(exp["eligible_universe_sha256"])
    now = _now(writer)
    params = dict(exp=eid, now=now, limit=batch_size, exclude=list(EXCLUSIONS))
    health = dict(_counters(), registered=0, max_mirror_lag_seconds=0., fallbacks=[], experiment_id=str(eid))

    def visit(opportunities, *, changed, sessions=(inference,writer,verifier), stats=health):
        reader, owner, mirror = sessions
        for opp in opportunities:
            with _lease(owner, eid, opp) as acquired:
                if not acquired:
                    continue
                opp.update(challenger_release_id=exp["challenger_release_id"],
                           incumbent_release_id=exp["incumbent_release_id"])
                if changed:
                    _change(owner, mirror, archive, opp, stats, adapter, ledger)
                else:
                    _process(reader, owner, mirror, opp, sources, archive, adapter, ledger, stats)

    cursors = sources.cache.cursors
    visit(_batch(writer, CHANGED, params, cursors, max_fixtures), changed=True)
    health["registered"] = _register(writer, exp, mapping, params, cursors, max_fixtures)
    # While the historical cursor is saturated, independently visit the
    # imminent kickoff ranges. A long backfill cannot delay a new deadline.
    if (eid, "discover") in cursors:
        for h, delta in (("T60", timedelta(hours=1)), ("J2", timedelta(hours=48))):
            start = now + delta
            end = start + exp["issuance_tolerance"] + prepare_ahead
            urgent = dict(exp, first_eligible_kickoff=max(exp["first_eligible_kickoff"], start),
                          last_eligible_kickoff_exclusive=min(exp["last_eligible_kickoff_exclusive"], end))
            health["registered"] += _register(writer, urgent, mapping, params, cursors, max_fixtures, lane=h)
    params["now"] = _now(writer)
    params["until"] = params["now"] + exp["issuance_tolerance"] + prepare_ahead
    live = _batch(writer, DUE, params, cursors, max_fixtures)
    if workers == 1 or len(live) < 2:
        visit(live, changed=False)
    else:
        # The caller consumes the same deadline-ordered queue as one helper.
        # Never share writer sessions (session leases are reentrant) or let
        # either worker move a paging cursor.
        queue = SimpleQueue()
        for opp in live:
            queue.put(opp)

        def due():
            while True:
                try:
                    yield queue.get_nowait()
                except Empty:
                    return

        def second():
            stats = _counters()
            with connect("writer") as owner, connect("receipt_verifier") as mirror:
                ml_runtime.require_service(owner, "writer")
                ml_runtime.require_service(mirror, "receipt_verifier")
                visit(due(), changed=False, sessions=(inference, owner, mirror), stats=stats)
            return stats

        with ThreadPoolExecutor(max_workers=1, thread_name_prefix="ml-due") as pool:
            other = pool.submit(second)
            visit(due(), changed=False)
            for name, value in other.result().items():
                if name == "errors":
                    health[name].extend(value[:16-len(health[name])])
                else:
                    health[name] += value
    visit(_batch(writer, BACKLOG, params, cursors, max_fixtures), changed=False)
    now = _now(writer)
    _monitor(writer, dict(params, now=now, upper=now+exp["issuance_tolerance"]), health)
    return health


def export_daily_digest(conn, archive, day):
    """Run separately under the archive's evaluator IAM grant after the UTC day closes."""
    ml_runtime.require_service(conn, "evaluator")
    return ml_ledger.seal_daily_digest(conn, archive, day, _now(conn))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--experiment-id", type=UUID)
    parser.add_argument("--sources", type=Path)
    parser.add_argument("--ledger", type=Path, default=Path("/ledger"))
    parser.add_argument("--socket", type=Path, default=Path("/work/matchnet.sock"))
    parser.add_argument("--local-subprocess", action="store_true")
    parser.add_argument("--max-fixtures", type=int, default=32)
    parser.add_argument("--archive-dir", type=Path, help="Local archive for isolated runs")
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--python")
    parser.add_argument("--poll-seconds", type=float, default=5)
    parser.add_argument("--digest-date", type=date.fromisoformat, help="Evaluator-only daily export and verification")
    args = parser.parse_args(argv)
    if args.digest_date:
        with ml_runtime.connect("evaluator") as conn:
            proof = export_daily_digest(conn, ml_runtime.archive(args.archive_dir, evaluator=True), args.digest_date)
            print(json.dumps(proof))
        return
    if not args.experiment_id or not 1 <= args.poll_seconds <= 30:
        parser.error("Supply --experiment-id and a 1..30 second polling interval")
    if args.local_subprocess:
        if not (args.bundle and args.sources and args.archive_dir):
            parser.error("Local mode requires --bundle, --sources and --archive-dir")
        adapter = matchnet.MatchNetSubprocessAdapter(matchnet.verify_matchnet_bundle(
            args.bundle, python_executable=args.python))
        sources = prep.Sources(args.sources)
        archive = ml_runtime.archive(args.archive_dir)
    else:
        if args.python or args.bundle or args.sources or args.archive_dir:
            parser.error("Local runtime and file options require --local-subprocess")
        adapter = ml_runtime.SocketAdapter(args.socket, secret=bytes.fromhex(os.environ["V2_ML_SOCKET_KEY_HEX"]))
        archive = ml_runtime.archive(None)
        sources = ml_exporter.LiveSources(archive, args.experiment_id, ml_exporter.load_config(archive))
    delay = args.poll_seconds
    while True:
        try:
            with (ml_runtime.connect("inference") as inference, ml_runtime.connect("writer") as writer,
                  ml_runtime.connect("receipt_verifier") as verifier):
                summary = run_once(inference, writer, verifier, experiment_id=args.experiment_id,
                                   sources=sources, adapter=adapter, archive=archive, max_fixtures=args.max_fixtures,
                                   ledger=args.ledger / str(args.experiment_id))
            delay = args.poll_seconds
        except OperationalError:
            if args.once:
                raise
            delay = min(30, 2 * delay)
            summary = dict(error="DATABASE_UNAVAILABLE", retry_seconds=delay)
        print(json.dumps(summary, sort_keys=True), flush=True)
        if args.once:
            return
        time.sleep(delay)


if __name__ == "__main__":
    main()
