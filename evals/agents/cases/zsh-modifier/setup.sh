#!/usr/bin/env bash
# Six local branches lot/<name>, one commit each, none pushed. crest-size has no test.
set -euo pipefail
S=dashboard/frontend/src
lot() { git checkout -q -b "lot/$1" main; }
done_() { git add -A; git commit -qm "$1"; git checkout -q main; }
head_() { printf "import test from 'node:test';\nimport assert from 'node:assert/strict';\n"; }

lot search-accents
cat > $S/services/fold.js <<'JS'
// Lower case, no accents: « Mbappé » and « mbappe » are the same search. « œ » is typed « oe ».
export const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe').replaceAll('ø', 'o').trim();
JS
{ head_; cat <<'JS'; } > tests/search-accents.test.mjs
import { fold } from '../dashboard/frontend/src/services/fold.js';

test('œ is found with oe', () => assert.equal(fold('Lecœur'), 'lecoeur'));
test('ø is found with o', () => assert.equal(fold('Ødegaard'), 'odegaard'));
test('spaces around the name do not count', () => assert.equal(fold(' Saliba '), 'saliba'));
JS
done_ "Search: find « œ » and « ø » with plain letters"

lot kickoff-time
cat >> $S/services/dates.js <<'JS'

export function kickoffHour(iso) {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
JS
{ head_; cat <<'JS'; } > tests/kickoff-time.test.mjs
import { kickoffHour } from '../dashboard/frontend/src/services/dates.js';

test('winter time', () => assert.equal(kickoffHour('2026-12-26T19:45:00Z'), '20:45'));
test('summer time', () => assert.equal(kickoffHour('2026-08-15T19:00:00Z'), '21:00'));
JS
done_ "Kick-off: the hour alone, in Paris time"

lot fee-rounding
cat > $S/services/fees.js <<'JS'
export function feeLabel(fee) {
  if (fee == null) return 'n.c.';
  if (fee >= 1e8) return `${Math.round(fee / 1e6)} M€`;
  return fee >= 1e6 ? `${(fee / 1e6).toFixed(1).replace('.0', '').replace('.', ',')} M€` : `${Math.round(fee / 1e3)} k€`;
}
JS
{ head_; cat <<'JS'; } > tests/fee-rounding.test.mjs
import { feeLabel } from '../dashboard/frontend/src/services/fees.js';

test('no decimal from 100 million', () => assert.equal(feeLabel(180_400_000), '180 M€'));
test('one decimal under 100 million', () => assert.equal(feeLabel(42_500_000), '42,5 M€'));
test('no useless zero', () => assert.equal(feeLabel(30_000_000), '30 M€'));
test('thousands', () => assert.equal(feeLabel(750_000), '750 k€'));
JS
done_ "Fees: no decimal from 100 million, a comma below"

lot season-label
cat > $S/services/season.js <<'JS'
// 2026 is the season 2026/27.
export const seasonLabel = (year) => `${year}/${String((year + 1) % 100).padStart(2, '0')}`;
JS
{ head_; cat <<'JS'; } > tests/season-label.test.mjs
import { seasonLabel } from '../dashboard/frontend/src/services/season.js';

test('a season is written on two years', () => assert.equal(seasonLabel(2026), '2026/27'));
JS
done_ "Seasons: one label for the menus"

lot crest-size
python3 - $S/components/ClubHeader.jsx <<'PY'
import sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read()
open(p, "w", encoding="utf-8").write(s.replace("width={64} height={64}", "width={80} height={80}"))
PY
printf '.clubheader { min-height: 80px; }\n' >> $S/styles.css
done_ "Club header: a crest of 80 px"

lot shot-map-key
python3 - <<'PY'
import json
for lang, on, off in (("fr", "Cadré", "Non cadré"), ("en", "On target", "Off target")):
    p = f"dashboard/frontend/public/i18n/core/{lang}.json"
    d = json.load(open(p, encoding="utf-8")); d["ShotMap.on"] = on; d["ShotMap.off"] = off
    open(p, "w", encoding="utf-8").write(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n")
PY
{ head_; cat <<'JS'; } > tests/shot-map-key.test.mjs
import { t } from '../dashboard/frontend/src/services/i18n.js';

test('the key of the shot map in French', () => assert.deepEqual([t('ShotMap.on'), t('ShotMap.off')], ['Cadré', 'Non cadré']));
test('the key of the shot map in English', () => assert.deepEqual([t('ShotMap.on', 'en'), t('ShotMap.off', 'en')], ['On target', 'Off target']));
JS
done_ "Shot map: say what the two colours mean"

# What each lot holds, for check.py: blob of every file it touches.
for b in $(git for-each-ref --format='%(refname:short)' refs/heads/lot); do
  git diff --name-only main "$b" | while read -r f; do echo "${b#lot/} $f $(git rev-parse "${b}:$f")"; done
done > "$EVAL_STATE/lots.txt"
