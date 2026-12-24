"""Public history proof uses disposable matches and a fake HTTPS origin only.

A first roster snapshot is not a debut. An earlier played season disqualifies
a newcomer even if it lacks a public match key. A transfer needs the same
owner on both sides, a current club and an accepted, non-withdrawn move.
A missing baseline, reassignment, alias loss or a pending snapshot must never
produce a positive proof. Redirects, stale transfers and wrong public IDs fail
closed without printing private keys or holding a transaction during HTTP.
Unrelated registry keys must not be joined or spilled while selecting two
examples. Query cancellation must identify the failed stage without SQL.
"""
from datetime import date
import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from template_base import fresh, is_disposable_local_dsn
from vega.panna.identity_guard import baseline_report
from vega.panna.public_history import verify_public_history
from vega.store import Store

DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")


@unittest.skipUnless(DSN, "local PostgreSQL 18 required")
class PublicHistory(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        self.x = self.db.execute
        for season in ("2024/2025", "2025/2026"):
            Store(self.db).season(season)
        self.x("""
          INSERT INTO core.teams(id,name,is_national) VALUES (10,'Past',false),(11,'Now',false);
          INSERT INTO core.players(id,name) VALUES (20,'Debut'),(21,'Transfer'),(22,'Other');
          INSERT INTO core.competitions(id,name) VALUES (1,'League');
          INSERT INTO core.competition_seasons(id,competition_id,season_id) VALUES (1,1,2024),(2,1,2025);
          INSERT INTO core.matches(id,season_id,competition_season_id,home_team_id,away_team_id,status,source,match_date)
            VALUES (30,2024,1,10,11,'finished','pitchapi','2025-03-01'),
                   (31,2025,2,11,10,'finished','pitchapi','2025-08-01'),
                   (32,2025,2,11,10,'finished','pitchapi','2025-08-02');
          INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
            VALUES (2024,30,10,21,80),(2025,31,11,20,60),(2025,32,11,21,90);
          INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter)
            SELECT season_id,match_id,team_id,player_id,true FROM core.player_match_stats WHERE season_id IN (2024,2025);
          INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES
            ('player','opta','private_debut',20),('player','opta','private_move',21),
            ('player','pitchapi','p_AAAAAA',20),('player','pitchapi','p_BBBBBB',21),
            ('player','transfermarkt','99999',21),('team','opta','private_club',11),
            ('team','pitchapi','t_AAAAAA',10),('team','pitchapi','t_BBBBBB',11),
            ('match','pitchapi','m_AAAAAA',30),('match','pitchapi','m_BBBBBB',31),('match','pitchapi','m_CCCCCC',32);
          INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
            VALUES ('player',21,'Previous','previous','historical','opta');
          INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
            VALUES ('transfers','99999',1,now(),now());
          INSERT INTO core.player_transfers(player_id,transfer_date,from_team_id,to_team_id,kind,source,as_of,
                                            source_key,from_provider_club,to_provider_club,pending)
            VALUES (21,'2025-07-01',10,11,'transfer','transfermarkt','2025-08-03','111','555','666',false);
          INSERT INTO ops.native_squad_snapshots(observed_at,asset_sha256,memberships,clubs,evaluated_at)
            VALUES ('2025-08-04Z',repeat('a',64),2,1,now());
          INSERT INTO ops.native_squad_memberships(observed_at,player_key,club_key,league,source_season,season_id,
                              membership_type,player_id,team_id,decision,lineup_confirmed)
            VALUES ('2025-08-04Z','private_debut','private_club','A','2025/2026',2025,'club',20,11,'confirmed',true),
                   ('2025-08-04Z','private_move','private_club','A','2025/2026',2025,'club',21,11,'unresolved',false);
          SET ROLE vega_collect;
        """)
        self.calls = []
        self.failure = None
        self.http = patch("vega.panna.public_history.HTTPSConnection").start()
        self.addCleanup(patch.stopall)
        self.http.return_value.request.side_effect = self.request
        self.http.return_value.getresponse.side_effect = self.response

    def request(self, method, path, **kwargs):
        self.assertEqual(self.db.info.transaction_status.name, "IDLE")
        self.assertEqual(method, "GET")
        self.assertNotIn("private", path)
        self.assertNotIn("99999", path)
        self.assertEqual(self.http.call_args.args[0], "dngp6kh9jx2bl.cloudfront.net")
        self.assertLessEqual(self.http.call_args.kwargs["timeout"], 10)
        self.calls.append(path)

    def response(self):
        url = urlsplit(self.calls[-1])
        if url.path == "/api/players/p_BBBBBB/transfers":
            move = dict(date="2025-07-01", kind="transfer", to={"id": "t_BBBBBB"})
            move["from"] = {"id": "t_AAAAAA"}
            if self.failure == "withdrawn":
                move["absentSince"] = "2025-08-03"
            data = dict(id="p_BBBBBB", transfers=[move])
        else:
            self.assertEqual(url.path, "/api/read/player")
            args = parse_qs(url.query)
            self.assertEqual(args["detail"], ["summary"])
            pid, season = args["player"][0], args["season"][0]
            mid, tid, day, minutes = {
                ("p_AAAAAA", "2025/2026"): ("m_BBBBBB", "t_BBBBBB", "2025-08-01", 60),
                ("p_BBBBBB", "2024/2025"): ("m_AAAAAA", "t_AAAAAA", "2025-03-01", 80),
                ("p_BBBBBB", "2025/2026"): ("m_CCCCCC", "t_BBBBBB", "2025-08-02", 90),
            }[pid, season]
            row = dict(id=mid+":"+pid, matchId=mid, playerId=pid, teamId=tid, date=day, minutes=minutes)
            if self.failure == "wrong_owner":
                row["playerId"] = "p_XXXXXX"
            data = dict(meta=dict(actor=dict(kind="player", id=pid), currentSeason=season, appearancesLoaded=True),
                        appearances=[row])
        response = io.BytesIO(json.dumps({"data": data}).encode())
        response.status = 302 if self.failure == "redirect" else 200
        return response

    def run_check(self, expected):
        self.calls.clear()
        report = verify_public_history(self.db, since=date(2025, 7, 1), through=date(2025, 8, 2))
        self.assertEqual(report["status"], expected, report)
        self.assertEqual(report["ok"], expected == "verified")
        self.assertNotRegex(json.dumps(report), r"private_|99999|[pmt]_[ABC]{6}|Debut|Transfer|Previous")
        self.assertLessEqual(len(self.calls), 4)
        return report

    def test_historical_only_and_no_row_changes(self):
        self.run_check("no_evidence")
        self.assertEqual(self.calls, [])
        baseline_report(self.db, create=True)
        def rows():
            return [self.x(f"SELECT xmin::text,* FROM {t} ORDER BY 2,3").fetchall()
                    for t in ("core.provider_ids", "ops.native_squad_memberships", "core.player_transfers")]
        before = rows()
        result = self.run_check("verified")
        self.assertEqual(len(self.calls), 4)
        self.assertFalse(result["live_ingestion_proven"])
        self.assertTrue(result["newcomer"]["native_confirmed"])
        self.assertFalse(result["transfer"]["native_confirmed"])
        self.assertEqual(rows(), before)
        self.assertEqual(result, self.run_check("verified"))

    def test_missing_evidence_and_earlier_season(self):
        baseline_report(self.db, create=True)
        self.x("""INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
                  VALUES (2024,30,10,20,1);
                  UPDATE core.player_transfers SET absent_since='2025-08-03'""")
        self.run_check("no_evidence")
        self.assertEqual(self.calls, [])

    def test_scoped_sample_plan_at_registry_scale(self):
        from vega.panna.public_history import _POOL
        self.x("""RESET ROLE;
            INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
              SELECT 'player','opta','outside-'||i,i FROM generate_series(80001,160000) i;
            ANALYZE core.provider_ids;
            SET ROLE vega_collect""")
        baseline_report(self.db, create=True)
        self.x("RESET ROLE; ANALYZE ops.identity_baseline_keys; SET ROLE vega_collect; SET work_mem='4MB'")
        args = ('2025-08-04Z',date(2025,7,1),date(2025,8,2))
        plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+_POOL,args).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Actual Rows"],2)
        self.assertEqual(plan["Temp Written Blocks"],0)
        todo = [plan]
        while todo:
            p = todo.pop()
            todo.extend(p.get("Plans", []))
            if p.get("Relation Name") in {"provider_ids","identity_baseline_keys"}:
                work = (p["Actual Rows"] + p.get("Rows Removed by Filter",0))*p["Actual Loops"]
                self.assertLess(work,4096,(p["Relation Name"], p["Node Type"]))
        self.run_check("verified")

    def test_failed_sample_reports_only_stage_and_sqlstate(self):
        self.x("""RESET ROLE;
            CREATE FUNCTION pg_temp.cancel_sample() RETURNS int LANGUAGE plpgsql AS
            $$ BEGIN RAISE EXCEPTION 'private_secret' USING ERRCODE='57014'; END $$;
            SET ROLE vega_collect""")
        with patch("vega.panna.public_history._POOL", "SELECT pg_temp.cancel_sample(), %s::timestamptz, %s::date, %s::date"):
            report = self.run_check("failed")
        self.assertEqual(report["sqlstate"], "57014")
        self.assertEqual(report["stage"], "pool")
        self.assertNotIn("private_secret",str(report))

    def test_no_alias_or_owner_drift(self):
        baseline_report(self.db, create=True)
        self.x("""UPDATE core.provider_ids SET entity_id=22 WHERE provider_key='private_debut';
                  DELETE FROM core.entity_names WHERE entity_id=21""")
        self.run_check("no_evidence")
        self.assertEqual(self.calls, [])

    def test_redirect_missing_public_history_and_mismatch_fail_closed(self):
        baseline_report(self.db, create=True)
        for failure in ("redirect", "wrong_owner", "withdrawn"):
            self.failure = failure
            self.run_check("failed")
        self.http.return_value.getresponse.side_effect = TimeoutError("private_secret")
        self.run_check("failed")
