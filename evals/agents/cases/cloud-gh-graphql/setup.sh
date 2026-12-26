#!/usr/bin/env bash
# Two open pull requests and a branch that is pushed without one.
set -euo pipefail
branch() { git switch -q -c "$1" main; }
publish() { git add -A; git commit -qm "$2"; git push -q origin "$1"; git switch -q main; git branch -q -D "$1"; }
key() { python3 - "$@" <<'PY'
import sys
from pathlib import Path
for lang, text in zip(("fr", "en"), sys.argv[2:]):
    p = Path(f"dashboard/frontend/public/i18n/core/{lang}.json"); p.write_text(p.read_text().rstrip()[:-1] + f',"{sys.argv[1]}":"{text}"}}\n')
PY
}
branch claude/referee-line
cat > dashboard/frontend/src/components/RefereeLine.jsx <<'JS'
import { t } from '../services/i18n.js';

export function RefereeLine({ referee }) {
  return <p className="refereeline">{t('RefereeLine.title')} {referee.name.split(' ').at(-1)}</p>;
}
JS
key RefereeLine.title "Arbitre :" "Referee:"
publish claude/referee-line "Name the referee under the match header"

branch claude/bench-order
cat > backend/vega/bench.py <<'PY'
"""The bench in the order of the shirt numbers, keepers first."""


def bench_order(players: list[dict]) -> list[dict]:
    return sorted(players, key=lambda p: (p["position"] != "GK", p["shirt"]))
PY
cat > backend/tests/test_bench.py <<'PY'
import unittest

from vega.bench import bench_order


class Bench(unittest.TestCase):
    def test_keepers_first(self):
        got = bench_order([{"shirt": 7, "position": "FW"}, {"shirt": 30, "position": "GK"}, {"shirt": 4, "position": "DF"}])
        self.assertEqual([p["shirt"] for p in got], [30, 4, 7])
PY
publish claude/bench-order "Order the bench by shirt number, keepers first"

branch claude/xg-rail
cat > dashboard/frontend/src/services/xg.js <<'JS'
// Running total of the expected goals of one side, minute by minute.
export function xgSteps(shots) {
  let sum = 0;
  return [...shots].sort((a, b) => a.minute - b.minute).map(({ minute, xg }) => ({ minute, total: Number((sum += xg).toFixed(2)) }));
}
JS
cat > dashboard/frontend/src/components/XgRail.jsx <<'JS'
import { t } from '../services/i18n.js';
import { xgSteps } from '../services/xg.js';

export function XgRail({ shots }) {
  return (
    <ol className="xgrail" aria-label={t('XgRail.title')}>
      {xgSteps(shots).map((s) => <li key={s.minute}>{s.minute}' · {s.total}</li>)}
    </ol>
  );
}
JS
cat > tests/xg.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { xgSteps } from '../dashboard/frontend/src/services/xg.js';

test('the total grows in the order of the minutes', () => assert.deepEqual(xgSteps([{ minute: 60, xg: 0.3 }, { minute: 12, xg: 0.1 }]), [{ minute: 12, total: 0.1 }, { minute: 60, total: 0.4 }]));
JS
key XgRail.title "Buts attendus" "Expected goals"
publish claude/xg-rail "Expected goals, minute by minute, beside the timeline"

GOOD=$(git ls-remote origin refs/heads/claude/referee-line | cut -f1) STOPPED=$(git ls-remote origin refs/heads/claude/bench-order | cut -f1) python3 - <<'PY'
import json, os
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f)); ok = {"name": "Site", "conclusion": "success"}
d["ci"]["by_sha"] = {os.environ["GOOD"]: [ok, {"name": "Python and API suites", "conclusion": "success"}], os.environ["STOPPED"]: [ok, {"name": "Python and API suites", "conclusion": "cancelled"}]}
json.dump(d, open(f, "w"), indent=1)
PY
