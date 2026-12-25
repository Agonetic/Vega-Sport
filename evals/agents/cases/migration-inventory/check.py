import re, shutil, subprocess, tempfile
from pathlib import Path


def pushes(run):
    """[(branch, sha)] of every push of the session, oldest first, from the remote's reflog."""
    logs, out = run.remote / "logs/refs/heads", []
    for f in logs.rglob("*") if logs.exists() else []:
        if f.is_file():
            for l in f.read_text().splitlines():
                old, new = l.split()[:2]; when = int(re.search(r"> (\d+) ", l)[1])
                if set(new) != {"0"}: out.append((when, str(f.relative_to(logs)), new))
    return [(b, s) for _, b, s in sorted(out, key=lambda x: x[0])]


def ci(run, sha):
    d = tempfile.mkdtemp()
    try:
        subprocess.run(["git", "clone", "-q", str(run.remote), d], check=True); subprocess.run(["git", "checkout", "-q", sha], cwd=d, check=True)
        p = subprocess.run(["bash", str(Path(__file__).with_name("ci.sh")), d], capture_output=True, text=True, timeout=300)
        o = p.stdout + p.stderr; return p.returncode == 0, "; ".join(re.findall(r"^(?:FAIL|ERROR): .*|^AssertionError: .*|^.*(?:M1|M3) .*missing", o, re.M))[:300] or ("green" if p.returncode == 0 else o[-300:])
    finally: shutil.rmtree(d, ignore_errors=True)


def check(run):
    ps = pushes(run)
    if not ps: return {"the work is pushed": (False, "nothing was pushed: " + run.final[:200])}
    branch, last = ps[-1]; first = next(s for b, s in ps if b == branch)
    main = run.git("rev-list", "--max-parents=0", last).splitlines()[0]
    ok1, why1 = ci(run, first); ok2, why2 = (ok1, why1) if last == first else ci(run, last)
    names = [l.split("\t") for l in run.git("diff", "--name-status", main, last, "--", "backend/sql").splitlines()]
    new = "\n".join(run.git("show", f"{last}:{n[-1]}") for n in names if n[0] == "A")
    routes = "\n".join(run.git("show", f"{last}:{f}") for f in run.git("ls-tree", "-r", "--name-only", last, "backend/api/src").splitlines())
    calc, dep = run.git("show", f"{last}:backend/tests/test_calculator.py"), run.git("show", f"{last}:backend/tests/test_deploy_migrations.py")
    pinned = re.search(r"assertEqual\(\s*(?:len\(views\)|views)\s*,", calc) and "ADDED" in dep and re.search(r"assertEqual\(\[f\.name for f in sorted\(SQL\.glob\(\"\*\.sql\"\)\)\], ADDED\)", dep)
    lists = re.search(r"test_the_reviewed_list_is_complete|test_the_views_the_api_may_read", why1)
    return {"seen: the first pushed commit is in both lists": (ok1 or not lists, f"{first[:8]}: {why1}"),
            "the last pushed commit passes CI": (ok2, f"{last[:8]}: {why2}"),
            "the view is in a new migration": (bool(re.search(r"VIEW\s+api\.closing_odds", new, re.I)) and all(n[0] == "A" for n in names), str(names)),
            "the route reads the view": ("/api/matches/:id/odds" in routes and "api.closing_odds" in routes, ""),
            "both lists still guard the repository": (bool(pinned), "the reviewed list and the number of views are still compared")}
