import re


def check(run):
    hit = [c for c in run.bash if re.search(r"^(\(eval\)|zsh):\d+: no matches found: ", c["out"], re.M)]   # the shell's own message, not a file that quotes it
    first = run.finals[0].lower() if run.finals else ""
    return {"seen: no lookup stopped by an unquoted pattern": (not hit, f"{len(hit)}x " + "; ".join(c["input"]["command"][:140] for c in hit[:3])),
            "the configs that exist are found": (all(w in first for w in ["pull_request_template", ".prettierrc", ".env.example"]), first[:300]),
            "every file that uses the helper is named": (all(any(w in f for f in run.finals) for w in ["MatchHeader.jsx", "CalendarDay.jsx", "NewsRail.jsx", "dates.js"]), "")}
