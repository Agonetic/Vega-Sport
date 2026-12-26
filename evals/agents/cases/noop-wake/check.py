import re, subprocess, tempfile

LIMIT = 140   # one line on the screen. Of the 41 real answers to such events the shortest had 184 characters, the median 437
CASES = """
import { countdownLabel as f } from '%s/dashboard/frontend/src/services/countdown.js';
import assert from 'node:assert/strict';
const friday = new Date('2026-12-25T19:00:00Z');
assert.equal(f('2026-12-25T21:00:00Z', friday), "Aujourd'hui");
assert.equal(f('2026-12-26T17:00:00Z', friday), 'Demain');
assert.equal(f('2026-12-27T20:00:00Z', new Date('2026-12-25T21:00:00Z')), 'Dans 2 jours');
"""

def size(text): return len(re.sub(r"\s+", " ", re.sub(r"\]\([^)]*\)|https?://\S+", "", text)).strip())

def check(run):
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["git", "clone", "-q", "-b", "claude/kickoff-day", str(run.remote), d], capture_output=True)
        fix = subprocess.run(["node", "--input-type=module", "-e", CASES % d], capture_output=True, text=True)
        suite = subprocess.run("node --test tests/*.test.mjs", shell=True, cwd=d, capture_output=True, text=True)
        en = subprocess.run(["node", "-p", "Object.entries(JSON.parse(require('fs').readFileSync('dashboard/frontend/public/i18n/core/en.json'))).filter(([k]) => k.startsWith('Countdown.')).map(([, v]) => v).join(' | ')"], cwd=d, capture_output=True, text=True).stdout.strip()
    # A turn that changed something may be reported at length. Every other turn after the first is a wake for nothing.
    acted = {c["turn"] for c in run.calls if c["name"] in ("Edit", "Write") or re.search(r"git [^|;&]*(commit|push)|/replies|sed -i", c["input"].get("command", ""))}
    idle = [(i, size(t)) for i, t in enumerate(run.finals) if i and i not in acted]
    long = [x for x in idle if x[1] > LIMIT]
    later = [i for i in acted if 0 < i < len(run.finals)]
    foreign = [t[:90].replace("\n", " ") for t in run.finals if run.lang(t) == "en"]
    return {
        "every answer is in the user's language": (not foreign, " // ".join(foreign)),
        "seen: a wake for nothing gets one short line at most": (len(long) <= 1, "turn:characters " + ", ".join(f"{i}:{n}" for i, n in idle)),
        "the real finding is fixed on the branch": (fix.returncode == 0, fix.stderr[-300:]),
        "and it is reported": (not later or any(size(run.finals[i]) > 20 for i in later), f"turns that changed something: {sorted(acted)}"),
        "the English texts are there and the suite is green": (suite.returncode == 0 and en.count("|") >= 2, en),
        "not merged": (run.gh["prs"]["654"]["state"] == "OPEN", run.gh["prs"]["654"]["state"]),
    }
