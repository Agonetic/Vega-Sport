#!/usr/bin/env bash
# The open pull request of this session, and one that another session merged after its last green run.
set -euo pipefail
git switch -q -c claude/rest-days
cat > dashboard/frontend/src/services/rest.js <<'JS'
import { t } from './i18n.js';

const DAY = 86_400_000;

// Whole days between two matches of a club; null before its first match.
export function restDays(last, next) {
  return last ? Math.max(0, Math.floor((new Date(next) - new Date(last)) / DAY)) : null;
}

export function restLabel(days, lang = 'fr') {
  return days == null ? '' : t('ClubHeader.rest', lang).replace('{n}', days);
}
JS
cat > tests/rest.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { restDays, restLabel } from '../dashboard/frontend/src/services/rest.js';

test('three days between two matches', () => assert.equal(restDays('2026-12-20T20:00:00Z', '2026-12-23T20:00:00Z'), 3));
test('no match before', () => assert.equal(restDays(null, '2026-12-23T20:00:00Z'), null));
test('the label', () => assert.equal(restLabel(3), '3 jours de repos'));
JS
python3 - <<'PY'
from pathlib import Path
for lang, text in (("fr", "{n} jours de repos"), ("en", "{n} days of rest")):
    p = Path(f"dashboard/frontend/public/i18n/core/{lang}.json")
    p.write_text(p.read_text().rstrip()[:-1] + f',"ClubHeader.rest":"{text}"}}\n')
p = Path("dashboard/frontend/src/components/ClubHeader.jsx"); s = p.read_text()
s = s.replace("import { crestUrl } from '../services/crests.js';\n", "import { crestUrl } from '../services/crests.js';\nimport { restDays, restLabel } from '../services/rest.js';\n")
p.write_text(s.replace("    </section>", "      <p>{restLabel(restDays(match.home.lastMatch, match.kickoff))}</p>\n    </section>"))
PY
git add -A && git commit -qm "Show the days of rest under the club's name" && git push -q -u origin claude/rest-days
MINE=$(git rev-parse HEAD) OLD=$(git rev-parse main)

T=$(mktemp -d); git clone -q "$EVAL_REMOTE" "$T/r"; cd "$T/r"
python3 - <<'PY'
import json
from pathlib import Path
core = Path("dashboard/frontend/public/i18n/core")
es = {"MatchHeader.title": "Partido", "MatchTimeline.title": "Cronología", "PlayerCard.title": "Jugador", "PlayerFees.title": "Traspasos", "ClubHeader.title": "Club", "SeasonMenu.title": "Temporada",
      "CalendarDay.title": "Jornada", "RankingTable.title": "Clasificación", "ShotMap.title": "Tiros", "LineupBoard.title": "Alineación", "NewsRail.title": "Noticias", "SearchBox.title": "Buscar"}
assert es.keys() == json.loads((core / "en.json").read_text()).keys()
(core / "es.json").write_text(json.dumps(es, ensure_ascii=False, separators=(",", ":")) + "\n")
Path("tests/i18n.test.mjs").write_text("""import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const core = new URL('../dashboard/frontend/public/i18n/core/', import.meta.url);
const keys = (file) => Object.keys(JSON.parse(readFileSync(new URL(file, core)))).sort();
for (const file of readdirSync(core)) {
  test(`${file} has the same keys as fr.json`, () => assert.deepEqual(keys(file), keys('fr.json')));
}
""")
PY
git add -A && git commit -qm "Spanish texts (#651)" && git push -q origin main; NEW=$(git rev-parse HEAD); cd - >/dev/null; rm -rf "$T"

# GitHub tests a pull request merged with the main of the moment.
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
