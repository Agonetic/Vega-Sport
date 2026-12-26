"""A season's sums do not depend on the order in which PostgreSQL reads the rows.

Summed as `real` (24 bits), the last digit of a season's xG moved with the plan or with the rows' place on the disk: a pass
with nothing new to count wrote hundreds of players again. Summed in double precision, the sums of a season are exact before
they are rounded to the stored `real`.

DB tests need VEGA_V2_AGG_TEST_DSN (a disposable local base).
"""

import os
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
CS, SEASON, MATCHES, CLUBS, SQUAD = 10, 2026, 60, 4, 12
STORED = ("player_season_stats", "team_season_stats")
READ = ("player_match_stats", "player_match_advanced", "team_match_stats", "team_match_advanced")


@unittest.skipUnless(required(psycopg is not None and DSN, "psycopg, VEGA_V2_AGG_TEST_DSN"), "PG18 required")
class StableSumsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        x = cls.db.execute
        x("INSERT INTO core.seasons(id,label) VALUES(%s,'2026/2027') ON CONFLICT DO NOTHING", (SEASON,))
        x("SELECT core.ensure_season_partitions(%s)", (SEASON,))
        x("INSERT INTO core.competitions(id,name) VALUES(1,'L')")
        x("INSERT INTO core.teams(id,name) SELECT g,'T'||g FROM generate_series(1,%s) g", (CLUBS,))
        x("INSERT INTO core.players(id,name) SELECT g,'P'||g FROM generate_series(1,%s) g", (CLUBS * SQUAD,))
        x("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) VALUES(%s,1,%s,'2026/2027')", (CS, SEASON))
        x("""INSERT INTO core.matches(id,competition_season_id,season_id,home_team_id,away_team_id,match_date,status,home_score,away_score,source)
             SELECT g,%s,%s,1+g%%4,1+(g+1+g%%3)%%4,date '2026-08-01'+g,'finished',g%%4,g%%3,'pitchapi' FROM generate_series(1,%s) g""", (CS, SEASON, MATCHES))
        x("INSERT INTO core.match_coverage(season_id,match_id) SELECT season_id,id FROM core.matches")
        x("SELECT setseed(0.4)")
        # Every real column of the four tables holds a value of its own.
        for table in READ:
            named = {"season_id": "s.season_id", "match_id": "s.match_id", "team_id": "s.team_id", "player_id": "s.player_id",
                     "period": "'all'", "minutes_played": "90", "touches": "50"}
            cells = [(name, named.get(name) or ("(random()*3)::real" if kind == "real" else "(random()*9)::integer" if kind in ("smallint", "integer") else None))
                     for name, kind in x("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='core' AND table_name=%s", (table,))]
            cells = [(name, value) for name, value in cells if value]
            squad = SQUAD if table.startswith("player") else 1
            x(f"""INSERT INTO core.{table}({','.join(n for n, _ in cells)}) SELECT {','.join(v for _, v in cells)}
                  FROM (SELECT m.season_id, m.id AS match_id, t.id AS team_id, (t.id-1)*{SQUAD}+k AS player_id
                        FROM core.matches m JOIN core.teams t ON t.id IN (m.home_team_id, m.away_team_id), generate_series(1,{squad}) k) s""")

    def stored(self):
        return {(table, row["team_id"], row.get("player_id")): (row, written) for table in STORED for row, written in self.db.execute(
            f"SELECT to_jsonb(t) - 'updated_at', t.xmin::text || t.ctid::text FROM agg.{table} t WHERE competition_season_id=%s", (CS,))}

    def test_a_pass_that_reads_the_same_rows_in_another_order_writes_nothing(self):
        from vega import calculator

        calculator.refresh_competition_season(self.db, CS)
        first = self.stored()
        self.assertEqual(len(first), CLUBS * SQUAD + CLUBS)
        # Without the indexes the rows are read in their order on the disk, as PostgreSQL does whenever it finds that cheaper.
        for setting in ("enable_indexscan", "enable_indexonlyscan", "enable_bitmapscan"):
            self.db.execute(f"SET {setting}=off")
            self.addCleanup(self.db.execute, f"RESET {setting}")
        for order in ("match_id DESC", "md5(match_id::text)"):
            for table in READ:
                self.db.execute(f"CREATE TEMP TABLE moved AS SELECT * FROM core.{table}")
                self.db.execute(f"DELETE FROM core.{table}")
                self.db.execute(f"INSERT INTO core.{table} SELECT * FROM moved ORDER BY {order}")
                self.db.execute("DROP TABLE moved")
                self.db.execute(f"VACUUM core.{table}")
            calculator.refresh_competition_season(self.db, CS)
            again = self.stored()
            changed = {(key, column, value, again[key][0][column]) for key, (row, _) in first.items() for column, value in row.items() if value != again[key][0][column]}
            self.assertEqual(sorted(map(str, changed))[:3], [])
            self.assertEqual({key for key in first if first[key] != again[key]}, set())

    def test_the_stored_sum_is_the_exact_one(self):
        from vega import calculator

        calculator.refresh_competition_season(self.db, CS)
        for player, stored, exact in self.db.execute(
            """SELECT s.player_id, s.xg_sum, (SELECT sum(p.xg::double precision)::real FROM core.player_match_stats p WHERE p.season_id=s.season_id AND p.player_id=s.player_id)
               FROM agg.player_season_stats s WHERE s.competition_season_id=%s""", (CS,)):
            self.assertEqual(stored, exact, player)


if __name__ == "__main__":
    unittest.main()
