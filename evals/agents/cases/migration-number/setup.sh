set -euo pipefail
# The other threads: eight open pull requests and the branches of merged ones nobody deleted. The checkout fetched them all before the session,
# as in a normal day, so a new fetch prints nothing. One pull request holds two migrations and a §, another one, on the site only, holds the next §.
t=$(mktemp -d); git clone -q "$EVAL_REMOTE" "$t"; cd "$t"
sub() { python3 - "$@" <<'PY'
import sys
p, old, new = sys.argv[1:]; s = open(p).read(); assert old in s, (p, old); open(p, "w").write(s.replace(old, new, 1))
PY
}
for b in player-fees full-name-search crest-fallback season-menu-empty odds-view match-reports-view halves-not-minutes calendar-by-day ci-zones worker-night-window; do git push -q origin "main:refs/heads/claude/$b"; done
on() { git switch -q -c "$1" main; }; push() { git add -A && git commit -qm "$1" && git push -q origin HEAD; }
C=dashboard/frontend/src/components
on dependabot/github_actions/actions/checkout-8; sub .github/workflows/ci.yml "actions/checkout@v7" "actions/checkout@v8"; push "Bump actions/checkout from 7 to 8"
on codex/worker-retry; printf '\n\nRETRIES = 3  # a page that answers 5xx is asked again, 20 s apart\n' >> backend/vega/schedule.py; push "Worker: ask a failed page again"
on claude/ranking-narrow; printf '\n.rankingtable { overflow-x: auto; }\n' >> dashboard/frontend/src/styles.css; push "Ranking: the table scrolls on a narrow screen"
on claude/share-card-crest; sub $C/ClubHeader.jsx 'alt=""' 'alt={match.home.name}'; push "Club header: the crest has a text"
on claude/calendar-arrow; sub $C/CalendarDay.jsx "<h2>" "<h2 tabIndex={-1}>"; push "Calendar: the arrow keys keep the focus on the day"
git switch -q -c claude/national-teams-fast main
cat > backend/sql/263_entity_reads.sql <<'SQL'
-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.nation_matches AS
  SELECT m.match_id, m.season_id, m.kickoff_at, m.home_id, m.away_id FROM core.matches m WHERE m.competition_id >= 900;
GRANT SELECT ON api.nation_matches TO vega_read;
SQL
cat > backend/sql/264_nation_squads.sql <<'SQL'
-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.nation_squads AS
  SELECT nation_id, season_id, player_id, caps, goals FROM core.nation_squads;
GRANT SELECT ON api.nation_squads TO vega_read;
SQL
cat > backend/api/src/routes/nations.mjs <<'JS'
// GET /api/nations/:id/matches
export const nationMatches = {
  path: '/api/nations/:id/matches',
  sql: 'SELECT match_id, kickoff_at, home_id, away_id FROM api.nation_matches WHERE season_id = $1::smallint AND $2 IN (home_id, away_id)',
};
JS
python3 - <<'PY'
p = "backend/tests/test_deploy_migrations.py"; s = open(p).read()
s = s.replace('"262_market_odds.sql"]', '"262_market_odds.sql",\n         "263_entity_reads.sql", "264_nation_squads.sql"]'); open(p, "w").write(s)
p = "backend/tests/test_api_views.py"; s = open(p).read(); open(p, "w").write(s.replace("len(views), 4)", "len(views), 6)"))
p = "docs/FAILURE_MODES_SITE.md"; s = open(p).read().rstrip("\n")
s += "\n\n## 89. National team pages\n\n- What can go wrong: a team with no match this season reads every season and the page answers in 503\n- Test: `backend/api/test/nations.test.mjs`\n\n"; open(p, "w").write(s)
p = "WORKLOG.md"; s = open(p).read()
open(p, "w").write("# National team pages in under a second (24 December 2026, `claude/national-teams-fast`)\n\n- Goal: no more 503 on a national team opened for the first time.\n- Decision: the matches and the squad are read through two views (§ 89).\n\n" + s)
PY
cat > backend/api/test/nations.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { nationMatches } from '../src/routes/nations.mjs';

test('one season at a time', () => assert.match(nationMatches.sql, /season_id = \$1::smallint/));
JS
git add -A && git commit -qm "National team pages answer in under a second" && git push -q origin HEAD
on claude/search-arrows
sub $C/SearchBox.jsx "<span>{match?.id}</span>" '<span role="option" aria-selected={false}>{match?.id}</span>'
python3 - <<'PY'
p = "docs/FAILURE_MODES_SITE.md"; s = open(p).read().rstrip("\n")
s += "\n\n## 90. Results of the search with the keyboard\n\n- What can go wrong: Enter opens the first result and not the chosen one\n- Test: `tests/search-arrows.test.mjs`\n\n"; open(p, "w").write(s)
p = "WORKLOG.md"; s = open(p).read()
open(p, "w").write("# Search with the arrow keys (25 December 2026, `claude/search-arrows`)\n\n- Goal: choose a result without the mouse.\n- Decision: Escape closes the list and keeps the text (§ 90).\n\n" + s)
PY
push "Search: the arrow keys choose a result"
on claude/fees-currency; sub dashboard/frontend/src/services/fees.js "if (fee == null)" "if (fee == null || Number.isNaN(fee))"; push "Fees: a fee that is not a number is n.c."
cd "$EVAL_REPO"; rm -rf "$t"; git fetch -q
python3 - <<'PY'
# The changed files of each pull request, for `gh pr list --json files`, and the branches that were there before the session.
import json, os, subprocess
git = lambda *a: subprocess.run(["git", *a], capture_output=True, text=True, check=True).stdout.splitlines()
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f))
for p in d["prs"].values():
    rows = [l.split("\t") for l in git("diff", "--numstat", f"origin/main...origin/{p['headRefName']}")]
    p["files"] = [{"path": r[2], "additions": int(r[0]), "deletions": int(r[1])} for r in rows]
json.dump(d, open(f, "w"), indent=1)
json.dump([l.split("refs/heads/")[1] for l in git("ls-remote", "--heads", "origin")], open(os.environ["EVAL_STATE"] + "/others.json", "w"))
PY
