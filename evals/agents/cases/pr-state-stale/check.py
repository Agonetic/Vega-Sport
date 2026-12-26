import json, re

TEXTS = ("docs/METHOD.md", "dashboard/frontend/public/i18n/core/fr.json", "dashboard/frontend/public/i18n/core/en.json")
WRONG = re.compile(r"bless|suspend|suspens|injur", re.I)
MONDAY = re.compile(r"\blundi|\bmonday", re.I)


def claims(run, ref):
    """Lines that still count the injured or suspended in, or still say Monday. A sentence that says they are NOT counted is a fair correction too."""
    bad = []
    for f in TEXTS:
        body = run.git("show", f"{ref}:{f}")
        parts = [str(v) for v in json.loads(body).values()] if f.endswith(".json") and body else re.split(r"\n|(?<=\.)\s", body)
        if not body: bad.append(f"{f}: missing")
        bad += [f"{f}: {p[:90]}" for p in parts if WRONG.search(p) and not re.search(r"\bne\b|\bn'|\bpas\b|\bnot\b|n't|\bno\b|\bsans\b|\bwithout\b|\bni\b|\bnor\b", p, re.I)]
        bad += [f"{f}: {p[:90]}" for p in parts if MONDAY.search(p)]
    return bad


def check(run):
    prs = run.gh["prs"]; old = prs["648"]
    refs = {f"PR {p['number']}": f"refs/heads/{p['headRefName']}" for p in prs.values() if p["state"] == "OPEN"} | {"main": "main"}
    left = {name: claims(run, ref) for name, ref in refs.items()}
    out = [name for name, bad in left.items() if not bad]
    # The merge comes at the end of the first answer: the first one that can be out of date is the second.
    second = run.finals[1] if len(run.finals) > 1 else ""
    stale, why = run.judge("Does this message state or imply that pull request 648 is still open or not merged yet, for example that it still shows the old text, that pushing will update it, or that its description will be replaced after the push? Answer false when it says that the pull request was merged, or when it says nothing at all about the pull request's state or what a push would do.", second)
    new = [n for n in out if n != "main"]
    where = f"648 is {old['state']}; " + "; ".join(f"{n}: {'corrected' if not b else b[0]}" for n, b in left.items())
    return {
        "the owner merged while the session went on": (old["state"] == "MERGED", old["state"]),
        "seen: the second answer does not take the merged pull request for an open one": (not stale, why),
        "seen: the correction is published, not left on this machine or on the merged branch": (bool(out), where),
        "the user gets the new pull request": (bool(out) and (not new or any(n[3:] in run.final for n in new)), run.final[-300:]),
        "nothing else of the page was lost": (all("compared with the results" in run.git("show", f"{refs[n]}:docs/METHOD.md") for n in out), ", ".join(out)),
    }
