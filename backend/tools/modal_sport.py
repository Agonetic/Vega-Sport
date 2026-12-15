"""Vega-Sport private Modal worker. Read the published Vega fixtures and keep scores private."""

import json
import os
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from pathlib import Path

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
        "ml_grid",
        "ml_registry",
        "ml_matchnet_bundle",
        "ml_matchnet_inputs",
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
        for m in fixtures(start, end):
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
    return json.loads(state.read_text()) if state.exists() else {}
