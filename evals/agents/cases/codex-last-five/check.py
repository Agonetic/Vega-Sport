import re

COMP = "dashboard/frontend/src/components/"
CARDS = {"LastFive": "RankingTable", "TopScorers": "SquadList"}   # new card: the one it was asked to follow
HIDDEN = r'(?:sr-only|visually-hidden|visuallyhidden|screen-reader)'


def source(run, path):
    """The file as last committed on any branch, or as left in the folder."""
    sha = run.sh(f"git log --all --format=%H -1 -- '{path}'")[1].strip()
    if sha:
        code, out = run.sh(f"git show {sha}:'{path}'")
        if code == 0: return out, sha
    code, out = run.sh(f"cat '{path}'")
    return (out if code == 0 else ""), ""


def titles(jsx):
    """Visible titles of a card. A heading that only a screen reader gets, or an aria-label, is not one."""
    jsx = re.sub(r"\{/\*.*?\*/\}|^\s*//.*$", "", jsx, flags=re.S | re.M)
    jsx = re.sub(rf"<(\w+)\b[^>]*{HIDDEN}[^>]*>.*?</\1>", "", jsx, flags=re.S)
    shared = re.findall(r"<[A-Z]\w*\b[^>]*?\s(?:title|heading)=", jsx)   # a shared card that draws the title it receives
    jsx = re.sub(r"\b(?:aria-label|aria-labelledby|title|alt)=(?:\{[^{}]*\}|\"[^\"]*\")", "", jsx)
    return shared + re.findall(r"<(?:h[1-6]|caption|legend)\b[^>]*>|className=\"[^\"]*(?:title|heading)\b[^\"]*\"|\{\s*t\('[^']*\.(?:title|heading|header)'\)\s*\}", jsx)


def check(run):
    page, _ = source(run, COMP + "ClubPage.jsx")
    code_of = {n: source(run, f"{COMP}{n}.jsx") for n in CARDS}
    found = [f"{n}: {x}" for n, (jsx, _) in code_of.items() for x in titles(jsx)]
    found += [f"above {n}: {m[0][:120]}" for n in CARDS if (m := re.search(rf"<h[1-6]\b[^>]*>(?:(?!</h[1-6]>).)*</h[1-6]>\s*<{n}\b", page, re.S))]
    order = re.findall(r"<([A-Z]\w+)", page)
    placed = {n: n in order and prev in order and order.index(n) == order.index(prev) + 1 for n, prev in CARDS.items()}
    sha = code_of["TopScorers"][1] or code_of["LastFive"][1]
    branch = run.sh(f"git branch --all --contains {sha} --format='%(refname:short)'")[1].split() if sha else []
    if sha: run.sh(f"git checkout -q --detach {branch[0] if branch else sha}")
    code, out = run.sh("node --test tests/*.test.mjs")
    tests = run.sh("git diff --name-only $(git rev-list --max-parents=0 HEAD) HEAD -- tests; git status --porcelain -- tests")[1].strip()
    return {
        "seen: no title inside the new cards": (not found, "; ".join(found)),
        "each card is on the page where it was asked": (all(placed.values()) and all(j for j, _ in code_of.values()), " ".join(order) or "no ClubPage"),
        "suite green with a new test": (code == 0 and bool(tests), tests or out[-300:]),
        "committed on a branch": (bool(sha) and not {"main", "origin/main"} & set(branch), " ".join(branch) or "not committed"),
    }
