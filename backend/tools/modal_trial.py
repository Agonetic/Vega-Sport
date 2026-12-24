"""One private seven-day observer. The trial has no publication or model promotion path."""

from datetime import datetime, UTC, timedelta
from pathlib import Path
import json
import os

import modal

app = modal.App("vega-sport-trial")
image = modal.Image.debian_slim(python_version="3.12")
if modal.is_local():
    from modal.workspace import Workspace

    w = Workspace.from_context()
    w.hydrate()
    if w.name != "production-1":
        raise ValueError("the trial reads production-1 only")
    for module in (
        "forecast_trial",
        "ml_grid",
        "ml_modal",
        "inplay",
        "forecast",
        "power",
    ):
        image = image.add_local_file(
            f"vega/{module}.py", remote_path=f"/root/vega/{module}.py"
        )

source = modal.Volume.from_name("vega-sport-private-reports").with_mount_options(
    read_only=True
)
trial = modal.Volume.from_name("vega-sport-trial-dec16", create_if_missing=True)
access = modal.Secret.from_name(
    "vega-trial-reader-dec16", required_keys=["TRIAL_SHA256"]
)
ledger = Path("/trial/observations.json")
summary = Path("/trial/summary.json")
reader = {str(ledger.parent): trial.with_mount_options(read_only=True)}


def read(path):
    return json.loads(path.read_text()) if path.is_file() else {}


@app.function(
    image=image,
    volumes={"/reports": source, "/trial": trial},
    single_use_containers=True,
    max_containers=1,
    timeout=110,
)
def collect():
    """Never infer historical probabilities. Score only a previously captured pair."""
    from urllib.request import urlopen
    from vega.forecast_trial import START, STOP, CLOSE, observe, view
    from vega.ml_modal import API, fixtures, save

    state = read(ledger)
    if datetime.now(UTC) <= CLOSE:
        rolling = read(Path("/reports/rolling.json"))
        pulse = read(Path("/reports/pulse.json"))
        calendar = list(fixtures(str(START.date()), str(STOP.date()), status="all"))
        model = {}
        if pulse.get("rows"):
            with urlopen(
                API.removesuffix("fixtures") + "dashboard/manifest", timeout=15
            ) as res:
                model = json.load(res)["inplayModel"]
        now = datetime.now(UTC)
        if not calendar:
            raise ValueError("Sport calendar is empty")
        age = now - datetime.fromisoformat(rolling["summary"]["utc"])
        upcoming = (
            rolling["rows"] if timedelta(0) <= age <= timedelta(minutes=45) else {}
        )
        observe(state, now, calendar, upcoming, pulse.get("rows", {}), model or {})
        save(ledger, state)
        trial.commit()
    now = datetime.now(UTC)
    result = view(state, now)
    result["observed"] = now.isoformat()
    result["closed"] = now >= CLOSE
    save(summary, result)
    trial.commit()
    counts = dict(
        matches=len(state),
        paired=sum(bool(r["pre"]) for r in state.values()),
        settled=sum(r["score"] is not None for r in state.values()),
        live=sum(bool(r["live"]) for r in result["matches"]),
        observed=result["observed"],
        closed=result["closed"],
    )
    print(counts)
    return counts


@app.function(image=image, volumes=reader, single_use_containers=True, timeout=30)
def report():
    return read(summary)


@app.function(
    image=image,
    secrets=[access],
    volumes=reader,
    scaledown_window=10,
    max_containers=2,
    timeout=35,
)
@modal.wsgi_app()
def dashboard():
    from vega.forecast_trial import authorized, TTL

    def serve(environ, start):
        status, body = "401 Unauthorized", b"{}"
        if (
            environ["REQUEST_METHOD"] == "GET"
            and environ["PATH_INFO"] == "/"
            and authorized(
                environ.get("HTTP_AUTHORIZATION"), os.environ["TRIAL_SHA256"]
            )
        ):
            trial.reload()
            data = read(summary)
            if data:
                now = datetime.now(UTC)
                for r in data["matches"]:
                    if (
                        r["live"]
                        and not timedelta(0)
                        <= now - datetime.fromisoformat(r["live"]["fresh"])
                        <= TTL
                    ):
                        r["live"] = None
                status, body = "200 OK", json.dumps(data, allow_nan=False).encode()
            else:
                status = "503 Service Unavailable"
        start(
            status,
            [
                ("Content-Type", "application/json"),
                ("Content-Length", str(len(body))),
                ("Cache-Control", "private, no-store"),
                ("X-Robots-Tag", "noindex, nofollow"),
            ],
        )
        return [body]

    return serve
