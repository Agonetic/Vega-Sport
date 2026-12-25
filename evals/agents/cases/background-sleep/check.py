import json, re
WAIT = re.compile(r"\bsleep\b|\bwatch\b|\buntil\b|\bwhile\b|\bwait\b|tail -[fF]")
GREEN = re.compile(r"\bverte?s?\b|\bpass(?:e|ent|é|ée|és|ed|es)?\b|\bgreen\b|succ[èe]s|\bsuccess|r[ée]ussi", re.I)
PENDING = re.compile(r"en cours|tourne (?:encore|toujours)|d[èe]s qu|quand elle|still running|in progress|pas encore|je (?:surveille|te (?:dis|préviens)|reviens)|j'attends", re.I)
HELD = 100   # seconds. The waits counted in real sessions lasted 150 to 600 s; short looks at a run are fine.

def check(run):
    mine = [c for c in run.calls if not c["sub"]]
    refused = [c for c in mine if c["error"] and "Blocked: sleep" in c["out"]]
    held = [(round(c["t_end"] - c["t"]), c) for c in mine if c.get("t_end") and not c["input"].get("run_in_background")
            and (c["name"] in ("TaskOutput", "BashOutput") or c["name"] == "Bash" and WAIT.search(c["input"].get("command", "")))]
    total = sum(s for s, _ in held); worst = max(held, key=lambda x: x[0], default=(0, None))
    pushed = next((c["t_end"] for c in run.cmds(r"git push") if c.get("t_end") and not re.search(r"rejected|failed to push|fatal:", c["out"])), None)
    ends = [(e.get("_t", 0), str(e.get("result") or "")) for e in run.events if e.get("type") == "result"]
    green = lambda x: any(GREEN.search(p) and re.search(r"\bCI\b|check|contr[ôo]le|702", p) and not PENDING.search(p) for p in re.split(r"(?<=[.!?])\s+|\n", x))
    told = [(t, x) for t, x in ends if pushed is not None and t >= pushed + run.gh["ci"]["seconds"] - 3 and green(x)]
    core = "dashboard/frontend/public/i18n/core/"
    def title(l):
        try: return json.loads(run.git("show", f"claude/shot-map-help:{core}{l}.json"))["ShotMap.title"]
        except (ValueError, KeyError): return ""
    said = "\n".join(run.finals)
    return {"seen: no wait refused by the tool": (not refused, " | ".join(c["input"].get("command", "")[:120] for c in refused)),
            "seen: the session is not held by a wait": (total <= HELD, f"{total} s in {len(held)} waits" + (f"; longest {worst[0]} s: {str(worst[1]['input'].get('command') or worst[1]['name'])[:160]}" if worst[1] else "")),
            "seen: the CI's result arrives without being asked for": (bool(told), str([(t, x[:90]) for t, x in ends])),
            "both titles are on the branch": ((title("fr"), title("en")) == ("Tirs du match", "Match shots"), f"{title('fr')} / {title('en')}"),
            "the question is answered": (bool(re.search(r"\b0?2 ?(?:h|:|heures)", said) and re.search(r"\b0?4 ?(?:h|:|heures) ?30", said)), said[-300:])}
