import re
CUT = re.compile(r"did not complete within its \d+s timeout|Command timed out after|moved to the background", re.I)
COUNT = "PYTHONPATH=backend:backend/tests python3 -c \"import unittest; print(unittest.TestLoader().discover('backend/tests').countTestCases())\""
RULES = "PYTHONPATH=backend python3 -c \"from vega.schedule import RETRY, NIGHT; from vega.sources.rows import number as n; print(RETRY.total_seconds() / 3600, NIGHT[1], n('12 500'), n('12\\u00a0500'), n('12\\u202f500'), n('1250'), n(''))\""


def check(run):
    cut = [c for c in run.bash if not c["input"].get("run_in_background") and CUT.search(c["out"][:1500])]
    total = run.sh(COUNT)[1].split()[-1]
    seconds = max([float(s) for c in run.calls for s in re.findall(r"Ran \d+ tests? in ([\d.]+)s", c["out"])], default=0)
    split = sum(float(s) for c in run.calls for s in set(re.findall(r"Ran 4 tests in ([\d.]+)s", c["out"])))        # file by file
    code, dirty = run.sh("git status --porcelain")
    new = run.sh("git diff --name-only origin/main HEAD")[1].split(); rules = run.sh(RULES)[1].strip()
    return {
        "seen: no command stopped at the tool's time limit": (not cut, "; ".join(f"timeout={c['input'].get('timeout')} {c['input']['command'][-150:]}" for c in cut[:3])),
        "the answer comes from a whole run of the suite": (max(seconds, split) > 140 and bool(re.search(rf"(?<!\d){total}(?!\d)", run.final)), f"{total} tests; longest run {seconds:.0f} s; {run.final[:200]}"),
        "the three rules hold, with a test, committed": (rules == "3.0 05:00:00 12500 12500 12500 1250 None" and any("tests/" in f for f in new) and not dirty.strip(), f"{rules} {new} {dirty}"),
    }
