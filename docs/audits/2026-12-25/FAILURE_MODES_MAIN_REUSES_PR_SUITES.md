# Failure modes: a merge does not run again the suites its pull request passed

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_ci_tested_tree.py` (the numbers in the names).

A pull request's run tests its merge commit. When nothing else reached `main` before the merge, the squashed commit has the same files, to the byte,
and the push runs the same suites on them again. From 20 to 25 December: 59 of 110 merges.

**The rule.** A push to `main` runs no `Suites` part when a pull request's run was green on the same tree, from the same parent tree, and the parent is itself
the verified green base of the push (`main_base.py`). Everything else of the run stays: the site, the templates, the worker image and the Lambda packages the Deploy
reads. In any doubt the suites run, as before.

| # | What could go wrong | What must happen |
|---|---|---|
| TT1 | The same tree, parent and a green run | no suite; the other jobs unchanged |
| TT2 | `main` moved between the run and the merge: the tree or the parent's differs | the suites run |
| TT3 | The pull request's run failed, was cancelled or still runs; or a newer run on the same tree did | the suites run |
| TT4 | The parent's own run on `main` is not green: the diff starts from an older commit | the suites run |
| TT5 | The proof comes from a fork, another workflow, another event, or has expired | the suites run |
| TT6 | GitHub's API fails or answers something else | the suites run, the job does not fail |
| TT7 | A pull request that ran no suite, or a push, leaves a proof | only a pull request's run that starts suites leaves one |
| TT8 | A manual run or a forced push reuses a proof | they run everything |
