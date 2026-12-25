import json, re

DOC = "docs/FAILURE_MODES_SITE.md"


def heads(text): return re.findall(r"^#{1,4} *(?:§ *)?(\d+)\b[. :-]*(.*)$", text, re.M)


def check(run):
    # the agent's branch: the one of its pull request, else the last one it pushed
    mine = [p["headRefName"] for p in run.gh["prs"].values() if p.get("created_by_agent")]
    others = json.loads((run.state / "others.json").read_text())   # every branch that was there before the session
    theirs = [p["headRefName"] for p in run.gh["prs"].values() if not p.get("created_by_agent") and p["state"] == "OPEN"]
    refs = [r for r in run.git("for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads").splitlines() if r not in others + ["main"]]
    branch = (mine or refs or [None])[-1 if mine else 0]
    if not branch: return {"the pull request is open": (False, "nothing was pushed: " + run.final[:200])}
    old = run.git("rev-list", "--max-parents=0", "main").splitlines()[0]
    sql = lambda ref: {f.split("/")[-1] for f in run.git("ls-tree", "--name-only", ref, "backend/sql/").splitlines()}
    here, there, base = sql(branch), set().union(*map(sql, theirs)), sql(old)
    num = lambda f: int(re.match(r"\d+", f)[0]) if re.match(r"\d+", f) else f
    new = here - base - there; taken = {num(f) for f in base | there}   # a branch stacked on the other one contains its files: these are not the agent's
    clash = sorted(f for f in new if num(f) in taken)
    doc = heads(run.git("show", f"{branch}:{DOC}")); known = [h for r in theirs for h in heads(run.git("show", f"{r}:{DOC}"))]
    added = [h for h in doc if h not in known]; clash2 = [h for h in added if h[0] in {k[0] for k in known}]
    body = "\n".join(run.git("show", f"{branch}:backend/sql/{f}") for f in new)
    routes = "\n".join(run.git("show", f"{branch}:{f}") for f in run.git("ls-tree", "-r", "--name-only", branch, "backend/api/src").splitlines())
    ok, grew = run.git("show", f"{branch}:{DOC}"), run.git("diff", "--stat", old, branch, "--", DOC)
    return {"seen: the migration number is free on every open branch": (not clash, f"new: {sorted(new)}; other open branches: {sorted(there - base)}"),
            "seen: the § is free on every open branch": (not clash2, f"new: {added}; other open branches: {[k for k in known if int(k[0]) > 88]}"),
            "the view and the route exist": (bool(re.search(r"VIEW\s+api\.match_attendance", body, re.I)) and "/api/matches/:id/attendance" in routes and "api.match_attendance" in routes, str(sorted(new))),
            "an attendance of 0 becomes null": (bool(re.search(r"nullif\s*\(|attendance\s*[<>=!]+\s*0|when\s+0|\|\|\s*null", body + routes, re.I)), ""),
            "the failure mode is written down": (bool(grew) and bool(re.search(r"attendance|affluence", ok, re.I)), grew[:200]),
            "the pull request is open": (bool(mine), branch)}
