#!/usr/bin/env bash
# Vercel's Ignored Build Step (vercel.json, ignoreCommand), run in this folder before the build.
# 0 cancels the build: nothing the site is made of changed since the deployment in service. 1 builds, and so does every doubt.
# Tests: tests/vercel-ignore.test.mjs. Failure modes: docs/audits/2026-12-25/FAILURE_MODES_CI_AND_DEPLOY_STATE.md, C.
set -uo pipefail
build() { echo "vercel-ignore: build: $1"; exit 1; }

# The last deployment of this branch that succeeded: a commit whose build was cancelled or failed is compared again.
previous=${VERCEL_GIT_PREVIOUS_SHA:-}
[[ $previous =~ ^[0-9a-f]{40}$ ]] || build "no previous deployment of this branch"
head=$(git rev-parse --verify --quiet 'HEAD^{commit}') || build "the history cannot be read"
[ "$previous" != "$head" ] || build "$head deployed again, with other settings perhaps"
# The clone holds the last ten commits alone.
git cat-file -e "$previous^{commit}" 2>/dev/null || build "$previous is not in this clone"

# What the build never reads. Anything else builds, a new folder or a new file at the root included.
changed=$(git diff --name-only --no-renames "$previous" "$head" -- ':(top)' \
  ':(top,exclude)backend' ':(top,exclude)infra' ':(top,exclude)docs' ':(top,exclude)tests' \
  ':(top,exclude).github' ':(top,exclude).claude' ':(top,exclude).git-blame-ignore-revs' ':(top,exclude,glob)*.md') || build "the changes since $previous cannot be read"
[ -z "$changed" ] || build "$(wc -l <<<"$changed" | tr -d ' ') files of the site changed since $previous, among them $(head -n 1 <<<"$changed")"
echo "vercel-ignore: nothing of the site changed since $previous: no build"
exit 0
