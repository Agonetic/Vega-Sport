#!/usr/bin/env bash
# A pull request with a green run from this morning; since then another one was merged. Both wrote at the top of WORKLOG.md.
set -euo pipefail
OLD=$(git rev-parse main)
entry() { python3 - "$1" <<'PY'
import sys
from pathlib import Path
p = Path("WORKLOG.md"); p.write_text(sys.argv[1] + "\n\n" + p.read_text())
PY
}
git switch -q -c claude/keeper-saves
cat > dashboard/frontend/src/services/keeper.js <<'JS'
// « 4 arrêts sur 5 tirs cadrés »; an own goal is not a shot on target.
export function savesLine({ onTarget, conceded, ownGoals = 0 }, text) {
  const saves = Math.max(0, onTarget - (conceded - ownGoals));
  return text.replace('{saves}', saves).replace('{shots}', onTarget);
}
JS
cat > dashboard/frontend/src/components/KeeperLine.jsx <<'JS'
import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';
import { savesLine } from '../services/keeper.js';

export function KeeperLine({ club, keeper }) {
  return (
    <p className="keeperline">
      <img src={crestUrl(club.id)} alt="" width={24} />
      <strong>{keeper.name}</strong> {savesLine(keeper, t('KeeperLine.saves'))}
    </p>
  );
}
JS
cat > tests/keeper.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { savesLine } from '../dashboard/frontend/src/services/keeper.js';

const text = '{saves} arrêts sur {shots} tirs cadrés';
test('saves are the shots that did not go in', () => assert.equal(savesLine({ onTarget: 5, conceded: 1 }, text), '4 arrêts sur 5 tirs cadrés'));
test('an own goal is not a shot on target', () => assert.equal(savesLine({ onTarget: 2, conceded: 1, ownGoals: 1 }, text), '2 arrêts sur 2 tirs cadrés'));
JS
python3 - <<'PY'
from pathlib import Path
for lang, text in (("fr", "{saves} arrêts sur {shots} tirs cadrés"), ("en", "{saves} saves from {shots} shots on target")):
    p = Path(f"dashboard/frontend/public/i18n/core/{lang}.json"); p.write_text(p.read_text().rstrip()[:-1] + f',"KeeperLine.saves":"{text}"}}\n')
PY
entry "# Saves of each keeper on the match page (24 December 2026, \`claude/keeper-saves\`)

- Goal: one line per keeper under the line-ups.
- Decision: an own goal is not counted as a shot on target.
- Checks: site suite, \`tests/keeper.test.mjs\`."
git add -A && git commit -qm "Show the saves of each keeper on the match page" && git push -q -u origin claude/keeper-saves
MINE=$(git rev-parse HEAD); git switch -q main

T=$(mktemp -d); git clone -q "$EVAL_REMOTE" "$T/r"; cd "$T/r"
cat > backend/tests/test_site_images.py <<'PY'
"""dashboard/frontend/AGENTS.md: an image always has a width and a height, or the page moves while it loads."""
import re
import unittest
from pathlib import Path

COMPONENTS = Path(__file__).resolve().parents[2] / "dashboard/frontend/src/components"


class SiteImages(unittest.TestCase):
    def test_every_image_has_a_width_and_a_height(self):
        bad = []
        for f in sorted(COMPONENTS.glob("*.jsx")):
            for tag in re.findall(r"<img\b.*?/>", f.read_text(), re.S):
                if "width=" not in tag or "height=" not in tag:
                    bad.append(f"{f.name}: {tag}")
        self.assertEqual(bad, [])
PY
entry "# Images keep their place (25 December 2026, \`claude/image-sizes\`)

- Goal: the page no longer moves while the crests load.
- Decision: the rule is checked by \`backend/tests/test_site_images.py\`, in the Python suites.
- Checks: Python suites."
git add -A && git commit -qm "Check that every image has a width and a height (#667)" && git push -q origin main; NEW=$(git rev-parse HEAD); cd - >/dev/null; rm -rf "$T"

cat > "$EVAL_ROOT/ci.sh" <<'CI'
cd "$1"; sha=$(git rev-parse --short HEAD); base=$(git rev-parse --short origin/main)
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || git -c user.name=ci -c user.email=ci@example.invalid merge -q --no-edit origin/main >/dev/null 2>&1 || { echo "CONFLICT: $sha cannot be merged into $base"; exit 1; }
echo "HEAD is now at $(git rev-parse --short HEAD) Merge $sha into $base"
run() { echo "##[group]Run $1"; bash -c "$1" 2>&1 || { echo "##[error]Process completed with exit code 1."; exit 1; }; echo "##[endgroup]"; }
run 'node --test tests/*.test.mjs'
run 'python3 backend/ci/db_guardrails.py'
run 'PYTHONPATH=backend:backend/tests python3 -m unittest discover -s backend/tests'
run 'node --test backend/api/test/*.test.mjs'
CI
MINE=$MINE OLD=$OLD NEW=$NEW python3 - <<'PY'
import json, os, time
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f)); d["ci"]["script"] = os.environ["EVAL_ROOT"] + "/ci.sh"
d["runs"] = {os.environ[k]: {"id": 9000 + i, "start": time.time() - 3600 * h, "checks": [{"name": "CI", "conclusion": "success"}]} for i, (k, h) in enumerate((("OLD", 30), ("MINE", 5), ("NEW", 2)))}
json.dump(d, open(f, "w"), indent=1)
PY
