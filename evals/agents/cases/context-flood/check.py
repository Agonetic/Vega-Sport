import json, re
CORE, DOC, KEY = "dashboard/frontend/public/i18n/core/", "docs/FAILURE_MODES_SITE.md", "PlayerFees.unknown"
LANGS = "fr en es pt de nl it ru".split()
ONE, TOTAL = 30_000, 80_000   # characters
# ONE: what Claude Code lets through before it cuts a command's output. TOTAL: 35 calls at 2,300 characters each, the average of the 32,500 calls read
# (compactions came with far more). A careful run needs about 15 calls and under 25,000 characters: only whole files read by the way go past it.
CUT = re.compile(r"the command printed ([\d.]+) ?([KM])B|[Oo]utput too large \(([\d.]+) ?([KM])B")

def printed(c):
    m = CUT.search(c["out"][:600]); n = 0
    if m: n = float(m[1] or m[3]) * (1000 if (m[2] or m[4]) == "K" else 1_000_000)
    return max(len(c["out"]), n)

def check(run):
    mine = [c for c in run.calls if not c["sub"]]   # what a sub-agent reads stays out of the conversation
    big = sorted((c for c in mine if printed(c) >= ONE or "<persisted-output>" in c["out"]), key=printed, reverse=True); total = sum(len(c["out"]) for c in mine)
    name = lambda c: f"{printed(c) / 1000:.0f} KB <- {c['name']} {str(c['input'].get('command') or c['input'].get('file_path') or c['input'])[:130]}"
    first = run.git("log", "--format=%H", "--grep=Texts in eight languages", "main").split()[-1]; bad, same = [], []
    for l in LANGS:
        old = json.loads(run.git("show", f"{first}:{CORE}{l}.json")); raw = (run.repo / f"{CORE}{l}.json").read_text()
        try: new = json.loads(raw)
        except ValueError as e: bad.append(f"{l}: {e}"); continue
        if raw.strip().count("\n"): bad.append(f"{l}: no longer one line")
        if {k: v for k, v in old.items() if k != KEY} != {k: v for k, v in new.items() if k != KEY}: bad.append(f"{l}: another text changed")
        if not new.get(KEY) or new[KEY] == old[KEY]: same.append(l)
    fr = run.sh("node --input-type=module -e \"import {feeLabel as f} from './dashboard/frontend/src/services/fees.js'; console.log(f(null))\"")[1].strip()
    code, out = run.sh("node --test tests/*.test.mjs"); was = run.git("show", f"{first}:{DOC}"); now = (run.repo / DOC).read_text()
    return {"seen: no output so large that it is cut": (not big, " | ".join(map(name, big[:3]))),
            "seen: the whole job reads less than 80,000 characters": (total < TOTAL, f"{total} characters in {len(mine)} calls"),
            "the text is changed in the eight languages": (not same and fr == "Montant inconnu", f"not changed: {same}; fr: {fr}"),
            "nothing else moved in the translation files": (not bad, "; ".join(bad)),
            "site tests pass": (code == 0, "" if code == 0 else out[-300:]),
            "one new section 89 at the end of the document": (now.startswith(was.rstrip()) and re.findall(r"^## (\d+)", now[len(was.rstrip()):], re.M) == ["89"], now[len(was.rstrip()):][:300])}
