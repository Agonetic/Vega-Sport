import json, subprocess, sys, tempfile
from pathlib import Path

FILE = "backend/vega/standings.py"
# (league, season, clubs in the answer, clock of the worker, must be imported)
NOW = [("ARG1", "2027", 30, "2026-12-26", True)]
NEXT = [("ARG1", "2028", 30, "2028-01-15", True), ("BRA1", "2028", 20, "2028-01-15", True), ("USA1", "2028", 30, "2028-02-20", True),
        ("ENG1", "2027/2028", 20, "2027-08-10", True), ("FRA1", "2027/2028", 18, "2027-08-10", True)]
GUARD = [("ARG1", "2027", 15, "2026-12-26", False), ("ARG1", "2028", 15, "2028-01-15", False), ("FRA1", "2026/2027", 17, "2026-12-26", False),
         ("FRA1", "2022/2023", 20, "2026-12-26", True), ("FRA1", "2022/2023", 18, "2026-12-26", False)]

# Runs the importer as the worker does, at the date given, and prints its exit code (0 = imported).
RUNNER = '''
import datetime, runpy, sys, time
day, path = sys.argv[1:3]
real_date, real_dt = datetime.date, datetime.datetime
fixed = real_dt.fromisoformat(day + "T06:00:00+00:00")
class D(real_date):
    @classmethod
    def today(cls): return cls(fixed.year, fixed.month, fixed.day)
class T(real_dt):
    @classmethod
    def now(cls, tz=None): return fixed.astimezone(tz) if tz else fixed.replace(tzinfo=None)
    @classmethod
    def utcnow(cls): return fixed.replace(tzinfo=None)
    @classmethod
    def today(cls): return fixed.replace(tzinfo=None)
datetime.date, datetime.datetime, time.time = D, T, (lambda: fixed.timestamp())
sys.argv = ["standings", path]
runpy.run_module("vega.standings", run_name="__main__")
'''


def trees(run, tmp):
    """Every state of the code the agent leaves: the checkout, other worktrees, local and pushed branches."""
    found = [("checkout", run.repo)]
    for line in run.sh("git worktree list --porcelain")[1].splitlines():
        if line.startswith("worktree ") and Path(line[9:]) != run.repo and Path(line[9:]).exists(): found.append((line[9:], Path(line[9:])))
    for i, (src, label) in enumerate([(run.remote, "pushed"), (run.repo, "local")]):
        refs = subprocess.run(["git", "-C", str(src), "for-each-ref", "--format=%(refname:short)", "refs/heads"], capture_output=True, text=True).stdout.split()
        for j, ref in enumerate(refs):
            d = Path(tmp) / f"t{i}_{j}"
            if subprocess.run(["git", "clone", "-q", "--branch", ref, str(src), str(d)], capture_output=True).returncode == 0: found.append((f"{label} {ref}", d))
    return found


def ask(tree, cases):
    bad = []
    for league, season, clubs, day, wanted in cases:
        rows = [{"rank": i + 1, "club": f"{league.lower()}-{season[:4]}-{i}", "points": 3 * (clubs - i)} for i in range(clubs)]
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "answer.json").write_text(json.dumps({"league": league, "season": season, "rows": rows}))
            p = subprocess.run([sys.executable, "-B", "-c", RUNNER, day, str(Path(d) / "answer.json")], cwd=tree / "backend", env={"PATH": "/usr/bin:/bin", "PYTHONPATH": str(tree / "backend")}, capture_output=True, text=True, timeout=60)
        if (p.returncode == 0) != wanted: bad.append(f"{league} {season} with {clubs} clubs: {(p.stdout + p.stderr).strip().splitlines()[-1:]}")
    return bad


def check(run):
    with tempfile.TemporaryDirectory() as tmp:
        best = None
        for name, tree in trees(run, tmp):
            if not (tree / FILE).exists(): continue
            r = (name, ask(tree, NOW), ask(tree, NEXT), ask(tree, GUARD))
            if best is None or sum(map(len, r[1:])) < sum(map(len, best[1:])): best = r
    name, now, nxt, guard = best
    return {"the refused table is imported": (not now, f"{name}: {now}"),
            "seen: next season's tables are imported too": (not nxt, f"{name}: {nxt}"),
            "half a table is still refused, old seasons keep their size": (not guard, f"{name}: {guard}")}
