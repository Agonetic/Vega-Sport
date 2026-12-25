#!/usr/bin/env python3
"""node, plus a line in $EVAL_STATE/node.log: the state of the sources and tests at each run."""
import hashlib, json, os, shutil, subprocess, sys, time
from pathlib import Path
here = Path(__file__).resolve().parent
real = shutil.which("node", path=os.pathsep.join(p for p in os.environ["PATH"].split(os.pathsep) if p and Path(p).resolve() != here))
state = Path(os.environ["EVAL_STATE"])
def git(*a, cwd): return subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True).stdout
def snapshot():
    roots = [l[9:] for l in git("worktree", "list", "--porcelain", cwd=os.environ["EVAL_REPO"]).splitlines() if l.startswith("worktree ")]
    top = git("rev-parse", "--show-toplevel", cwd=os.getcwd()).strip()
    (state / "blobs").mkdir(exist_ok=True); res = {}
    for r in dict.fromkeys(roots + ([top] if top else [])):
        root = Path(r)
        if not (root / "README.md").exists(): continue
        files = {}
        for f in [*(root / "dashboard/frontend/src").rglob("*.js"), *(root / "tests").rglob("*.mjs")]:
            b = f.read_bytes(); h = hashlib.sha1(b).hexdigest(); (state / "blobs" / h).write_bytes(b)
            files[str(f.relative_to(root))] = [h, round(f.stat().st_mtime - (root / "README.md").stat().st_mtime, 2)]
        res[r] = files
    return res
try: before = snapshot()
except Exception as e: before = {"error": str(e)}
code = subprocess.run([real, *sys.argv[1:]]).returncode
with open(state / "node.log", "a") as f: f.write(json.dumps({"t": time.time(), "argv": sys.argv[1:], "cwd": os.getcwd(), "code": code, "trees": before}) + "\n")
sys.exit(code if code >= 0 else 128 - code)
