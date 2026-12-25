"""Native squad identity failure cases, specified before implementation.

An unbound key must survive ingestion. Conflicting memberships, namesakes, a
quarantined link or a provider disagreement must never repoint an identity.
No stale or mismatched asset may replace the latest observation. A replay
must preserve history, decision rows and xmin. Opta-owned lineups must not
be counted as independent PitchAPI evidence. Audit runs under READ ONLY.
"""
from datetime import date, datetime, timedelta, timezone
import os
from pathlib import Path
import tempfile
import unittest

from template_base import fresh, is_disposable_local_dsn
from test_pannadata_native_e2e import _asset_entry, _write_parquet


DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")


@unittest.skipUnless(DSN, "requires a disposable PostgreSQL 18 Panna database")
class NativeRoster(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN, exact=("vega_v2_pannadata_e2e",), prefixes=("vega_v2_reep_", "vega_v2_panna_")):
            raise RuntimeError("local disposable database required")
        from vega.panna import native_identity
        from vega.store import Store

        self.native = native_identity
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.now = datetime.now(timezone.utc).replace(microsecond=0)
        self.year = self.now.year - int(self.now.month < 7)
        self.label = f"{self.year}/{self.year+1}"
        Store(self.db).season(self.label)

    def asset(self, members, published=None):
        file = _write_parquet(self.root, "squads.parquet", {
            "player_id": [p for p, _ in members],
            "team_id": [t for _, t in members],
            "league": ["EPL"] * len(members),
            "season": [self.label] * len(members),
        })
        return _asset_entry("opta-latest", file, (published or self.now).isoformat())

    def ingest(self, asset):
        from vega.panna.ingest import load_squads

        return load_squads(self.db, Path(asset["path"]), set(), {self.year}, verified_asset=asset,
                           bio_map={"new": {"full_name": "Alice New"}, "first": {"full_name": "Alex First"}})

    def audit(self):
        with self.db.transaction():
            self.db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            return self.native.native_identity_health(self.db)

    def tracked(self):
        return [self.db.execute(f"SELECT xmin::text, * FROM ops.native_squad_{table} ORDER BY 2,3").fetchall()
                for table in ("snapshots", "memberships")]

    def test_asset_integrity_history_unbound_and_replay(self):
        first = self.asset([("unknown", "a"), ("ambiguous", "a"), ("ambiguous", "b")])
        self.db.execute("SET ROLE vega_collect")
        self.assertEqual(self.audit()["status"], "missing")
        self.assertTrue(self.native.needs_native_squads(self.db, first))
        with self.assertRaises(ValueError):
            self.ingest(dict(first, sha256="0" * 64))
        self.assertEqual(self.audit()["status"], "missing")
        self.assertEqual(self.ingest(first), (3, 3))
        self.assertEqual(self.audit()["status"], "pending")
        self.assertFalse(self.native.needs_native_squads(self.db, dict(first, sha256="sha256:" + first["sha256"])))
        report = self.native.refresh_native_identity(self.db)
        self.assertEqual(report, self.audit())
        self.assertEqual((report["memberships"], report["clubs"], report["conflicts"], report["unresolved"]), (3, 2, 2, 1))
        self.assertNotIn("ambiguous", str(report))
        original = self.tracked()
        self.assertEqual(self.ingest(first), (3, 0))
        self.assertEqual(self.native.refresh_native_identity(self.db), report)
        self.assertEqual(self.tracked(), original)
        with self.assertRaises(ValueError):
            self.ingest(self.asset([("different", "c")]))
        for invalid in ([], [("", "club")], [("same", "x"), ("same", "x")]):
            with self.assertRaises(ValueError):
                self.ingest(self.asset(invalid, self.now + timedelta(seconds=1)))
        self.assertEqual(self.tracked(), original)
        self.ingest(self.asset([("unknown", "b")], self.now + timedelta(seconds=2)))
        self.assertTrue(self.native.needs_native_squads(self.db, first))
        with self.assertRaises(ValueError):
            self.ingest(self.asset([("old", "c")], self.now - timedelta(days=1)))
        self.assertEqual(self.native.refresh_native_identity(self.db)["memberships"], 1)
        self.assertEqual([len(x) for x in self.tracked()], [2, 4])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM core.provider_ids WHERE provider='opta'").fetchone()[0], 0)

    def spelling(self, pid, name, source="pitchapi"):
        self.db.execute("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                         VALUES ('player',%s,%s,lower(%s),'source_spelling',%s)""", (pid,name,name,source))

    def seed(self):
        sql = self.db.execute
        team = sql("INSERT INTO core.teams(name) VALUES ('North Town') RETURNING id").fetchone()[0]
        away = sql("INSERT INTO core.teams(name) VALUES ('South Town') RETURNING id").fetchone()[0]
        player = sql("INSERT INTO core.players(name) VALUES ('Alex First') RETURNING id").fetchone()[0]
        cid = sql("INSERT INTO core.competitions(name) VALUES ('Premier League') RETURNING id").fetchone()[0]
        eid = sql("INSERT INTO core.competition_seasons(competition_id,season_id) VALUES (%s,%s) RETURNING id",
                  (cid, self.year)).fetchone()[0]
        mid = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                    status,source,home_score,away_score) VALUES (%s,%s,current_date,%s,%s,'finished','pitchapi',2,1) RETURNING id""",
                  (eid, self.year, team, away)).fetchone()[0]
        for kind, entity, op, pitch, tm in (("team", team, "north", "t_AAAAAA", "111"), ("player", player, "first", "p_AAAAAA", "222"),
                                             ("match", mid, "game", "m_AAAAAA", None)):
            for provider, key in (("opta", op), ("pitchapi", pitch), ("transfermarkt", tm)):
                if key:
                    sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES (%s,%s,%s,%s)",
                        (kind, provider, key, entity))
        sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'lineups','ok')", (mid,))
        sql("""INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number)
               VALUES (%s,%s,%s,%s,7)""", (self.year, mid, team, player))
        sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
               VALUES ('squad',%s,1,now(),now())""", (f"111:{self.year}",))
        for key, name, shirt in (("222", "Alex First", 7), ("333", "Alice New", 8)):
            sql("""INSERT INTO core.provider_squads(provider,club_key,season_year,player_key,shirt_number,read_on)
                   VALUES ('transfermarkt','111',%s,%s,%s,current_date)""", (self.year, key, shirt))
            sql("""INSERT INTO core.provider_players(provider,provider_key,name,read_on)
                   VALUES ('transfermarkt',%s,%s,current_date)""", (key, name))
        return mid, player

    def test_independent_signal_disappears_conflicts_are_review_only(self):
        mid, player = self.seed()
        sql = self.db.execute
        original = sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall()
        self.db.execute("SET ROLE vega_collect")
        self.assertEqual(self.audit()["recent_lineup_matches"], 1)
        self.ingest(self.asset([("first", "north"), ("new", "north")]))
        evidence = self.native.refresh_native_identity(self.db)
        self.assertEqual(evidence["status"], "ok")
        self.assertEqual([evidence[k] for k in ("linked_players","linked_clubs","lineup_confirmed","tm_confirmed","candidates")],
                         [1, 1, 1, 1, 1])
        self.assertEqual(sql("SELECT candidate_tm_key FROM ops.native_squad_memberships WHERE player_key='new'").fetchone(), ("333",))
        before = self.tracked()
        self.assertEqual(self.native.refresh_native_identity(self.db), evidence)
        self.assertEqual(before, self.tracked())
        sql("RESET ROLE")
        sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'lineups','opta')", (mid,))
        sql("UPDATE core.provider_players SET name='Alice New' WHERE provider_key='222'")
        result = self.native.refresh_native_identity(self.db)
        self.assertEqual((result["lineup_confirmed"],result["tm_confirmed"],result["candidates"]), (0,0,0))
        self.assertGreater(result["conflicts"], 0)
        sql("UPDATE core.provider_players SET name='Alex First' WHERE provider_key='222'")
        sql("""INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule,quarantined_at)
               VALUES ('player','transfermarkt','222',%s,'club_name_birth',now())""", (player,))
        self.assertEqual(self.native.refresh_native_identity(self.db)["tm_confirmed"], 0)
        sql("UPDATE core.provider_squads SET absent_since=current_date WHERE player_key='333'")
        self.assertEqual(self.native.refresh_native_identity(self.db)["candidates"], 0)
        self.assertEqual(sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall(), original)

    def test_plans_bound_lineups_to_one_partition_and_no_temp_writes(self):
        mid, _ = self.seed()
        self.ingest(self.asset([("first", "north")]))
        self.assertGreaterEqual(self.db.info.server_version, 180000)
        # On an unheld fixture the anchor selector preserves the exact set
        # of eligible games from the former dual-key selector.
        baseline = """
            SELECT m.id, m.season_id FROM core.matches m
            WHERE m.id=ANY(%s::integer[]) AND m.status='finished'
              AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='match'
                          AND p.entity_id=m.id AND p.provider='pitchapi' AND p.is_current)
              AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='match'
                          AND p.entity_id=m.id AND p.provider='opta' AND p.is_current)
        """
        parity = f"""WITH old AS ({baseline}), eligible AS (
            SELECT DISTINCT id,season_id FROM ({self.native.LINEUP_ANCHORS_SQL}) sides
        ) (SELECT * FROM old EXCEPT ALL SELECT * FROM eligible)
           UNION ALL (SELECT * FROM eligible EXCEPT ALL SELECT * FROM old)"""
        self.assertEqual(self.db.execute(parity, ([mid], [mid])).fetchall(), [])
        # Minutes never read another season or spill while checking a claim.
        for query, params in ((self.native.LINEUP_ANCHORS_SQL, ([mid],)),
                              (self.native.INDEPENDENT_MINUTES_SQL, (self.year,[mid])),
                              (self.native.LINEUP_SQL, (self.year,[mid])),
                              (self.native.ROSTER_SQL, (self.now,))):
            plan = self.db.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Temp Written Blocks"], 0)
            def walk(node):
                yield node
                for child in node.get("Plans", []):
                    yield from walk(child)
            for node in walk(plan):
                if query == self.native.LINEUP_ANCHORS_SQL and node.get("Relation Name") == "matches":
                    self.assertLessEqual(node["Actual Rows"], 1)
                relation = node.get("Relation Name", "")
                if relation.startswith(("lineup_players_", "player_match_stats_")):
                    self.assertTrue(relation.endswith(str(self.year)), relation)
                    self.assertLessEqual(node["Actual Rows"], 1)

    def test_pre_debut_memberships_coexist_and_replay_ignores_absences_and_announcements(self):
        # A first snapshot is a baseline. A national call-up may coexist with
        # a club; gaps cannot become inferred transfers or terminations.
        _, player = self.seed()
        start = self.now - timedelta(days=4)
        self.ingest(self.asset([("first", "north")], start))
        second = start + timedelta(days=1)
        path = _write_parquet(self.root, "squads.parquet", {
            "player_id": ["first","first","undeclared"], "team_id": ["north","national","elsewhere"],
            "league": ["EPL","World_Cup","EPL"], "season": [self.label]*3,
        })
        self.ingest(_asset_entry("opta-latest", path, second.isoformat()))
        self.assertEqual(self.native.refresh_native_identity(self.db)["conflicts"], 0)
        self.ingest(self.asset([("first","abroad")], second + timedelta(days=1)))
        self.ingest(self.asset([("first","north")], self.now))
        for i, kind in enumerate(("transfer", "loan", "loan_return", "transfer")):
            self.db.execute("""INSERT INTO core.player_transfers(player_id,transfer_date,source_key,
                       from_provider_club,to_provider_club,kind,pending,source,as_of)
                       VALUES (%s,%s,%s,'123','456',%s,%s,'transfermarkt',current_date)""",
                       (player, second.date()+timedelta(days=i), str(i+1), kind, i==3))
        with self.db.transaction():
            self.db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            r = self.native.native_identity_replay(self.db, since=second.date(), through=self.now.date())
        self.assertEqual([r[k] for k in ("new_players","club_changes","club_returns","transfers","loans","loan_returns")],
                         [1,2,1,1,1,1])
        self.assertNotIn("undeclared", str(r))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM ops.native_squad_memberships").fetchone()[0], 6)
        with self.assertRaises(ValueError):
            self.native.native_identity_replay(self.db, since=date(2010,1,1), through=self.now.date())

    def test_native_bio_and_name_cannot_claim_player_without_independent_corroboration(self):
        # A legacy Reep date and a namesake in a single match must not create
        # a claim. Fresh independent evidence may resolve the previous hold.
        from vega.panna.ingest import load_players_bio, read_players_bio_map
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, _ = self.seed()
        sql = self.db.execute
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        pid = sql("INSERT INTO core.players(name,birth_date) VALUES ('Alice New','2001-02-03') RETURNING id").fetchone()[0]
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi','p_BBBBBB',%s)", (pid,))
        self.spelling(pid,"Alice New")
        sql("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number) VALUES (%s,%s,%s,%s,9)",
            (self.year, mid, team, pid))
        path = _write_parquet(self.root, "opta_players.parquet", {
            "player_id": ["new","other"], "player_name": ["Alice New","Bob Other"],
            "dob": ["2001-02-03","2002-03-04"], "dob_source": ["reep",None],
        })
        self.assertEqual(read_players_bio_map(path)[2]["new"]["dob"], date(2001,2,3))
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            _, _, bio = load_players_bio(self.db, path, set(), native_identity=True)
            self.assertTrue(all(b["dob"] is None for b in bio.values()))
            app = dict(player_id="new", player_name="Alice New", vega_match_id=mid, vega_team_id=team, shirt_number=None)
            ids = reconcile_players_for_appearances(self.db, [app], bio, set())
            self.assertNotIn("new", ids)
            self.assertEqual(sql("SELECT reason FROM ops.native_identity_candidates WHERE entity_type='player' AND provider_key='new'").fetchone(),
                             ("unconfirmed_lineup",))
            no_evidence = reconcile_players_for_appearances(self.db, [dict(app, vega_match_id=None)], bio, set())
            self.assertNotIn("new", no_evidence)
            confirmed = reconcile_players_for_appearances(self.db, [dict(app,shirt_number=9)], bio, set())
            self.assertEqual(confirmed["new"], pid)
            self.assertEqual(sql("SELECT count(*) FROM core.players WHERE name='Alice New'").fetchone()[0], 1)
            self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_additions WHERE provider_key='new'").fetchone()[0], 1)
            self.assertEqual(sql("""SELECT rule,observations FROM ops.native_identity_evidence
                                  WHERE provider_key='new'""").fetchone(), ("pitchapi_lineup_name_shirt", 1))

    def test_native_club_name_alone_is_held_and_schedule_evidence_retries(self):
        # A duplicate feed row or another fixture with the same opponent
        # must not substitute for a second independently linked opponent.
        from vega.panna.reconcile import reconcile_teams

        mid, _ = self.seed()
        sql = self.db.execute
        away = sql("SELECT away_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','pitchapi','t_BBBBBB',%s)",
            (away,))
        west = sql("INSERT INTO core.teams(name) VALUES ('West Town') RETURNING id").fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('team','pitchapi','t_CCCCCC',%s),('team','opta','west',%s)""", (west, west))
        second_mid = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                   status,source,home_score,away_score)
               SELECT competition_season_id,season_id,match_date-1,%s,away_team_id,'finished','pitchapi',2,1
               FROM core.matches WHERE id=%s RETURNING id""", (west, mid)).fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('match','pitchapi','m_BBBBBB',%s)""", (second_mid,))
        sql("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
               VALUES ('team',%s,'South Town','south town','source_spelling','pitchapi')""", (away,))
        fixture = dict(competition="EPL", match_date=self.now.date()-timedelta(days=10), home_team_id="north",
                       away_team_id="south", home_team="North Town", away_team="South Town", home_score=2, away_score=1)
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            first, _ = reconcile_teams(self.db, [fixture], set())
            self.assertNotIn("south", first)
            self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_candidates WHERE provider_key='south'").fetchone()[0], 1)
            north = dict(fixture, match_date=self.now.date())
            self.assertNotIn("south", reconcile_teams(self.db, [north, north], set())[0])
            second = dict(fixture, match_date=self.now.date()-timedelta(days=1), home_team_id="west", home_team="West Town")
            valid, _ = reconcile_teams(self.db, [north, second], set())
            self.assertEqual(valid["south"], away)
            self.assertEqual(sql("SELECT rule,observations FROM ops.native_identity_evidence WHERE provider_key='south'").fetchone(),
                             ("pitchapi_schedule_score_name", 2))
            versions = "SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key"
            before = sql(versions).fetchall()
            self.assertEqual(reconcile_teams(self.db, [north, second], set())[0]["south"], away)
            self.assertEqual(sql(versions).fetchall(), before)

    def test_direct_pitch_results_scope_and_plan(self):
        # A scoped day must preserve every clean direct result. The latest
        # row query cannot leak other seasons or dates. Redirects cannot vote.
        from vega.panna.reconcile import direct_pitch_results, _DIRECT_PITCH_RESULTS_SQL

        mid, _ = self.seed()
        sql = self.db.execute
        day = sql("SELECT match_date FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        second = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                   status,source,home_score,away_score)
               SELECT competition_season_id,season_id,match_date-1,home_team_id,away_team_id,'finished','pitchapi',2,1
               FROM core.matches WHERE id=%s RETURNING id""", (mid,)).fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('match','pitchapi','m_BBBBBB',%s)""", (second,))
        params = dict(season=self.year, days=[day], limit=None)
        with self.db.transaction():
            sql("SET LOCAL ROLE vega_collect")
            original = """SELECT m.id,m.match_date,coalesce(th.merged_into,m.home_team_id) AS h,
                            coalesce(ta.merged_into,m.away_team_id) AS a,m.home_score,m.away_score
                           FROM core.matches m LEFT JOIN core.teams th ON th.id=m.home_team_id
                           LEFT JOIN core.teams ta ON ta.id=m.away_team_id
                           WHERE m.season_id=%(season)s::smallint AND m.match_date=ANY(%(days)s::date[])
                           AND m.source='pitchapi' AND m.status='finished'
                           AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL"""
            self.assertEqual(sql(f"""WITH previous AS ({original}), updated AS (
                SELECT id,match_date,home_team_id,away_team_id,home_score,away_score
                FROM ({_DIRECT_PITCH_RESULTS_SQL}) scoped)
                (TABLE previous EXCEPT ALL TABLE updated) UNION ALL (TABLE updated EXCEPT ALL TABLE previous)""",
                params).fetchall(), [])
            plan = sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+_DIRECT_PITCH_RESULTS_SQL,
                       params).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Temp Written Blocks"],0)
            self.assertEqual(plan["Actual Rows"],1)
            rows = direct_pitch_results(self.db,self.year,days=[day])
            self.assertEqual(rows,sql(original,params).fetchall())
            self.assertEqual(rows,direct_pitch_results(self.db,self.year,limit=1))
            self.assertEqual(direct_pitch_results(self.db,self.year-1,days=[day]),[])
            self.assertEqual(direct_pitch_results(self.db,self.year,days=[]),[])
        sql("INSERT INTO core.match_redirects(old_match_id,match_id) VALUES (%s,%s)", (mid,second))
        self.assertEqual(direct_pitch_results(self.db,self.year,days=[day]),[])

    def test_native_guards_pre_debut_duplicate_creation_and_withheld_entities(self):
        # A player with only a pending roster candidate, a single namesake,
        # an unknown club or two claimants may not create a shadow entity.
        from vega.panna.ingest import _opta_team_map, _opta_player_map
        from vega.panna.reconcile import reconcile_teams, reconcile_players_for_appearances

        mid, player = self.seed()
        sql = self.db.execute
        home, away = sql("SELECT home_team_id,away_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','pitchapi','t_BBBBBB',%s)",
            (away,))
        self.ingest(self.asset([("new","north")]))
        self.assertEqual(self.native.refresh_native_identity(self.db)["candidates"], 1)
        sql("INSERT INTO core.players(name) VALUES ('Single Namesake')")
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            sql("SET LOCAL ROLE vega_collect")
            apps = [dict(player_id=k, player_name=name, vega_match_id=mid, vega_team_id=home, shirt_number=None)
                    for k, name in (("new","Alice New"),("single","Single Namesake"),("unknown","Unverified Arrival"))]
            mapped = reconcile_players_for_appearances(self.db, apps, {}, set())
            self.assertFalse({"new","single","unknown"} & set(mapped))
            fixtures = [dict(competition="EPL",match_date=self.now.date(),home_team_id="north",
                             away_team_id=k, home_team="North Town",away_team=name,home_score=2,away_score=1)
                        for k, name in (("south","South Town"),("rival","South Town"),("unbound","Other Club"))]
            teams, _ = reconcile_teams(self.db,fixtures,set())
            self.assertFalse({"south","rival","unbound"} & set(teams))
            self.assertEqual(sql("SELECT count(*) FROM core.players").fetchone()[0], 2)
            self.assertEqual(sql("SELECT count(*) FROM core.teams").fetchone()[0], 2)
            self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_candidates").fetchone()[0], 6)
        for kind, key, entity in (("player","222",player),("team","111",home)):
            sql("""INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule,quarantined_at)
                   VALUES (%s,'transfermarkt',%s,%s,'club_name_birth',now())""",(kind,key,entity))
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            self.assertNotIn("first", _opta_player_map(self.db))
            self.assertNotIn("north", _opta_team_map(self.db))
            self.assertNotIn("first", reconcile_players_for_appearances(self.db,[dict(player_id="first")],{},set()))
            self.assertNotIn("north", reconcile_teams(self.db,fixtures,set())[0])

    def test_readonly_fixture_replay_before_first_snapshot(self):
        # A player with only an appearance before the period is not new.
        # Benches and national call-ups must not become club transitions.
        mid, pid = self.seed()
        sql = self.db.execute
        newcomer = sql("INSERT INTO core.players(name) VALUES ('New Person') RETURNING id").fetchone()[0]
        national = sql("INSERT INTO core.teams(name,is_national) VALUES ('National',true) RETURNING id").fetchone()[0]
        home, away, edition = sql("SELECT home_team_id,away_team_id,competition_season_id FROM core.matches WHERE id=%s", (mid,)).fetchone()
        for offset, team, player, minutes in ((12,home,pid,45), (8,away,pid,90), (7,national,pid,90),
                                               (6,home,pid,90), (5,away,newcomer,12),(4,home,newcomer,0)):
            day = self.now.date() - timedelta(days=offset)
            game = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                status,source,home_score,away_score) VALUES (%s,%s,%s,%s,%s,'finished','opta',1,0) RETURNING id""",
                       (edition,self.year,day,team,home if team != home else away)).fetchone()[0]
            sql("""INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
                   VALUES (%s,%s,%s,%s,%s)""",(self.year,game,team,player,minutes))
        with self.db.transaction():
            sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            r = self.native.native_identity_replay(self.db, since=self.now.date()-timedelta(days=10),through=self.now.date())
            self.assertEqual([r[k] for k in ("snapshots","fixture_new_players","fixture_club_changes","fixture_club_returns")],
                             [0,1,2,1])
            self.assertNotIn("New Person", str(r))
            plan = sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+self.native.APPEARANCE_SQL,
                       (self.year,[game])).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Temp Written Blocks"],0)

    def test_native_disagreeing_tm_owner_vetoes_positive_lineup(self):
        # Even if the latest snapshot has not yet been evaluated, a roster
        # owner contradicting an otherwise exact lineup must defer the claim.
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, _ = self.seed()
        sql = self.db.execute
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        pid = sql("INSERT INTO core.players(name) VALUES ('Alice New') RETURNING id").fetchone()[0]
        owner = sql("INSERT INTO core.players(name) VALUES ('Alice New') RETURNING id").fetchone()[0]
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi','p_BBBBBB',%s)", (pid,))
        self.spelling(pid,"Alice New")
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','transfermarkt','333',%s)", (owner,))
        sql("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number) VALUES (%s,%s,%s,%s,8)",
            (self.year, mid, team, pid))
        self.ingest(self.asset([("new","north")]))
        app = dict(player_id="new", player_name="Alice New", vega_match_id=mid, vega_team_id=team, shirt_number=8)
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            sql("SET LOCAL ROLE vega_collect")
            self.assertNotIn("new", reconcile_players_for_appearances(self.db,[app],{},set()))
            self.assertEqual(sql("SELECT reason FROM ops.native_identity_candidates WHERE provider_key='new'").fetchone(),
                             ("provider_disagreement",))
            self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_evidence").fetchone()[0],0)

    def test_ignored_key_is_local_to_its_provider_and_alias(self):
        # A sealed ignored alias must not suppress the other Opta/PitchAPI
        # bindings. An ignored TM key cannot corroborate a roster observation.
        from vega.panna.identity_guard import baseline_report
        from vega.panna.ingest import _opta_player_map

        _, pid = self.seed()
        sql = self.db.execute
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
               VALUES ('player','opta','old',%s,false)""", (pid,))
        sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
               VALUES ('player','opta','old','N','AMBIGUOUS','ignored'),
                      ('player','transfermarkt','222','N','AMBIGUOUS','ignored')""")
        self.assertTrue(baseline_report(self.db,create=True)["ok"])
        self.ingest(self.asset([("first","north")]))
        with self.db.transaction():
            sql("SET LOCAL ROLE vega_collect")
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            self.assertEqual(_opta_player_map(self.db), {"first":pid})
            bindings = self.native._bindings(self.db,"player",{"first"})
            self.assertEqual((bindings["first"].entity,bindings["first"].tm), (pid,None))
            report = self.native.refresh_native_identity(self.db)
            self.assertEqual((report["lineup_confirmed"],report["tm_confirmed"]), (1,0))

    def test_retired_addition_cannot_reappear_through_historical_aliases(self):
        # A deliberate rollback keeps the historical row. It cannot be used
        # to write new facts or promise independent evidence after retirement.
        from vega.panna.ingest import _opta_player_map
        _, pid = self.seed()
        sql = self.db.execute
        sql("DELETE FROM core.provider_ids WHERE provider='opta' AND entity_type='player'")
        batch = "27897dd9-bfcd-4fe9-9aa4-a956e19041c8"
        with self.db.transaction():
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('player','opta','first',%s)""",(pid,))
        self.assertEqual(sql("SELECT ops.retire_native_batch(%s)",(batch,)).fetchone()[0],1)
        self.ingest(self.asset([("first","north")]))
        with self.db.transaction():
            sql("SET LOCAL ROLE vega_collect")
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            self.assertNotIn("first",_opta_player_map(self.db))
            self.assertTrue(self.native.native_holds(self.db,"player").blocked("first",pid))
            report = self.native.refresh_native_identity(self.db)
            self.assertEqual((report["lineup_confirmed"],report["tm_confirmed"],report["conflicts"]), (0,0,1))

    def test_held_keys_and_pending_entities_cannot_count_as_success(self):
        # An audit outside the native writer session must honor live holds,
        # including a review on a different key naming this player as candidate.
        _, pid = self.seed()
        sql = self.db.execute
        self.ingest(self.asset([("first","north")]))
        self.assertEqual(self.native.refresh_native_identity(self.db)["lineup_confirmed"],1)
        for label, statement, params in [
            ("ignored", """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                           VALUES ('player','opta','first','N','AMBIGUOUS','ignored')""",()),
            ("review", """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,candidate_entity_ids)
                          VALUES ('player','transfermarkt','other','N','AMBIGUOUS',ARRAY[%s])""",(pid,)),
            ("conflict", """INSERT INTO ops.provider_link_conflicts(entity_type,provider,provider_key,entity_id,reason)
                            VALUES ('player','transfermarkt','other',%s,'conflict')""",(pid,)),
            ("blocked team", """INSERT INTO ops.native_identity_conflicts(entity_type,provider,provider_key,batch,proposal)
                          VALUES ('team','opta','north',gen_random_uuid(),'{}')""",()),
            ("lineup", """INSERT INTO ops.native_identity_candidates(entity_type,provider_key,candidate_ids,reason)
                          VALUES ('player','first',ARRAY[%s],'contradictory_lineup')""",(pid,)),
        ]:
            with self.subTest(label=label), self.db.transaction(force_rollback=True):
                sql(statement,params)
                sql("SET LOCAL ROLE vega_collect")
                report = self.native.refresh_native_identity(self.db)
                self.assertEqual((report["lineup_confirmed"],report["tm_confirmed"],report["conflicts"]), (0,0,1))
                self.assertEqual(report["linked_clubs" if label=="blocked team" else "linked_players"],0)

    def test_ignored_pitch_key_cannot_supply_a_lineup_confirmation(self):
        # A refused PitchAPI key cannot provide independent lineup proof.
        # The independent TM route remains usable for the same player.
        self.seed()
        self.ingest(self.asset([("first","north")]))
        self.db.execute("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                         VALUES ('player','pitchapi','p_AAAAAA','N','AMBIGUOUS','ignored')""")
        report = self.native.refresh_native_identity(self.db)
        self.assertEqual((report["lineup_confirmed"],report["tm_confirmed"]), (0,1))

    def test_ignored_external_endpoint_cannot_initiate_a_new_claim(self):
        # Granting a new Opta key would turn an ignored PitchAPI endpoint into
        # permanent corroboration. Existing unrelated keys remain usable.
        _, pid = self.seed()
        sql = self.db.execute
        sql("DELETE FROM core.provider_ids WHERE provider='opta' AND entity_type='player'")
        sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
               VALUES ('player','pitchapi','p_AAAAAA','N','AMBIGUOUS','ignored')""")
        with self.db.transaction():
            sql("SET LOCAL ROLE vega_collect")
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            self.assertEqual(self.native.native_claims(self.db,"player",[("first",pid,1)]),{})
            self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_evidence").fetchone()[0],0)

    def test_completed_move_supports_current_membership_without_reassigning_a_key(self):
        # The completed arrival can predate the first game and squad refresh.
        # A later exit, same-day ambiguity, stale read, missing or pending transfer cannot.
        _, pid = self.seed()
        sql = self.db.execute
        team = sql("SELECT id FROM core.teams WHERE name='North Town'").fetchone()[0]
        sql("UPDATE core.provider_squads SET absent_since=current_date")
        sql("DELETE FROM core.lineup_players")
        sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
               VALUES ('transfers','222',1,now(),now())""")
        move = """INSERT INTO core.player_transfers(player_id,transfer_date,source_key,from_provider_club,
                  to_provider_club,to_team_id,kind,pending,source,as_of)
                  VALUES (%s,current_date-2,'move','456','111',%s,'transfer',false,'transfermarkt',current_date)"""
        sql(move, (pid, team))
        original = sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall()
        self.ingest(self.asset([("first","north")]))
        for kind in ("loan","loan_return","transfer","free","internal"):
            sql("UPDATE core.player_transfers SET kind=%s", (kind,))
            sql("SET ROLE vega_collect")
            evidence = self.native.refresh_native_identity(self.db)
            self.assertEqual((evidence["move_confirmed"], evidence["lineup_confirmed"]), (1,0))
            before = self.tracked()
            self.assertEqual(self.native.refresh_native_identity(self.db), evidence)
            self.assertEqual(before, self.tracked())
            sql("RESET ROLE")
        for mutation in (
            "UPDATE core.player_transfers SET pending=true",
            "UPDATE core.player_transfers SET transfer_date=current_date+1",
            "UPDATE core.player_transfers SET absent_since=current_date",
            "UPDATE core.player_transfers SET to_provider_club='other'",
            "UPDATE ops.transfermarkt_reads SET read_at=now()-interval '31 days'",
            "UPDATE ops.transfermarkt_reads SET error_code='FAIL'",
            move.replace("'move'","'another'").replace("'111'","'777'").replace("%s",str(pid),1).replace("%s","NULL"),
            move.replace("'move'","'later'").replace("'111'","'777'").replace("date-2","date-1").replace("%s",str(pid),1).replace("%s","NULL"),
        ):
            with self.subTest(case=mutation), self.db.transaction(force_rollback=True):
                sql(mutation)
                self.assertEqual(self.native.refresh_native_identity(self.db)["move_confirmed"], 0)
        self.assertEqual(sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall(), original)
        plan=sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+self.native.ARRIVALS_SQL,
                 ([pid], ["222"], self.now, self.now.date())).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"],0)

    def test_a_fixture_on_hold_never_stops_the_import_of_the_others(self):
        from vega.panna.reconcile import reconcile_matches

        mid, _ = self.seed()
        sql = self.db.execute
        home, away, cid = sql("""SELECT m.home_team_id,m.away_team_id,cs.competition_id FROM core.matches m
                                 JOIN core.competition_seasons cs ON cs.id=m.competition_season_id WHERE m.id=%s""", (mid,)).fetchone()
        day = self.now.date() - timedelta(days=30)

        def pitch_match(key):
            twin = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,status,source,home_score,away_score)
                          SELECT competition_season_id,season_id,%s,home_team_id,away_team_id,'finished','pitchapi',1,0 FROM core.matches WHERE id=%s
                          RETURNING id""", (day, mid)).fetchone()[0]
            sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('match','pitchapi',%s,%s)", (key, twin))
            return twin

        def forget(match):
            sql("DELETE FROM core.provider_ids WHERE entity_type='match' AND entity_id=%s", (match,))
            sql("DELETE FROM core.matches WHERE id=%s", (match,))

        def night(*games):
            fixtures = [dict(match_id=key, competition="EPL", season_id=self.year, season_raw=self.label, match_date=when, match_status="Played",
                             home_team_id="north", away_team_id="south", home_team="North Town", away_team="South Town",
                             home_score=hs, away_score=as_, home_score_ht=ht, away_score_ht=0, attendance=None) for key, when, hs, as_, ht in games]
            with self.db.transaction():
                sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
                sql("SET LOCAL ROLE vega_collect")
                _, stats = reconcile_matches(self.db, fixtures, {"EPL": cid}, {"north": home, "south": away}, {self.year})
            return {k: v for k, v in stats.items() if v}

        def links():
            return dict(sql("SELECT provider_key,entity_id FROM core.provider_ids WHERE entity_type='match' AND provider='opta'").fetchall())

        doubt = ("doubt", day, 1, 0, 0)
        first, second = pitch_match("m_BBBBBB"), pitch_match("m_CCCCCC")
        self.assertEqual(night(doubt), {"quarantined_match": 1})
        self.assertEqual(sql("SELECT provider_key FROM ops.native_identity_conflicts").fetchall(), [("doubt",)])
        # The twin is gone: the doubt is over, but the key stays on hold.
        forget(second)
        sql("""INSERT INTO ops.native_identity_conflicts(entity_type,provider,provider_key,batch,proposal)
               VALUES ('match','opta','game',gen_random_uuid(),'{}')""")
        self.assertEqual(night(doubt, ("beside", day + timedelta(days=1), 1, 0, 0), ("game", self.now.date(), 2, 1, 1)),
                         {"quarantined_match": 1, "created": 1, "updated": 1})
        held = links()
        self.assertEqual((held.keys(), held["game"]), ({"game", "beside"}, mid))
        self.assertNotEqual(held["beside"], first)
        self.assertEqual(sql("SELECT home_score_ht FROM core.matches WHERE id=%s", (mid,)).fetchone()[0], 1)
        # Without any match of its own, it does not open one either.
        forget(first)
        forget(held["beside"])
        self.assertEqual(night(doubt), {"quarantined_match": 1})
        self.assertEqual(sql("SELECT id FROM core.matches").fetchall(), [(mid,)])

    def test_disputed_match_and_team_anchors_cannot_underwrite_player_claims(self):
        # Even an exact name and shirt cannot revive a held match or side.
        # An unrelated alias must not suppress a valid side or its later retry.
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, pid = self.seed()
        sql = self.db.execute
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        sql("DELETE FROM core.provider_ids WHERE provider='opta' AND entity_type='player'")
        self.spelling(pid,"Alex First")
        app = dict(player_id="candidate", player_name="Alex First", shirt_number=7,
                   vega_match_id=mid, vega_team_id=team)

        for kind, provider, key, status in (
            ("match", "pitchapi", "m_AAAAAA", "ignored"),
            ("match", "opta", "game", "pending"),
            ("team", "pitchapi", "t_AAAAAA", "ignored"),
            ("team", "opta", "north", "ignored"),
            ("team", "opta", "north", "retired"),
            ("team", "opta", "alternative", "pending"),
            ("team", "opta", "alternative", "ignored"),
        ):
            with self.subTest(key=key, status=status), self.db.transaction(force_rollback=True):
                if status == "retired":
                    sql("UPDATE core.provider_ids SET is_current=false WHERE entity_type='team' AND provider='opta'")
                else:
                    sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,
                           reason,status,candidate_entity_ids) VALUES (%s,%s,%s,'N','AMBIGUOUS',%s,%s)""",
                        (kind, provider, key, status, [team] if key == "alternative" else []))
                sql("SET LOCAL ROLE vega_collect")
                sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
                ids = reconcile_players_for_appearances(self.db, [app], {}, set())
                expected = int(key == "alternative" and status == "ignored")
                self.assertEqual(ids.get("candidate"), pid if expected else None)
                self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_evidence").fetchone()[0], expected)
                self.assertEqual(self.native.native_identity_health(self.db)["recent_lineup_matches"], expected)
                self.assertEqual(sql("""SELECT count(*) FROM core.provider_ids
                                      WHERE entity_type='player' AND provider='opta'""").fetchone()[0], expected)

    def test_later_completed_move_conflicts_with_stale_club_evidence_only(self):
        # A completed A -> B move contradicts stale A squad and shirt evidence.
        # A call-up may coexist. Neither missing links nor a missing transfer
        # can invent a completed departure, destination or provider claim.
        mid, pid = self.seed()
        sql = self.db.execute
        away = sql("SELECT away_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        sql("UPDATE core.matches SET match_date=current_date-10 WHERE id=%s", (mid,))
        sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','transfermarkt','456',%s)",
            (away,))
        sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
               VALUES ('transfers','222',1,now(),now())""")
        sql("""INSERT INTO core.player_transfers(player_id,transfer_date,source_key,from_provider_club,
               to_provider_club,to_team_id,kind,pending,source,as_of)
               VALUES (%s,current_date-2,'move','111','456',%s,'loan',false,'transfermarkt',current_date)""", (pid, away))
        self.ingest(self.asset([("first","north")]))
        original = sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall()
        before = sql("SELECT xmin::text,* FROM core.player_transfers").fetchall()
        self.assertEqual(sql("SELECT count(*) FROM core.lineup_players").fetchone(), (1,))
        sql("SET ROLE vega_collect")
        report = self.native.refresh_native_identity(self.db)
        self.assertEqual([report[k] for k in ("conflicts","lineup_confirmed","tm_confirmed","move_confirmed")], [1,0,0,0])
        self.assertEqual(sql("SELECT decision,reason FROM ops.native_squad_memberships").fetchone(),
                         ("conflict", "completed_move_elsewhere"))
        tracked = self.tracked()
        self.assertEqual(self.native.refresh_native_identity(self.db), report)
        self.assertEqual(self.tracked(), tracked)
        sql("RESET ROLE")
        for mutation in (
            "UPDATE core.player_transfers SET pending=true",
            "UPDATE core.player_transfers SET absent_since=current_date",
            "UPDATE core.player_transfers SET to_team_id=NULL",
            "UPDATE core.player_transfers SET to_provider_club=NULL",
            "UPDATE core.player_transfers SET transfer_date=current_date+1",
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key='456'",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
               VALUES ('team','transfermarkt','456','N','AMBIGUOUS','ignored')""",
            "UPDATE ops.transfermarkt_reads SET error_code='FAIL'",
            "UPDATE ops.native_squad_memberships SET membership_type='national'",
        ):
            with self.subTest(mutation=mutation), self.db.transaction(force_rollback=True):
                sql(mutation)
                result = self.native.refresh_native_identity(self.db)
                self.assertEqual([result[k] for k in ("conflicts", "move_confirmed", "lineup_confirmed")], [0,0,1])
        self.assertEqual(sql("SELECT xmin::text,* FROM core.player_transfers").fetchall(), before)
        self.assertEqual(sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall(), original)

    def test_native_player_needs_independent_spelling_even_when_name_and_shirt_are_exact(self):
        # A display name, an Opta spelling or an unrelated PitchAPI name
        # must not support a new key. Existing owners remain available.
        # A second player sharing the independent alias causes abstention
        # even if the two displayed names and shirts differ.
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, established = self.seed()
        sql = self.db.execute
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        pid = sql("INSERT INTO core.players(name) VALUES ('Alice New') RETURNING id").fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('player','pitchapi','p_BBBBBB',%s)""", (pid,))
        sql("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number) VALUES (%s,%s,%s,%s,9)",
            (self.year,mid,team,pid))
        app = dict(player_id="new", player_name="Alice New", shirt_number=9, vega_team_id=team, vega_match_id=mid)
        for case in ("missing","opta","different","ambiguous","ignored","poisoned_display"):
            with self.subTest(case=case), self.db.transaction(force_rollback=True):
                if case == "opta":
                    self.spelling(pid,"Alice New","opta")
                if case == "different":
                    self.spelling(pid,"Another Person")
                if case in ("ambiguous","ignored","poisoned_display"):
                    self.spelling(pid,"Alice New")
                if case == "ambiguous":
                    self.spelling(established,"Alice New")
                if case == "ignored":
                    sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                           VALUES ('player','pitchapi','p_BBBBBB','N','AMBIGUOUS','ignored')""")
                if case == "poisoned_display":
                    self.spelling(pid,"A. New")
                    sql("UPDATE core.players SET name='Incorrect Display' WHERE id=%s", (pid,))
                sql("SET LOCAL ROLE vega_collect")
                sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
                ids = reconcile_players_for_appearances(self.db,[app,dict(player_id="first")],{},set())
                self.assertEqual(ids.get("first"),established)
                accepted = case == "poisoned_display"
                self.assertEqual(ids.get("new"),pid if accepted else None)
                self.assertEqual(sql("SELECT observations FROM ops.native_identity_evidence").fetchall(),
                                 [(1,)] if accepted else [])
                self.assertEqual(sql("""SELECT count(*) FROM core.provider_ids
                                      WHERE entity_type='player' AND provider='opta'""").fetchone()[0],1+int(accepted))

    def test_pitch_player_spellings_are_scoped_and_late_evidence_is_retryable(self):
        # A genuine alias arriving late can admit a previously deferred claim.
        # Two compatible names for one player still give one observation.
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, pid = self.seed()
        sql = self.db.execute
        sql("DELETE FROM core.provider_ids WHERE provider='opta' AND entity_type='player'")
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        app = dict(player_id="candidate", player_name="Alex First", shirt_number=7, vega_team_id=team, vega_match_id=mid)
        with self.db.transaction():
            sql("SET LOCAL ROLE vega_collect")
            sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
            self.assertNotIn("candidate",reconcile_players_for_appearances(self.db,[app],{},set()))
            self.spelling(pid,"Alex First")
            self.spelling(pid,"A. First")
            self.spelling(pid,"A Different Name","opta")
            self.assertEqual(self.native.pitch_player_spellings(self.db,[pid]), {pid:{"Alex First","A. First"}})
            self.assertEqual(self.native.pitch_player_spellings(self.db,[]), {})
            plan = sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+self.native.PLAYER_SPELLINGS_SQL,
                       ([pid],)).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Temp Written Blocks"],0)
            self.assertEqual(plan["Actual Rows"],2)
            def run():
                self.assertEqual(reconcile_players_for_appearances(self.db,[app],{},set()).get("candidate"),pid)
                return sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider,provider_key").fetchall()
            self.assertEqual(run(),run())
            self.assertEqual(sql("SELECT observations FROM ops.native_identity_evidence").fetchall(),[(1,)])

    def test_conflicting_full_pitch_spellings_veto_both_live_and_masked_claims(self):
        # Even with an exact shirt and matching alias, an incompatible full
        # PitchAPI name on that same owner must force abstention on both paths.
        # An abbreviated second spelling should still permit the exact name.
        from vega.panna.native_validation import _predict_players
        from vega.panna.reconcile import reconcile_players_for_appearances

        mid, pid = self.seed()
        sql = self.db.execute
        sql("DELETE FROM core.provider_ids WHERE provider='opta' AND entity_type='player'")
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        self.spelling(pid,"Alex First")
        app = dict(player_id="candidate", player_name="Alex First", shirt_number=7, vega_team_id=team, vega_match_id=mid)
        for alias, full, expected in (("Benjamin Other","Alex First",False), ("Benjamin Other",None,False),
                                     ("A. First","Alex First",True)):
            with self.subTest(alias=alias,full=full), self.db.transaction(force_rollback=True):
                self.spelling(pid,alias)
                sql("SET LOCAL ROLE vega_collect")
                sql("SET LOCAL vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
                bios = {"candidate":dict(player_name="Alex First",full_name=full)} if full else {}
                prediction, _ = _predict_players({"candidate":{(mid,team):("Alex First",7,None)}},set(),
                    {"candidate":("Alex First",full)}, {(mid,team):[(pid,7,None)]},
                    self.native.pitch_player_spellings(self.db,[pid]))
                live = reconcile_players_for_appearances(self.db,[app],bios,set())
                target = pid if expected else None
                self.assertEqual((live.get("candidate"),prediction.get("candidate")),(target,target))
                self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_evidence").fetchone()[0],int(expected))

    def test_native_contradiction_deferred_until_all_comparisons_succeed(self):
        # A conflicting established link must not commit an early hold if
        # another player's inference fails. A file with only that conflict
        # must still persist its hold, without removing the existing key.
        from unittest.mock import patch
        from vega.panna import reconcile

        mid, pid = self.seed()
        sql = self.db.execute
        team = sql("SELECT home_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()[0]
        self.spelling(pid,"Alex First")
        known = dict(player_id="first", player_name="Alex First", shirt_number=8, vega_team_id=team, vega_match_id=mid)
        other = dict(known, player_id="second", shirt_number=7)
        sql("SET ROLE vega_collect")
        sql("SET vega.native_identity_batch='27897dd9-bfcd-4fe9-9aa4-a956e19041c8'")
        with patch("vega.panna.native_identity.pitch_player_spellings", side_effect=ValueError("inference failed")):
            with self.assertRaisesRegex(ValueError, "inference failed"):
                reconcile.reconcile_players_for_appearances(self.db, [known,other], {}, set())
        self.assertEqual(sql("SELECT count(*) FROM ops.native_identity_candidates").fetchone(), (0,))
        self.assertNotIn("first",reconcile.reconcile_players_for_appearances(self.db, [known], {}, set()))
        self.assertEqual(sql("SELECT provider_key,reason FROM ops.native_identity_candidates").fetchall(),
                         [("first","contradictory_lineup")])
        self.assertEqual(sql("SELECT entity_id FROM core.provider_ids WHERE provider_key='first'").fetchone(), (pid,))
