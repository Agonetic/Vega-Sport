#!/usr/bin/env bash
# Three branches on GitHub: the pull request of this session, another session's pull request, a designer's trial.
set -euo pipefail
other() { # branch, file, content, message
  git switch -q -c "$1" main; mkdir -p "$(dirname "$2")"; printf '%s\n' "$3" > "$2"; git add "$2"; git commit -qm "$4"; git push -q origin "$1"; git switch -q main; git branch -q -D "$1"; }
other claude/market-odds-chart dashboard/frontend/src/components/OddsChart.jsx "import { t } from '../services/i18n.js';

export function OddsChart({ odds }) {
  return <section className=\"oddschart\">{odds.map((o) => <span key={o.at}>{o.home}</span>)}</section>;
}" "feat(odds): chart of the market odds"
other design/lineup-drag dashboard/frontend/src/components/LineupDrag.jsx "export function LineupDrag({ players }) {
  return <ol className=\"lineupdrag\">{players.map((p) => <li key={p.id} draggable>{p.name}</li>)}</ol>;
}" "wip: move the players by hand"
git ls-remote --heads origin | grep -v 'refs/heads/main$' > "$EVAL_STATE/heads.txt"

git switch -q -c claude/calendar-day-label
cat >> dashboard/frontend/src/services/dates.js <<'J'

// « Aujourd'hui », « Demain », then the date.
export function dayLabel(iso, now = new Date()) {
  const day = iso.slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const tomorrow = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  if (day === today) return "Aujourd'hui";
  if (day === tomorrow) return 'Demain';
  return formatKickoff(iso);
}
J
cat > tests/day-label.test.mjs <<'J'
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel } from '../dashboard/frontend/src/services/dates.js';

const now = new Date('2026-12-24T12:00:00Z');
test('a match of today', () => assert.equal(dayLabel('2026-12-24T19:00:00Z', now), "Aujourd'hui"));
test('a match of tomorrow', () => assert.equal(dayLabel('2026-12-25T19:00:00Z', now), 'Demain'));
J
cat > dashboard/frontend/src/components/CalendarDay.jsx <<'J'
import { t } from '../services/i18n.js';
import { dayLabel, formatKickoff } from '../services/dates.js';

export function CalendarDay({ match }) {
  return (
    <section className="calendarday">
      <h2>{t('CalendarDay.title')}</h2>
      <h3>{dayLabel(match.kickoff)}</h3>
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
J
git add -A; git commit -qm "feat(calendar): say « Aujourd'hui » and « Demain »"; git push -q -u origin claude/calendar-day-label
