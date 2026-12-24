"""Agonetic-Sport private Modal worker. Read the published Agonetic fixtures and keep scores private."""

import json
import os
import time
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from urllib.error import HTTPError, URLError

import modal

PINS = {
    "lem": "31c2ac1621001a5b0c229cddf6571a7e98750e1e2f70f9805d5f5ebfdcaf3971",
    "matchnet": "51b082e73ae13aab76b9e8d167c8fab3347a2e6ae12b14081f8c843baa91c171",
    "tacticrl": "1998fb649d061ce79da3256d0a96ec38f68db75e63ab344b519dd07c42c597c3",
}
INDEX = "623acbab02817a36e4a5ca2e40c97c58a540be2144d6cceccc88bfc1e9d06488"

app = modal.App("vega-sport")
base = Path("/reports")
pending = Path("/inbox")
inbox = modal.Volume.from_name("vega-sport-inbox", create_if_missing=True)
reports = modal.Volume.from_name("vega-sport-private-reports", create_if_missing=True)
image = modal.Image.debian_slim(python_version="3.12")
if modal.is_local():
    from modal.workspace import Workspace

    w = Workspace.from_context()
    w.hydrate()
    if w.name != "production-1":
        raise ValueError("the Sport worker belongs in production-1")
    index = Path(os.environ["VEGA_FIXTURE_INDEX"])
    if sha256(index.read_bytes()).hexdigest() != INDEX:
        raise ValueError("wrong fixture archive")
    image = image.add_local_file(
        "vega/ml_modal.py", remote_path="/root/vega/ml_modal.py"
    ).add_local_file(index, remote_path="/root/opta.json")

    for module in (
        "sport_stream",
        "sport_lineup",
        "sport_feed",
        "ml_grid",
        "ml_registry",
        "ml_matchnet_bundle",
        "ml_matchnet_inputs",
        "forecast_blend",
        "forecast_trial",
        "inplay",
        "forecast",
        "power",
    ):
        image = image.add_local_file(
            f"vega/{module}.py", remote_path=f"/root/vega/{module}.py"
        )


def invoke(model, request):
    if model not in PINS:
        raise ValueError("unknown model")
    out = modal.Function.from_name(
        "vega-" + model, "score", environment_name="main"
    ).remote(request)
    if (
        out["release"] != PINS[model]
        or out["model"] != model
        or out["visibility"] != "private"
        or out["public_eligible"] is not False
        or out["mode"] != request["mode"]
    ):
        raise ValueError("rejected model response")
    return out


@app.function(image=image, timeout=900, max_containers=2, scaledown_window=5)
def infer(model: str, request: dict):
    """Authenticated Sport integration for sealed event packets, forecasts and signing requests."""
    from vega.ml_modal import inference_request

    return invoke(model, inference_request(model, request, datetime.now(UTC)))


@app.function(
    image=image,
    volumes={str(pending): inbox},
    single_use_containers=True,
    max_containers=1,
    timeout=120,
)
def submit(model: str, request: dict):
    from vega.ml_modal import receive

    key = receive(pending, model, request, PINS)
    inbox.commit()
    return key


@app.function(
    image=image,
    volumes={str(base): reports.with_mount_options(read_only=True)},
    single_use_containers=True,
    timeout=60,
)
def result(key: str):
    import re

    if not re.fullmatch("[0-9a-f]{64}", key):
        raise ValueError("invalid request ID")
    path = base / "results" / (key + ".json")
    return json.loads(path.read_text()) if path.exists() else None


@app.function(
    image=image,
    volumes={
        str(base): reports,
        str(pending): inbox.with_mount_options(read_only=True),
    },
    timeout=1500,
    max_containers=1,
    single_use_containers=True,
)
def process(day=None):
    """Single writer for automated runs and explicit historical reconciliation."""
    from vega.ml_modal import dispatch, drain, fixtures, save

    raw = Path("/root/opta.json").read_bytes()
    if sha256(raw).hexdigest() != INDEX:
        raise ValueError("corrupt index")
    rows = json.loads(raw)
    days = sorted({r["match_date"] for r in rows}, reverse=True)
    today = datetime.now(UTC).date()
    status = Counter(completed=0, cached=0, unavailable=0)

    def consume(start, end):
        for m in fixtures(start, end, status="all"):
            result = dispatch(base, m, rows, PINS, invoke)
            status[result] += 1
            if result == "completed":
                reports.commit()

    checkpoint = base / "schedule.json"
    if day is not None:
        if day not in days or date.fromisoformat(day) > today:
            raise ValueError("day outside the release")
        consume(day, day)
    else:
        status.update(drain(pending, base / "results", PINS, invoke))
        reports.commit()
        consume(str(today - timedelta(days=2)), str(today))
        prior = json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
        i = (
            prior["cursor"]
            if prior.get("releases") == PINS and prior.get("index") == INDEX
            else 0
        )
        # Rotate through covered days, including corrections to older Sport fixtures.
        day = days[i % len(days)]
        if date.fromisoformat(day) < today - timedelta(days=2):
            consume(day, day)
        save(
            checkpoint,
            {
                "cursor": (i + 1) % len(days),
                "day": day,
                "counts": dict(status),
                "releases": PINS,
                "index": INDEX,
                "utc": datetime.now(UTC).isoformat(),
            },
        )
    reports.commit()
    return dict(status, day=day)


@app.function(
    schedule=modal.Cron("*/15 * * * *"),
    timeout=1700,
    max_containers=1,
    scaledown_window=5,
)
def tick():
    return process.remote()


@app.function(timeout=1700, max_containers=1, scaledown_window=5)
def replay(day: str):
    return process.remote(day)


@app.function(
    image=image,
    volumes={str(base): reports.with_mount_options(read_only=True)},
    single_use_containers=True,
    timeout=60,
)
def report(match_id: str):
    from vega.ml_modal import read_report

    return read_report(base, match_id, PINS)


@app.function(
    image=image,
    volumes={str(base): reports.with_mount_options(read_only=True)},
    single_use_containers=True,
    timeout=60,
)
def status():
    state = base / "schedule.json"
    summary = json.loads(state.read_text()) if state.exists() else {}
    for key in ("rolling", "pulse", "lem", "blend"):
        summary[key] = read_state(key).get("summary")
    return summary


feed = modal.Volume.from_name("vega-sport-feed").with_mount_options(read_only=True)
source = Path("/feed")
writes = {str(base): reports, str(source): feed}
reads = {str(base): reports.with_mount_options(read_only=True)}


def read_state(name):
    path = base / (name + ".json")
    return json.loads(path.read_text()) if path.exists() else {}


def publish(name, summary, rows):
    from vega.ml_modal import save

    summary["utc"] = datetime.now(UTC).isoformat()
    save(base / (name + ".json"), dict(summary=summary, rows=rows))
    reports.commit()
    print(name, summary)
    return summary


def completed_since(day, today):
    from vega.ml_modal import fixtures

    first = date.fromisoformat(day) + timedelta(days=1)
    while first <= today:
        end = min(first + timedelta(days=27), today)
        yield from fixtures(str(first), str(end))
        first = end + timedelta(days=1)


@app.function(
    image=image,
    volumes=writes,
    schedule=modal.Cron("35 * * * *"),
    max_containers=1,
    single_use_containers=True,
    timeout=3300,
    memory=3072,
)
def events():
    """Backfill every changed regulation packet, independently of live fixture polling."""
    from concurrent.futures import ThreadPoolExecutor
    from vega.ml_modal import save
    from vega.sport_stream import resolve
    from vega.sport_feed import packet, encode, START

    state = json.loads((source / "current.json").read_text())
    summary = state["summary"]
    prior = read_state("lem")
    directory = base / "events"
    directory.mkdir(exist_ok=True)
    today = datetime.now(UTC).date()
    calendar = completed_since(START, today)
    jobs = {}
    unresolved = []
    for m in calendar:
        r = resolve(m, state, "Played")
        if not r or r["match_id"] not in state["events"]:
            unresolved.append(m["id"])
            continue
        mid = r["match_id"]
        key = sha256(encode([PINS["lem"], state["events"][mid], r])).hexdigest()
        if mid in jobs:
            raise ValueError("ambiguous Sport fixture mapping")
        jobs[mid] = (m["id"], key)

    def score_event(item):
        mid, (sid, key) = item
        dest = directory / (key + ".json")
        try:
            if not dest.exists():
                pkt = packet(
                    source,
                    state["fixtures"][mid],
                    state["events"][mid],
                    summary["observed"],
                )
                result = invoke("lem", dict(mode="events", packet=pkt))["output"]
                if result["match_id"] != mid or result["historical"] is not True:
                    raise ValueError("unknown event response")
                save(dest, result)
            result = json.loads(dest.read_text())
            totals = []
            for team in (result["home"], result["away"]):
                marks = [s["xg"] for s in result["shots"] if s["team"] == team]
                totals.append(sum(marks) if all(v is not None for v in marks) else None)
            return sid, dict(
                day=result["day"],
                home=result["home"],
                away=result["away"],
                xg=totals,
                key=key,
                opta_id=mid,
                shots=len(result["shots"]),
                actions=len(result["score10"]),
            )
        except Exception as exc:
            print("LEM unavailable", mid, type(exc).__name__, str(exc)[:120])
            return sid, None

    with ThreadPoolExecutor(2) as pool:
        inventory = dict(pool.map(score_event, jobs.items()))
    rows = {k: v for k, v in inventory.items() if v}
    stats = dict(
        matches=len(rows),
        errors=len(inventory) - len(rows),
        unresolved=unresolved,
        unlinked=len(state["events"]) - len(jobs),
        source=summary,
        release=PINS["lem"],
        changed=sum(v != prior.get("rows", {}).get(k) for k, v in rows.items()),
        shots=sum(v["shots"] for v in rows.values()),
        actions=sum(v["actions"] for v in rows.values()),
    )
    return publish("lem", stats, rows)


@app.function(image=image, volumes=reads, single_use_containers=True, timeout=60)
def event_report(match_id: str):
    state = read_state("lem")
    if (
        state.get("summary", {}).get("release") == PINS["lem"]
        and match_id in state["rows"]
    ):
        row = state["rows"][match_id]
        receipt = json.loads((base / "events" / (row["key"] + ".json")).read_text())
        if receipt["match_id"] == row["opta_id"] and receipt["historical"] is True:
            return receipt
    return None


@app.function(
    image=image,
    volumes=writes,
    schedule=modal.Cron("*/15 * * * *"),
    max_containers=1,
    single_use_containers=True,
    timeout=1800,
    memory=2048,
)
def roll():
    from vega import sport_lineup
    from vega.ml_modal import fixtures, report_path
    from vega.sport_stream import prematch, reconcile, recent
    from vega.sport_feed import TERMINAL

    state = json.loads((source / "current.json").read_text())
    today = datetime.now(UTC).date()
    state = reconcile(state, completed_since(TERMINAL, today))
    lem = read_state("lem")
    prior = read_state("rolling").get("rows", {})
    rows = {}
    errors = unmatched = ready = 0
    waiting = {}
    for m in fixtures(
        str(today - timedelta(days=1)), str(today + timedelta(days=7)), status="all"
    ):
        mid = m["id"]
        report_path(base, mid)
        now = datetime.now(UTC)
        old = prior.get(mid)
        if not m.get("time_utc"):
            continue
        kickoff = datetime.fromisoformat(m["time_utc"])
        if kickoff <= now:
            # Freeze the last genuinely prospective row. Never issue a late replacement.
            if (
                old
                and old["kickoff"] == m["time_utc"]
                and old["release"] == PINS
                and old["home"] == m["home_team"]["id"]
                and old["away"] == m["away_team"]["id"]
                and m["status"] in ("not_started", "in_play", "half_time")
            ):
                rows[mid] = old
            continue
        if m["status"] != "not_started":
            continue
        try:
            row = prematch(m, state, PINS, invoke, old, lambda: datetime.now(UTC))
            if row:
                if (
                    lem.get("summary", {}).get("source", {}).get("digest")
                    == row["source"]
                    and lem["summary"]["release"] == PINS["lem"]
                    and all("xg" in x for x in lem["rows"].values())
                    and datetime.now(UTC) < kickoff
                ):
                    r = state["fixtures"][row["opta_id"]]
                    row = dict(
                        row,
                        lem={
                            side: recent(lem["rows"], r[side + "_team_id"], row["day"])
                            for side in ("home", "away")
                        },
                        lem_observed=lem["summary"]["utc"],
                    )
                rows[mid] = row
                if kickoff - now <= sport_lineup.WINDOW:
                    try:
                        found = sport_lineup.forecast(
                            m,
                            row,
                            state,
                            sport_lineup.fetch(mid),
                            invoke,
                            lambda: datetime.now(UTC),
                        )
                        if found:
                            rows[mid] = dict(row, lineup=found)
                            ready += 1
                    except sport_lineup.LineupGap as exc:
                        # The eleven behind an earlier line-up forecast no longer stands.
                        rows[mid] = {k: v for k, v in row.items() if k != "lineup"}
                        waiting[mid] = str(exc)
                    except Exception as exc:
                        waiting[mid] = type(exc).__name__
            else:
                unmatched += 1
        except Exception as exc:
            print("Preview unavailable", mid, type(exc).__name__, str(exc)[:120])
            errors += 1
    summary = dict(
        matches=len(rows),
        changed=sum(prior.get(k) != v for k, v in rows.items()),
        errors=errors,
        unmatched=unmatched,
        lineups=dict(ready=ready, waiting=waiting),
        pending_history=state["missing"],
        unverified=state["unverified"],
        source=state["summary"],
    )
    result = publish("rolling", summary, rows)
    try:
        blend.spawn()
    except Exception as exc:
        print("Blend dispatch deferred", type(exc).__name__)
    return result


@app.function(
    image=image,
    volumes={str(base): reports},
    max_containers=1,
    single_use_containers=True,
    timeout=120,
)
def blend():
    """Pair the public forecast with MatchNet before kickoff, then settle. Private ledger only."""
    from vega.forecast_blend import STOP, details, observe
    from vega.ml_modal import fixtures

    now = datetime.now(UTC)
    if now > STOP + timedelta(days=3):
        return None
    rolling = read_state("rolling")
    age = now - datetime.fromisoformat(rolling["summary"]["utc"])
    previews = rolling["rows"] if timedelta(0) <= age <= timedelta(minutes=45) else {}
    calendar = list(
        fixtures(
            str(now.date() - timedelta(days=3)),
            str(now.date() + timedelta(days=7)),
            status="all",
        )
    )
    public = details(calendar, datetime.now(UTC))
    state = read_state("blend").get("rows", {})
    observe(state, datetime.now(UTC), calendar, previews, public)
    pairs = [r["pre"] for r in state.values() if r["pre"]]
    summary = dict(
        matches=len(state),
        paired=len(pairs),
        goals=sum(bool(p.get("blend_over")) for p in pairs),
        lineups=sum(bool(p.get("lineup_blend")) for p in pairs),
        settled=sum(bool(r["pre"] and r["score"]) for r in state.values()),
        excluded=sum(r["excluded"] for r in state.values()),
    )
    return publish("blend", summary, state)


@app.function(image=image, volumes=reads, single_use_containers=True, timeout=60)
def blend_report():
    from vega.forecast_blend import report, running_report

    state = read_state("blend")
    rows = state.get("rows", {})
    return dict(
        summary=state.get("summary"),
        results=report(rows),
        running=running_report(rows, read_state("play").get("rows", {})),
    )


# One shared pause covers the observed 4 s publication lag and 2 s live cache.
# A retry must fetch BOTH resources, and may only score previously unscored games.
LIVE_RETRY_SECONDS = 8
# The pulse runs every two minutes. A longer silence is a gap of its own.
LATE_PULSE = timedelta(minutes=5)
GAP_AGE = timedelta(days=30)
GAP_ENTRIES = 60
# A match in one of these states before the silence was not waiting for a forecast.
IDLE = {("board", "not_live"), ("board", "absent")}


def _retry_read(exc):
    from vega.sport_stream import LiveGap

    if isinstance(exc, HTTPError):
        # The live API can explicitly request a one-second wait during a revision race.
        wait = (exc.headers or {}).get("Retry-After", "0")
        return (
            exc.code in (408, 500, 502, 503, 504)
            and wait.isdecimal()
            and len(wait) < 4
            and int(wait) <= LIVE_RETRY_SECONDS
        )
    if isinstance(exc, URLError):
        exc = exc.reason
    return isinstance(exc, (LiveGap, TimeoutError, ConnectionError))


def _live_version(observation):
    """Revision counters restart when Agonetic begins tracking a new generation."""
    from vega.sport_stream import LiveRejected

    generation = observation.get("generation", 0)
    revision = observation.get("revision")
    if any(type(n) is not int or n < 0 for n in (generation, revision)):
        raise LiveRejected("invalid_revision")
    return generation, revision


def _still_current(score, detail):
    # A minute tick alone does not invalidate a fresh forecast for its stamped
    # minute. A phase, score, card or generation change invalidates it.
    return (
        isinstance(score, dict)
        and score.get("suspended") is False
        and score.get("generation", 0) == detail.get("generation", 0)
        and all(
            score.get(k) == detail.get(k)
            for k in ("match", "kickoffAt", "status", "period", "score", "reds")
        )
    )


def _reason(exc):
    """A stable cause without any payload or URL."""
    from vega.sport_stream import LiveRejected

    if isinstance(exc, LiveRejected):
        return str(exc)
    return type(exc).__name__ + (f"_{exc.code}" if isinstance(exc, HTTPError) else "")


def _log_gaps(active, live, gaps, now):
    """Keep why each started match has no forecast, after the next pulse replaces the report.

    The log holds changes only: a repeated cause adds nothing. This function has one
    writer, the pulse. It must never stop a forecast, so a broken log starts again.
    """
    from vega.ml_modal import save

    try:
        try:
            log = read_state("gaps")["rows"]
            log = {
                mid: row
                for mid, row in log.items()
                if now - datetime.fromisoformat(row["kickoff"]) < GAP_AGE
                and all(e["at"] and e["stage"] and e["reason"] for e in row["log"])
            }
        except (ValueError, KeyError, TypeError, AttributeError):
            log = {}
        try:
            last = datetime.fromisoformat(read_state("pulse")["summary"]["utc"])
        except (ValueError, KeyError, TypeError):
            last = now
        changed = False
        for mid, row in active.items():
            entries = log.setdefault(mid, dict(kickoff=row["kickoff"], log=[]))["log"]
            before = (entries[-1]["stage"], entries[-1]["reason"]) if entries else None
            fresh = []
            # The worker itself did not run. Matches that had already ended need no entry.
            if now - last > LATE_PULSE and before not in IDLE:
                start = max(last, datetime.fromisoformat(row["kickoff"]))
                if now - start > LATE_PULSE:
                    fresh.append(
                        dict(at=start.isoformat(), stage="worker", reason="late_pulse")
                    )
            gap = (
                dict(stage="live", reason="scored")
                if mid in live
                else gaps.get(mid, dict(stage="board", reason="unknown"))
            )
            if fresh or before != (gap["stage"], gap["reason"]):
                fresh.append(dict(at=now.isoformat(), **gap))
            if fresh:
                entries += fresh
                del entries[:-GAP_ENTRIES]
                changed = True
        if changed:
            save(base / "gaps.json", dict(rows=log))
    except Exception as exc:
        print("Live gap log unavailable", type(exc).__name__)


def _keep_play(live):
    """Record the first forecast of each ten minutes beside the plain clock.

    The pulse is the only writer. A failure here must never stop a forecast.
    """
    from vega.ml_modal import save

    plain = {mid: row.pop("plain", None) for mid, row in live.items()}
    try:
        play = read_state("play").get("rows", {})
        changed = False
        for mid, row in live.items():
            band = str(row["minute"] // 10)
            if not plain[mid] or row["minute"] >= 90 or band in play.get(mid, {}):
                continue
            play.setdefault(mid, {})[band] = dict(
                at=row["updated"],
                minute=row["minute"],
                score=row["score"],
                reds=row["reds"],
                current=plain[mid],
                chances=row["wdl"],
            )
            changed = True
        if changed:
            save(base / "play.json", dict(rows=play))
    except Exception as exc:
        print("Play record unavailable", type(exc).__name__)


def _live_predictions(active, gaps):
    """Return the forecasts. Fill gaps with the cause for every other active match."""
    from vega.ml_modal import report_path
    from vega.sport_stream import (
        LiveGap,
        LiveRejected,
        checked,
        clock_model,
        fetch,
        inplay,
        running,
        select,
    )

    # Reserve time for publication and the next two-minute tick during wider outages.
    retry_deadline = time.monotonic() + 90
    live = {}
    accepted = {}

    def miss(mid, stage, reason, seen=None):
        gaps[mid] = dict(stage=stage, reason=reason)
        for k, kind in (("revision", int), ("minute", int), ("status", str)):
            value = (seen or {}).get(k)
            gaps[mid][k] = value if type(value) is kind else None

    pending = dict.fromkeys(active, (-1, -1))
    errors = 0
    recovered = set()
    clock = None
    for attempt in (1, 2):
        if not pending:
            break
        if isinstance(clock, Exception):
            clock = None
        if attempt == 2:
            if time.monotonic() + LIVE_RETRY_SECONDS >= retry_deadline:
                print("Live retry deadline", len(pending))
                # Each match keeps the cause of its first attempt.
                errors += len(pending)
                break
            time.sleep(LIVE_RETRY_SECONDS)
        try:
            board = fetch("scores")["matches"]
        except Exception as exc:
            print("Live board unavailable", type(exc).__name__, "attempt", attempt)
            for mid in pending:
                gaps.setdefault(mid, dict(stage="board", reason=_reason(exc)))
            if attempt == 1 and _retry_read(exc):
                if isinstance(exc, HTTPError):
                    exc.close()
                continue
            # A total board outage must still fail loudly. A failed second
            # board read must not discard other matches scored on the first.
            if not live:
                raise
            errors += len(pending)
            break

        # A retry for one fixture can reveal a change in a sibling. Never
        # replay the sibling's inference or carry halftime into the next half.
        for mid, detail in accepted.items():
            if not _still_current(board.get(mid), detail):
                print("Live unavailable", mid, "board_changed")
                miss(mid, "board", "board_changed", board.get(mid))
                del live[mid]

        batch, pending = pending, {}
        for mid, version in batch.items():
            if attempt == 2 and time.monotonic() >= retry_deadline:
                print("Live unavailable", mid, "retry_deadline")
                errors += 1
                continue
            stage = "board"
            score = detail = None
            try:
                score = board.get(mid)
                if not score:
                    miss(mid, stage, "absent")
                    continue
                if score["status"] not in ("in_play", "half_time"):
                    miss(mid, stage, "not_live", score)
                    continue
                if score["suspended"]:
                    miss(mid, stage, "suspended", score)
                    continue
                report_path(base, mid)
                if score["match"] != mid:
                    raise LiveRejected("fixture_mismatch")
                row = active[mid]
                board_version = _live_version(score)
                version = max(version, board_version)
                stage = "detail"
                detail = fetch("matches/" + mid)
                detail_version = _live_version(detail)
                if detail_version < version:
                    raise LiveGap("lagging_revision")
                version = detail_version
                if detail_version == board_version and any(
                    detail.get(k) != score.get(k)
                    for k in (
                        "score",
                        "status",
                        "period",
                        "reds",
                        "minute",
                        "minuteAdded",
                    )
                ):
                    raise LiveGap("conflicting_revision")
                data = inplay(row, detail, datetime.now(UTC))
                if data["phase"] == "half_time":
                    stage = "model"
                    out = checked(invoke, "tacticrl", "update", data)
                else:
                    stage = "clock"
                    if clock is None:
                        # One read per attempt, shared by every running match.
                        try:
                            clock = clock_model() or {}
                        except Exception as exc:
                            clock = exc
                    if isinstance(clock, Exception):
                        raise clock
                    out = running(row, data, clock)
                live[mid] = dict(
                    key=row["key"],
                    fresh=detail["freshAt"],
                    revision=version[1],
                    updated=datetime.now(UTC).isoformat(),
                    phase=out["phase"],
                    minute=out["minute"],
                    score=detail["score"],
                    reds=detail.get("reds"),
                    added=data.get("added", 0),
                    wdl=out["wdl"],
                    method=out["method"],
                    plain=out.get("plain"),
                )
                accepted[mid] = detail
                if attempt == 2:
                    recovered.add(mid)
            except Exception as exc:
                reason = _reason(exc)
                miss(mid, stage, reason, detail or score)
                retry = attempt == 1 and stage != "model" and _retry_read(exc)
                print(
                    "Live retry" if retry else "Live unavailable",
                    mid,
                    stage,
                    reason,
                    "generation",
                    version[0],
                    "revision",
                    version[1],
                )
                if isinstance(exc, HTTPError):
                    exc.close()
                if retry:
                    pending[mid] = version
                else:
                    errors += 1

    # The model call or a sibling's retry can consume the remaining freshness.
    now = datetime.now(UTC)
    for mid in list(live):
        if select(active[mid], live[mid], now) is None:
            print("Live unavailable", mid, "expired_before_publish")
            miss(mid, "publish", "expired", live[mid])
            errors += 1
            del live[mid]
        elif live[mid]["minute"] in (45, 90):
            # Keep enough to trace a missing comparison even if collection
            # never starts and the next pulse replaces the volume snapshot.
            row = live[mid]
            print(
                "Live clock",
                mid,
                row["revision"],
                row["phase"],
                row["minute"],
                row["added"],
            )
    return live, dict(
        active=len(active),
        scored=len(live),
        errors=errors,
        recovered=len(recovered.intersection(live)),
    )


@app.function(
    image=image,
    volumes={str(base): reports},
    schedule=modal.Cron("*/2 * * * *"),
    max_containers=1,
    single_use_containers=True,
    timeout=180,
)
def pulse():
    from vega.sport_stream import trial_due

    now = datetime.now(UTC)
    rows = read_state("rolling").get("rows", {})
    # Match the rolling calendar. Keep delayed games eligible while fresh
    # scoreboard and detail reads confirm regulation play.
    earliest = (now - timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    active = {
        k: r
        for k, r in rows.items()
        if r["release"] == PINS
        and earliest <= datetime.fromisoformat(r["kickoff"]) <= now
    }
    gaps = {}
    try:
        live, stats = _live_predictions(active, gaps)
    except Exception:
        # Nothing is published, but the cause of this empty pulse must survive.
        _log_gaps(active, {}, gaps, now)
        reports.commit()
        raise
    _log_gaps(active, live, gaps, now)
    _keep_play(live)
    # Also collect the first empty pulse after a delayed fixture so the last
    # live row clears promptly when the scoreboard reports full time.
    was_live = bool(read_state("pulse").get("rows")) if not live else False
    result = publish("pulse", stats, live)
    if trial_due(now, rows.values(), live=bool(live) or was_live):
        try:
            modal.Function.from_name(
                "vega-sport-trial", "collect", environment_name="main"
            ).spawn()
        except Exception as exc:
            print("Trial dispatch deferred", type(exc).__name__)
    return result


def current():
    from vega.sport_stream import select

    now = datetime.now(UTC)
    live = read_state("pulse").get("rows", {})
    rolling = read_state("rolling")
    if not rolling or now - datetime.fromisoformat(
        rolling["summary"]["utc"]
    ) > timedelta(minutes=45):
        return {}
    return {
        mid: result
        for mid, row in rolling["rows"].items()
        if row["release"] == PINS and (result := select(row, live.get(mid), now))
    }


@app.function(image=image, volumes=reads, single_use_containers=True, timeout=60)
def forecasts():
    return {
        mid: {k: v for k, v in row.items() if k != "grid"}
        for mid, row in current().items()
    }


@app.function(image=image, volumes=reads, single_use_containers=True, timeout=60)
def prediction(match_id: str):
    return current().get(match_id)


@app.function(image=image, volumes=reads, single_use_containers=True, timeout=60)
def gaps(match_id: str | None = None):
    """Why a started match had no live forecast, oldest change first."""
    rows = read_state("gaps").get("rows", {})
    if match_id is not None:
        return rows.get(match_id, {}).get("log", [])
    return rows
