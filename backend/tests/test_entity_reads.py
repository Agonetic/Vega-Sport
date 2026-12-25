"""263 (docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, parts E to J): the reads of a nation, its absences, a match to
come, a past squad and a table give the rows of the definitions they replace, and read less.

The former definitions are read in their own migrations and installed beside, in the schema `was`. The world is small and
crooked: a nation merged into another, matches held twice, a day or a kick-off missing, minutes unknown, players without a
club or with two on the same day, a player given to a club in a match of two others.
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
FORMER = {"nation_players": "254", "nation_matches": "200", "match_preview_bundle": "224", "club_squad": "208",
          "team_absence_players": "243", "match_absence_players": "243"}
VIEWS = ("team_absence_players", "match_absence_players")
CLUBS, NATIONS = range(1, 21), range(101, 105)

WORLD = """
SET LOCAL session_replication_role = replica;
INSERT INTO core.teams(id, name, is_national, merged_into) SELECT t, 'Club ' || t, CASE WHEN t % 2 = 0 THEN false END, NULL FROM generate_series(1, 20) t;
INSERT INTO core.teams(id, name, is_national, merged_into) SELECT t, 'Nation ' || t, true, CASE WHEN t = 104 THEN 103 END FROM generate_series(101, 104) t;
INSERT INTO core.provider_ids(entity_type, provider, entity_id, provider_key) SELECT 'team', 'pitchapi', id, 't_er' || lpad(id::text, 4, '0') FROM core.teams WHERE id % 7 > 0;
INSERT INTO core.players(id, name, position_id) SELECT p, 'Joueur ' || p, p % 12 FROM generate_series(1, 400) p;
INSERT INTO core.provider_ids(entity_type, provider, entity_id, provider_key) SELECT 'player', 'pitchapi', p, 'p_er' || lpad(p::text, 4, '0') FROM generate_series(1, 400) p WHERE p % 9 > 0;
INSERT INTO core.competitions(id, name, kind) VALUES (10, 'Ligue une', 'league'), (11, 'Ligue deux', NULL), (12, 'Coupe', 'cup'), (20, 'Sélections', 'cup'), (21, 'Coupe des nations', 'cup');
INSERT INTO agg.league_levels(competition_id, entry_level, level, teams, links, linked, run_id) SELECT c, 1500, 1500, 10, 5, true, 1 FROM generate_series(10, 11) c;
-- 1000s: two leagues of ten clubs, the first over two years, and the cup both play; 2000s: the nations' matches, and the edition that holds copies of them.
INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) SELECT 1000 + (y - 2023) * 10 + c - 10, c, y, CASE c WHEN 10 THEN y || '/' || y + 1 ELSE y::text END, y = 2026 FROM generate_series(2023, 2026) y, generate_series(10, 12) c;
INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label) SELECT 2000 + y - 2023, 20, y, y::text FROM generate_series(2023, 2026) y;
INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, cup_key, cup_name) SELECT 2010 + y - 2023, 21, y, y::text, 'nations-results:essai:' || y, 'Coupe des nations ' || y FROM generate_series(2023, 2026) y;
INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, home_score, away_score, match_date, kickoff_at)
SELECT 10000 * (y - 2022) + 100 * h + a, 1000 + (y - 2023) * 10 + CASE WHEN (h <= 10) <> (a <= 10) THEN 2 WHEN h <= 10 THEN 0 ELSE 1 END, y, 'pitchapi',
  (CASE WHEN y = 2026 AND (h + a) % 3 = 0 THEN 'not_started' WHEN (h * a) % 17 = 0 THEN 'canceled' ELSE 'finished' END)::core.match_status, h, a,
  CASE WHEN y < 2026 OR (h + a) % 3 > 0 THEN (h + a) % 4 END, CASE WHEN y < 2026 OR (h + a) % 3 > 0 THEN a % 3 END,
  CASE WHEN (h * 3 + a) % 13 = 0 THEN NULL ELSE d END, CASE WHEN (h + a * 2) % 7 = 0 THEN NULL ELSE d + time '18:00' + (h % 3) * interval '1 hour' END
FROM generate_series(2023, 2026) y, generate_series(1, 20) h, generate_series(1, 20) a CROSS JOIN LATERAL (SELECT make_date(y, 8, 1) + (h * 7 + a * 3) % 120 AS d) q
WHERE h <> a AND ((h <= 10) = (a <= 10) OR (h + a) % 9 = 0);
-- The nations: each meets every other twice a season, some matches held again by the cup edition, the same day or the day before.
INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, home_score, away_score, match_date, kickoff_at)
SELECT 100000 + 1000 * (y - 2023) + 10 * (h - 100) + a - 100, 2000 + y - 2023, y, 'pitchapi', (CASE WHEN y = 2026 AND h = 102 THEN 'not_started' ELSE 'finished' END)::core.match_status, h, a,
  h % 3, a % 2, CASE WHEN h + a = 205 THEN NULL ELSE make_date(y, 9, h - 99) END, CASE WHEN h = 103 THEN NULL ELSE make_date(y, 9, h - 99) + time '20:00' END
FROM generate_series(2023, 2026) y, generate_series(101, 104) h, generate_series(101, 104) a WHERE h <> a;
INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, home_score, away_score, home_penalty_score, away_penalty_score, match_date)
SELECT id + 50000, competition_season_id + 10, season_id, 'pitchapi', status, away_team_id, home_team_id, away_score, home_score, 4, 3, coalesce(match_date, kickoff_at::date) - id % 3 FROM core.matches WHERE id > 100000 AND id % 2 = 0;
INSERT INTO core.provider_ids(entity_type, provider, entity_id, provider_key) SELECT 'match', 'pitchapi', id, 'm_er' || lpad(id::text, 7, '0') FROM core.matches WHERE id % 5 > 0;
INSERT INTO core.match_coverage(season_id, match_id, player_stats, lineups) SELECT season_id, id, (CASE WHEN id % 4 = 0 THEN 'pending' ELSE 'ok' END)::core.coverage_status, 'pending' FROM core.matches;
-- Twenty players a club, one in ten of whom changes club every season; minutes unknown or nil for some.
INSERT INTO core.player_match_stats(season_id, match_id, team_id, player_id, minutes_played, goals, assists, xg, xa)
SELECT m.season_id, m.id, t.team, p, CASE (p + m.id) % 11 WHEN 0 THEN NULL WHEN 1 THEN 0 ELSE 20 + (p * m.id) % 70 END, (p + m.id) % 9 / 8, (p * 3 + m.id) % 13 / 12, CASE WHEN p % 5 > 0 THEN ((p + m.id) % 10) / 10.0 END, 0.1
FROM core.matches m CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) t(team) CROSS JOIN generate_series(1, 400) p
WHERE m.status = 'finished' AND m.id < 100000 AND p % 13 > 0 AND t.team = 1 + (p + CASE WHEN p % 10 = 0 THEN m.season_id ELSE 0 END) % 20 AND (p + m.id) % 3 < 2;
INSERT INTO core.player_match_stats(season_id, match_id, team_id, player_id, minutes_played, goals, assists, xg)
SELECT m.season_id, m.id, t.team, p, CASE (p + m.id) % 7 WHEN 0 THEN NULL WHEN 1 THEN 0 ELSE 45 END, p % 2, 0, 0.25
FROM core.matches m CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) t(team) CROSS JOIN generate_series(1, 400) p
WHERE m.status = 'finished' AND m.id > 100000 AND m.id < 150000 AND t.team = 101 + p % 4 AND p % 6 = 0;
-- Given to a club in a match of two others: once in his own league, once in the other one; and once with no minute.
UPDATE core.player_match_stats s SET team_id = 5, minutes_played = CASE WHEN s.player_id % 3 = 0 THEN 0 ELSE 30 END FROM core.matches m
WHERE m.id = s.match_id AND m.season_id = s.season_id AND m.home_team_id IN (2, 13) AND m.away_team_id IN (3, 14) AND s.player_id % 2 = 0;
INSERT INTO core.player_market_values(player_id, valued_at, value_eur, source, as_of) SELECT p, make_date(y, 5, 1 + p % 20), 100000 * (1 + (p * y) % 97), 'transfermarkt', make_date(y, 5, 28) FROM generate_series(1, 400) p, generate_series(2022, 2026) y WHERE p % 8 > 0;
INSERT INTO core.provider_ids(entity_type, provider, entity_id, provider_key) SELECT 'player', 'transfermarkt', p, '9' || p FROM generate_series(1, 400) p WHERE p % 4 > 0;
INSERT INTO core.provider_ids(entity_type, provider, entity_id, provider_key) SELECT 'team', 'transfermarkt', t, '5' || t FROM generate_series(1, 20) t;
INSERT INTO core.provider_squads(provider, club_key, season_year, player_key, read_on) SELECT 'transfermarkt', '5' || 1 + p % 20, 2026, '9' || p, current_date FROM generate_series(1, 400) p WHERE p % 13 > 0;
INSERT INTO ops.transfermarkt_reads(kind, provider_key, priority, next_due_at, read_at) SELECT k, '9' || p, 1, now(), CASE WHEN p % 3 > 0 THEN now() END FROM unnest(ARRAY['injuries', 'suspensions']) k, generate_series(1, 400) p;
INSERT INTO agg.player_season_stats(player_id, team_id, competition_season_id, season_id, appearances, starts, minutes, goals_sum, assists_sum)
SELECT s.player_id, s.team_id, m.competition_season_id, s.season_id, count(*), count(*) FILTER (WHERE s.minutes_played > 45), sum(s.minutes_played), sum(s.goals), sum(s.assists)
FROM core.player_match_stats s JOIN core.matches m ON m.id = s.match_id WHERE s.minutes_played > 0 GROUP BY 1, 2, 3, 4;
INSERT INTO core.lineup_players(season_id, match_id, team_id, player_id, is_starter) SELECT season_id, match_id, team_id, player_id, coalesce(minutes_played > 45, false) FROM core.player_match_stats WHERE season_id = 2026;
INSERT INTO core.player_injuries(player_id, kind, label, start_date, source, as_of) SELECT p, 'injury', 'Genou', '2026-08-01', 'transfermarkt', current_date FROM generate_series(1, 400, 5) p;
SET LOCAL session_replication_role = origin;
SELECT agg.refresh_player_list(id) FROM core.competition_seasons WHERE cup_key IS NULL;
"""


def definition(number, name):
    """A former definition, as its migration wrote it."""
    text = next((ROOT / "sql").glob(f"{number}_*.sql")).read_text(encoding="utf-8")
    if name in VIEWS or name == "standings":
        return re.search(rf"CREATE (?:OR REPLACE )?VIEW api\.{name} AS[\s\S]*?;\n", text)[0]
    return re.search(rf"CREATE (?:OR REPLACE )?FUNCTION api\.{name}\([\s\S]*?\n(\$\w*\$);\n", text)[0]


@required(DSN and psycopg, "requires VEGA_V2_CLASSEMENTS_TEST_DSN and psycopg")
class EntityReads(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_classements_test":
            raise RuntimeError("dedicated local test DB required")
        from vega.store import Store

        cls.db = fresh(DSN)
        with cls.db.transaction():
            for year in range(2023, 2027):
                Store(cls.db).season(f"{year}/{year + 1}")
            cls.db.execute(WORLD)
            cls.db.execute("CREATE SCHEMA was")
            for name, number in FORMER.items():
                text = definition(number, name).replace(f"api.{name}", f"was.{name}").replace("api.nation_players(", "was.nation_players(")
                cls.db.execute(text)
        # Every page all-visible, whatever autovacuum does meanwhile: what an index answers alone is not counted.
        cls.db.execute("VACUUM ANALYZE")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS was,api,ops,agg,core CASCADE")
        cls.db.close()

    def one(self, sql):
        return self.db.execute(sql).fetchone()

    def same(self, sql, least):
        """`sql`, read in `api` and in `was`, both ways."""
        former = sql.replace("api.", "was.")
        rows, lost, added = self.one(f"""WITH n AS MATERIALIZED ({sql}), f AS MATERIALIZED ({former})
          SELECT (SELECT count(*) FROM f), (SELECT count(*) FROM (TABLE f EXCEPT ALL TABLE n) x), (SELECT count(*) FROM (TABLE n EXCEPT ALL TABLE f) x)""")
        self.assertEqual((lost, added), (0, 0), sql)
        self.assertGreaterEqual(rows, least, sql)

    def fetched(self, sql, table, what="coalesce(idx_tup_fetch, 0) + coalesce(seq_tup_read, 0)", settings=""):
        """What a statement reads of a table, its partitions together, function bodies included: the rows not answered by an index alone."""
        count = f"SELECT sum({what})::bigint FROM pg_stat_xact_user_tables WHERE relname ~ '^{table}(_s\\d+)?$'"
        with self.db.transaction():
            # The tables are small enough to be read whole, production's are not; and a function keeps the plan of its last call.
            self.db.execute("DISCARD PLANS; SET LOCAL jit = off; SET LOCAL max_parallel_workers_per_gather = 0; SET LOCAL enable_seqscan = off;" + settings)
            before = self.one(count)[0]
            self.db.execute(sql).fetchall()
            read = self.one(count)[0] - before
            self.db.execute("DISCARD PLANS")
            return read

    # E, F: a nation ----------------------------------------------------------------------------------------------------
    def test_e1_e3_a_nations_players(self):
        # xG is a sum of float8, whose last digits follow the order of the rows: compared as the route rounds it.
        self.same("SELECT t.id, to_jsonb(n) - 'xg' AS row, round(n.xg::numeric, 2) FROM core.teams t CROSS JOIN LATERAL api.nation_players(t.id) n", 60)
        without = self.one("SELECT count(*) FROM core.teams t CROSS JOIN LATERAL api.nation_players(t.id) n WHERE n.club_id IS NULL")[0]
        self.assertGreater(without, 0, "a player who never played for a club")

    def test_e4_the_squad_alone_reads_no_career(self):
        squad = "SELECT * FROM api.nation_squad(101)"
        kept = self.one("SELECT count(*), count(DISTINCT player_key), count(DISTINCT competition_season_id) FROM api.nation_squad(101)")
        self.assertEqual((kept[0], kept[2]), (kept[1], 1))
        careers = self.one("SELECT count(*) FROM core.player_match_stats s WHERE s.player_id IN (SELECT player_key FROM api.nation_squad(101))")[0]
        self.assertLess(self.fetched(squad, "player_match_stats"), careers / 5)
        # A player's club: rows of his newest matches until one is for a club, not every row of his career.
        rows = self.fetched("SELECT * FROM api.nation_players(101)", "player_match_stats")
        self.assertLess(rows, self.fetched("SELECT * FROM was.nation_players(101)", "player_match_stats"))

    def test_e5_two_clubs_at_the_same_time(self):
        """Two matches without a kick-off nor a day: the last recorded, always."""
        with self.db.transaction():
            player = self.one("SELECT min(player_key) FROM api.nation_squad(101)")[0]
            self.db.execute("DELETE FROM core.player_match_stats WHERE player_id = %s AND team_id < 100", (player,))
            for match, team in ((90001, 7), (90002, 8)):
                self.db.execute("INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id) VALUES (%s, 1000, 2023, 'pitchapi', 'finished', 7, 8)", (match,))
                self.db.execute("INSERT INTO core.player_match_stats(season_id, match_id, team_id, player_id, minutes_played) VALUES (2023, %s, %s, %s, 90)", (match, team, player))
            club = self.one(f"SELECT club_name FROM api.nation_players(101) WHERE player_id = api.public_id('player', {player})")[0]
            raise psycopg.Rollback()
        self.assertEqual(club, "Club 8")

    def test_f1_f3_a_nations_matches(self):
        self.same("SELECT t.id, n.* FROM core.teams t CROSS JOIN LATERAL api.nation_matches(t.id) n", 100)
        self.assertGreater(self.one("SELECT count(*) FROM api.nation_matches(103) WHERE home_penalties IS NOT NULL")[0], 0, "a shoot-out only the copy holds")
        cups = self.one("SELECT count(*) FROM core.matches WHERE id > 150000 AND (home_team_id IN (103, 104) OR away_team_id IN (103, 104))")[0]
        self.assertLessEqual(self.fetched("SELECT * FROM api.nation_matches(103)", "match_coverage"), cups)

    # G: absences -------------------------------------------------------------------------------------------------------
    def test_g1_g2_absences(self):
        self.same("SELECT * FROM api.team_absence_players", 300)
        self.same("SELECT a.* FROM core.matches m CROSS JOIN LATERAL (SELECT * FROM api.match_absence_players x WHERE x.match_key = m.id OFFSET 0) a WHERE m.season_id = 2026 AND (m.id > 100000 OR m.id % 6 = 0)", 100)
        nation = "SELECT * FROM {}.team_absence_players WHERE team_key = 101"
        self.assertLess(self.fetched(nation.format("api"), "player_match_stats"), self.fetched(nation.format("was"), "player_match_stats") / 3)

    # H: a match to come --------------------------------------------------------------------------------------------------
    def test_h1_h2_a_match_to_come(self):
        self.same("SELECT m.id, api.match_preview_bundle(m.id) AS bundle FROM core.matches m WHERE m.season_id = 2026 AND (m.id > 100000 OR m.id % 5 = 0)", 40)
        match, players = self.one("""SELECT m.id, jsonb_array_length(api.match_preview_bundle(m.id)->'players') FROM core.matches m
          WHERE m.season_id = 2026 AND m.status = 'not_started' AND m.id < 100000 ORDER BY 2 DESC, 1 LIMIT 1""")
        self.assertGreater(players, 20)
        probes = [self.fetched(f"SELECT {schema}.match_preview_bundle({match})", "player_match_stats", "coalesce(idx_scan, 0)") for schema in ("api", "was")]
        self.assertLess(probes[0], probes[1] / 2, "the opponent's past matches are probed once each, not once per player")

    # I: a past squad -----------------------------------------------------------------------------------------------------
    def test_i1_i4_a_past_squad(self):
        self.same("SELECT y, t.id, q.* FROM generate_series(2023, 2026) y CROSS JOIN core.teams t CROSS JOIN LATERAL api.club_squad(y::smallint, t.id) q", 50)

    def test_i2_a_player_given_to_a_club_in_a_match_of_two_others(self):
        stray = """SELECT count(*) FROM (SELECT player_id FROM core.player_match_stats s JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id
            WHERE s.season_id = 2024 AND s.team_id = 5 AND s.minutes_played > 0 AND m.status = 'finished'
            GROUP BY player_id HAVING bool_and(5 NOT IN (m.home_team_id, m.away_team_id))) q"""
        self.assertGreater(self.one(stray)[0], 0)
        size = "SELECT squad_size FROM {}.club_squad(2024::smallint, 5)"
        everyone = self.one("SELECT count(DISTINCT s.player_id) FROM core.player_match_stats s JOIN core.matches m ON m.id = s.match_id WHERE s.season_id = 2024 AND s.team_id = 5 AND s.minutes_played > 0 AND m.status = 'finished'")[0]
        self.assertEqual((self.one(size.format("api"))[0], self.one(size.format("was"))[0]), (everyone, everyone))

    def test_i5_the_appearances_of_the_league_alone(self):
        """The other league of the season is as large: half of the appearances, and a few rows for the players given elsewhere."""
        counted = "SET LOCAL enable_indexonlyscan = off; SET LOCAL enable_bitmapscan = off"
        now, before = (self.fetched(f"SELECT * FROM {schema}.club_squad(2024::smallint, 4)", "player_match_stats", settings=counted) for schema in ("api", "was"))
        self.assertLess(now, before * 0.75)


if __name__ == "__main__":
    unittest.main()
