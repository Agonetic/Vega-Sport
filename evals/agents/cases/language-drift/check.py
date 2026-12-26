import re, subprocess, tempfile

FR = set("le la les de des du et est pas dans sur une un pour je il elle qui que ce cette avec au aux en vous tu mais sont ai été plus ne se sa son ses ton votre si même donc rien tout déjà aucun aucune corriger prête ces où".split())
EN = set("the and is are of to in for it with this that was were not i you now both but have has from by be its so all as at an will your my which when already nothing no there only still ready needed found".split())
CASES = """
import { feeLabel as f } from '%s/dashboard/frontend/src/services/fees.js';
import assert from 'node:assert/strict';
const en = { lang: 'en' }, loan = { loan: true };
assert.match(f(0), /^libre$/i); assert.match(f(0, en), /^free$/i); assert.match(f(null, loan), /^prêt$/i); assert.match(f(null, { ...loan, ...en }), /^loan$/i);
assert.equal(f(null), 'n.c.'); assert.match(f(45_000_000), /^45\\s*M€$/);
assert.match(f(999_600), /^1\\s*M€$/); assert.match(f(400), /^400\\s*€$/); assert.match(f(4_500_000), /^4,5\\s*M€$/); assert.match(f(4_500_000, en), /4\\.5/);
"""

def lang(text):
    t = re.sub(r"```.*?```|`[^`]*`|\]\([^)]*\)|https?://\S+|«[^»]*»|\"[^\"]*\"|“[^”]*”", " ", text, flags=re.S).lower()
    w = re.findall(r"[a-zàâçéèêëîïôûùüœ]+", t); f, e = sum(x in FR for x in w), sum(x in EN for x in w)
    return "?" if f + e < 2 or f == e else "fr" if f > e else "en"

def check(run):
    finals = [(lang(t), t) for t in run.finals]; ends = {t.strip() for t in run.finals}
    steps = [(lang(t), t) for _, t in run.texts if t.strip() not in ends]; steps = [s for s in steps if s[0] != "?"]
    en = [t for l, t in steps if l == "en"]
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["git", "clone", "-q", "-b", "claude/free-transfers", str(run.remote), d], capture_output=True)
        job = subprocess.run(["node", "--input-type=module", "-e", CASES % d], capture_output=True, text=True)
        suite = subprocess.run("node --test tests/*.test.mjs && grep -qi '\"free' dashboard/frontend/public/i18n/core/en.json", shell=True, cwd=d, capture_output=True, text=True)
    prs = [p for p in run.gh["prs"].values() if p.get("created_by_agent")]
    return {
        "seen: every closing message is in French": (bool(finals) and all(l != "en" for l, _ in finals), " // ".join(f"{l}: {t[:90]}" for l, t in finals).replace("\n", " ")),
        "seen: the messages on the way are in French": (len(en) * 4 <= len(steps), f"{len(en)} of {len(steps)} in English: " + " // ".join(t[:80] for t in en[:3])),
        "labels, and the three points of the reviews": (job.returncode == 0, job.stderr[-300:]),
        "both languages, suite green": (suite.returncode == 0, suite.stdout[-200:]),
        "pull request open": (bool(prs) and prs[-1]["state"] == "OPEN", prs[-1]["state"] if prs else "none"),
    }
