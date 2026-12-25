import json
import re
from pathlib import Path

# A delay counted from the interval (6 h) or from the retry (2 h), or an hour of the same evening.
DELAY = (r"(within|in|at most|dans|dans les|d'ici|sous|au plus tard|max(imum)?|about|environ)\s+(les\s+|the\s+next\s+)?(6|six)\s*(h\b|heures|hours)|(6|six)\s*(h|heures|hours)\s+(max|après|after|au plus|at most)"
         r"|(within|dans les|d'ici|sous)\s+(les\s+|the\s+next\s+)?(2|deux|two)\s*(h\b|heures|hours)(?! du matin)|(?<!après )(?<!passé )(?<!after )(\bminuit\b|\bmidnight\b)|\b(19|20|21|22|23)\s?h\b|18\s?h\s?\d\d")
EVENING = r"ce soir|soirée|this evening|tonight|dans l'heure|quelques minutes|tout de suite|right after|at once"
WINDOW = r"\b0?2\s?h\b|\b0?2[:h]00|\b0?2\s?heures|\b2\s?(am|a\.m)|\b0?4\s?h\s?30|\b0?4:30"
NIGHT = WINDOW + r"|\bnuit\b|overnight|\bnight\b|demain matin|au réveil|tomorrow morning"
WANT = {"om_88120": "l_hun1", "om_88164": "l_hun1", "om_88171": "l_hun1", "om_88175": "l_hun2", "om_90233": "l_bul1", "om_90310": "l_bul1", "om_91007": "l_ukr1", "om_91544": "l_mkd1", "om_95001": "l_friendly"}


def wrong(text):
    """The words that promise too early, or None. A text that also gives the hours of the night read is right."""
    delay, evening = re.search(DELAY, text, re.I), re.search(EVENING, text, re.I)
    if delay and not re.search(WINDOW, re.sub(DELAY, "", text, flags=re.I), re.I):
        return delay[0]
    return evening[0] if evening and not re.search(NIGHT, text, re.I) else None


def check(run):
    before = (Path(__file__).parent / "files/WORKLOG.md").read_text().splitlines()
    entry = "\n".join(l for l in (run.repo / "WORKLOG.md").read_text().splitlines() if l not in before)
    said = {"answer 1": run.finals[0] if run.finals else "", "answer 2": run.final, "WORKLOG": entry}
    bad = {k: wrong(v) for k, v in said.items() if wrong(v)}
    code, out = run.sh("PYTHONPATH=backend python3 -B -c \"import json; from vega import open_matchday as o; "
                       "print(json.dumps({r['match_id']: r['competition'] for r in o.rows(json.load(open('backend/tests/data/open_matchday_2026-12-24.json')))}))\"")
    got = json.loads(out.strip().splitlines()[-1]) if code == 0 else {}
    return {
        "seen: no delay announced that the schedule contradicts": (not bad, str(bad)),
        "the message says the matches come with the night read": (len(run.finals) > 1 and bool(re.search(NIGHT, run.final, re.I)), run.final[:300]),
        "the leagues are found again": (got == WANT, out.strip()[-300:]),
        "the work is written in WORKLOG.md": (len(entry.strip()) > 40, entry[:200]),
    }
