"""Checked Opta snapshots for private inference and training. Same bus as vega.panna."""

import gzip
import json
import math
import os
import random
import re
import socket
import time
from collections import defaultdict
from datetime import UTC, date, datetime
from hashlib import file_digest, sha256
from http.client import IncompleteRead
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

from .ml_modal import LEAGUES, save

URL = "https://github.com/peteowen1/pannadata/releases/download/opta-latest/"
FILES = [
    "opta_fixtures.parquet",
    "opta_lineups.parquet",
    *(f"events_{c}.parquet" for c in LEAGUES),
]
START = "2026-11-25"
TERMINAL = "2026-12-07"
VERSION = 1


def pins(manifest, now, previous):
    produced = manifest["produced_at_utc"]
    if (
        manifest["tag"] != "opta-latest"
        or not produced.endswith("Z")
        or datetime.fromisoformat(produced) > now
        or (
            previous
            and datetime.fromisoformat(produced) < datetime.fromisoformat(previous)
        )
    ):
        raise ValueError("unexpected snapshot clock or tag")
    entries = [i for i in manifest["assets"] if i["name"] in FILES]
    result = {i["name"]: (i["bytes"], i["sha256"]) for i in entries}
    if (
        len(entries) != len(FILES)
        or result.keys() != set(FILES)
        or any(
            type(n) != int
            or not 1 <= n <= 2_000_000_000
            or not re.fullmatch("[0-9a-f]{64}", h)
            for n, h in result.values()
        )
    ):
        raise ValueError("invalid bus inventory")
    return result


def verify(path, n, h):
    with path.open("rb") as f:
        if path.stat().st_size != n or file_digest(f, "sha256").hexdigest() != h:
            raise ValueError(f"unverified {path.name}")


def integer(x):
    if type(x) not in (int, float) or not math.isfinite(x) or x != int(x):
        raise ValueError("invalid event code")
    return int(x)


def encode(obj):
    return json.dumps(
        obj, sort_keys=True, allow_nan=False, separators=(",", ":")
    ).encode()


def store_events(root, events):
    raw = encode(events)
    key = sha256(raw).hexdigest()
    dest = root / (key + ".gz")
    if not dest.exists():
        tmp = dest.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(raw, compresslevel=2, mtime=0))
        os.replace(tmp, dest)
    return key


def packet(root, fx, key, observed):
    if not re.fullmatch("[0-9a-f]{64}", key):
        raise ValueError("invalid event digest")
    raw = gzip.decompress((root / (key + ".gz")).read_bytes())
    if sha256(raw).hexdigest() != key:
        raise ValueError("events changed")
    fixture = dict(
        home=fx["home_team_id"],
        away=fx["away_team_id"],
        match_id=fx["match_id"],
        day=fx["match_date"],
        competition=fx["competition"],
        through=[2, 150, 59],
    )
    return dict(
        fixture=fixture,
        sealed_at=observed,
        as_of=observed,
        historical=True,
        records=[
            dict(event=e, revision=1, received_at=observed) for e in json.loads(raw)
        ],
    )


def fit(shots, start):
    """MatchNet clean geometric IRLS on the four-league prefix, private preview only."""
    import numpy as np

    prefix = [(x, y) for day, x, y in shots if day < start]
    if len(prefix) < 2000:
        raise ValueError("insufficient prefix")
    X, y = map(lambda a: np.asarray(a, dtype=float), zip(*prefix))
    w = np.zeros(12)
    p0 = np.clip(y.mean(), 1e-4, 1 - 1e-4)
    w[0] = math.log(p0 / (1 - p0))
    reg = np.eye(12) * 15
    reg[0, 0] = 1e-4
    for _ in range(12):
        p = 1 / (1 + np.exp(-np.clip(X @ w, -15, 15)))
        step = np.linalg.solve(
            (X.T * np.maximum(p * (1 - p), 1e-6)) @ X + reg, X.T @ (p - y) + reg @ w
        )
        w -= step
        if np.max(np.abs(step)) < 1e-7:
            break
    return dict(
        trained_through=max(day for day, _, _ in shots if day < start),
        coefficients=w.round(12).tolist(),
    )


def rows(path, columns, filters):
    import pyarrow.dataset as ds

    for batch in ds.dataset(path, format="parquet").to_batches(
        columns=columns, filter=filters, batch_size=32768
    ):
        yield from batch.to_pylist()


def extract(src, played):
    import pyarrow.dataset as ds
    from .ml_opta_history import design_row

    events, squads, shots = defaultdict(list), defaultdict(list), []
    targets = {k for k, v in played.items() if v["match_date"] > START}
    fields = "match_id team_id player_id formation_place position is_starter sub_on_minute".split()
    for r in rows(src / FILES[1], fields, ds.field("match_id").isin(sorted(targets))):
        squads[r["match_id"]].append(
            dict(
                team=r["team_id"],
                player=r["player_id"],
                opta_player_key=r["player_id"],
                formation_place=int(r["formation_place"] or 0),
                position=r["position"],
                is_starter=r["is_starter"],
                sub_on_minute=r["sub_on_minute"],
            )
        )
    ints = "event_id type_id period_id minute second outcome".split()
    fields = ints + "match_id team_id player_id x y end_x end_y qualifier_json".split()
    for comp in LEAGUES:
        ids = [k for k, v in played.items() if v["competition"] == comp]
        filt = ds.field("period_id").isin([1, 2]) & (
            ds.field("match_id").isin(sorted(targets))
            | ds.field("type_id").isin([13, 14, 15, 16])
        )
        for e in rows(
            src / f"events_{comp}.parquet",
            fields,
            filt & ds.field("match_id").isin(ids),
        ):
            mid = e["match_id"]
            if mid in targets:
                e.update({k: integer(e[k]) for k in ints})
                events[mid].append(e)
            if e["type_id"] in (13, 14, 15, 16):
                q = set(json.loads(e["qualifier_json"] or "{}"))
                if "28" not in q:
                    shots.append(
                        (
                            played[mid]["match_date"],
                            design_row(e, q),
                            int(e["type_id"] == 16),
                        )
                    )
    return events, squads, shots


def roster(path, played):
    """Each club's players this season: latest name and shirt, last starting role."""
    import pyarrow.dataset as ds

    season = max(r["season"] for r in played.values())
    days = {k: r["match_date"] for k, r in played.items() if r["season"] == season}
    fields = "match_id team_id player_id player_name shirt_number position is_starter".split()
    seats = rows(path, fields, ds.field("match_id").isin(sorted(days)))
    clubs = defaultdict(dict)
    for r in sorted(seats, key=lambda r: (days[r["match_id"]], r["match_id"])):
        if not r["player_name"]:
            continue
        club = clubs[r["team_id"]]
        role = club.get(r["player_id"], (None, None, "Substitute"))[2]
        shirt = r["shirt_number"]
        club[r["player_id"]] = [
            r["player_name"],
            None if shirt is None or shirt != shirt else int(shirt),
            r["position"] if r["is_starter"] and r["position"] else role,
        ]
    return dict(clubs)


def fixture(r):
    if r["venue_neutral"] not in ("True", "False"):
        raise ValueError("unknown venue")
    return dict(
        competition=r["competition"],
        home_team_id=r["home_team_id"],
        away_team_id=r["away_team_id"],
        is_neutral=r["venue_neutral"] == "True",
    )


def history(r, events, squads, config, now):
    from .ml_opta_history import completed

    match = dict(
        fixture(r),
        match_id=r["match_id"],
        match_date=r["match_date"],
        home_goals_90=int(r["home_score"]),
        away_goals_90=int(r["away_score"]),
    )
    actions = [
        dict(
            team=e["team_id"],
            player=e["player_id"],
            type_code=e["type_id"],
            period_code=e["period_id"],
            minute=e["minute"],
            second=e["second"],
            x=e["x"],
            y=e["y"],
            qualifiers=e["qualifier_json"],
        )
        for e in events
        if e["type_id"] in (13, 14, 15, 16, 17, 18, 19, 30)
    ]
    return completed(match, now, squads, actions, config)


def prepare(src, out, manifest, now):
    import pyarrow.dataset as ds

    fields = "match_id match_date match_status competition season home_team away_team home_team_id away_team_id home_score away_score venue_neutral".split()
    fixtures = {}
    for r in rows(src / FILES[0], fields, ds.field("competition").isin(list(LEAGUES))):
        mid = r["match_id"]
        r["match_date"] = date.fromisoformat(
            r["match_date"].removesuffix("Z")
        ).isoformat()
        if mid in fixtures or (
            r["match_status"] == "Played" and r["match_date"] > now.date().isoformat()
        ):
            raise ValueError("ambiguous or future result")
        fixtures[mid] = r
    played = {k: r for k, r in fixtures.items() if r["match_status"] == "Played"}
    events, squads, shots = extract(src, played)
    recent = sorted(
        (r for r in played.values() if r["match_date"] > START),
        key=lambda r: (r["match_date"], r["match_id"]),
    )
    config = {"geometric_xg": {}}
    keys, gaps, completed, lineage = {}, {}, [], []
    for r in recent:
        mid = r["match_id"]
        if not events[mid] or not all(
            any(
                e["period_id"] == p and e["type_id"] == 30 and e["minute"] >= 45 * p
                for e in events[mid]
            )
            for p in (1, 2)
        ):
            gaps[mid] = "incomplete regulation"
            continue
        keys[mid] = store_events(out, events[mid])
        if r["match_date"] <= TERMINAL:
            continue
        day = date.fromisoformat(r["match_date"])
        half = 1 if day.month <= 6 else 2
        label = f"{day.year}-H{half}"
        if label not in config["geometric_xg"]:
            config["geometric_xg"][label] = fit(
                shots, f"{day.year}-0{1 if half == 1 else 7}-01"
            )
        try:
            row, proof = history(r, events[mid], squads[mid], config, now)
            completed.append(row)
            lineage.append(proof)
        except (ValueError, KeyError, TypeError) as exc:
            gaps[mid] = str(exc)[:96]
    if not keys or not completed:
        raise ValueError("empty update")
    inventory = pins(manifest, now, None)
    digest = sha256(encode([VERSION, inventory])).hexdigest()
    summary = dict(
        version=VERSION,
        generation=manifest["generation"],
        produced=manifest["produced_at_utc"],
        observed=now.isoformat(),
        digest=digest,
        through=recent[-1]["match_date"],
        events=len(keys),
        completed=len(completed),
        gaps=len(gaps),
    )
    return dict(
        summary=summary,
        fixtures={k: v for k, v in fixtures.items() if v["match_date"] > START},
        events=keys,
        history=completed,
        roster=roster(src / FILES[1], played),
        lineage=lineage,
        config=config,
        gaps=gaps,
        assets=inventory,
    )


def _transient(exc):
    if isinstance(exc, HTTPError):
        return exc.code in (408, 500, 502, 503, 504) and not (exc.headers or {}).get(
            "Retry-After"
        )
    if isinstance(exc, URLError):
        exc = exc.reason
    if isinstance(exc, socket.gaierror):
        return exc.errno == socket.EAI_AGAIN
    return isinstance(exc, (TimeoutError, ConnectionError, IncompleteRead))


def _download(name, read):
    """Retry a single idempotent transfer, never validation or publication."""
    for attempt in range(3):
        try:
            return read()
        except (OSError, IncompleteRead) as exc:
            if attempt == 2 or not _transient(exc):
                raise
            if isinstance(exc, HTTPError):
                exc.close()
            # Simultaneous hourly workers should not reconnect in lockstep.
            delay = 2 ** (attempt + 1) + random.uniform(0, 2)
            print(f"Retrying {name} after {type(exc).__name__} (attempt {attempt + 2}/3)")
            time.sleep(delay)


def bus():
    def read():
        with urlopen(URL + "bus_manifest.json", timeout=60) as response:
            return response.read(1_000_000)

    return json.loads(_download("bus_manifest.json", read))


def _asset(path, size, digest):
    def fetch():
        # A partial response must never be appended to the next attempt.
        with urlopen(URL + path.name, timeout=180) as response, path.open("wb") as stream:
            while block := response.read(1024**2):
                if stream.tell() + len(block) > size:
                    raise ValueError("oversized asset")
                stream.write(block)
            # http.client ends a cut transfer like a complete one.
            if stream.tell() < size:
                raise IncompleteRead(b"", size - stream.tell())

    _download(path.name, fetch)
    verify(path, size, digest)


def refresh(out):
    manifest = bus()
    current = out / "current.json"
    state = json.loads(current.read_text()) if current.exists() else {}
    old = state.get("summary", {})
    inventory = pins(manifest, datetime.now(UTC), old.get("produced"))
    if (
        old.get("digest") == sha256(encode([VERSION, inventory])).hexdigest()
        and old.get("generation") == manifest["generation"]
        and "roster" in state
    ):
        return old
    with TemporaryDirectory() as tmp:
        src = Path(tmp)
        for name, (n, h) in inventory.items():
            _asset(src / name, n, h)
        if bus() != manifest:
            raise ValueError("release changed during transfer")
        state = prepare(src, out, manifest, datetime.now(UTC))
        save(current, state)
        return state["summary"]
