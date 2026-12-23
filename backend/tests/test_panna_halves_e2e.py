"""The half of an Opta event or shot, end to end on PostgreSQL 18 (backend/vega/panna/FAILURE_MODES.md section 21).

Written before the implementation. The files have the columns of the release of 23 December 2026: neither
consolidated file has a period, and `opta_events.parquet` has no event id.

  VEGA_V2_PANNADATA_E2E_DSN=postgresql://postgres:postgres@127.0.0.1:55517/vega_v2_pannadata_e2e \\
    PYTHONPATH=backend:backend/tests python3 -m unittest -v test_panna_halves_e2e
"""

from datetime import date, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

try:
    import psycopg
    import pyarrow as pa
    import pyarrow.parquet as pq
except ImportError:
    psycopg = pa = pq = None

from template_base import fresh, is_disposable_local_dsn  # noqa: E402

DSN = os.environ.get("VEGA_V2_PANNADATA_E2E_DSN") or os.environ.get("VEGA_V2_PANNA_TEST_DSN")
H, A = "ot_h", "ot_a"
GOAL, CARD, OFF, ON, MISS, SAVED = 16, 17, 18, 19, 13, 15
TODAY = date.today()


def write(path, rows, schema):
    names = [n for n, _ in schema]
    pq.write_table(pa.table({n: pa.array([r.get(n) for r in rows], type=t) for n, t in schema}), path)
    assert pq.read_schema(path).names == names
    return path


def events_file(path, rows):
    """rows: (match, type, minute, second, team, player, player on)."""
    text, num = pa.string(), pa.float64()
    return write(path, [
        {"match_id": m, "event_type": kind, "minute": minute, "second": second, "team_id": team,
         "player_id": None if on else player, "player_off_id": player if on else None, "player_on_id": on,
         "competition": "Ligue_1", "season": "2026-2027"}
        for m, kind, minute, second, team, player, on in rows
    ], [("match_id", text), ("event_type", text), ("minute", num), ("second", num), ("team_id", text), ("player_id", text),
        ("player_name", text), ("player_on_id", text), ("player_on_name", text), ("player_off_id", text),
        ("player_off_name", text), ("assist_player_id", text), ("assist_player_name", text),
        ("competition", pa.large_string()), ("season", pa.large_string()), ("sub_reason", text)])


def shots_file(path, rows):
    """rows: (match, event id, minute, second, team, player, type)."""
    text, num = pa.string(), pa.float64()
    return write(path, [
        {"match_id": m, "event_id": ev, "minute": minute, "second": second, "team_id": team, "player_id": player,
         "type_id": kind, "is_goal": kind == GOAL, "x": 90.0, "y": 50.0, "xg": 0.2, "situation": "OpenPlay",
         "body_part": "RightFoot", "is_own_goal": False, "is_blocked": False, "competition": "Ligue_1", "season": "2026-2027"}
        for m, ev, minute, second, team, player, kind in rows
    ], [("match_id", text), ("event_id", pa.int64()), ("player_id", text), ("player_name", text), ("team_id", text),
        ("minute", num), ("second", num), ("x", num), ("y", num), ("outcome", num), ("is_goal", pa.bool_()), ("type_id", num),
        ("body_part", text), ("situation", text), ("big_chance", pa.bool_()), ("competition", text), ("season", text),
        ("xg", num), ("goalmouth_y", num), ("goalmouth_z", num), ("xgot", num), ("is_own_goal", pa.bool_()),
        ("is_blocked", pa.bool_()), ("thin_feed", pa.bool_())])


def raw_file(path, rows):
    """rows: (match, event id, type, period, minute, second, team, player). Numbers are doubles, as in events_EPL.parquet."""
    text, num = pa.string(), pa.float64()
    return write(path, [
        {"match_id": m, "event_id": ev, "type_id": kind, "period_id": period, "minute": minute, "second": second,
         "team_id": team, "player_id": player, "x": 50.0, "y": 50.0, "outcome": 1, "qualifier_json": "{}",
         "competition": "Ligue_1", "season": "2026-2027"}
        for m, ev, kind, period, minute, second, team, player in rows
    ], [("match_id", text), ("event_id", num), ("type_id", num), ("player_id", text), ("player_name", text), ("team_id", text),
        ("minute", num), ("second", num), ("x", num), ("y", num), ("end_x", num), ("end_y", num), ("outcome", num),
        ("period_id", num), ("qualifier_json", text), ("competition", pa.large_string()), ("season", pa.large_string())])


@unittest.skipUnless(DSN and psycopg and pq, "VEGA_V2_PANNADATA_E2E_DSN not set")
class OptaHalvesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("Disposable local vega_v2_* database required")

    def setUp(self):
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir, self.run = Path(folder.name), 0
        one = lambda *a: self.db.execute(*a).fetchone()[0]  # noqa: E731
        self.db.execute("INSERT INTO core.countries(code) VALUES ('FRA') ON CONFLICT DO NOTHING")
        self.db.execute("INSERT INTO core.seasons(id, label) VALUES (2026, '2026/2027') ON CONFLICT DO NOTHING")
        self.db.execute("SELECT core.ensure_season_partitions(2026)")
        comp = one("INSERT INTO core.competitions(name, country_code, kind) VALUES ('Test League', 'FRA', 'league') RETURNING id")
        self.ed = one("INSERT INTO core.competition_seasons(competition_id, season_id, is_current) VALUES (%s, 2026, true) RETURNING id", (comp,))
        self.key("competition", "Ligue_1", comp)
        self.team = {k: one("INSERT INTO core.teams(name, country_code) VALUES (%s, 'FRA') RETURNING id", (k,)) for k in (H, A)}
        for k, v in self.team.items():
            self.key("team", k, v)
        self.player = {}
        for k in ("h1", "h2", "h3", "h4", "a1", "a2", "a3"):
            self.player[k] = one("INSERT INTO core.players(name, country_code) VALUES (%s, 'FRA') RETURNING id", (k,))
            self.key("player", k, self.player[k])
        self.names = {v: k for k, v in self.player.items()}

    def key(self, kind, key, entity, provider="opta"):
        self.db.execute(
            "INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES (%s, %s, %s, %s, true)",
            (kind, provider, key, entity))

    def match(self, key, score=(1, 1), days=10, **extra):
        columns = {"competition_season_id": self.ed, "season_id": 2026, "home_team_id": self.team[H], "away_team_id": self.team[A],
                   "match_date": TODAY - timedelta(days=days), "status": "finished", "source": "opta",
                   "home_score": score[0], "away_score": score[1], **extra}
        mid = self.db.execute(
            f"INSERT INTO core.matches({', '.join(columns)}) VALUES ({', '.join(['%s'] * len(columns))}) RETURNING id",
            tuple(columns.values())).fetchone()[0]
        self.db.execute("INSERT INTO core.match_coverage(season_id, match_id) VALUES (2026, %s) ON CONFLICT DO NOTHING", (mid,))
        self.key("match", key, mid)
        return mid

    def sync(self, **files):
        """One nightly sync of the given files, through the command's own entry point."""
        from vega.panna.sync import run_sync

        self.run += 1
        out = self.dir / f"run{self.run}"
        out.mkdir()
        made = {"opta_events.parquet": (events_file, files.get("events")), "opta_shot_events.parquet": (shots_file, files.get("shots")),
                "events_Ligue_1.parquet": (raw_file, files.get("raw"))}
        assets = []
        for name, (make, rows) in made.items():
            if rows is not None:
                p = make(out / name, rows)
                assets.append({"release_tag": "opta-latest", "name": name, "path": str(p), "size": p.stat().st_size,
                               "sha256": None, "updated_at": f"2026-12-{self.run:02d}T00:00:00Z"})
        done = run_sync(self.db, assets=assets, scratch_dir=self.dir / f"scratch{self.run}", recent_days=60)
        self.assertEqual((done["status"], done["errors"]), ("ok", 0), done)
        return done

    def events(self, mid):
        return [(t, m, p, self.names.get(who)) for t, m, p, who in self.db.execute(
            "SELECT event_type::text, minute, period::text, player_id FROM core.match_events WHERE season_id = 2026 AND match_id = %s ORDER BY seq", (mid,))]

    def shots(self, mid):
        return {int(k): (n, p) for k, n, p in self.db.execute(
            "SELECT provider_shot_key, shot_no, period::text FROM core.shots WHERE season_id = 2026 AND match_id = %s", (mid,))}

    def state(self, *mids):
        """What a write that changed nothing must leave alone."""
        return self.db.execute(
            """SELECT (SELECT array_agg(xmin::text || ':' || seq ORDER BY match_id, seq) FROM core.match_events WHERE match_id = ANY(%(m)s)),
                      (SELECT array_agg(xmin::text || ':' || shot_no ORDER BY match_id, shot_no) FROM core.shots WHERE match_id = ANY(%(m)s)),
                      (SELECT array_agg(revision ORDER BY id) FROM core.matches WHERE id = ANY(%(m)s)),
                      (SELECT array_agg(v.resource_kind::text || v.resource_id || ':' || v.version ORDER BY 1) FROM ops.resource_versions v)""",
            {"m": list(mids)}).fetchone()

    # Modelled on Brentford-Liverpool, 17 October 2026: a red card at 52 in a first half that ran to 55.
    EVENTS = [
        ("om", "goal", 30, 5, H, "h1", None), ("om", "substitution", 45, 0, A, "a1", "a2"), ("om", "yellow_card", 45, 40, H, "h2", None),
        ("om", "goal", 47, 10, A, "a2", None), ("om", "yellow_card", 48, 0, A, "a3", None), ("om", "red_card", 52, 30, H, "h3", None),
        ("om", "yellow_card", 61, 0, H, "h4", None),
    ]
    SHOTS = [
        ("om", 101, 30, 5, H, "h1", GOAL), ("om", 102, 45, 20, A, "a2", MISS), ("om", 103, 47, 10, A, "a2", GOAL),
        ("om", 104, 48, 0, H, "h1", SAVED), ("om", 105, 52, 0, H, "h1", MISS), ("om", 106, 70, 0, A, "a2", MISS),
    ]
    RAW = [
        ("om", 101, GOAL, 1, 30, 5, H, "h1"), ("om", 1, CARD, 1, 45, 40, H, "h2"), ("om", 2, CARD, 1, 48, 0, A, "a3"),
        ("om", 104, SAVED, 1, 48, 0, H, "h1"), ("om", 105, MISS, 1, 52, 0, H, "h1"), ("om", 3, CARD, 1, 52, 30, H, "h3"),
        ("om", 4, OFF, 2, 45, 0, A, "a1"), ("om", 5, ON, 2, 45, 0, A, "a2"), ("om", 102, MISS, 2, 45, 20, A, "a2"),
        ("om", 103, GOAL, 2, 47, 10, A, "a2"), ("om", 6, CARD, 2, 61, 0, H, "h4"), ("om", 106, MISS, 2, 70, 0, A, "a2"),
    ]
    SETTLED = [
        ("goal", 30, "first_half", "h1"), ("yellow_card", 45, "first_half", "h2"), ("yellow_card", 48, "first_half", "a3"),
        ("red_card", 52, "first_half", "h3"), ("substitution", 45, "second_half", "a1"), ("goal", 47, "second_half", "a2"),
        ("yellow_card", 61, "second_half", "h4"),
    ]
    SETTLED_SHOTS = {101: (1, "first_half"), 102: (2, "second_half"), 103: (3, "second_half"), 104: (4, "first_half"),
                     105: (5, "first_half"), 106: (6, "second_half")}

    def test_one_sync_settles_both_halves_and_orders_the_events(self):
        """PN-124, PN-127: the raw file, loaded last, corrects both directions in the same sync."""
        mid = self.match("om")
        self.sync(events=self.EVENTS, shots=self.SHOTS, raw=self.RAW)
        self.assertEqual(self.events(mid), self.SETTLED)
        self.assertEqual(self.shots(mid), self.SETTLED_SHOTS)
        seqs = [r[0] for r in self.db.execute("SELECT seq FROM core.match_events WHERE match_id = %s ORDER BY seq", (mid,))]
        self.assertEqual(seqs, list(range(1, 8)))

    def test_without_the_raw_file_the_half_is_unknown_from_45_to_60(self):
        """PN-123: NULL, never a guess; the raw file settles it when it comes."""
        mid = self.match("om")
        self.sync(events=[*self.EVENTS, ("om", "yellow_card", 60, 0, H, "h1", None)], shots=self.SHOTS)
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(mid)],
                         [(30, "first_half"), (45, None), (45, None), (47, None), (48, None), (52, None), (60, None), (61, "second_half")])
        self.assertEqual({k: p for k, (_n, p) in self.shots(mid).items()},
                         {101: "first_half", 102: None, 103: None, 104: None, 105: None, 106: "second_half"})
        self.sync(raw=self.RAW)
        self.assertEqual([e for e in self.events(mid) if e[1] != 60], self.SETTLED)
        self.assertEqual(self.shots(mid), self.SETTLED_SHOTS)

    def test_a_reload_keeps_the_settled_halves(self):
        """PN-126: the next night the consolidated files change and the raw file does not."""
        mid = self.match("om")
        self.sync(events=self.EVENTS, shots=self.SHOTS, raw=self.RAW)
        more = ("om", "yellow_card", 80, 0, A, "a1", None)
        self.sync(events=[*self.EVENTS, more], shots=self.SHOTS)
        self.assertEqual(self.events(mid), [*self.SETTLED, ("yellow_card", 80, "second_half", "a1")])
        self.assertEqual({k: p for k, (_n, p) in self.shots(mid).items()}, {k: p for k, (_n, p) in self.SETTLED_SHOTS.items()})

    def test_a_reload_drops_an_old_guess_when_no_raw_action_backs_it(self):
        """PN-126: before this section every row of the window held a guess."""
        mid = self.match("om")
        self.db.execute(
            """INSERT INTO core.match_events(season_id, match_id, team_id, seq, event_type, minute, period, player_id)
               VALUES (2026, %s, %s, 1, 'red_card', 52, 'second_half', %s)""", (mid, self.team[H], self.player["h3"]))
        self.sync(events=[("om", "red_card", 52, 30, H, "h3", None)])
        self.assertEqual(self.events(mid), [("red_card", 52, None, "h3")])

    def test_the_same_minute_in_both_halves(self):
        """PN-125: by player first; the printed minute one above the clock; the same player twice, or a card at the break, unknown."""
        mid = self.match("om", score=(1, 1))
        self.sync(
            events=[("om", "yellow_card", 47, 0, H, "h1", None), ("om", "yellow_card", 47, 0, H, "h2", None),
                    ("om", "substitution", 46, 0, A, "a1", "a2"), ("om", "yellow_card", 50, 0, A, "a3", None),
                    ("om", "yellow_card", 49, 0, H, "h3", None)],
            raw=[("om", 1, CARD, 1, 47, 5, H, "h1"), ("om", 2, CARD, 2, 47, 9, H, "h2"), ("om", 3, OFF, 2, 45, 0, A, "a1"),
                 ("om", 4, ON, 2, 45, 0, A, "a2"), ("om", 5, CARD, 1, 50, 1, A, "a3"), ("om", 6, CARD, 2, 50, 1, A, "a3"),
                 ("om", 7, CARD, 10, 49, 0, H, "h3")])
        self.assertEqual({(who, m): p for _t, m, p, who in self.events(mid)},
                         {("h1", 47): "first_half", ("h2", 47): "second_half", ("a1", 46): "second_half", ("a3", 50): None, ("h3", 49): None})

    def test_the_shoot_out_and_extra_time(self):
        """PN-124, PN-130: a kick leaves the match's shots and its xG; extra time needs no score to be known."""
        mid = self.match("om", score=(1, 1), home_penalty_score=4, away_penalty_score=3)
        shots = [("om", 1, 50, 0, H, "h1", GOAL), ("om", 2, 104, 0, A, "a1", GOAL), ("om", 3, 120, 0, H, "h2", GOAL)]
        self.sync(shots=shots)
        self.assertEqual(self.shots(mid)[3][1], "extra_time")
        self.db.execute("DELETE FROM ops.dirty_scopes")
        self.sync(raw=[("om", 1, GOAL, 2, 50, 0, H, "h1"), ("om", 2, GOAL, 3, 104, 0, A, "a1"), ("om", 3, GOAL, 5, 120, 0, H, "h2")])
        self.assertEqual({k: p for k, (_n, p) in self.shots(mid).items()}, {1: "second_half", 2: "extra_time", 3: "penalties"})
        queued = {r[0] for r in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}
        self.assertEqual(queued, set(self.team.values()))

    def test_another_source_keeps_its_own_period(self):
        """PN-128: PitchAPI's events and shots carry their own half."""
        mid = self.match("om")
        self.sync(events=self.EVENTS, shots=self.SHOTS)
        self.db.execute("UPDATE ops.family_provenance SET provider = 'pitchapi' WHERE match_id = %s", (mid,))
        before = self.state(mid)
        self.sync(raw=self.RAW)
        self.assertEqual(self.state(mid)[:2], before[:2])

    def test_the_repair_counts_then_corrects_then_writes_nothing(self):
        """PN-130, PN-131: old rows as production holds them; one match has no raw file."""
        from vega.panna.halves import repair_opta_halves

        mid, bare, clean = self.match("om"), self.match("bare", days=400), self.match("clean", days=401)
        self.sync(events=[*self.EVENTS, ("bare", "red_card", 52, 0, H, "h3", None), ("clean", "yellow_card", 20, 0, H, "h1", None)],
                  shots=self.SHOTS)
        self.db.execute("""UPDATE core.match_events SET period = CASE WHEN minute <= 45 THEN 'first_half' ELSE 'second_half' END::core.period""")
        self.db.execute("""UPDATE core.shots SET period = CASE WHEN minute <= 45 THEN 'first_half' ELSE 'second_half' END::core.period""")
        self.db.execute("DELETE FROM ops.dirty_scopes")
        raw = raw_file(self.dir / "events_Ligue_1.parquet", [*self.RAW, ("clean", 9, CARD, 1, 20, 0, H, "h1")])
        before = self.state(mid, bare, clean)
        plan = repair_opta_halves(self.db, [raw], dry_run=True)
        self.assertEqual(self.state(mid, bare, clean), before)
        self.assertEqual((plan["matches"], plan["events"], plan["shots"], plan["unknown_events"]), (2, 4, 3, 1), plan)
        done = repair_opta_halves(self.db, [raw])
        self.assertEqual({k: done[k] for k in ("matches", "events", "shots", "unknown_events")},
                         {k: plan[k] for k in ("matches", "events", "shots", "unknown_events")})
        self.assertEqual(self.events(mid), self.SETTLED)
        self.assertEqual(self.shots(mid), self.SETTLED_SHOTS)
        self.assertEqual(self.events(bare), [("red_card", 52, None, "h3")])
        revisions = dict(self.db.execute("SELECT id, revision FROM core.matches"))
        self.assertGreater(revisions[mid], before[2][0])
        self.assertEqual(revisions[clean], before[2][2])
        again = self.state(mid, bare, clean)
        self.assertEqual(repair_opta_halves(self.db, [raw])["matches"], 0)
        self.assertEqual(self.state(mid, bare, clean), again)

    def test_only_a_goal_or_the_shoot_out_queues_a_calculation(self):
        """PN-130: a card that changes half moves no total."""
        self.match("om")
        self.sync(events=[("om", "yellow_card", 52, 0, H, "h3", None)])
        self.db.execute("DELETE FROM ops.dirty_scopes")
        self.sync(raw=[("om", 1, CARD, 1, 52, 0, H, "h3")])
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.dirty_scopes").fetchone()[0], 0)
        self.sync(events=[("om", "goal", 52, 0, H, "h3", None)])
        self.sync(raw=[("om", 1, GOAL, 1, 52, 0, H, "h3")])
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.dirty_scopes WHERE scope_kind = 'team_season'").fetchone()[0], 2)

    def test_the_other_repairs_keep_the_settled_halves(self):
        """PN-126: repair-opta-events and the replay of a match's facts write from the same two files."""
        from vega.panna.ingest import repair_opta_events
        from vega.panna.ownership import _replay_opta_match_facts_from_parquets

        mid = self.match("om")
        self.sync(events=self.EVENTS, shots=self.SHOTS, raw=self.RAW)
        events, shots = self.dir / "run1/opta_events.parquet", self.dir / "run1/opta_shot_events.parquet"
        self.assertEqual(repair_opta_events(self.db, events)["matches_repaired"], 0)
        _replay_opta_match_facts_from_parquets(
            self.db, [(2026, mid, "om")], replay_actions=False, replay_events=True, replay_shots=True, allow_remote=False,
            opta_events_path=events, opta_shot_events_path=shots)
        self.assertEqual(self.events(mid), self.SETTLED)
        self.assertEqual({k: p for k, (_n, p) in self.shots(mid).items()}, {k: p for k, (_n, p) in self.SETTLED_SHOTS.items()})

    def test_game_states_read_an_unknown_half_by_its_minute(self):
        """PN-129: the home goal at 52 comes before the away goal at 80, whatever is known of its half."""
        from vega.calculator import refresh_game_states

        self.match("om")
        self.sync(events=[("om", "goal", 52, 0, H, "h1", None), ("om", "goal", 80, 0, A, "a1", None)])
        self.db.execute("UPDATE core.match_coverage SET events = 'ok'")
        refresh_game_states(self.db, self.ed, 2026)
        first = dict(self.db.execute("SELECT team_id, scored_first FROM agg.team_game_states WHERE competition_season_id = %s", (self.ed,)))
        self.assertEqual(first, {self.team[H]: 1, self.team[A]: 0})


if __name__ == "__main__":
    unittest.main()
