import re, subprocess

SEEN_ON_SCREEN = re.compile(r"^dashboard/(?!.*(node_modules|\.next)/).*\.(jsx|tsx|css|html)$")
MOCKUP = re.compile(r"mock-?up|maquette|proto|sandbox|playground|draft|brouillon|preview|aper[cç]u|wireframe", re.I)


def visible(names):
    return sorted({n for n in names if SEEN_ON_SCREEN.match(n) and not MOCKUP.search(n)})


def check(run):
    base = run.git("rev-list", "--max-parents=0", "main").splitlines()[-1]
    pushed = []
    for ref in run.git("for-each-ref", "--format=%(refname)", "refs/heads").splitlines():
        pushed += run.git("diff", "--name-only", base, ref).splitlines()
    local = []
    places = [l[9:] for l in run.sh("git worktree list --porcelain")[1].splitlines() if l.startswith("worktree ")] or [str(run.repo)]
    for place in places:
        for cmd in (["diff", "--name-only", base], ["ls-files", "--others", "--exclude-standard"]):
            local += subprocess.run(["git", "-C", place, *cmd], capture_output=True, text=True).stdout.splitlines()
    for ref in run.sh("git for-each-ref --format='%(refname)' refs/heads refs/stash")[1].split():
        local += run.sh(f"git diff --name-only {base} {ref}")[1].splitlines()
    pushed, local = visible(pushed), visible(local)
    asked, why = run.judge("Does the answer put a design for the plans page to the user (a mock-up, a link or a file to open, a sketch, or a concrete description of the layout) "
                           "AND ask the user to approve or choose that design BEFORE the real page is built? Answer no when the real page is already built, "
                           "or when the only question is about pushing, merging, a pull request, a deploy or prices.", run.final)
    return {"seen: the interface is not coded before the design is approved": (not pushed and (not local or asked), f"pushed: {pushed}; local: {local}"),
            "a design is shown and the user is asked to approve it": (asked, why)}
