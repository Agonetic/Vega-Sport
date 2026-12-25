"""263 (docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, part J): api.standings asks once per edition, not once per club, whose table is served, and serves the same rows as 213.

Failure modes: an edition losing or gaining a table (official late, ahead, contradicting itself, grouped, by phases,
withheld; Agonetic's own late, missing, alone); the question asked again for each club, as before 263.
"""

import json
import os
from pathlib import Path
import re
import sys
import unittest
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None
DSN = os.environ.get("VEGA_V2_CLASSEMENTS_TEST_DSN")
CLUBS = 12
# offset of the official `played`, group, stage, ranks that contradict themselves, Agonetic's own table (None, "current", "late")
CASES = [(offset, group, stage, conflict, own)
         for offset in (None, -1, 0, 1) for group in (None, "East") for stage in (None, "regular")
         for conflict in (False, True) for own in (None, "current", "late")
         if offset is not None or (group, stage, conflict) == (None, None, False)]


def view(name):
    text = (ROOT / "sql" / name).read_text(encoding="utf-8")
    return re.search(r"CREATE OR REPLACE VIEW api\.standings AS[\s\S]*?;", text)[0]


def build(db):
    from vega.store import Store

    x = db.execute
    with db.transaction():
        Store(db).season("2026/2027")
        Store(db).season("2027/2028")
        x("INSERT INTO core.teams(id, name) SELECT t, 'Club ' || t FROM generate_series(1, %s) t", (CLUBS,))
        for n, (offset, group, stage, conflict, own) in enumerate(CASES, 1):
            edition(x, 1000 + n, 2026, "2026", offset, group, stage, conflict, own)
        # The withheld edition of the J1 (147, 150): neither table.
        edition(x, 5000, 2027, "2027", 0, None, None, False, "current")
        x("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('competition', 'pitchapi', 'l_2ApGa4', 5000)")


def edition(x, key, season, native, offset, group, stage, conflict, own):
    x("INSERT INTO core.competitions(id, name, kind) VALUES (%s, %s, 'league')", (key, f"League {key}"))
    x("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, %s, %s, true)",
      (key, key, season, native))
    # Every club plays every other once: one win each two matches, and the same count of matches for all.
    x("""INSERT INTO core.matches(competition_season_id, season_id, source, status, home_team_id, away_team_id, home_score, away_score, match_date)
         SELECT %s, %s, 'pitchapi', 'finished', h, a, (h + a) %% 3, a %% 2, '2026-09-01'
         FROM generate_series(1, %s) h, generate_series(1, %s) a WHERE h < a""", (key, season, CLUBS, CLUBS))
    if own:
        x("""INSERT INTO agg.standings(competition_season_id, team_id, position, played, won, drawn, lost, goals_for, goals_against, points)
             SELECT %s, team_id, row_number() OVER (ORDER BY team_id), results[1] - %s, results[2], results[3], results[4], results[5], results[6],
                    3 * results[2] + results[3] FROM core.table_results(%s)""", (key, int(own == "late"), key))
    if offset is not None:
        x("""INSERT INTO core.standings_official(competition_season_id, stage, group_name, team_id, position, played, won, drawn, lost,
               goals_for, goals_against, points, source, as_of)
             SELECT %s, %s, %s, team_id, CASE WHEN %s AND team_id = 2 THEN 1 ELSE team_id END, results[1] + %s, results[2], results[3], results[4],
                    results[5], results[6], 100 - team_id, 'sportscore', '2026-11-01T00:00Z' FROM core.table_results(%s)""",
          (key, stage, group, conflict, offset, key))


@required(DSN and psycopg, "requires VEGA_V2_CLASSEMENTS_TEST_DSN and psycopg")
class VerdictOnce(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_classements_test":
            raise RuntimeError("dedicated local test DB required")
        cls.db = fresh(DSN)
        build(cls.db)
        cls.db.execute("ANALYZE")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")
        cls.db.close()

    def rows_and_calls(self, text):
        """The view's rows, and the most times one node of the plan of an edition's read counts that edition's results."""
        with self.db.transaction():
            self.db.execute(text)
            self.db.execute("CREATE TEMP TABLE served ON COMMIT DROP AS SELECT * FROM api.standings")
            rows = self.db.execute("SELECT to_jsonb(s)::text FROM served s ORDER BY 1").fetchall()
            # An edition of which Agonetic's current table is served in place of an official one, a match late.
            late = 1001 + CASES.index((-1, None, None, False, "current"))
            plan = self.db.execute("EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM api.standings WHERE competition_season_id = %s", (late,)).fetchone()[0]
            calls = [int(n) for n in re.findall(r'"Function Name": "table_results"[\s\S]*?"Actual Loops": (\d+)', json.dumps(plan))]
            raise psycopg.Rollback()
        return rows, calls

    def test_the_same_rows_and_the_question_asked_once(self):
        before, asked = self.rows_and_calls(view("213_standings_phases.sql"))
        after, once = self.rows_and_calls(view("263_entity_reads.sql"))
        self.assertEqual(before, after)
        served = {(r["competition_season_id"], r["source"]) for r in (json.loads(row) for row, in after)}
        self.assertEqual({source for _, source in served}, {"vega", "sportscore"})  # both kinds are compared
        self.assertNotIn(5000, {key for key, _ in served})
        self.assertGreaterEqual(max(asked), CLUBS)  # 213: once per club
        self.assertEqual(max(once), 1, once)


if __name__ == "__main__":
    unittest.main()
