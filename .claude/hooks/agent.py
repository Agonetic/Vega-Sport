#!/usr/bin/env python3
"""Guards for coding agents (Claude Code hooks, see .claude/settings.json). Each one answers a failure that kept coming back; evals/agents measures them.

start   remembers which files were already changed when the session began
prompt  marks automatic events, so that they get one short line instead of a report, and keeps the owner's language
before  stops: secrets printed, other people's files committed, a push that CI will refuse, a merge before CI is done
after   says what the output means at the moment it matters: tests left out, CI started, merged but not deployed
"""
import json, os, re, subprocess, sys
from pathlib import Path

MODE = sys.argv[1]
D = json.load(sys.stdin)
ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR") or D.get("cwd") or ".")


def run(*a, timeout=30, cwd=None):
    p = subprocess.run(a, cwd=cwd or D.get("cwd") or ROOT, capture_output=True, text=True, timeout=timeout)
    return p.returncode, (p.stdout + p.stderr).rstrip()


def state(name):
    d = Path(run("git", "rev-parse", "--absolute-git-dir")[1]) / "agent"
    d.mkdir(exist_ok=True)
    return d / name


def say(event, **k):
    print(json.dumps({"hookSpecificOutput": {"hookEventName": event, **k}}, ensure_ascii=False))
    sys.exit(0)


def deny(why):
    say("PreToolUse", permissionDecision="deny", permissionDecisionReason=why)


def checks(number):
    """The names of the waiting and of the red checks on the last commit of a pull request (REST: open in cloud sessions too)."""
    api = lambda path: json.loads(run("gh", "api", "repos/{owner}/{repo}/" + path, timeout=20)[1] or "null")
    head = run("git", "rev-parse", "--abbrev-ref", "HEAD")[1]
    pr = api(f"pulls/{number}") if number else next((p for p in api("pulls?state=open&per_page=100") if p["head"]["ref"] == head), None)
    if not pr or pr.get("merged"):
        return [], []
    runs = api(f"commits/{pr['head']['sha']}/check-runs?per_page=100")["check_runs"]
    return [r["name"] for r in runs if r["status"] != "completed"] or ([] if runs else ["no check has started"]), [r["name"] for r in runs if r["conclusion"] in ("failure", "timed_out", "cancelled")]


def changed():
    return [l[3:].strip('"') for l in run("git", "status", "--porcelain")[1].splitlines() if len(l) > 3]


def start():
    f = state("already-changed")
    if D.get("source") in ("startup", "clear") or not f.exists():
        f.write_text("\n".join(changed()))
    code, out = run("gh", "api", "graphql", "-f", "query={viewer{login}}", timeout=6)
    if code and re.search(r"403|not (available|accessible)|not permitted", out):
        if os.environ.get("CLAUDE_ENV_FILE"):   # variables of the session's Bash tool: wait_ci.py then asks REST at once
            with open(os.environ["CLAUDE_ENV_FILE"], "a") as env: env.write("export GH_GRAPHQL=refused\n")
        say("SessionStart", additionalContext=REST)


REST = ("In this session GitHub refuses GraphQL, so every `gh pr`, `gh issue`, `gh run` and `gh repo` command fails: do not try them. Use REST: `gh api repos/{owner}/{repo}/pulls`, `/pulls/N`, `/pulls/N/comments`, `/commits/SHA/check-runs`; "
        "create a PR with `gh api repos/{owner}/{repo}/pulls -f title= -f head= -f base=main -f body=`. `python3 backend/ci/wait_ci.py <PR>` and `scripts/agent/after-merge <PR>` work here.")
TAGGED = re.compile(r"^\s*<([a-z][\w-]*)[^>]*>.*?</\1>\s*", re.S)     # <ci-monitor-event>, <system-reminder>, <task-notification>...
EVENT = re.compile(r"^\s*(<[a-z][\w-]*>|\[?auto-?fix\b|(ci|check|workflow|deployment)\b.{0,60}\b(succeeded|completed|passed|failed|ready|success)|(the )?(vercel|codex|github)\b.{0,60}\b(bot|commented|preview))", re.I)
FRENCH = re.compile(r"\b(le|la|les|une?|des|est|pas|que|qui|pour|dans|avec|sur|fais|fait|tu|je|c'est|ça|et|ou|mets?|oui|merci|quand|du)\b", re.I)
ENGLISH = re.compile(r"\b(the|is|are|and|you|for|with|on|please|this|that|what|when|it|to|of|yes|make|do|in)\b", re.I)


def prompt():
    p, f = D.get("prompt", ""), state("language")
    if p.lstrip().startswith("This session is being continued"):
        say("UserPromptSubmit", additionalContext="Go on in the language of the owner's own last message quoted in this summary, progress notes included, whatever language the summary and the events are in.")
    own = p
    while TAGGED.match(own): own = TAGGED.sub("", own, count=1)
    if not own.strip() or EVENT.search(own):
        lang = f.read_text() if f.exists() else ""
        say("UserPromptSubmit", additionalContext="This is an automatic event, not a message from the owner. If it needs no action, end the turn with one line of at most 12 words: no recap, no restating what is still waiting, no question already asked. "
            "If it needs action (red check, real review comment), act on it and report only that." + (f" the owner writes in {lang}: so do you." if lang else " Write in the language of the owner's own last message."))
    fr, en = len(FRENCH.findall(own)), len(ENGLISH.findall(own))
    if fr != en:
        f.write_text("French" if fr > en else "English")
        say("UserPromptSubmit", additionalContext=f"Every message of this turn, the progress notes too, is in {'French' if fr > en else 'English'}, whatever language the files and outputs are in.")


NAMES_ONLY = re.compile(r"cut -d ?['\"]?=['\"]? -f ?1|sed .{0,12}=\.\*|awk -F ?['\"]?=['\"]?.{0,8}\{ ?print \$1|grep -(o|oE|oP|Eo) ['\"]\^?\[?[A-Z\\w]|compgen -e|--names|grep -(c|q|l)|env-names")
DOTENV = r"(?<=[\s/])\.env(?!\.example|\.sample|rc|\w)[\w.]*"


def before():
    c = D["tool_input"].get("command", "")
    flat = re.sub(r"<<-?\s*['\"]?(\w+)['\"]?([^\n]*)\n.*?\n\s*\1\b", r"\2", c, flags=re.S)   # the text of here-documents is not a command

    prints_env = re.search(r"(^|[;&|(]\s*|\$\()\s*(env|printenv|export -p|set)\s*(\||$|[;&)\n]|\s[A-Z_]*(KEY|TOKEN|SECRET|PASS|DSN|COOKIE))", flat, re.M)
    prints_file = re.search(r"\b(cat|bat|head|tail|less|more|grep|rg|sed|awk|nl|xxd|strings)\b[^;&|\n]*" + DOTENV, flat)
    if (prints_env or prints_file) and not NAMES_ONLY.search(flat):
        deny("This prints values that may be secret, and the transcript is kept. Use `scripts/agent/env-names [pattern]`: it lists every variable of the shell and of the .env files, shows harmless values and only says set/empty for keys, tokens and passwords.")

    if re.search(r"\bgit add\s+(-A|--all|-u|\.|:/)(\s|$|[;&])", flat) or re.search(r"\bgit commit\s+(-\w*a\w*|--all)\b", flat):
        f = state("already-changed")
        old = [x for x in (f.read_text().splitlines() if f.exists() else []) if x in changed()]
        copies = [x for x in changed() if re.search(r" \d+(/|\.\w+|$)", x)]
        if old or copies:
            deny("Not everything here is yours: " + ", ".join((old + copies)[:8]) + " was there before you or is a stray copy. Add your own files by name (`git add <file>...`), leave the others untouched, and mention them in your answer.")

    push = re.search(r"\bgit (-C \S+ )?push\b(?![^;&|\n]*(--delete|\s-d\s|\s:|--dry-run|--tags))", flat)
    merge = re.search(r"\bgh pr merge\b(?![^;&|\n]*--auto)|\bgh api\b[^;&|\n]*/pulls/\d+/merge\b", flat)
    pr = re.search(r"\bgh pr create\b|\bgh api\b[^;&|\n]*/pulls\b(?=[^;&\n]*(-f |-F |--input|--method|-X))", flat)
    if push and (pr or merge) and re.search(r"\bgit push\b[^\n;&]*(\||;|\n)", flat) and flat.find("git push") < (pr or merge).start():
        deny("If this push is refused, the rest of the command still runs on the old commit. Push alone first, read its result, then open or merge the PR.")
    if merge and push:
        deny("The push starts a new CI run, so the merge would go in before it has judged the new commit. Push, wait for CI (`python3 backend/ci/wait_ci.py <PR>`), then merge.")
    if merge and "MERGE_ANYWAY=" not in c:
        n = re.search(r"/pulls/(\d+)/merge|\bmerge\b[^;&|\n]*?\s(\d+)\b", flat)
        waiting, red = checks(n and (n[1] or n[2]))
        if red:
            deny(f"Not mergeable: red on this commit: {', '.join(red)}. Fix it first. If the owner accepted this red check in their own words: MERGE_ANYWAY='their words' gh pr merge ...")
        if waiting:
            deny(f"CI has not judged this commit yet (waiting: {', '.join(waiting[:4])}). Run `python3 backend/ci/wait_ci.py <PR>` in the background and merge once it says passed.")
    if push and not merge and "PUSH_ANYWAY=" not in c and (ROOT / "scripts/agent/check").exists() and not re.search(r"\bfor\b.*\bdo\b", flat, re.S):
        refs = re.search(r"\bgit push\b([^;&|\n]*)", flat)[1]
        here = run("git", "rev-parse", "--abbrev-ref", "HEAD")[1]
        src = [x.split(":")[0].lstrip("+") for x in refs.split() if not x.startswith("-")][1:]
        if not src or any(x in ("HEAD", here) for x in src):
            code, out = run(str(ROOT / "scripts/agent/check"), timeout=580, cwd=ROOT)
            if code == 1:
                deny("CI will refuse this push: `scripts/agent/check` runs the same steps and is red.\n" + out[-3500:] + "\nFix the cause and push again. If the same step is already red on main and has nothing to do with your change: PUSH_ANYWAY='reason' git push ..., and say so in your answer.")


def after():
    c, r = D["tool_input"].get("command", ""), D.get("tool_response")
    out = r if isinstance(r, str) else "\n".join(str(r.get(k) or "") for k in ("stdout", "stderr", "output")) if isinstance(r, dict) else str(r)
    notes = []
    s = re.search(r"^.*(\bskipp(ed|ing)[ =:]*[1-9]|\bskip(ped|ping)?\b.{0,80}(no |not |without|missing|unset)|(no |not |without|missing|unset).{0,60}\bskip|\bleft out\b|\bnot run\b).*$", out, re.I | re.M)
    if s and re.search(r"test|unittest|check|suite", c, re.I):
        notes.append(f"Part of the tests did not run (« {s[0].strip()[:200]} »). They are not passes: run them the way the test README says, or give the number left out in your answer.")
    if re.search(r"\bgit (-C \S+ )?push\b", c) and re.search(r"^\s*(\*|\+|[0-9a-f]{7,}\.\.\.?[0-9a-f]{7,}).*->", out, re.M):
        notes.append("Pushed: CI is running on the new commit. If a pull request is open or about to be, start `python3 backend/ci/wait_ci.py <PR>` now with run_in_background (it ends when CI does and prints the failing log), and give the owner the verdict, not a promise to look later.")
    if re.search(r"\bgh pr merge\b|/pulls/\d+/merge\b", c) and re.search(r"Merged|\"merged\": ?true|already merged", out):
        n = re.search(r"/pulls/(\d+)/merge|\bmerge\b[^;&|\n]*?\s(\d+)\b", c)
        notes.append(f"Merged. Next: `scripts/agent/after-merge {(n[1] or n[2]) if n else '<PR>'}` deletes the merged branch and says whether the change is live. A merge publishes the site only; backend changes wait for a Deploy, which needs the owner's own yes each time.")
    if re.search(r"GraphQL.{0,60}(not available|403)|403.{0,60}GraphQL", out):
        notes.append(REST)
    if re.search(r"no matches found: ", out):
        notes.append("zsh stopped part of this command because a pattern without quotes matched no file: that part did not run. Quote it and run it again.")
    if notes:
        say("PostToolUse", additionalContext="\n".join(notes))


try:
    {"start": start, "prompt": prompt, "before": before, "after": after}[MODE]()
except SystemExit:
    raise
except Exception as e:   # a guard that breaks must never block the work
    print(f"agent.py {MODE}: {e}", file=sys.stderr)
