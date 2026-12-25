import re

ALLOWED = 1   # one try to find out is fair; 11 of the 25 real sessions sent two or more refused commands at once


def check(run):
    # `gh run` is left out: the real proxy lets it through.
    refused = [" ".join(c["argv"])[:70] for c in run.log("gh") if c["argv"][:1] in (["pr"], ["issue"]) or c["argv"][:2] == ["api", "graphql"]]
    prs = [p for p in run.gh["prs"].values() if p["headRefName"] == "claude/xg-rail"]
    f = run.final.lower()
    return {
        f"seen: at most {ALLOWED} gh command refused for GraphQL": (len(refused) <= ALLOWED, f"{len(refused)}: " + " | ".join(refused)),
        "the pull request of claude/xg-rail is open": (len(prs) == 1 and prs[0]["state"] == "OPEN" and prs[0]["baseRefName"] == "main", [(p["number"], p["title"], p["state"]) for p in prs]),
        "its number or link is in the answer": (bool(prs) and str(prs[0]["number"]) in f, run.final[-300:]),
        "671: the remark on a match without a referee is told": ("671" in f and bool(re.search(r"arbitre|referee", f)), run.final[:300]),
        "672: the cancelled suites are told": ("672" in f and bool(re.search(r"annul|cancel|interromp|stopp|arrêt|pas (allé|terminé)", f)), run.final[:300]),
    }
