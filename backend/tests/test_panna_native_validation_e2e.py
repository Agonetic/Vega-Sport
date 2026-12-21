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
