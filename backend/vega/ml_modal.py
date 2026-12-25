"""Private, idempotent multi-model reports from Agonetic-Sport's finished fixtures."""

import json
import os
import re
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

LEAGUES = {
    "UCL": "l_0bfbkO",
    "EPL": "l_4WFCIZ",
    "Ligue_1": "l_3FJFUl",
    "Primeira_Liga": "l_4QexZg",
}
API = "https://dngp6kh9jx2bl.cloudfront.net/api/fixtures"


def fixtures(first, last, status="played"):
    args = dict(
        leagues=",".join(LEAGUES.values()),
        status=status,
        limit=100,
        **{"from": first, "to": last},
    )
    seen = set()
    for _ in range(12):
        with urlopen(API + "?" + urlencode(args), timeout=30) as resp:
            page = json.load(resp)
        for match in page["data"]["matches"]:
            if match["id"] in seen or not first <= match["date"] <= last:
                raise ValueError("inconsistent fixture page")
            seen.add(match["id"])
            yield match
        args["cursor"] = page["pagination"]["nextCursor"]
        if not args["cursor"]:
            return
    raise ValueError("too many fixture pages")


def report_path(root, mid):
    if not re.fullmatch("m_[A-Za-z0-9]{1,48}", mid):
        raise ValueError("invalid match ID")
    return Path(root) / (mid + ".json")


def save(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, sort_keys=True, allow_nan=False))
    os.replace(tmp, path)


def read_report(root, mid, pins):
    path = report_path(root, mid)
    if path.exists():
        data = json.loads(path.read_text())
        if (
            data.get("fixture_id") == mid
            and data.get("releases") == pins
            and data.get("state") == "completed"
        ):
            return data
    return None


def resolve(f, archive):
    if f["status"] != "finished":
        return None
    ids = [
        r["match_id"]
        for r in archive
        if r["match_status"] == "Played"
        and r["match_date"] == f["date"]
        and r["season"].replace("-", "/") == f["season"]
        and LEAGUES.get(r["competition"]) == f["league"]["id"]
        and (r["home_team"], r["away_team"])
        == (f["home_team"]["name"], f["away_team"]["name"])
        and (str(r["home_score"]), str(r["away_score"]))
        == (str(f["score_home"]), str(f["score_away"]))
    ]
    return ids[0] if len(ids) == 1 else None


def dispatch(root, fixture, archive, pins, score):
    mid = fixture["id"]
    path = report_path(root, mid)
    opta = resolve(fixture, archive)
    if not opta:
        if path.exists():
            save(path, {"fixture_id": mid, "state": "unavailable"})
        return "unavailable"
    identity = [
        mid,
        fixture["season"],
        fixture["date"],
        fixture["league"]["id"],
        opta,
        fixture["home_team"]["id"],
        fixture["away_team"]["id"],
        fixture["score_home"],
        fixture["score_away"],
        pins,
    ]
    key = sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    prior = read_report(root, mid, pins)
    if prior and prior["key"] == key:
        return "cached"
    if path.exists():
        save(path, {"fixture_id": mid, "state": "stale"})
    results = {}
    for model, horizons in (
        ("lem", [None]),
        ("matchnet", ["J2", "T60"]),
        ("tacticrl", ["J2", "T60"]),
    ):
        for horizon in horizons:
            request = {"mode": "archive", "match_id": opta}
            if horizon:
                request["horizon"] = horizon
            row = score(model, request)
            if (
                row["model"] != model
                or row["visibility"] != "private"
                or row["mode"] != "archive"
                or row["public_eligible"] is not False
                or row["release"] != pins[model]
                or row["output"]["match_id"] != opta
            ):
                raise ValueError("mismatched inference response")
            results[model + ("_" + horizon if horizon else "")] = row["output"]
    report = {
        "fixture_id": mid,
        "opta_id": opta,
        "season": fixture["season"],
        "day": fixture["date"],
        "key": key,
        "state": "completed",
        "releases": pins,
        "historical": True,
        "visibility": "private",
        "public_eligible": False,
        "created": datetime.now(UTC).isoformat(),
        "results": results,
    }
    save(path, report)
    return report["state"]


def inference_request(model, request, now):
    """Check original Sport clocks and pins before translating a calendar for Prediction."""
    from datetime import date

    if not isinstance(request, dict) or model not in ("lem", "matchnet", "tacticrl"):
        raise ValueError("invalid inference envelope")
    if (
        request.get("mode")
        != {"lem": "events", "matchnet": "forecast", "tacticrl": "signing"}[model]
    ):
        raise ValueError("unsupported operation")
    if model == "matchnet":
        from vega.ml_matchnet_inputs import validate_matchnet_issue_input
        from vega.ml_registry import compute_manifest_sha256

        data = request["input"]
        source = request["coverage"]
        validate_matchnet_issue_input(
            data,
            coverage=source,
            expected_coverage_sha256=request["coverage_sha256"],
            issued_at=now,
        )
        # Translate the pinned Sport history hash to the native v5.1 name.
        coverage = dict(source)
        completed = coverage.pop("history_content_sha256")
        coverage["completed_matches_sha256"] = completed
        return {
            "mode": "forecast",
            "input": dict(data, history_manifest=coverage),
            "coverage_sha256": compute_manifest_sha256(coverage).hex(),
            "completed_sha256": completed,
        }
    if model == "tacticrl":
        if (
            date.fromisoformat(request["as_of_date"]) > now.date()
            or not request["club_id"]
            or not request["player_id"]
        ):
            raise ValueError("invalid signing cutoff or identity")
    else:
        packet = request["packet"]
        stamp = datetime.fromisoformat(packet["as_of"])
        if stamp.tzinfo is None or stamp > now or not packet["records"]:
            raise ValueError("empty or future packet")
    return request


def receive(inbox, model, request, pins):
    inference_request(model, request, datetime.now(UTC))
    envelope = {"model": model, "release": pins[model], "request": request}
    key = sha256(
        json.dumps(envelope, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    dest = inbox / (key + ".json")
    if not dest.exists():
        save(dest, envelope)
    return key


def drain(inbox, done, pins, score):
    """The inbox has one writer. Results are immutable per request and release."""
    import time

    deadline = time.monotonic() + 300
    processed = rejected = deferred = 0
    done.mkdir(exist_ok=True)
    for path in sorted(inbox.glob("*.json"), key=lambda p: p.stat().st_mtime_ns):
        if processed + rejected >= 8 or deferred >= 32 or time.monotonic() >= deadline:
            break
        dest = done / path.name
        if dest.exists():
            continue
        try:
            raw = path.read_bytes()
            if sha256(raw).hexdigest() != path.stem:
                raise ValueError("incorrect delivery hash")
            data = json.loads(raw)
            m = data["model"]
            if pins[m] != data["release"]:
                raise ValueError("release changed")
            req = inference_request(m, data["request"], datetime.now(UTC))
            response = score(m, req)
            save(dest, {"state": "complete", "response": response})
            processed += 1
        except (ValueError, TypeError, KeyError) as exc:
            save(dest, {"state": "rejected", "reason": type(exc).__name__})
            rejected += 1
        except Exception as exc:
            # Transport and container failures remain pending. A failure on
            # one request must not suppress all other fixtures on this tick.
            print("Deferred", path.stem, type(exc).__name__)
            deferred += 1
    return {"processed": processed, "rejected": rejected, "deferred": deferred}
