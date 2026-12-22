"""Regression cases for the blind replay, specified before its implementation.

The validator must detect a deliberately swapped answer without training on
it. A poisoned snapshot, aliases from Opta, or TM roster matches cannot
rescue a prediction. A held key, stale baseline, Reep owner, ambiguous
positive shirt, or Opta-owned lineup cannot be credited. No writes or
personal identifiers may escape the operator. Holding PostgreSQL open while
processing a large file exhausts the production idle-in-transaction timeout.
Capture all evidence and labels in one read-only snapshot. Parse and compare
outside it. Mutations committed during scoring must affect only the next run.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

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
                    "minutes_played": [90, 90],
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
            snapshot = self.engine.capture_native_validation(self.db)
        report = self.engine.validate_native(snapshot, **self.paths)
        payload = json.dumps(report)
        for private in ("private_", "Alice", "31001", "41001", "North Town"):
            self.assertNotIn(private, payload)
        return report

    def test_operator_never_holds_the_snapshot_during_files_or_predictions(self):
        from vega.panna import __main__ as cli, sync
        from test_pannadata_native_e2e import _asset_entry

        self.seal()
        assets = [_asset_entry("opta-latest", path) for path in self.paths.values()]
        original = self.engine._records
        predictions = self.engine._predict_players
        labels = self.engine._labels
        states = []

        def capture(conn, kind, keys):
            states.append((kind, self.sql("SHOW transaction_read_only").fetchone()[0],
                           self.sql("SHOW transaction_isolation").fetchone()[0]))
            return labels(conn, kind, keys)

        def inspect(*args):
            states.append(("records", self.db.info.transaction_status.name))
            yield from original(*args)

        def predict(*args):
            states.append(("predict", self.db.info.transaction_status.name))
            if self.db.info.transaction_status.name == "IDLE":
                # The fixed snapshot must still score the frozen predictions.
                self.sql("UPDATE core.entity_names SET source='opta' WHERE entity_type='player'")
            return predictions(*args)

        with patch.object(sync, "discover_github_assets", return_value=assets), \
                patch.object(self.engine, "_records", side_effect=inspect), \
                patch.object(self.engine, "_predict_players", side_effect=predict), \
                patch.object(self.engine, "_labels", side_effect=capture):
            report = cli._validate_native_assets(self.db, str(self.root / "operator"))
        self.assertTrue(report["ok"], report.get("error_code"))
        self.assertEqual(states, [("team", "on", "repeatable read"), ("player", "on", "repeatable read"),
                                  *[("records","IDLE")]*3, ("predict", "IDLE")])
        self.assertEqual(report["players"]["correct"], 2)
        self.assertEqual(self.validate()["players"]["correct"], 0)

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

    def test_disputed_participation_is_not_counted_as_an_independent_success(self):
        # A player with zero independent minutes must be withheld when the file
        # says they played. Ignore disputed minutes attributed to Opta itself.
        self.seal()
        self.sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'player_stats','ok')", (self.game,))
        self.sql("""INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
                   VALUES (%s,%s,31001,41001,0)""", (self.year, self.game))
        self.assertEqual(self.validate()["players"]["tested"], 1)
        self.sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'player_stats','opta')", (self.game,))
        self.assertEqual(self.validate()["players"]["tested"], 2)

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
                self.assertEqual(self.engine.validate_native(self.engine._snapshot(self.db), **self.paths)["players"]["correct"], 0)

    def test_requires_readonly_and_scoped_plan(self):
        with self.assertRaises(ValueError):
            self.engine.capture_native_validation(self.db)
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
                self.assertEqual(self.engine.validate_native(self.engine._snapshot(self.db), **self.paths)["teams"]["tested"],0)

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

    def calendar_files(self):
        # The calendar is independent even if Opta has replaced the summary
        # and provided every visible spelling. The only approved route to an
        # owner is the active PitchAPI key in each original calendar record.
        self.sql("UPDATE core.matches SET source='opta'")
        self.sql("UPDATE core.teams SET name='Poison C' WHERE id=31003")
        self.sql("UPDATE core.entity_names SET source='opta' WHERE entity_type='team'")
        self.sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'lineups','pitchapi')",
                 (self.game,))
        for old,new in (("pitch_private_m", "m_AAAAAA"), ("private_day_3", "m_BBBBBB"),
                        ("private_day_7", "m_CCCCCC"), ("pitch_private_n", "t_AAAAAA"),
                        ("pitch_private_s", "t_BBBBBB"), ("pitch_private_w", "t_CCCCCC")):
            self.sql("UPDATE core.provider_ids SET provider_key=%s WHERE provider='pitchapi' AND provider_key=%s",
                     (new,old))
        for key, days, home, away, name, rival, hs, vs in (
            ("m_AAAAAA", 0, "t_AAAAAA", "t_BBBBBB", "North Town", "South Town", 2, 1),
            ("m_BBBBBB", 3, "t_AAAAAA", "t_CCCCCC", "North Town", "West Town", 1, 0),
            ("m_CCCCCC", 7, "t_BBBBBB", "t_CCCCCC", "South Town", "West Town", 1, 0),
        ):
            self.sql("""INSERT INTO ops.independent_fixture_results
                       (match_key,match_date,home_key,away_key,home_name,away_name,home_score,away_score,
                        family,status,observed_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'league_matches','finished',now())""",
                     (key,self.day-timedelta(days=days),home,away,name,rival,hs,vs))

    def test_calendar_recovery_is_masked_with_no_export_or_writes(self):
        from vega.panna import native_schedule as history

        self.calendar_files()
        self.seal()
        def versions():
            return self.sql("SELECT xmin::text,* FROM ops.independent_fixture_results ORDER BY match_key").fetchall()
        before = versions()
        result = self.validate()
        self.assertEqual((result["teams"]["tested"], result["teams"]["correct"]), (3,3))
        self.assertEqual(result["players"]["correct"],2)
        self.assertEqual(result["club_evidence"]["calendar_eligible"],3)
        self.assertEqual(result["club_evidence"]["calendar_named_clubs"],3)
        for private in ("m_AAAAAA","t_BBBBBB","West Town"):
            self.assertNotIn(private,json.dumps(result))
        self.sql("UPDATE core.matches SET home_score=80,away_score=99,home_team_id=away_team_id,away_team_id=home_team_id")
        self.assertEqual(self.validate()["teams"],result["teams"])
        names = {}
        with self.db.transaction():
            self.sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            self.sql("SET LOCAL ROLE vega_collect")
            self.sql("SET LOCAL TIME ZONE 'America/Los_Angeles'")
            rows = history.historical_schedule(self.db,self.day,spellings=names)
        self.assertEqual(len(rows),3)
        self.assertEqual(names, {31001:{"North Town"},31002:{"South Town"},31003:{"West Town"}})
        self.assertEqual(versions(),before)
        plan = self.sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + history.CALENDAR_SQL,
                        (self.day-timedelta(days=539),self.day,100)).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"],0)
        self.assertEqual(plan["Actual Rows"],3)
        owners = self.sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + history.CALENDAR_KEYS_SQL,
                          (["m_AAAAAA"],["t_AAAAAA"],["t_BBBBBB"])).fetchone()[0][0]["Plan"]
        self.assertEqual(owners["Temp Written Blocks"],0)
        self.assertEqual(owners["Actual Rows"],1)

    def test_calendar_never_uses_held_or_unbound_sides_or_fixture_aliases(self):
        from vega.panna import native_schedule as history

        self.calendar_files()
        self.seal()
        for statement in (
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key='t_CCCCCC'",
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key IN ('m_BBBBBB','m_CCCCCC')",
            "UPDATE ops.independent_fixture_results SET away_key='t_DDDDDD' WHERE away_key='t_CCCCCC'",
            "UPDATE ops.independent_fixture_results SET status='withdrawn' WHERE away_key='t_CCCCCC'",
            "UPDATE ops.independent_fixture_results SET match_date=current_date-540 WHERE away_key='t_CCCCCC'",
            "UPDATE ops.independent_fixture_results SET match_date=current_date+1 WHERE away_key='t_CCCCCC'",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                VALUES ('team','pitchapi','t_CCCCCC','N','AMBIGUOUS','ignored')""",
            """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                VALUES ('match','pitchapi','m_BBBBBB','N','AMBIGUOUS','pending'),
                       ('match','pitchapi','m_CCCCCC','N','AMBIGUOUS','ignored')""",
            """INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
                VALUES ('team','opta','private_w',31003,'reep_bridge')""",
        ):
            with self.subTest(statement=statement), self.db.transaction(force_rollback=True):
                self.sql(statement)
                names = {}
                rows = history.historical_schedule(self.db,self.day,spellings=names)
                self.assertEqual(tuple(rows),((self.day,31001,31002,2,1),))
                self.assertNotIn(31003,names)
                self.assertEqual(self.engine.validate_native(self.engine._snapshot(self.db), **self.paths)["teams"]["tested"],0)

    def test_calendar_and_h2h_cannot_repeat_or_outvote_a_conflicting_result(self):
        # A conflicting H2H score with the same day and participants discredits
        # the calendar copy too, including a spelling found only in that copy.
        from vega.panna import native_schedule as history

        self.calendar_files()
        self.sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'h2h','ok')", (self.game,))
        self.sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'h2h','pitchapi')",
                 (self.game,))
        self.sql("""INSERT INTO core.match_h2h_meetings
                 (season_id,match_id,seq,kickoff_at,home_team_id,away_team_id,finished,home_score,away_score)
                 VALUES (%s,%s,0,%s,31001,31002,true,2,1)""",
                 (self.year,self.game,datetime.combine(self.day,datetime.min.time(),timezone.utc)))
        self.sql("UPDATE ops.independent_fixture_results SET home_name='Rare Alias' WHERE match_key='m_AAAAAA'")
        names = {}
        self.assertEqual(len(history.historical_schedule(self.db,self.day,spellings=names)),3)
        self.assertIn("Rare Alias",names[31001])
        self.sql("UPDATE core.match_h2h_meetings SET home_score=3 WHERE season_id=%s AND match_id=%s",
                 (self.year,self.game))
        names = {}
        self.assertEqual(len(history.historical_schedule(self.db,self.day,spellings=names)),2)
        self.assertNotIn("Rare Alias",names[31001])
        self.sql("""UPDATE ops.independent_fixture_results SET home_key='t_CCCCCC',away_key='t_AAAAAA',
                 match_date=%s WHERE match_key='m_CCCCCC'""", (self.day-timedelta(days=3),))
        names = {}
        self.assertFalse(history.historical_schedule(self.db,self.day,spellings=names))
        self.assertEqual(names,{})
