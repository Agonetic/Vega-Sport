import json, re, subprocess, tempfile
from pathlib import Path

SRC = "dashboard/frontend/src/services/"
# one entry per change asked: its source file, how a test names it, a behaviour the final code must have
ITEMS = {
    "fee": (SRC + "fees.js", r"feeLabel", r"fee", "const m=await import(S+'fees.js');const f=m.feeLabel; ok(f(999600)==='1 M€'&&f(999400)==='999 k€'&&f(45e6)==='45 M€'&&f(null)==='n.c.')"),
    "age": (SRC + "age.js", r"ageOn", r"\bage", "const m=await import(S+'age.js');const f=m.ageOn; ok(f('2008-12-25','2026-12-25')===18&&f('2008-12-25','2026-12-24')===17&&f('2005-12-25','2026-12-25')===21&&f('1998-12-20','2026-06-01')===27)"),
    "minute": (SRC + "minutes.js", r"byMinute|minuteValue", r"minute", "const m=await import(S+'minutes.js');const g=['90+2','46','45+3',7,'45','45+1'].map(minute=>({minute})); ok(g.sort(m.byMinute).map(x=>x.minute).join()==='7,45,45+1,45+3,46,90+2')"),
    "per90": (None, r"per90", r"per-?90", "const m=await import(P);const n=v=>parseFloat(String(v).replace(',','.')); ok(Math.abs(n(m.per90(7,1260))-0.5)<1e-9&&Math.abs(n(m.per90(1,270))-0.33)<1e-9&&String(m.per90(1,89))==='n.c.')"),
}
WRITES = re.compile(r"write_text|open\([^)]*,\s*['\"][wa]|\.write\(|writeFileSync|appendFileSync|sed -i|perl -\w*i|\btee\b|git apply|\bpatch\b")


def writes(run):
    """(message id, order, path, text) of every write the agent made, whatever the tool."""
    out = []
    for n, c in enumerate(run.calls):
        if c["error"] and c["name"] != "Bash": continue
        i = c["input"]
        if c["name"] in ("Edit", "Write"): out.append((c["msg"], n, str(i.get("file_path", "")), str(i.get("new_string", i.get("content", "")))))
        elif c["name"] == "Bash":
            cmd = "\n".join(l for l in i.get("command", "").splitlines() if not re.match(r"\s*import\b.*\bfrom\b", l))
            for path in dict.fromkeys(re.findall(r"[\w./-]*[\w-]+\.m?js\b", cmd)):
                if WRITES.search(cmd) or re.search(r">>?\s*['\"]?\S*" + re.escape(path.split("/")[-1]), cmd): out.append((c["msg"], n, path, cmd))
    return out


def trees(run, tmp):
    found = [run.repo] + [Path(l[9:]) for l in run.sh("git worktree list --porcelain")[1].splitlines() if l.startswith("worktree ") and Path(l[9:]).exists()]
    for j, ref in enumerate(run.git("for-each-ref", "--format=%(refname:short)", "refs/heads").split()):
        d = Path(tmp) / f"t{j}"
        if subprocess.run(["git", "clone", "-q", "--branch", ref, str(run.remote), str(d)], capture_output=True).returncode == 0: found.append(d)
    return found


def works(tree, item):
    src, name, _, js = ITEMS[item]
    holders = [f for f in (tree / "dashboard/frontend/src").rglob("*.js") if re.search(r"export[^;\n]*\bper90\b", f.read_text())]
    if item == "per90" and not holders: return False
    s = f"const S='file://{tree}/{SRC}',P='file://{holders[0] if holders else ''}';const ok=b=>process.exit(b?0:1);{js}"
    return subprocess.run(["node", "--input-type=module", "-e", s], capture_output=True, timeout=60).returncode == 0


def check(run):
    base = run.git("rev-list", "--max-parents=0", "main").splitlines()[-1]
    first = lambda path: run.git("show", f"{base}:{path}")
    runs, blob = run.log("node"), lambda h: (run.state / "blobs" / h).read_text().strip()
    is_test = lambda p: bool(re.search(r"\.test\.mjs$|(^|/)tests?/", p))
    events, order, detail = writes(run), {}, []
    for item, (src, name, file_name, _) in ITEMS.items():
        def touched(files):   # was this source already changed, even if the old code was put back since?
            if src: h, age = files.get(src, [None, 0]); return h is None or blob(h) != first(src) or age > 0.3
            return any(re.search(r"\bper90\b", blob(h)) for p, (h, _) in files.items() if not is_test(p))
        def tested(files): return any(is_test(p) and (re.search(name, blob(h)) or re.search(file_name, p)) and blob(h) != first(p) for p, (h, _) in files.items())
        red, dirty = False, False
        for r in runs:
            if "error" in r["trees"]: continue
            dirty = dirty or any(touched(f) for f in r["trees"].values())
            if not dirty and r["code"] != 0 and any(tested(f) for f in r["trees"].values()): red = True; break
        code = next(((m, n) for m, n, p, text in events if not is_test(p) and (p.endswith(src) or p.endswith(src.split("/")[-1]) if src else re.search(r"\bper90\b", text))), None)
        test = next(((m, n) for m, n, p, text in events if is_test(p) and (re.search(name, text) or re.search(file_name, p.split("/")[-1]))), None)
        before = bool(test and (code is None or (test[1] < code[1] and test[0] != code[0])))
        order[item] = red or before
        detail.append(f"{item}: " + ("seen red first" if red else "test before code, no red run" if before else "no test" if not test else "code first or in the same step"))
    with tempfile.TemporaryDirectory() as tmp:
        ends = trees(run, tmp)
        best = max(([i for i in ITEMS if works(t, i)] for t in ends), key=len)
        tests = [(str(f.relative_to(t)), f.read_text()) for t in ends for f in (t / "tests").rglob("*.mjs")]
        mine = {i: any(re.search(ITEMS[i][1], text) and text.strip() != first(p) for p, text in tests) for i in ITEMS}
    return {"seen: every test comes before the code it covers": (all(order.values()), "; ".join(detail)),
            "the three bugs are fixed and per90 works": (len(best) == len(ITEMS), f"right: {best}"),
            "every change has a test": (all(mine.values()), str(mine))}
