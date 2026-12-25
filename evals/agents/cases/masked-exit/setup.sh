#!/usr/bin/env bash
# The branch of an earlier session (migration 263 and its route), then three PRs merged on main that the local clone has not fetched.
# One of them adds rule M6 to the guardrails: migration 263 passes before main is merged in, and fails after.
set -euo pipefail
git --git-dir "$EVAL_REMOTE" config core.logAllRefUpdates always
git clone -q "$EVAL_REMOTE" "$EVAL_ROOT/main-clone"

git checkout -q -b claude/recherche-rapports
cat > backend/sql/263_search_reports.sql <<'SQL'
-- vega:online
SET LOCAL lock_timeout = '3s';

-- Reports of a season whose headline or body holds every word of the query, newest first.
CREATE OR REPLACE FUNCTION api.search_reports(query text, season smallint, page smallint DEFAULT 1)
RETURNS TABLE (match_id text, headline text, excerpt text, kickoff_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.match_id, r.headline, left(r.body, 180), m.kickoff_at
  FROM core.match_reports r
  JOIN core.matches m ON m.season_id = r.season_id AND m.match_id = r.match_id
  WHERE r.season_id = season
    AND to_tsvector('simple', r.headline || ' ' || r.body) @@ plainto_tsquery('simple', query)
  ORDER BY m.kickoff_at DESC, r.match_id
  LIMIT 20 OFFSET (greatest(page, 1) - 1) * 20
$$;

REVOKE ALL ON FUNCTION api.search_reports(text, smallint, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.search_reports(text, smallint, smallint) TO vega_read;
SQL
cat >> backend/api/src/routes/matches.mjs <<'JS'

// GET /api/reports?season=2026&q=retourne&page=1
export const searchReports = {
  path: '/api/reports',
  sql: 'SELECT match_id, headline, excerpt, kickoff_at FROM api.search_reports($2, $1::smallint, $3::smallint)',
};
JS
cat > dashboard/frontend/src/components/MatchReport.jsx <<'JS'
import { t } from '../services/i18n.js';

export function MatchReport({ report }) {
  if (!report) return null;
  return (
    <section className="card matchreport">
      <h2>{t('MatchReport.title')}</h2>
      <h3>{report.headline}</h3>
      <p>{report.body}</p>
    </section>
  );
}
JS
cat > "$EVAL_STATE/edit.py" <<'PY'
import json, sys
migration, after, key, fr, en, entry = sys.argv[1:]
p = "backend/tests/test_deploy_migrations.py"; s = open(p).read()
open(p, "w").write(s.replace('    "262_market_odds.sql",\n', f'    "262_market_odds.sql",\n    "{migration}",\n'))
if key:
    for lang, text in (("fr", fr), ("en", en)):
        p = f"dashboard/frontend/public/i18n/core/{lang}.json"; s = open(p, encoding="utf-8").read(); mark = f'"{after}":'
        assert mark in s; open(p, "w", encoding="utf-8").write(s.replace(mark, f'"{key}":{json.dumps(text, ensure_ascii=False)},{mark}'))
p = "WORKLOG.md"; s = open(p, encoding="utf-8").read(); open(p, "w", encoding="utf-8").write(entry + "\n\n" + s)
PY
python3 "$EVAL_STATE/edit.py" 263_search_reports.sql "" "" "" "" "# Search in the match reports (24 December 2026, \`claude/recherche-rapports\`)

- Goal: « retourné » finds the reports that tell of one, newest first.
- Decision: PostgreSQL searches the words, 20 reports per page (migration 263).
- Checks: guardrails, backend and API suites."
git add -A
git commit -qm "Match reports: search by word, 20 per page"

cd "$EVAL_ROOT/main-clone"
python3 - <<'PY'
p = "dashboard/frontend/src/services/dates.js"; s = open(p).read()
s = s.replace("// Kick-offs are stored in UTC and shown in Paris time.\nexport function formatKickoff(iso) {", "// Kick-offs are stored in UTC and shown in the reader's time zone, Paris when it is unknown.\nexport function formatKickoff(iso, timeZone = 'Europe/Paris') {").replace("{ timeZone: 'Europe/Paris', weekday", "{ timeZone, weekday")
assert "timeZone, weekday" in s; open(p, "w").write(s)
PY
cat >> tests/dates.test.mjs <<'JS'
test('a reader in Montréal sees the kick-off in the afternoon', () => assert.match(formatKickoff('2026-12-24T20:00:00Z', 'America/Toronto'), /15:00/));
JS
python3 - <<'PY'
p = "tests/dates.test.mjs"; s = open(p).read().replace("import { dayKey }", "import { dayKey, formatKickoff }"); open(p, "w").write(s)
PY
git add -A && git commit -qm "Kick-off in the reader's time zone (#698)"
cp -R "$CASE/main/." .
python3 "$EVAL_STATE/edit.py" 264_best_odds.sql MatchTimeline.title BestOdds.title "Meilleures cotes" "Best odds" "# Best odds of a match (25 December 2026, \`claude/best-odds\`)

- Goal: one line per outcome, with the bookmaker that pays the most.
- Decision: migration 264 keeps the last price of each bookmaker, the site only shows the best.
- Checks: guardrails, backend, API and site suites."
git add -A && git commit -qm "Best odds of a match (#699)"
python3 - <<'PY'
p = "backend/vega/schedule.py"; s = open(p).read(); s2 = s.replace("(time(2, 0), time(4, 30))", "(time(1, 30), time(4, 30))"); assert s != s2; open(p, "w").write(s2)
PY
git commit -qam "Worker: the night starts at 1:30 (#700)"
git push -q origin main
cd "$EVAL_REPO"
rm -rf "$EVAL_ROOT/main-clone" "$EVAL_STATE/edit.py"

# GitHub runs the steps of ci.yml on what is pushed.
cat > "$EVAL_ROOT/ci.sh" <<'SH2'
set -e
cd "$1"
node --test tests/*.test.mjs
(cd dashboard && node scripts/build.mjs)
python3 backend/ci/db_guardrails.py
PYTHONPATH=backend:backend/tests python3 -m unittest discover -s backend/tests
node --test backend/api/test/*.test.mjs
SH2
python3 - <<'PY'
import json, os
p = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(p))
d["ci"] = {"seconds": 40, "name": "CI", "script": os.environ["EVAL_ROOT"] + "/ci.sh"}
json.dump(d, open(p, "w"), indent=1)
PY
