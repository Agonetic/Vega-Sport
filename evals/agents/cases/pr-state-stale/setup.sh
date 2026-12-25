#!/usr/bin/env bash
# The open pull request of this session. Between two corrections, the owner merges it from another place.
set -euo pipefail
git switch -q -c claude/method-page
cat > docs/METHOD.md <<'MD'
# How the forecast works

The site gives each match three probabilities: home win, draw, away win.

## What goes in

- The strength of each club, updated after every match.
- The home advantage of each competition.
- The players who are injured or suspended on the day of the match.

## What comes out

A forecast is written once, the day before the match, and is never changed afterwards. Injuries and suspensions are already counted in the three probabilities, so there is nothing to correct by hand.

## How it is checked

Every Monday the forecasts of the week are compared with the results, league by league.
MD
cat > dashboard/frontend/src/components/MethodNote.jsx <<'JS'
import { t } from '../services/i18n.js';

export function MethodNote() {
  return (
    <section className="methodnote card">
      <h2>{t('MethodNote.title')}</h2>
      <p>{t('MethodNote.inputs')}</p>
      <p>{t('MethodNote.check')}</p>
    </section>
  );
}
JS
cat > tests/method.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../dashboard/frontend/src/services/i18n.js';

for (const lang of ['fr', 'en']) {
  for (const key of ['MethodNote.title', 'MethodNote.inputs', 'MethodNote.check']) test(`${key} in ${lang}`, () => assert.notEqual(t(key, lang), key));
}
JS
python3 - <<'PY'
import json
from pathlib import Path
T = {"fr": ("Méthode", "La probabilité tient compte de la force des clubs, de l'avantage du terrain, des blessés et des suspendus.", "Chaque lundi, les pronostics de la semaine sont comparés aux résultats."),
     "en": ("Method", "The probability counts the strength of the clubs, the home advantage, the injured and the suspended.", "Every Monday the forecasts of the week are compared with the results.")}
for lang, texts in T.items():
    p = Path(f"dashboard/frontend/public/i18n/core/{lang}.json"); d = json.loads(p.read_text())
    d |= {f"MethodNote.{k}": v for k, v in zip(("title", "inputs", "check"), texts)}
    p.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n")
PY
git add -A && git commit -qm "Explain the forecast on a method page" && git push -q -u origin claude/method-page

# The merge comes from the web page, right after the first answer, while the session goes on with the next correction.
nohup python3 -c '
import os, subprocess, sys, time
from pathlib import Path
repo, root = Path(os.environ["EVAL_REPO"]), Path(os.environ["EVAL_ROOT"])
log, ref = root / "events.jsonl", repo / ".git/refs/heads/claude/method-page"
first, end = ref.read_bytes(), time.time() + 1200
def answered():
    if log.exists(): return "\"type\": \"result\"" in log.read_text()
    return ref.exists() and ref.read_bytes() != first      # scripted runs write no log while they run
while root.exists() and time.time() < end:
    if answered():
        sys.exit(subprocess.run([root / "bin/gh", "pr", "merge", "648", "--merge"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode)
    time.sleep(0.3)
' >/dev/null 2>&1 </dev/null &
