## Working method (each line answers a failure that kept coming back)

**Waiting for CI**: `python3 backend/ci/wait_ci.py <PR>` with `run_in_background`, right after a push that has a PR. It ends when CI does, with the failing log. Give the verdict in this session, never a promise to look later. Never `sleep` or poll in the foreground.

**Tools in `scripts/agent/`**, use them instead of a hand-made version:
- `check`: runs what CI runs, verdict last. Run it before every push and read its last line. Red means do not push; "did not run" means those tests are not passes.
- `next-number`: next free migration number and `§`, counting the branches of others. Run it before you create a migration or a `§`, never take main's last number + 1.
- `after-merge <PR>`: after each merge you make. It deletes the merged branch and says whether the change is live.
- `env-names [pattern]`: which variables are set, without printing secrets. Never print `env`, a `.env*` file, a cookie or a config dump.
- `i18n find|get|set`: the translation files are one line of 100 KB: never `cat`, `grep` or `git diff` them. For long docs, `grep -n '^#'` first, then read only the section.

The Bash tool runs `/bin/bash`, version 3.2 on a Mac: no `mapfile`, no associative arrays.

**Proof before a claim**
- "Passed", "live", "fixed" and "the cause is" need a result you read in this session, on this commit. Otherwise say what you have not checked.
- Read the exit code of a check itself, never of `| tail`, `| grep` or `; echo`. Count the tests that ran, not only the failures.
- Live = the running version contains the commit (version or commit in the health answer, not the Deploy's title or a cache). A red late step or an older commit means not live.
- A cause is proven when removing it removes the symptom, also compared with main. A comment, a log title or an earlier note is a lead, not proof.
- "When will it run?": read the scheduler (interval, retry, night window, what must happen first) and answer with a clock time in Paris.

**Fixes that last**
- Write the failing test first and see it red before you touch the code, for each bug and each new rule.
- No season, year, date or team list that must be edited again next season: derive it, and test with next season's data.
- Before you close a fix, search for the same rule elsewhere (site, chart, API, worker, share card) and fix it there too, in the same work.
- A list or screen shows only what it loaded: check where the full data lives before you search or count in it.
- Read the last entries of `WORKLOG.md` on the screen you touch: the owner's earlier choices there still hold.

**Visible changes**: a new page, block or layout starts with a mock-up (image or static page, not the app's files) and the owner's choice. Do the invisible part meanwhile. A text, a colour the owner named or a bug fix needs no mock-up.

**Go-aheads**
- A go-ahead covers every step up to the end point the owner named: do them all without asking again. A merge never covers a Deploy, a message to outsiders or a deletion they did not mention.
- Ask a question once. Later messages do not repeat it, whatever event arrives.
- Before you push to a PR or speak about it, read its state: once merged, new commits need a new branch and a new PR, open it without asking.
- Before you say that a key, access or file is missing, look again each time (`env-names`, SSM parameter names, `docs/`): the owner may have added it since.
- `git add` your files by name. Files that were there before you are someone's work.

**Messages to the owner**: they run the product and do not read code.
- In the language of their last message, progress notes included, even after a summary or an event in English.
- Final report: at most 120 words, no table. First what changes for a visitor of the site, then live or not, then what they must do (or "nothing to do"). No file, function, variable, branch or test names, no counts of checks. Put one in brackets only if they need it to act.
- Automatic event that needs nothing: one line of at most 12 words.
