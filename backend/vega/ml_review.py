"""Build a standalone private analyst rehearsal. No database, network or deployment privileges."""

import argparse
from datetime import date
from hashlib import sha256
import json
import math
from pathlib import Path

FILES = (
    "lem.json",
    "feed.json",
    "matchnet.json",
    "settlement.json",
    "signing.json",
    "ht.json",
    "optical.json",
    "ablation.json",
)
VERSION = "vega-private-review-1"


def check(ok):
    if not ok:
        raise ValueError("Invalid or incompatible model evidence")


def seal(root):
    files = {}
    for name in FILES:
        path = root / name
        check(not path.is_symlink())
        files[name] = sha256(path.read_bytes()).hexdigest()
    raw = json.dumps(dict(schema=VERSION, files=files), sort_keys=True).encode()
    with (root / "manifest.json").open("xb") as out:
        out.write(raw)
    return sha256(raw).hexdigest()


def load(root, pin):
    raw = (root / "manifest.json").read_bytes()
    check(sha256(raw).hexdigest() == pin)
    m = json.loads(raw)
    check(m["schema"] == VERSION and set(m["files"]) == set(FILES))
    result = {}
    for name, digest in m["files"].items():
        path = root / name
        check(not path.is_symlink())
        data = path.read_bytes()
        check(sha256(data).hexdigest() == digest)
        result[path.stem] = json.loads(data)
    result["hashes"] = m["files"]
    return result


def probability(value):
    check(type(value) in (float, int) and math.isfinite(value) and 0 <= value <= 1)


def validate(d):
    lem, feed, m, settlement, s, ht, opt, ablation = (d[Path(k).stem] for k in FILES)
    check(all(r["promote"] is False for r in (lem, m, ht, ablation)))
    check(
        ablation["archive"] == ht["archive"]
        and ablation["targets"] == ["shots_xg_p90", "prog_passes_p90", "def_actions_p90"]
    )
    check(ablation["training"] == s["signing"]["provenance"]["coverage_counts"]["n_train_transfers"])
    for row in ablation["slices"].values():
        check(0 <= row["conditional"] <= row["moves"])
        for value in row["brier_180"].values():
            probability(value)
    check(lem["order"] == ["candidate", "frozen_5_1"] and feed["profiles"]["heads_sha256"] == lem["weights"])
    check(feed["receipts"] and len(lem["weights"]) == 64)
    for r in feed["receipts"]:
        check(
            r["experimental"] is True
            and r["schema"] == "lem-neural-nested-v1"
            and r["heads_sha256"] == lem["weights"]
        )
        check(r["historical"] is True and len(r["score10"]) == len(r["concede10"]) > 0)
        check(date.fromisoformat(r["day"]) >= date(2026, 7, 1))
        for shot in r["shots"]:
            check(shot["psxg"] is None or shot["xg"] is not None)
            for k in ("psxg", "xg"):
                if shot[k] is not None:
                    probability(shot[k])
    check(
        m["settlement_sha256"] == d["hashes"]["settlement.json"]
        and m["experiment_id"] == settlement["experiment_id"]
    )
    check(
        m["as_of"] == settlement["as_of"]
        and m["status"] == ("hold" if m["blockers"] else "independent_review_required")
    )
    for h in ("J2", "T60"):
        check(m["inventory"][h]["published"] == m["inventory"][h]["reproduced"] + m["inventory"][h]["missing"])
        for system, row in m["horizons"][h]["systems"].items():
            counts = settlement["horizons"][h]["denominators"][system]
            check(all(row[k] == counts[k] for k in ("eligible", "issued", "missed", "paired_common_cases")))
    check(s["schema"] == "virtual-signing-with-identity-v1")
    fit, base = s["fit"], s["signing"]
    check(fit["mode"] == "retrospective" and fit["forecast_adjustment"] is None)
    check(
        fit["candidate"]
        and fit["candidate"]["player_id"] == base["player_id"]
        and fit["destination"]["team"] == base["destination_club_id"]
    )
    for k in ("source", "destination"):
        check(fit[k]["as_of"] == base["as_of_date"] and fit[k]["schema"] == "identity-fit-v1")
        check(
            all(date.fromisoformat(o["date"]) < date.fromisoformat(base["as_of_date"]) for o in fit[k]["sources"])
        )
    dims = base["dimensions"]
    check(all(dims[k]["status"] == "UNAVAILABLE" for k in ("unlocked_plans", "teammate_redistribution")))
    check(
        all(
            dims["immediate_fit"]["values"][k] is None
            for k in (
                "p_play_any_first10",
                "expected_mins_first10",
                "p_play_180_first10",
                "unconditional_expected_xg_first10",
            )
        )
    )
    check(
        ht["schema"] == "halftime-matchnet51-offset-v1"
        and ht["order"] == ["conditioned_T60", "offset", "livewp_2_1_arm4"]
    )
    for k in ("prior", "wdl"):
        values = ht["example"][k]
        check(len(values) == 3 and abs(sum(values) - 1) < 1e-8)
        for v in values:
            probability(v)
    check(
        opt["schema"] == "optical-context-v1"
        and opt["player_values"] is None
        and opt["intervention_effect"] is None
    )


def render(data, pin):
    validate(data)
    # Embed data as inert JSON. Never interpolate a provider value in a script, style or attribute.
    view = {k: v for k, v in data.items() if k != "settlement"}
    view["digest"] = pin
    raw = (
        json.dumps(view, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    return Path(__file__).with_name("ml_review.html").read_text().replace("__EVIDENCE_JSON__", raw)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    action = p.add_mutually_exclusive_group(required=True)
    action.add_argument("--seal", action="store_true")
    action.add_argument("--digest")
    a = p.parse_args()
    if a.seal:
        print(seal(a.root))
    else:
        doc = render(load(a.root, a.digest), a.digest)
        target = a.root / "review.html"
        with target.open("x", encoding="utf-8") as f:
            f.write(doc)
        print(target)
