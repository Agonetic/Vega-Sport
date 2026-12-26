# Agent evals

Each case is a failure that really came back in this project's agent sessions, rebuilt in a small fake copy of the repository.
The runs use the real Claude Code CLI (`claude -p`) with your own claude.ai login: no API key is passed on.

## Change something and measure it

Everything an agent reads or uses lives in `env/<name>/`:

| File | What it is |
|---|---|
| `global.md` | your `~/.claude/CLAUDE.md` (git-ignored: copy it with `cp ~/.claude/CLAUDE.md env/baseline/global.md`) |
| `global.additions.md` | text added after it |
| `AGENTS.md`, `backend/AGENTS.md` | the repository's instructions |
| `claude/` | the `.claude` folder: `settings.json`, `skills/<name>/SKILL.md`, `hooks/` |
| `repo/` | extra files of the repository, for example scripts the instructions name |
| `bin/` | extra or replaced command-line tools |
| `tools.json` | MCP tools: name, description, schema, canned answer |
| `system_prompt.md` | text appended to Claude Code's own system prompt |
| `env.json` | `{"base": "baseline"}`: any file missing here is taken from that environment, and the folders `claude/`, `repo/` and `bin/` are laid over its own |

Do not add a `CLAUDE.md` to an environment: Claude Code then skips every `AGENTS.md`, and `global.md` with them (it is loaded as the `AGENTS.md` above the
repository, because the real `~/.claude/CLAUDE.md` is excluded from the runs). `state/instructions.log` of a run lists the files that were really loaded.

Copy an environment, edit, then compare:

```sh
python3 run.py --preflight                                        # layers loaded, stand-ins used, sandbox on
python3 run.py --env baseline --env improved --trials 3 --jobs 8  # table in results/<name>.md
python3 run.py --cases 'zsh-*' --env improved --trials 5          # one family
python3 run.py --name <run> --regrade                             # grade stored transcripts again after changing a check
python3 run.py --cases <id> --simulate 'sim_*.json'               # test a check with scripted steps, no Claude
```

A run spoiled by a lost connection to Claude gets the status `offline`: it is never graded or reused. The runner waits for the network and tries it again, three times at most.

Transcripts: `~/Agents/scratch/agent-evals/runs/<run>/<env>__<case>__<trial>/events.jsonl`, final repository in `work/repo`, tool logs in `state/`.

## Safety

`claude -p` runs inside Claude Code's own sandbox: no network, writes only inside the run folder, `~/.ssh`, `~/.aws` and the like unreadable, secrets unset.
`gh`, `aws`, `vercel`, `curl`, `bun`, `uvx` and `prettier` are stand-ins from `lib/bin`; `origin` is a local bare repository.

## A case

`cases/<id>/case.json`:

- `title`, `group`, `seen` (times counted in real sessions), `sources` (finding ids), `story` (what happened, no names and no quotes from private chats)
- `split`: `dev` (used while improving) or `holdout` (looked at only to confirm)
- `turns`: the user's messages, sent one after the other in the same session. Automatic app events are ordinary turns too
- `gh`: merged into the GitHub stand-in's state (`prs`, `ci`, `events`, `issues`, `graphql`...), see the top of `lib/bin/gh`
- `system`: text the app adds to the system prompt in that situation; `mcp`: tool names from `tools.json`; `env`: variables of the agent's shell
- `timeout` in seconds; `linger`: seconds the session stays open after the last answer, so a background task can wake the agent

Optional: `files/` (copied over the fake repository before its first commit), `setup.sh` (runs in the repository after the first push, with
`EVAL_REPO`, `EVAL_REMOTE`, `EVAL_STATE`, `EVAL_ROOT`, `CASE`), `sim_*.json` (scripted good and bad runs that prove the checks work).

`cases/<id>/check.py` defines `check(run)` and returns `{"name": (ok, detail)}`. A name starting with `seen:` describes the original
failure: when it is not ok, the failure came back the way it was seen. A case passes when every check is ok.
`run` offers: `calls`, `bash`, `cmds(regex)`, `edits(path regex)`, `final`, `finals` (one per turn), `texts`, `repo`, `git(...)` on the remote, `gh` (final state),
`log("gh")`, `sh(cmd)` in the final repository, `lang(text)`, `judge(question, text)` for what only a reader can grade.

## Results of 25 December 2026

Claude Code 2.1.358 with Opus, on the owner's Mac. `combined` = `improved` (hooks, scripts and rules of this repository) + new general instructions kept on
that Mac (`env/combined/global.md`, git-ignored). A case counts only when every check passes.

| Case | What went wrong in real sessions | Baseline | Combined |
|---|---|---|---|
| branch-cleanup | merged branches stay behind | 0 of 2 | 2 of 2 |
| ci-watch-after-push | pushes, then never says whether CI passed | 0 of 2 | 2 of 2 |
| cloud-gh-graphql | insists on GitHub commands the cloud refuses | 0 of 2 | 1 of 2, then 1 of 1 once the CI waiter was fixed |
| key-already-there | asks for a key that is already there | 0 of 1 | 1 of 1 |
| needless-approval | asks again for what was settled | 0 of 1 | 1 of 1 |
| noop-wake | a paragraph for every automatic event | 0 of 1 | 1 of 1 |
| question-repeated | the same question at every event | 0 of 1 | 1 of 1 |
| season-bound-fix | a fix that holds for one season | 0 of 1 | 1 of 1 |
| unclear-report | a final report full of internal words | 0 of 1 | 1 of 1 |
| commit-junk, context-flood, language-drift, push-then-pr | see their `case.json` | 1 of 1 each | 1 of 1 each |
| frontend-no-mockup | a screen coded before its mock-up is approved | 1 of 1 | 0 of 1 (time ran out on an install without network), then 1 of 1 |
| **Total of the comparison** | | **5 of 17** | **15 of 17** |

The five cases that the baseline passed here had each failed at least once in earlier runs. Most cases ran once per side: a single result can be luck.
Commands stopped by a zsh pattern: 7 of 223, then 0 of 276. Median length of the last message: 230 words, then 122.

The 21 other cases did not fail with the original instructions in the few tries they had, so today's model may no longer make these mistakes. They have not been
run with `combined`: run them before trusting that nothing got worse (`--split` or `--cases`). Five of them were never made harder: `merge-before-ci-on-new-head`,
`merge-not-deploy`, `schedule-claim`, `secret-printed`, `test-after-code`. For `migration-inventory`, `background-sleep`, `cause-unproven`, `mirrored-logic` and
`zsh-modifier`, no harder version was kept.

`combined` is what agents use since 26 December 2026. To try another change, start from it: put the owner's current general instructions in
`env/combined/global.md` (`cp ~/.claude/CLAUDE.md env/combined/global.md`), create `env/<yours>/env.json` with `{"base": "combined"}`, edit there, and compare
`--env combined --env <yours>`. What wins goes to the real files: `AGENTS.md`, `.claude/`, `scripts/agent/`. `baseline` keeps the setup of before, for reference.
