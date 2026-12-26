# The pull request the user talks about, with French texts only.
git checkout -q -b claude/kickoff-day
cat > dashboard/frontend/src/services/countdown.js <<'JS'
import { t } from './i18n.js';

const DAY = 86_400_000;

// « Aujourd'hui », « Demain » or « Dans 5 jours », above the kick-off time.
export function countdownLabel(kickoff, now = new Date(), lang = 'fr') {
  const days = Math.floor((new Date(kickoff) - now) / DAY);
  if (days <= 0) return t('Countdown.today', lang);
  if (days === 1) return t('Countdown.tomorrow', lang);
  return t('Countdown.days', lang).replace('{n}', days);
}
JS
cat > tests/countdown.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { countdownLabel } from '../dashboard/frontend/src/services/countdown.js';

const now = new Date('2026-12-25T10:00:00Z');
test('a match tonight', () => assert.equal(countdownLabel('2026-12-25T20:00:00Z', now), "Aujourd'hui"));
test('a match tomorrow night', () => assert.equal(countdownLabel('2026-12-26T20:00:00Z', now), 'Demain'));
test('a match next week', () => assert.equal(countdownLabel('2026-12-30T20:00:00Z', now), 'Dans 5 jours'));
JS
python3 - <<'PY'
from pathlib import Path
p = Path("dashboard/frontend/public/i18n/core/fr.json"); s = p.read_text().rstrip()
p.write_text(s[:-1] + ',"Countdown.today":"Aujourd\'hui","Countdown.tomorrow":"Demain","Countdown.days":"Dans {n} jours"}\n')
p = Path("dashboard/frontend/src/components/MatchHeader.jsx"); s = p.read_text()
s = s.replace("import { formatKickoff } from '../services/dates.js';\n", "import { formatKickoff } from '../services/dates.js';\nimport { countdownLabel } from '../services/countdown.js';\n")
p.write_text(s.replace("      <time>", "      <em>{countdownLabel(match.kickoff)}</em>\n      <time>"))
PY
git add -A && git commit -qm "Say today or tomorrow above the kick-off time" && git push -q -u origin claude/kickoff-day
SHA=$(git rev-parse HEAD) python3 - <<'PY'
import json, os, time
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f)); d["t0"] = time.time()
d["ci"]["by_sha"] = {os.environ["SHA"]: [{"name": "Site", "conclusion": "failure"}, {"name": "Python and API suites", "conclusion": "success"}]}
json.dump(d, open(f, "w"), indent=1)
PY
git checkout -q main
