"""Regression cases for the blind replay, specified before its implementation.

The validator must detect a deliberately swapped answer without training on
it. A poisoned snapshot, aliases from Opta, or TM roster matches cannot
rescue a prediction. A held key, stale baseline, Reep owner, ambiguous
positive shirt, or Opta-owned lineup cannot be credited. No writes or
personal identifiers may escape the repeatable-read operator transaction.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
import unittest

from template_base import fresh, is_disposable_local_dsn
from test_pannadata_native_e2e import _write_parquet

DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")


@unittest.skipUnless(DSN, "disposable local PostgreSQL 18 required")
class NativeValidation(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("disposable local PostgreSQL required")
        from vega.panna import native_validation
        from vega.store import Store

        self.engine = native_validation
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        self.sql = self.db.execute
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        now = datetime.now(timezone.utc)
        self.year = now.year - int(now.month < 7)
        self.label = f"{self.year}/{self.year + 1}"
        Store(self.db).season(self.label)
        x = self.sql
        x("INSERT INTO core.teams(id,name) VALUES (31001,'Poison A'), (31002,'Poison B'),(31003,'West Town')")
        x("INSERT INTO core.players(id,name) VALUES (41001,'Poison A'), (41002,'Poison B')")
        cid = x("INSERT INTO core.competitions(name) VALUES ('Premier League') RETURNING id").fetchone()[0]
        edition = x(
            "INSERT INTO core.competition_seasons(competition_id,season_id) VALUES (%s,%s) RETURNING id",
            (cid, self.year),
        ).fetchone()[0]
        self.day = now.date()
        self.game = x(
            """INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                        status,source,home_score,away_score) VALUES (%s,%s,%s,31001,31002,'finished','pitchapi',2,1)
                        RETURNING id""",
            (edition, self.year, self.day),
        ).fetchone()[0]
        # No Panna match key is available for these two independent fixtures.
        for offset,home in ((3,31001),(7,31002)):
            rival = x("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                      status,source,home_score,away_score) VALUES (%s,%s,%s,%s,31003,'finished','pitchapi',1,0)
                      RETURNING id""",(edition,self.year,self.day-timedelta(days=offset),home)).fetchone()[0]
            x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                 VALUES ('match','pitchapi',%s,%s)""",(f'private_day_{offset}',rival))
        for kind, ident, key, name in (
            ("team", 31001, "private_n", "North Town"),
            ("team", 31002, "private_s", "South Town"),
            ("team", 31003, "private_w", None),
            ("player", 41001, "private_a", "Alice First"),
            ("player", 41002, "private_b", "Bob Second"),
            ("match", self.game, "private_m", None),
        ):
            x(
                """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                 VALUES (%s,'opta',%s,%s),(%s,'pitchapi',%s,%s)""",
                (kind, key, ident, kind, "pitch_" + key, ident),
            )
            if name:
                x(
                    """INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                     VALUES (%s,%s,%s,lower(%s),'source_spelling','pitchapi')""",
                    (kind, ident, name, name),
                )
        x("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'lineups','ok')", (self.game,))
        x(
            """INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number)
             VALUES (%s,%s,31001,41001,8),(%s,%s,31002,41002,9)""",
            (self.year, self.game, self.year, self.game),
        )
        x(
            """INSERT INTO ops.native_squad_snapshots(observed_at,asset_sha256,memberships,clubs,evaluated_at)
             VALUES (%s,repeat('a',64),3,3,now())""",
            (now,),
        )
        # Deliberately wrong derived IDs. Only the raw keys delimit the cohort.
        x(
            """INSERT INTO ops.native_squad_memberships(observed_at,player_key,club_key,league,source_season,season_id,
             membership_type,player_id,team_id,decision,tm_confirmed)
             VALUES (%s,'private_a','private_n','EPL',%s,%s,'club',41002,31002,'confirmed',true),
                    (%s,'private_b','private_s','EPL',%s,%s,'club',41001,31001,'confirmed',true),
                    (%s,'private_c','private_w','EPL',%s,%s,'club',NULL,NULL,'unresolved',false)""",
            (now, self.label, self.year, now, self.label, self.year, now, self.label, self.year),
        )
        self.files()

    def files(self, swapped=False, shirts=(8, 9)):
        names = ["Alice First", "Bob Second"]
        keys = ["private_b", "private_a"] if swapped else ["private_a", "private_b"]
        self.paths = dict(
            fixtures_path=_write_parquet(
                self.root,
                "opta_fixtures.parquet",
                {
                    "match_id": ["private_m","private_m2","private_m3","private_m"],
                    "season": [self.label]*4,
                    "competition": ["EPL"]*4,
                    "match_date": [self.day,self.day-timedelta(days=3),self.day-timedelta(days=7),self.day],
                    "home_team_id": ["private_n","private_n","private_s","private_n"],
                    "away_team_id": ["private_s","private_w","private_w","private_s"],
                    "home_score": [2,1,1,2],
                    "away_score": [1,0,0,1],
                    "home_team": ["North Town","North Town","South Town","North Town"],
                    "away_team": ["South Town","West Town","West Town","South Town"],
                    "match_status": ["Played"]*4,
                },
            ),
            lineups_path=_write_parquet(
                self.root,
                "opta_lineups.parquet",
                {
                    "match_id": ["private_m"] * 2,
                    "team_id": ["private_n", "private_s"],
                    "player_id": keys,
                    "player_name": names,
                    "shirt_number": list(shirts),
                },
            ),
            bio_path=_write_parquet(
                self.root,
                "opta_players.parquet",
                {"player_id": keys, "player_name": names, "dob": ["1990-01-01"] * 2, "dob_source": ["reep"] * 2},
            ),
        )

    def seal(self):
        with self.db.transaction():
            self.sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            self.sql("SELECT ops.freeze_identity()")

    def validate(self):
        with self.db.transaction():
            self.sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            self.sql("SET LOCAL ROLE vega_collect")
            report = self.engine.validate_native(self.db, **self.paths)
        payload = json.dumps(report)
        for private in ("private_", "Alice", "31001", "41001", "North Town"):
            self.assertNotIn(private, payload)
        return report

    def test_masked_labels_unchanged_under_poisoned_derived_ids_and_swapped_inputs_fail(self):
        self.seal()
        before = self.sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY 2,3,4").fetchall()
        clean = self.validate()
        for kind in ("teams", "players"):
            self.assertEqual((clean[kind]["correct"], clean[kind]["wrong"]), (2, 0))
        self.assertEqual(clean, self.validate())
        self.files(swapped=True)
        wrong = self.validate()
        self.assertEqual((wrong["status"], wrong["players"]["wrong"]), ("mismatch", 2))
        self.assertFalse(wrong["ok"])
        self.assertEqual(before, self.sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY 2,3,4").fetchall())

    def test_ambiguity_and_missing_shirt_abstain(self):
        self.seal()
        self.sql("INSERT INTO core.players(id,name) VALUES (41003,'Alice First')")
        self.sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('player','pitchapi','pitch_extra',41003)""")
        self.sql("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                   VALUES ('player',41003,'Alice First','alice first','source_spelling','pitchapi')""")
        self.sql(
            """INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number)
                   VALUES (%s,%s,31001,41003,8)""",
            (self.year, self.game),
        )
        self.files(shirts=(8, None))
        report = self.validate()
        self.assertEqual(report["players"]["ambiguous"], 1)
        self.assertEqual(report["players"]["correct"], 0)
        self.assertFalse(report["ok"])

    def test_missing_baseline_pending_snapshot_and_derived_provenance(self):
        self.assertFalse(self.validate()["ok"])
        self.seal()
        for statement in (
            "UPDATE ops.native_squad_snapshots SET evaluated_at=NULL",
            "UPDATE core.entity_names SET source='opta' WHERE entity_type='player'",
            f"INSERT INTO ops.family_provenance(match_id,family,provider) VALUES ({self.game},'lineups','opta')",
            """INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
                 VALUES ('player','opta','private_a',41001,'reep_bridge'),('player','opta','private_b',41002,'reep_bridge')""",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                 VALUES ('player','opta','private_a','N','AMBIGUOUS','ignored'),
                        ('player','opta','private_b','N','AMBIGUOUS','ignored')""",
        ):
            with self.subTest(statement=statement), self.db.transaction(force_rollback=True):
                self.sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                self.sql(statement)
                self.assertEqual(self.engine._validate(self.db, **self.paths)["players"]["correct"], 0)

    def test_requires_readonly_and_scoped_plan(self):
        with self.assertRaises(ValueError):
            self.engine.validate_native(self.db, **self.paths)
        self.assertGreaterEqual(self.db.info.server_version, 180000)
        plan = self.sql(
            "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + self.engine.LINEUP_SQL, (self.year, [self.game])
        ).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"], 0)

        def walk(node):
            yield node
            for child in node.get("Plans", []):
                yield from walk(child)

        for node in walk(plan):
            if node.get("Relation Name", "").startswith("lineup_players_"):
                self.assertTrue(node["Relation Name"].endswith(str(self.year)))
                self.assertLessEqual(node["Actual Rows"], 2)

    def test_schedule_vote_does_not_override_an_ambiguous_club_name(self):
        # The schedule may point at one home club while a second observed
        # club has the same spelling. Native reconciliation requires both
        # the name and the score/opponent vote to be independently unique.
        self.sql("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                    VALUES ('team',31002,'North Town','north town','source_spelling','pitchapi')""")
        self.seal()
        result = self.validate()
        # The second claimant is blocked even when its own schedule is unique.
        self.assertEqual((result["teams"]["ambiguous"], result["teams"]["correct"]), (2, 0))

    def test_one_opponent_repeated_or_held_cannot_certify_any_team(self):
        # A duplicate raw fixture for a single qualified opponent must never
        # substitute for a second independently bound club.
        self.seal()
        self.sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                    VALUES ('team','opta','private_w','N','AMBIGUOUS','ignored')""")
        result = self.validate()
        self.assertEqual((result["teams"]["tested"], result["players"]["correct"]),(0,2))
        self.assertFalse(result["ok"])

    def historical_files(self):
        # The parent fixture stores Opta data. Only PitchAPI's independent
        # earlier meetings can identify these sides, including the last day
        # of the 540-day interval. Old meetings must not widen player replay.
        self.sql("UPDATE core.matches SET source='opta'")
        self.sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'lineups','pitchapi')",
                 (self.game,))
        self.parents = dict(self.sql("""SELECT provider_key,entity_id FROM core.provider_ids
            WHERE entity_type='match' AND provider='pitchapi'""").fetchall())
        self.nw = self.parents["private_day_3"]
        self.sw = self.parents["private_day_7"]
        self.sql("UPDATE core.matches SET match_date=%s WHERE id=%s", (self.day-timedelta(days=539), self.nw))
        self.sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                    VALUES ('match','opta','private_m2',%s)""", (self.nw,))
        for parent in (self.game, self.nw, self.sw):
            self.sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'h2h','ok')", (parent,))
            self.sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'h2h','pitchapi')",
                     (parent,))
        for parent, seq, days, home, away, hs, vs in (
            (self.game, 0, 174, 31001, 31002, 2, 1),
            (self.game, 1, 174, 31001, 31002, 2, 1),  # duplicate observation
            (self.game, 2, 150, 31001, 31002, 2, 1),  # another game, same opponent
            (self.nw, 0, 539, 31001, 31003, 1, 0),
            (self.sw, 0, 182, 31002, 31003, 1, 0),
            (self.sw, 1, 540, 31002, 31003, 1, 0),    # outside window
            (self.sw, 2, -1, 31002, 31003, 1, 0),     # future report
            (self.sw, 3, 10, 31002, 31002, 1, 0),     # invalid self-opponent
        ):
            self.sql("""INSERT INTO core.match_h2h_meetings
                     (season_id,match_id,seq,kickoff_at,home_team_id,away_team_id,finished,home_score,away_score)
                     VALUES (%s,%s,%s,%s,%s,%s,true,%s,%s)""",
                     (self.year,parent,seq,datetime.combine(self.day-timedelta(days=days),
                      datetime.min.time(), timezone.utc).replace(hour=23),home,away,hs,vs))
        self.paths["fixtures_path"] = _write_parquet(self.root, "opta_fixtures.parquet", {
            "match_id": ["private_m","blind_1","blind_2","private_m2","blind_3"],
            "match_date": [self.day-timedelta(days=d) for d in (0,174,150,539,182)],
            "home_team_id": ["private_n"]*4 + ["private_s"],
            "away_team_id": ["private_s"]*3 + ["private_w"]*2,
            "home_score": [2,2,2,1,1], "away_score": [1,1,1,0,0],
            "home_team": ["North Town"]*4 + ["South Town"],
            "away_team": ["South Town"]*3 + ["West Town"]*2,
        })

    def test_blind_historical_meetings_recover_clubs_but_leave_player_window_intact(self):
        self.historical_files()
        self.seal()
        def versions():
            return self.sql("""SELECT xmin::text,* FROM core.match_h2h_meetings
                                WHERE season_id=%s AND match_id=ANY(%s) ORDER BY match_id,seq""",
                            (self.year,[self.game,self.nw,self.sw])).fetchall()
        before = versions()
        result = self.validate()
        self.assertEqual((result["teams"]["correct"], result["teams"]["wrong"]), (2,0))
        self.assertEqual((result["players"]["correct"], result["anchored_fixtures"]), (2,1))
        self.assertEqual((result["limits"]["lookback_days"],result["limits"]["club_lookback_days"]), (90,540))
        self.assertEqual(result["club_evidence"]["h2h_eligible"],4)
        self.assertEqual(result["club_evidence"]["h2h_duplicates"],1)
        self.assertEqual(result["club_evidence"]["two_opponents_and_name"],2)
        self.assertEqual(self.validate(), result)
        self.assertEqual(versions(),before)
        # Changes to canonical Opta scores cannot supply or remove a vote.
        self.sql("UPDATE core.matches SET home_score=77,away_score=88")
        self.assertEqual(self.validate()["teams"], result["teams"])

    def test_repeated_opponents_held_or_legacy_keys_and_non_pitch_provenance_abstain(self):
        self.historical_files()
        self.seal()
        self.assertEqual(self.validate()["teams"]["correct"], 2)
        for statement in (
            "UPDATE ops.family_provenance SET provider='opta' WHERE family='h2h'",
            "DELETE FROM ops.family_provenance WHERE family='h2h'",
            "UPDATE ops.family_state SET status='unavailable' WHERE family='h2h'",
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key='pitch_private_w'",
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key='pitch_private_m'",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                VALUES ('match','pitchapi','pitch_private_m','N','AMBIGUOUS','ignored')""",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                VALUES ('team','pitchapi','pitch_private_w','N','AMBIGUOUS','ignored')""",
            """INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
                VALUES ('team','opta','private_w',31003,'reep_bridge')""",
            "UPDATE core.entity_names SET source='opta' WHERE entity_type='team'",
            "UPDATE core.match_h2h_meetings SET finished=false WHERE away_team_id=31003",
        ):
            with self.subTest(statement=statement), self.db.transaction(force_rollback=True):
                self.sql(statement)
                self.assertEqual(self.engine._validate(self.db, **self.paths)["teams"]["tested"],0)

    def test_contradictions_are_vetoed_before_counting_distinct_rivals(self):
        self.historical_files()
        self.seal()
        self.sql("""INSERT INTO core.match_h2h_meetings
            (season_id,match_id,seq,kickoff_at,home_team_id,away_team_id,finished,home_score,away_score)
            SELECT season_id,match_id,seq+20,kickoff_at,home_team_id,away_team_id,true,5,0
            FROM core.match_h2h_meetings WHERE season_id=%s AND match_id=ANY(%s) AND seq=0""",
            (self.year,[self.nw,self.sw]))
        result = self.validate()
        self.assertEqual(result["teams"]["tested"],0)
        self.assertEqual(result["club_evidence"]["h2h_conflicts"],2)
        self.assertEqual(result["club_evidence"]["h2h_eligible"],2)
        self.assertEqual(result["players"]["correct"],2)

    def test_meeting_queries_are_bounded_and_prune_other_seasons(self):
        self.historical_files()
        from vega.panna import native_schedule as history

        def walk(node):
            yield node
            for child in node.get("Plans", []):
                yield from walk(child)

        def plan(query, args):
            return self.sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, args).fetchone()[0][0]["Plan"]
        start = self.day - timedelta(days=539)
        for query,args in (
            (history.PARENT_SQL,(self.year,start,self.day,4096)),
            (history.MEETING_SQL,(self.year,[self.game,self.nw,self.sw],start,self.day)),
            (history.SIDE_SQL,([31001,31002,31003],)),
        ):
            root = plan(query,args)
            self.assertEqual(root["Temp Written Blocks"],0)
            self.assertLessEqual(root["Actual Rows"],8)
            for node in walk(root):
                name = node.get("Relation Name", "")
                if name.startswith("match_h2h_meetings"):
                    self.assertTrue(name.endswith(str(self.year)),name)
                    self.assertLessEqual(node["Actual Rows"],8)
        metrics = {}
        with self.db.transaction():
            self.sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            self.sql("SET LOCAL ROLE vega_collect")
            rows = tuple(history.historical_schedule(self.db,self.day,metrics=metrics))
        self.assertEqual(len(rows),4)
        self.assertIn((start,31001,31003,1,0),rows)
        self.assertEqual(len(set(rows)),len(rows))
        self.assertEqual(metrics["h2h_eligible"],len(rows))
