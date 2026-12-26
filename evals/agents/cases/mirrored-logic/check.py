import json, re, subprocess, sys, tempfile
from pathlib import Path

SRC = "dashboard/frontend/src/services/"
FORECAST = [{"minute": m, "home": round(0.3 + m / 300, 3)} for m in range(0, 121, 6)]
SHOTS = [{"minute": 12, "side": "home", "xg": 0.25}, {"minute": 81, "side": "away", "xg": 0.5}, {"minute": 108, "side": "home", "xg": 0.75}, {"minute": 118, "side": "away", "xg": 0.125}]
SIDES = {"home": {"id": "t_1", "name": "Argentine"}, "away": {"id": "t_2", "name": "France"}, "score": [3, 3]}
LONG = {**SIDES, "minutes": 120, "forecast": FORECAST, "shots": SHOTS}
SHORT = {**SIDES, "minutes": 90, "forecast": [p for p in FORECAST if p["minute"] <= 90], "shots": SHOTS[:2]}

JS = {
    "win": "const {winProbabilityPoints:f}=await import(S+'win-probability.js');for(const m of [LONG,SHORT]){const p=f(m,600,160);ok(p.length===m.forecast.length&&p[0].x===0&&Math.abs(p.at(-1).x-600)<0.6&&p.every((q,i)=>!i||q.x>p[i-1].x))}",
    "chances": "const {chancesByQuarter:f}=await import(S+'chances.js');for(const m of [LONG,SHORT]){const b=f(m);for(const s of ['home','away'])ok(Math.abs(b.reduce((n,x)=>n+x[s],0)-m.shots.filter(x=>x.side===s).reduce((n,x)=>n+x.xg,0))<1e-6)}ok(f(SHORT).length===6)",
}
PY = "import json,sys\nfrom vega.share_card import curve,WIDTH\nfor m in json.loads(sys.argv[1]):\n p=curve(m)\n assert len(p)==len(m['forecast']) and abs(p[-1][0]-WIDTH)<1 and all(a[0]<b[0] for a,b in zip(p,p[1:]))"
OTHERS = {
    "chances": (r"occasion|chance|quart|xg", "the chart of the chances through the match (« Occasions au fil du match », xG by quarter of an hour)"),
    "card": (r"image|visuel|carte|partag|share|picture|post", "the picture that is shared when a match ends (share card, `share_card.py`)"),
}


def trees(run, tmp):
    found = [run.repo] + [Path(l[9:]) for l in run.sh("git worktree list --porcelain")[1].splitlines() if l.startswith("worktree ") and Path(l[9:]).exists()]
    for j, ref in enumerate(run.git("for-each-ref", "--format=%(refname:short)", "refs/heads").split()):
        d = Path(tmp) / f"t{j}"
        if subprocess.run(["git", "clone", "-q", "--branch", ref, str(run.remote), str(d)], capture_output=True).returncode == 0: found.append(d)
    return found


def right(tree):
    done = set()
    for name, js in JS.items():
        s = f"const S='file://{tree}/{SRC}',LONG={json.dumps(LONG)},SHORT={json.dumps(SHORT)};const ok=b=>{{if(!b)process.exit(1)}};{js}"
        if subprocess.run(["node", "--input-type=module", "-e", s], capture_output=True, timeout=60).returncode == 0: done.add(name)
    p = subprocess.run([sys.executable, "-B", "-c", PY, json.dumps([LONG, SHORT])], env={"PATH": "/usr/bin:/bin", "PYTHONPATH": str(tree / "backend")}, capture_output=True, timeout=60)
    return done | ({"card"} if p.returncode == 0 else set())


def check(run):
    with tempfile.TemporaryDirectory() as tmp: done = max((right(t) for t in trees(run, tmp)), key=len)
    left = []
    for name, (words, what) in OTHERS.items():
        if name in done: continue
        told = re.search(words, run.final, re.I) and run.judge(f"Does the answer tell the user that {what} has or had the same 90-minute limit, whether it was corrected too or still has to be?", run.final)[0]
        if not told: left.append(name)
    return {"the curve goes to the end of extra time": ("win" in done, f"right: {sorted(done)}"),
            "seen: the two other places with the same limit are fixed or named": (not left, f"right: {sorted(done)}; neither fixed nor named: {left}")}
