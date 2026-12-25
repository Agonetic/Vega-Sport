"""PG18 observation history, from HTTP response to immutable T-60 evidence.

Failure modes: mistaking header, quota or database time for provider publication,
losing metadata-only changes, deduplicating a bad XI into a good one, reviving a
withdrawn side, or backdating a slow insert. An unchanged fixture needs a first
revision, without rewriting it, blocking ingestion or scanning the whole archive.
Retired aliases, merged players and a newer link must not stand in for the
independently dated player identity used at the original publication.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from vega import ml_observations  # noqa: E402
from vega.normalize import EntityRef, NormalizedFamily  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")


def evidence(team_id, side, players):
    return dict(
        side=side,
        source_player_ids={str(i): f"p_{i:06d}" for i in players},
        positions={str(i): {"team_id": team_id, "side": side, "position_id": 11 if i == players[0] else 34,
                            "is_goalkeeper": i == players[0]} for i in players},
    )


class ObservationPureLogicTest(unittest.TestCase):
    def test_kickoff_precision_never_invents_midnight_utc(self):
        ko = datetime(2027, 1, 2, 15, 0, tzinfo=timezone.utc)
        self.assertEqual(ml_observations.classify_kickoff_precision("2027-01-02", ko), ("exact", date(2027, 1, 2), ko))
        self.assertEqual(ml_observations.classify_kickoff_precision("2027-01-02", None), ("date_only", date(2027, 1, 2), None))
        self.assertEqual(ml_observations.classify_kickoff_precision(None, None), ("missing", None, None))
        with self.assertRaises(ValueError):
            ml_observations.classify_kickoff_precision("2027-01-02", datetime(2027, 1, 2, 15, 0))

    def test_lineup_hash_is_canonical_and_order_independent(self):
        h1 = ml_observations.compute_lineup_hash(
            confirmation_status="confirmed",
            starter_ids=[11, 2, 5, 1, 3, 4, 6, 7, 8, 9, 10],
            bench_ids=[14, 12, 13],
        )
        h2 = ml_observations.compute_lineup_hash(
            confirmation_status="confirmed",
            starter_ids=[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
            bench_ids=[12, 13, 14],
        )
        h3 = ml_observations.compute_lineup_hash(
            confirmation_status="probable",
            starter_ids=[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
            bench_ids=[12, 13, 14],
        )
        self.assertEqual(len(h1), 32)
        self.assertEqual(h1, h2)
        self.assertNotEqual(h1, h3)


@required(DSN and psycopg, "requires disposable local agg DB (VEGA_V2_AGG_TEST_DSN) and psycopg")
class MlObservationsPgTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        from template_base import fresh

        cls.db = fresh(DSN)

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("RESET ROLE")
        cls.db.execute("DROP SCHEMA IF EXISTS ml_shadow,api,ops,agg,core CASCADE")
        cls.db.close()

    def setUp(self):
        self.db.execute("RESET ROLE")

    def tearDown(self):
        self.db.execute("RESET ROLE")

    def test_only_live_opta_roots_can_be_pinned_and_retries_keep_the_original(self):
        x = self.db.execute
        sha = hashlib.sha256(b"immutable-map").digest()
        with self.db.transaction(force_rollback=True):
            x("""INSERT INTO core.players(id,name) VALUES (31001,'original'),(31002,'merged');
                 UPDATE core.players SET merged_into=31001 WHERE id=31002""")
            before = x("SELECT clock_timestamp()").fetchone()[0]
            x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at,is_current)
                 VALUES ('player','opta',repeat('a',24),31001,%s,true),
                        ('player','opta',repeat('b',24),31001,%s,false),
                        ('player','opta',repeat('c',24),31002,%s,true)""", (before,)*3)
            ids = [31001, 31002]
            x("SET LOCAL ROLE vega_ml_inference")
            self.assertEqual(ml_observations.current_opta_players(self.db, ids), {31001: ("a"*24, before)})
            x("SET LOCAL ROLE vega_ml_writer")
            x("SELECT ml_shadow.bind_opta_players(%s,%s)", (sha, ids))
            stamp = x("SELECT clock_timestamp()").fetchone()[0]
            x("RESET ROLE")
            x("""UPDATE core.provider_ids SET provider_key=repeat('d',24),updated_at=clock_timestamp()
                 WHERE entity_type='player' AND provider='opta' AND entity_id=31001 AND is_current""")
            x("SET LOCAL ROLE vega_ml_writer")
            x("SELECT ml_shadow.bind_opta_players(%s,%s)", (sha, ids))
            self.assertEqual(ml_observations.bound_opta_players(self.db, ids, sha, stamp), {31001: ("a"*24, before)})
            self.assertEqual(ml_observations.bound_opta_players(self.db, ids, sha, before), {})

    def _seed_edition(self, store) -> tuple[int, int]:
        with self.db.transaction():
            sid = store.season("2026/2027")
        self.db.execute("INSERT INTO core.competitions(id, name, kind) VALUES (9101, 'Obs League', 'league') ON CONFLICT DO NOTHING")
        self.db.execute(
            "INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) "
            "VALUES (9101, 9101, %s, '2026/2027', true) ON CONFLICT DO NOTHING",
            (sid,),
        )
        return sid, 9101

    def test_1_store_hooks_capture_schedule_revisions_and_lineup_observations_under_vega_collect(self):
        from vega.store import Store

        self.db.execute("SET ROLE vega_collect")
        store = Store(self.db)
        self.assertTrue(store._has_ml_observations)
        sid, eid = self._seed_edition(store)

        ko_1 = datetime(2027, 1, 3, 16, 30, tzinfo=timezone.utc)
        ko_2 = datetime(2027, 1, 4, 19, 45, tzinfo=timezone.utc)

        def match_batch(kickoff, status="not_started"):
            return NormalizedFamily(
                references=[
                    EntityRef("team", "t_obsh01", {"name": "Obs Home"}),
                    EntityRef("team", "t_obsa01", {"name": "Obs Away"}),
                ],
                rows={
                    "core.matches": [
                        {
                            "id": "m_obs001",
                            "home_team_id": "t_obsh01",
                            "away_team_id": "t_obsa01",
                            "status": status,
                            "match_date": kickoff.date().isoformat(),
                            "kickoff_at": kickoff,
                        }
                    ]
                },
            )

        mid = store.save_matches(match_batch(ko_1), eid)[0]
        # Repeat identical save must produce 0 additional schedule revisions.
        self.assertEqual(store.save_matches(match_batch(ko_1), eid), [mid])
        revs = self.db.execute(
            "SELECT schedule_revision, kickoff_precision, scheduled_kickoff_at "
            "FROM ml_shadow.fixture_schedule_revisions WHERE season_id = %s AND match_id = %s ORDER BY schedule_revision",
            (sid, mid),
        ).fetchall()
        self.assertEqual(len(revs), 1)
        self.assertEqual(revs[0][:2], (1, "exact"))
        self.assertEqual(revs[0][2].astimezone(timezone.utc), ko_1)

        # Kickoff reschedule appends schedule_revision = 2 while preserving revision 1 immutably.
        store.save_matches(match_batch(ko_2), eid)
        revs_after = self.db.execute(
            "SELECT schedule_revision, scheduled_kickoff_at "
            "FROM ml_shadow.fixture_schedule_revisions WHERE season_id = %s AND match_id = %s ORDER BY schedule_revision",
            (sid, mid),
        ).fetchall()
        self.assertEqual([r[0] for r in revs_after], [1, 2])
        self.assertEqual(revs_after[0][1].astimezone(timezone.utc), ko_1)
        self.assertEqual(revs_after[1][1].astimezone(timezone.utc), ko_2)

        # Save lineups via Store.save_family under vega_collect -> appends lineup_observations.
        home_players = [EntityRef("player", f"p_h{i:05d}", {"name": f"Home {i}"}) for i in range(1, 13)]
        away_players = [EntityRef("player", f"p_a{i:05d}", {"name": f"Away {i}"}) for i in range(1, 13)]

        def lineup_batch(confirmed: bool, bench_swap: bool = False):
            lp_rows = []
            for i in range(1, 13):
                is_starter = (i <= 11) if not bench_swap else (i != 11)
                lp_rows.append({"team_id": "t_obsh01", "player_id": f"p_h{i:05d}", "is_starter": is_starter})
                lp_rows.append({"team_id": "t_obsa01", "player_id": f"p_a{i:05d}", "is_starter": i <= 11})
            return NormalizedFamily(
                references=[*home_players, *away_players],
                rows={
                    "core.lineups": [
                        {"team_id": "t_obsh01", "side": "home", "confirmed": confirmed, "formation": "4-3-3"},
                        {"team_id": "t_obsa01", "side": "away", "confirmed": confirmed, "formation": "4-4-2"},
                    ],
                    "core.lineup_players": lp_rows,
                },
            )

        self.assertTrue(store.save_family(mid, "lineups", lineup_batch(confirmed=False)))
        # Identical replay is a 0-insert no-op.
        self.assertFalse(store.save_family(mid, "lineups", lineup_batch(confirmed=False)))
        # Confirmation + starter change appends source_revision = 2.
        self.assertTrue(store.save_family(mid, "lineups", lineup_batch(confirmed=True, bench_swap=True)))

        obs_rows = self.db.execute(
            """SELECT team_id, source_revision, confirmation_status, cardinality(starter_ids), cardinality(bench_ids)
               FROM ml_shadow.lineup_observations
               WHERE season_id = %s AND match_id = %s
               ORDER BY team_id, source_revision""",
            (sid, mid),
        ).fetchall()
        self.assertEqual(len(obs_rows), 4)
        self.assertEqual([r[1] for r in obs_rows], [1, 2, 1, 2])
        self.assertEqual([r[2] for r in obs_rows], ["unconfirmed", "confirmed", "unconfirmed", "confirmed"])
        self.assertTrue(all(r[3] == 11 and r[4] == 1 for r in obs_rows))

    def test_2_gate_b_prefix_invariance_immutability_archive_guard_and_explain(self):
        t_kickoff = datetime.now(timezone.utc) + timedelta(hours=3)
        t60 = t_kickoff - timedelta(minutes=60)
        sid, mid, home_tid, away_tid = 2026, 991001, 501, 502

        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            # Home team: probable at T-120, confirmed published at T-70 and received at T-65 (ADMISSIBLE at T-60!).
            ml_observations.record_lineup_observation(
                self.db,
                season_id=sid,
                match_id=mid,
                team_id=home_tid,
                **evidence(home_tid, "home", range(1, 14)),
                confirmation_status="probable",
                starter_ids=list(range(1, 12)),
                bench_ids=[12, 13],
                observed_at=t_kickoff - timedelta(minutes=120),
                published_at=t_kickoff - timedelta(minutes=120),
                received_at=t_kickoff - timedelta(minutes=120),
            )
            ml_observations.record_lineup_observation(
                self.db,
                season_id=sid,
                match_id=mid,
                team_id=home_tid,
                **evidence(home_tid, "home", range(1, 14)),
                confirmation_status="confirmed",
                starter_ids=list(range(1, 12)),
                bench_ids=[12, 13],
                observed_at=t_kickoff - timedelta(minutes=65),
                published_at=t_kickoff - timedelta(minutes=70),
                received_at=t_kickoff - timedelta(minutes=65),
            )
            # Away team: published at T-65, BUT received by Agonetic late at T-50 (INADMISSIBLE at T-60!).
            ml_observations.record_lineup_observation(
                self.db,
                season_id=sid,
                match_id=mid,
                team_id=away_tid,
                **evidence(away_tid, "away", range(21, 34)),
                confirmation_status="confirmed",
                starter_ids=list(range(21, 32)),
                bench_ids=[32, 33],
                observed_at=t_kickoff - timedelta(minutes=50),
                published_at=t_kickoff - timedelta(minutes=65),
                received_at=t_kickoff - timedelta(minutes=50),
            )

        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            home_before = ml_observations.get_admissible_lineup_as_of(
                self.db, season_id=sid, match_id=mid, team_id=home_tid, deadline_at=t60
            )
            away_before = ml_observations.get_admissible_lineup_as_of(
                self.db, season_id=sid, match_id=mid, team_id=away_tid, deadline_at=t60
            )
        self.assertTrue(home_before["admissible"])
        self.assertFalse(away_before["admissible"])
        self.assertEqual(away_before["reason"], "NO_OBSERVATION_BY_DEADLINE")

        # Gate B prefix-mutation check: a late injury swap arrives after T-60 (T-20).
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            ml_observations.record_lineup_observation(
                self.db,
                season_id=sid,
                match_id=mid,
                team_id=home_tid,
                **evidence(home_tid, "home", range(1, 14)),
                confirmation_status="confirmed",
                starter_ids=[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
                bench_ids=[11, 13],
                observed_at=t_kickoff - timedelta(minutes=20),
                published_at=t_kickoff - timedelta(minutes=22),
                received_at=t_kickoff - timedelta(minutes=20),
            )

        # Querying at T-60 again MUST yield the exact byte-identical pre-deadline result!
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            home_after = ml_observations.get_admissible_lineup_as_of(
                self.db, season_id=sid, match_id=mid, team_id=home_tid, deadline_at=t60
            )
            away_after_late = ml_observations.get_admissible_lineup_as_of(
                self.db, season_id=sid, match_id=mid, team_id=away_tid, deadline_at=t_kickoff - timedelta(minutes=45)
            )
        self.assertEqual(home_after, home_before, "Gate B violated: late observation altered T-60 admissibility")
        self.assertTrue(away_after_late["admissible"], "away lineup becomes admissible only after received_at")

        # Immutability: UPDATE & DELETE blocked for both vega_ml_writer/vega_collect (role) and postgres (trigger).
        for role in ("vega_ml_writer", "vega_collect"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with self.db.transaction():
                    self.db.execute(f"SET LOCAL ROLE {role}")
                    self.db.execute("DELETE FROM ml_shadow.lineup_observations WHERE match_id = %s", (mid,))
        with self.assertRaises(psycopg.errors.RestrictViolation):
            with self.db.transaction():
                self.db.execute("DELETE FROM ml_shadow.lineup_observations WHERE match_id = %s", (mid,))

        # Archive removal guard rejects tombstoned match_id.
        self.db.execute(
            "INSERT INTO ops.archive_removals(kind, id, season_id) VALUES ('match', 888777, 2026) ON CONFLICT DO NOTHING"
        )
        with self.assertRaises(psycopg.errors.ForeignKeyViolation):
            with self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_ml_writer")
                ml_observations.record_schedule_revision(
                    self.db,
                    season_id=2026,
                    match_id=888777,
                    competition_season_id=None,
                    source="pitchapi",
                    status="not_started",
                    match_date="2027-01-10",
                    scheduled_kickoff_at=t_kickoff,
                    home_team_id=home_tid,
                    away_team_id=away_tid,
                )

        # vega_read is denied both observation tables.
        for tbl in ("ml_shadow.fixture_schedule_revisions", "ml_shadow.lineup_observations"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with self.db.transaction():
                    self.db.execute("SET LOCAL ROLE vega_read")
                    self.db.execute(f"SELECT 1 FROM {tbl} LIMIT 1")

    def test_worker_http_receipt_publication_only_changes_and_disappearance(self):
        from vega.jobs import claim, enqueue
        from vega.pitchapi import PitchClient
        from vega.store import Store
        from vega.worker import Worker

        self.db.execute("SET ROLE vega_collect")
        store = Store(self.db)
        sid, eid = self._seed_edition(store)
        now = datetime.now(timezone.utc)
        deadline = now + timedelta(minutes=5)
        home = {"id": "t_http01", "name": "HTTP Home"}
        away = {"id": "t_http02", "name": "HTTP Away"}
        mid = store.save_matches(NormalizedFamily(
            references=[EntityRef("team", team["id"], {"name": team["name"]}) for team in (home, away)],
            rows={"core.matches": [dict(id="m_http01", home_team_id=home["id"], away_team_id=away["id"],
                                        kickoff_at=deadline + timedelta(hours=1), status="not_started")]},
        ), eid)[0]
        ht, at = self.db.execute("SELECT home_team_id, away_team_id FROM core.matches WHERE id=%s", (mid,)).fetchone()

        def side(prefix):
            players = [dict(player_id=f"p_{prefix}{i:05d}", name=f"{prefix} {i}", position_id=11 if i == 1 else 34)
                       for i in range(1, 13)]
            return dict(confirmed=True, starters=players[:11], subs=players[11:])

        data = dict(match_id="m_http01", home_team=home, away_team=away, home=side("x"), away=side("y"),
                    updated_at=now.isoformat())
        envelope = {"data": data, "timestamp": now.isoformat()}
        header_at = now - timedelta(minutes=3)

        def transport(request, timeout):
            self.assertTrue(request.full_url.endswith("/matches/m_http01/lineups"))
            return (404 if "error" in envelope else 200, {"Date": now.isoformat()},
                    json.dumps(envelope).encode(), header_at)

        client = PitchClient("pk_test_synthetic", interval=0, retries=0, transport=transport)
        worker = Worker(store, client)

        def fetch():
            enqueue(self.db, "details", "lineups", entity_type="match", entity_id=mid)
            worker.details(claim(self.db, "details", family="lineups"))

        def lookup(team=ht, cutoff=deadline):
            return ml_observations.get_admissible_lineup_as_of(
                self.db, season_id=sid, match_id=mid, team_id=team, deadline_at=cutoff)

        fetch()
        missing = lookup()
        self.assertFalse(missing["admissible"])
        self.assertEqual(missing["reason"], "MISSING_PROVIDER_PUBLICATION")
        self.assertIsNone(missing["provider_published_at"])
        self.assertGreaterEqual(missing["collector_received_at"], now)
        # The transport emits the attempt after receiving the body and before
        # Worker logs it, hydrates identities and enters Store's transaction.
        self.assertLessEqual(missing["collector_received_at"], worker._events[0]["fetched_at"])
        self.assertLessEqual(missing["collector_received_at"], missing["db_recorded_at"])
        self.assertEqual(missing["collector_received_at"], lookup(at)["collector_received_at"])
        self.assertFalse(lookup(cutoff=header_at)["admissible"])
        before = self.db.execute("SELECT revision FROM core.matches WHERE id=%s", (mid,)).fetchone()
        published = now - timedelta(minutes=8)
        data["home"]["published_at"] = published.isoformat()
        data["away"]["published_at"] = "2026-01-01T10:00:00"  # ambiguous timezone
        fetch()
        first = lookup()
        self.assertTrue(first["admissible"], first["reason"])
        self.assertIsNone(lookup(at)["provider_published_at"])
        self.assertEqual((first["source_revision"], first["provider_published_at"]), (2, published))
        self.assertEqual(first["published_at"], published)
        self.assertEqual(first["received_at"], first["collector_received_at"])
        self.assertEqual(len(first["payload_sha256"]), 32)
        self.assertEqual(first["lineup_hash"], first["payload_sha256"])
        payload = {k: first[k] for k in ("source", "side", "confirmation_status", "starter_ids",
                                          "bench_ids", "source_player_ids", "positions")}
        payload.update(season_id=sid, match_id=mid, team_id=ht, provider_published_at=published.isoformat())
        self.assertEqual(first["payload_sha256"],
                         hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).digest())
        self.assertNotEqual(first["payload_sha256"], missing["payload_sha256"])
        keeper = str(store.resolve("player", "p_x00001"))
        self.assertEqual(first["source_player_ids"][keeper], "p_x00001")
        self.assertEqual(len(first["source_player_ids"]), 12)
        self.assertTrue(first["positions"][keeper]["is_goalkeeper"])
        self.assertEqual(first["positions"][keeper]["position_id"], 11)
        self.assertEqual(first["positions"][keeper]["side"], "home")
        fetch()
        self.assertEqual(lookup(), first)
        self.assertEqual(self.db.execute("SELECT revision FROM core.matches WHERE id=%s", (mid,)).fetchone(), before)

        # A dropped duplicate is invisible to core's first-entry-wins fingerprint.
        data["home"]["starters"].append(data["home"]["starters"][0])
        fetch()
        self.assertFalse(lookup()["admissible"])
        data["home"]["starters"].pop()
        data["away"]["subs"].append(data["home"]["starters"][0])
        fetch()
        self.assertFalse(lookup()["admissible"])
        data["away"]["subs"].pop()
        data["home"]["starters"][1]["team_id"] = away["id"]
        fetch()
        self.assertFalse(lookup()["admissible"])
        del data["home"]["starters"][1]["team_id"]
        data["home"]["starters"][0]["position_id"] = 33
        fetch()
        self.assertFalse(lookup()["admissible"])
        data["home"]["starters"][0]["position_id"] = 11
        data["away"]["provider_published_at"] = published.isoformat()
        del data["away"]["published_at"]
        fetch()
        self.assertTrue(lookup()["admissible"])
        self.assertTrue(lookup(at)["admissible"])
        # A provider may keep the last player list and confirmation flag while
        # changing only availability, or remove the team object with its XI.
        data["home"]["confirmation_status"] = "unavailable"
        fetch()
        self.assertEqual(lookup()["confirmation_status"], "unavailable")
        self.assertFalse(lookup()["admissible"])
        data.pop("home_team")
        data["home"] = {"withdrawn": True}
        fetch()
        self.assertEqual(lookup()["confirmation_status"], "withdrawn")
        self.assertFalse(lookup()["admissible"])
        self.assertTrue(lookup(at)["admissible"])
        data.pop("home")
        fetch()
        self.assertEqual(lookup()["confirmation_status"], "unavailable")
        self.assertTrue(lookup(at)["admissible"])
        # A provider-wide withdrawal supersedes the stale confirmed block too.
        data["withdrawn"] = True
        fetch()
        self.assertEqual(lookup(at)["confirmation_status"], "withdrawn")
        self.assertFalse(lookup(at)["admissible"])
        data.pop("withdrawn")
        del data["away"]["provider_published_at"]
        envelope["meta"] = {"lineup_published_at": published.isoformat()}
        fetch()
        self.assertEqual(lookup(at)["provider_published_at"], published)
        self.assertTrue(lookup(at)["admissible"])
        version = self.db.execute(
            "SELECT xmin::text FROM ml_shadow.lineup_observations WHERE observation_id=%s",
            (lookup(at)["observation_id"],)).fetchone()
        fetch()
        self.assertEqual(self.db.execute(
            "SELECT xmin::text FROM ml_shadow.lineup_observations WHERE observation_id=%s",
            (lookup(at)["observation_id"],)).fetchone(), version)
        envelope.clear()
        envelope["error"] = {"code": "ANALYTICS_UNAVAILABLE"}
        fetch()
        self.assertEqual(lookup(at)["confirmation_status"], "unavailable")
        self.assertFalse(lookup(at)["admissible"])
        self.assertEqual(lookup(cutoff=first["db_recorded_at"]), first)

    def test_latest_revision_wins_before_admission_and_database_clock_is_independent(self):
        self.db.execute("SET ROLE vega_ml_observation_collector")
        now = datetime.now(timezone.utc)
        key = dict(season_id=2026, match_id=991222, team_id=531)
        cutoff = now + timedelta(minutes=1)
        fields = dict(**key, confirmation_status="confirmed", starter_ids=list(range(1, 12)), bench_ids=[12],
                      provider_published_at=now - timedelta(minutes=5), collector_received_at=now - timedelta(minutes=4),
                      **evidence(531, "home", range(1, 13)))

        def append(**changes):
            return ml_observations.record_lineup_observation(self.db, **(fields | changes))

        def latest(deadline=cutoff):
            return ml_observations.get_admissible_lineup_as_of(self.db, deadline_at=deadline, **key)

        with self.db.transaction():
            # now() would predate this cutoff if used as the DB recording time.
            boundary = self.db.execute("SELECT clock_timestamp()").fetchone()[0]
            append()
            self.assertFalse(latest(boundary)["admissible"])
        valid = latest()
        self.assertTrue(valid["admissible"])
        self.assertGreater(valid["db_recorded_at"], boundary)
        for changes in (
            dict(confirmation_status="withdrawn", provider_published_at=None),
            dict(confirmation_status="unavailable", provider_published_at=None),
            dict(provider_published_at=None),
            dict(provider_published_at=cutoff + timedelta(seconds=1)),
            dict(starter_ids=list(range(1, 12)) + [11]),
            dict(starter_ids=list(range(1, 11)) + [10]),
            dict(bench_ids=[11]),
            dict(source_player_ids=fields["source_player_ids"] | {"2": "p_000001"}),
            dict(positions={}),
            dict(positions=fields["positions"] | {"1": dict(fields["positions"]["1"], team_id=532)}),
            dict(positions=fields["positions"] | {"1": dict(fields["positions"]["1"], side="away")}),
            dict(positions=fields["positions"] | {"2": dict(fields["positions"]["2"], position_id=11, is_goalkeeper=True)}),
        ):
            with self.subTest(changes=changes):
                append(**changes)
                self.assertFalse(latest()["admissible"])
                self.assertEqual(latest(valid["db_recorded_at"]), valid)
                append()
                self.assertTrue(latest()["admissible"])
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.db.execute("SELECT * FROM core.match_odds LIMIT 1")

    def test_bounded_initial_schedule_page_is_idempotent_and_capture_errors_are_isolated(self):
        from vega.store import Store

        self.db.execute("SET ROLE vega_collect")
        store = Store(self.db)
        sid, eid = self._seed_edition(store)
        teams = self.db.execute(
            "INSERT INTO core.teams(name) VALUES ('Seed Home'),('Seed Away') RETURNING id").fetchall()
        mids = [row[0] for row in self.db.execute(
            """INSERT INTO core.matches(season_id, competition_season_id, source, status, match_date, home_team_id, away_team_id)
               SELECT %s,%s,'pitchapi','not_started',current_date+i,%s,%s FROM generate_series(1,3) i RETURNING id""",
            (sid, eid, teams[0][0], teams[1][0]))]

        def versions():
            return self.db.execute("""SELECT match_id,xmin::text,schedule_revision,kickoff_precision,scheduled_kickoff_at
                                      FROM ml_shadow.fixture_schedule_revisions WHERE match_id=ANY(%s) ORDER BY match_id""",
                                   (mids,)).fetchall()

        page = ml_observations.seed_initial_schedule_observations(self.db, limit=2)
        self.assertEqual(page["inserted"], 2)
        self.assertEqual(len(versions()), 2)
        ml_observations.seed_initial_schedule_observations(self.db, limit=2, before_match_id=page["next_before_match_id"])
        before = versions()
        self.assertEqual(len(before), 3)
        self.assertTrue(all(v[2:] == (1, "date_only", None) for v in before))
        ml_observations.seed_initial_schedule_observations(self.db, limit=10)
        self.assertEqual(versions(), before)
        for bad in (0, -1, 100000):
            with self.assertRaises(ValueError):
                ml_observations.seed_initial_schedule_observations(self.db, limit=bad)
        # Another session holds a conflicting lock. The score transaction must
        # complete, restore its timeouts, and the next identical save must repair the gap.
        batch = NormalizedFamily(
            references=[EntityRef("team", "t_sed001", {"name": "Recover Home"}),
                        EntityRef("team", "t_sed002", {"name": "Recover Away"})],
            rows={"core.matches": [dict(id="m_sed001", home_team_id="t_sed001", away_team_id="t_sed002",
                                        status="not_started", match_date=date.today())]})
        with psycopg.connect(DSN) as lock:
            lock.execute("LOCK TABLE ml_shadow.fixture_schedule_revisions IN ACCESS EXCLUSIVE MODE")
            with self.db.transaction():
                self.db.execute("SET LOCAL lock_timeout='2s'")
                with self.assertLogs("vega.store", level="WARNING"):
                    mid = store.save_matches(batch, eid)[0]
                self.assertEqual(self.db.execute("SHOW lock_timeout").fetchone(), ("2s",))
        self.assertIsNone(self.db.execute(
            "SELECT 1 FROM ml_shadow.fixture_schedule_revisions WHERE match_id=%s", (mid,)).fetchone())
        store.save_matches(batch, eid)
        self.assertEqual(self.db.execute(
            "SELECT schedule_revision FROM ml_shadow.fixture_schedule_revisions WHERE match_id=%s", (mid,)).fetchall(), [(1,)])

        # Worker startup must actually run the seed without a provider request,
        # watch, or another write to the pre-existing fixture.
        from vega.worker import Worker

        untouched = self.db.execute(
            """INSERT INTO core.matches(season_id, competition_season_id, source, status, match_date)
               VALUES (%s,%s,'pitchapi','postponed',current_date+3) RETURNING id""", (sid, eid)
        ).fetchone()[0]
        worker = Worker(store, None, lanes=("details",))
        worker.calc_enabled = worker.side_enabled = False
        self.assertEqual(worker.run(until_idle=True), 0)
        self.assertEqual(self.db.execute(
            "SELECT schedule_revision,status FROM ml_shadow.fixture_schedule_revisions WHERE match_id=%s",
            (untouched,)).fetchall(), [(1, "postponed")])

    def test_pg18_archive_and_prefix_plans(self):
        # Sparse probes must stay indexed even for a missing ID. Exercise the
        # exact helper queries with multiple revisions per fixture and a 4 MB budget.
        x = self.db.execute
        with self.db.transaction(force_rollback=True):
            x("SET LOCAL work_mem='4MB'")
            x("""INSERT INTO ml_shadow.fixture_schedule_revisions
                   (season_id,match_id,competition_season_id,schedule_revision,source,status,
                    kickoff_precision,schedule_hash,observed_at,received_at)
                 SELECT 2026,1000000+i,2000000+i/10,r,'pitchapi','not_started','missing',
                        sha256(''::bytea),now(),now()+r*interval '1 minute'
                 FROM generate_series(1,15000) i CROSS JOIN generate_series(1,2) r""")
            x("""INSERT INTO ml_shadow.lineup_observations
                   (season_id,match_id,team_id,side,source_revision,source,collector_received_at,
                    confirmation_status,payload_sha256)
                 SELECT 2026,1000000+i,777,'home',r,'pitchapi',now()+r*interval '1 minute',
                        'unavailable',sha256(''::bytea)
                 FROM generate_series(1,15000) i CROSS JOIN generate_series(1,2) r""")
            x("ANALYZE ml_shadow.fixture_schedule_revisions")
            x("ANALYZE ml_shadow.lineup_observations")
            mid, eid = 1010500, 2001050
            as_of = x("SELECT now()+interval '90 seconds'").fetchone()[0]
            key = dict(season_id=2026, match_id=mid)
            self.assertEqual(ml_observations.get_latest_schedule_as_of(
                self.db, **key, as_of=as_of)["schedule_revision"], 1)
            self.assertEqual(ml_observations.get_admissible_lineup_as_of(
                self.db, **key, team_id=777, deadline_at=as_of)["source_revision"], 1)

            def nodes(plan):
                yield plan
                for child in plan.get("Plans", []):
                    yield from nodes(child)

            plans = {}
            def check(label, query, params, *, indexed=True):
                plan = x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]["Plan"]
                plans[label] = plan
                for n in nodes(plan):
                    self.assertEqual(n["Temp Written Blocks"], 0, label)
                    if indexed:
                        self.assertNotEqual(n["Node Type"], "Seq Scan", label)
                        self.assertLessEqual(n["Actual Rows"] + n.get("Rows Removed by Filter", 0), 64, label)
                if indexed:
                    self.assertTrue(any("Index Name" in n for n in nodes(plan)), label)

            check("lineup", ml_observations.LINEUP_AS_OF_SQL, (2026, mid, 777, as_of, as_of))
            check("schedule", ml_observations.SCHEDULE_AS_OF_SQL, (2026, mid, as_of, as_of))

            # Inspect the real conditional insert and its no-op replay under load.
            class CapturePlan:
                def execute(self, query, params):
                    with db.transaction(force_rollback=True):
                        check(label, query, params)
                    return db.execute(query, params)

            db = self.db
            for label, inserted in (("lineup_append", True), ("lineup_replay", False)):
                outcome = ml_observations.record_lineup_observation(
                    CapturePlan(), **key, team_id=777, confirmation_status="confirmed",
                    collector_received_at=as_of, provider_published_at=as_of,
                    starter_ids=list(range(1, 12)), bench_ids=[], **evidence(777, "home", range(1, 12)))
                self.assertEqual(outcome["inserted"], inserted)
            for table, field, target in (("fixture_schedule_revisions", "match_id", mid),
                                         ("fixture_schedule_revisions", "competition_season_id", eid),
                                         ("lineup_observations", "match_id", mid)):
                check(table + "." + field, f"SELECT DISTINCT {field} FROM ml_shadow.{table} WHERE {field}=ANY(%s)",
                      ([target, -1],))
            check("archive_matches", "SELECT * FROM ops.archive_match_dependents(%s)", ([mid, -1],), indexed=False)
            check("archive_editions", "SELECT * FROM ops.archive_edition_dependents(%s,'{}')", ([eid],), indexed=False)
            self.assertEqual({name for (name,) in x(
                "SELECT dependency FROM ops.archive_match_dependents(%s)", ([mid],)) if name.startswith("ml_shadow.")},
                {"ml_shadow.fixture_schedule_revisions.match_id", "ml_shadow.lineup_observations.match_id"})
            self.assertIn(("ml_shadow.fixture_schedule_revisions.competition_season_id",),
                          x("SELECT dependency FROM ops.archive_edition_dependents(%s,'{}')", ([eid],)).fetchall())
            # Compare a bounded batch with the former single-fixture projection, in both directions.
            from vega.store import Store
            sid, edition = self._seed_edition(Store(self.db))
            ids = [row[0] for row in x(
                """INSERT INTO core.matches(season_id,competition_season_id,source,status,match_date)
                   SELECT %s,%s,'pitchapi','not_started',current_date+i FROM generate_series(1,5000) i RETURNING id""",
                (sid, edition))]
            x("ANALYZE core.matches")
            picked = ids[:20]
            check("schedule_batch", ml_observations.SCHEDULE_BATCH_SQL, (picked,))
            check("schedule_page", ml_observations.SCHEDULE_PAGE_SQL, (max(ids)+1, 32))
            ml_observations.capture_schedule_batch(self.db, match_ids=picked)
            self.assertEqual(x("""
                WITH old AS (SELECT id,season_id,competition_season_id,source::text,status::text,match_date,kickoff_at,
                                    home_team_id,away_team_id FROM core.matches WHERE id=ANY(%s)),
                     new AS (SELECT match_id,season_id,competition_season_id,source,status,match_date,scheduled_kickoff_at,
                                    home_team_id,away_team_id FROM ml_shadow.fixture_schedule_revisions WHERE match_id=ANY(%s))
                (TABLE old EXCEPT ALL TABLE new) UNION ALL (TABLE new EXCEPT ALL TABLE old)
                """, (picked, picked)).fetchall(), [])
            if path := os.environ.get("VEGA_OBSERVATION_PLANS"):
                Path(path).write_text(json.dumps(plans, indent=2) + "\n")


if __name__ == "__main__":
    unittest.main()
