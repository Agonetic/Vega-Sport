"""Private live pulse from the rolling report to the served forecast and trial dispatch.

Reproduce a halftime gap where the next observation lands four seconds after
the worker reads. A lagging detail, stale clock, incomplete xG or transient
read must have one shared chance to recover. Never skip other games, retry a
model, trust a regressed revision, mix fixtures, or serve expired probabilities.
A persistent failure must leave a sanitized reason, never a payload or URL.

Every started match without a forecast must also leave its cause after the next
pulse replaces the report. Absent from the board, not live, suspended, rejected,
failed in the model, a total outage and a worker that did not run all count.
A repeated cause must not grow the log. A flapping match and old matches must
stay bounded. A broken log must never stop a forecast.

In play, TacticRL keeps MatchNet's goal rates and uses the production clock. A red card
must change the forecast. Missing cards must withhold it, never count as zero. Halftime
keeps its trained calibration. If the clock parameters are unreachable, of another
version, or the grid is incomplete, that match has no forecast, the old red-blind formula
never replaces it, and a sibling at halftime keeps its own.

The blend collector writes only its private ledger. It must not use a stale preview.
"""

import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

from vega import forecast_blend, inplay, ml_modal, sport_stream

START = datetime.fromisoformat("2026-12-20T16:28:07Z")
KICK = "2026-12-20T15:30:00Z"
GRID = [[0.0] * 17 for _ in range(17)]
GRID[0][1], GRID[1][1], GRID[2][0] = 0.2, 0.2, 0.6  # goal means 1.4 and 0.4
CLOCK = dict(
    version="inplay-v3", profile=[1 / 7] * 7, down=0.56, up=1.6, ahead=1, behind=1
)


class LivePulse(unittest.TestCase):
    def setUp(self):
        # Load the actual scheduled entry point without registering any Modal resources.
        sdk = MagicMock()
        sdk.is_local.return_value = False
        sdk.App.return_value.function.side_effect = lambda **kw: lambda f: f
        worker = Path(__file__).parents[1] / "tools" / "modal_sport.py"
        spec = importlib.util.spec_from_file_location("offline_pulse", worker)
        self.app = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modal=sdk):
            spec.loader.exec_module(self.app)
        self.dispatch = sdk.Function.from_name.return_value.spawn
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.app.base = Path(self.temp)
        self.app.datetime = MagicMock(wraps=datetime)
        self.now = START
        self.app.datetime.now.side_effect = lambda tz: self.now
        self.sleep = self.enterContext(patch("time.sleep", side_effect=self.advance))
        self.output = self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.reads = []
        self.calls = []
        self.app.invoke = self.infer
        self.enterContext(patch.object(sport_stream, "fetch", side_effect=self.fetch))
        self.clock = self.enterContext(
            patch.object(sport_stream, "clock_model", return_value=CLOCK)
        )
        self.games = {}

    def advance(self, seconds):
        self.now += timedelta(seconds=seconds)

    def half(self, mid, rev, **updates):
        row = {
            "match": mid,
            "homeTeam": "home",
            "awayTeam": "away",
            "kickoffAt": KICK,
            "revision": rev,
            "freshAt": self.now.isoformat(),
            "suspended": False,
            "status": "half_time",
            "period": "first_half",
            "minute": 45,
            "score": {"home": 1, "away": 0},
            "reds": {"home": 0, "away": 0},
            "families": {"score": "live", "events": "live", "stats": "live"},
            "stats": [{"teamId": t, "xg": 0.43} for t in ("home", "away")],
        }
        return {**row, **updates}

    def fetch(self, path):
        self.reads.append(path)
        # Match the observed publication window. Both simulated endpoints change together.
        attempt = int(self.now >= START + timedelta(seconds=5))
        if path == "scores":
            return {"matches": {k: v[attempt][0] for k, v in self.games.items()}}
        result = self.games[path.split("/")[1]][attempt][1]
        if isinstance(result, Exception):
            raise result
        return result

    def infer(self, model, req):
        self.assertEqual((model, req["mode"]), ("tacticrl", "update"))
        data = req["input"]
        self.calls.append(data)
        return {
            "output": {
                "match_id": data["match_id"],
                "phase": data["phase"],
                "wdl": [0.5, 0.3, 0.2],
                "minute": data["minute"],
                "method": "test_clock",
            }
        }

    def run_pulse(self):
        rows = {
            k: {
                "fixture_id": k,
                "opta_id": "o" + k,
                "home": "home",
                "away": "away",
                "release": self.app.PINS,
                "key": "key" + k,
                "grid": GRID,
                "wdl": [0.6, 0.2, 0.2],
                "day": "2026-12-20",
                "kickoff": KICK,
                "issued": "2026-12-20T15:27:00Z",
            }
            for k in self.games
        }
        self.app.publish("rolling", {}, rows)
        out = self.app.pulse()
        self.assertEqual(out, self.app.read_state("pulse")["summary"])
        if self.games:
            self.dispatch.assert_called_once_with()
        return out, self.app.forecasts()

    def causes(self, mid):
        return [(e["stage"], e["reason"]) for e in self.app.gaps(mid)]

    def test_every_started_match_without_a_forecast_keeps_its_cause(self):
        good = {k: self.half(k, 100) for k in ("m_a", "m_b", "m_c", "m_d", "m_e", "m_f")}
        after = {
            "m_a": good["m_a"],
            "m_b": None,
            "m_c": dict(good["m_c"], suspended=True),
            "m_d": dict(good["m_d"], status="finished", minute=90),
            "m_e": dict(good["m_e"], stats=[]),
            "m_f": dict(good["m_f"], homeTeam="private wrong team"),
        }
        self.games = {k: [(v, v)] * 2 for k, v in after.items()}
        _, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a"})
        expected = {
            "m_a": [("live", "scored")],
            "m_b": [("board", "absent")],
            "m_c": [("board", "suspended")],
            "m_d": [("board", "not_live")],
            "m_e": [("detail", "incomplete_halftime")],
            "m_f": [("detail", "fixture_mismatch")],
        }
        self.assertEqual({k: self.causes(k) for k in self.games}, expected)
        entry = self.app.gaps("m_d")[0]
        self.assertEqual((entry["status"], entry["minute"], entry["revision"]), ("finished", 90, 100))
        # The same causes add nothing. The next report replaces only the pulse.
        self.dispatch.reset_mock()
        self.now = START + timedelta(minutes=2)
        self.games = {
            k: [(dict(v, freshAt=self.now.isoformat()),) * 2 if v else (None, None)] * 2
            for k, v in after.items()
        }
        self.run_pulse()
        self.assertEqual({k: self.causes(k) for k in self.games}, expected)
        self.dispatch.reset_mock()
        self.now = START + timedelta(minutes=4)
        self.games = {k: [(self.half(k, 101),) * 2] * 2 for k in after}
        self.run_pulse()
        self.assertEqual(self.causes("m_a"), expected["m_a"])
        self.assertEqual(self.causes("m_e"), [*expected["m_e"], ("live", "scored")])
        self.assertNotIn("private", str(self.app.gaps()))

    def test_model_failure_and_late_expiry_keep_their_cause(self):
        good = self.half("m_a", 99)
        old = self.half("m_b", 99, freshAt=(START - timedelta(seconds=179)).isoformat())
        self.games = {"m_a": [(good, good)] * 2, "m_b": [(old, old)] * 2}

        def slow(model, request):
            if request["input"]["match_id"] == "om_a":
                raise ValueError("private payload")
            self.advance(3)
            return self.infer(model, request)

        self.app.invoke = slow
        self.run_pulse()
        self.assertEqual(self.causes("m_a"), [("model", "ValueError")])
        self.assertEqual(self.causes("m_b"), [("publish", "expired")])

    def test_an_outage_and_a_missed_run_keep_their_cause(self):
        good = self.half("m_a", 100)
        self.games["m_a"] = [(good, good)] * 2
        self.run_pulse()
        with (
            patch.object(sport_stream, "fetch", side_effect=TimeoutError("private")),
            self.assertRaises(TimeoutError),
        ):
            self.app.pulse()
        self.assertEqual(self.causes("m_a"), [("live", "scored"), ("board", "TimeoutError")])
        self.dispatch.reset_mock()
        self.now = START + timedelta(minutes=12)
        good = self.half("m_a", 101)
        self.games["m_a"] = [(good, good)] * 2
        self.run_pulse()
        self.assertEqual(
            self.causes("m_a")[2:], [("worker", "late_pulse"), ("live", "scored")]
        )
        # The gap starts at the last published pulse, not when the worker came back.
        late = self.app.gaps("m_a")[2]
        self.assertLess(datetime.fromisoformat(late["at"]), START + timedelta(minutes=1))

    def test_the_cause_log_is_bounded_and_never_blocks_a_forecast(self):
        for i in range(140):
            self.dispatch.reset_mock()
            self.now = START + timedelta(seconds=2 * i)
            row = self.half("m_a", 100 + i, suspended=bool(i % 2))
            self.games = {"m_a": [(row, row)] * 2}
            self.run_pulse()
        self.assertEqual(len(self.causes("m_a")), 60)
        self.assertEqual(self.causes("m_a")[-1], ("board", "suspended"))
        path = self.app.base / "gaps.json"
        self.now = START + timedelta(minutes=5)
        for broken in ("{", "[]", '{"rows": {"m_a": 3}}'):
            with self.subTest(broken):
                path.write_text(broken)
                self.dispatch.reset_mock()
                row = self.half("m_a", 300)
                self.games = {"m_a": [(row, row)] * 2}
                _, rows = self.run_pulse()
                self.assertEqual(set(rows), {"m_a"})
                self.assertEqual(self.causes("m_a"), [("live", "scored")])
        # Another match, 31 days later. The first one leaves the log.
        self.now = START + timedelta(days=31)
        self.app.publish("rolling", {}, {})
        self.app._log_gaps({"m_b": {"kickoff": self.now.isoformat()}}, {}, {}, self.now)
        self.assertEqual(self.causes("m_a"), [])
        self.assertEqual(self.causes("m_b"), [("board", "unknown")])

    def test_halftime_update_arrives_between_reads(self):
        stale = self.half("m_a", 99, freshAt="2026-12-20T16:23:14Z")
        lag = self.half("m_b", 98)
        ok = self.half("m_c", 33)
        late = self.half("m_a", 100, freshAt="2026-12-20T16:28:11Z")
        corrected = self.half(
            "m_b", 100, status="in_play", period="second_half", minute=46
        )
        self.games = {
            "m_a": [(stale, stale), (late, late)],
            "m_b": [(self.half("m_b", 99), lag), (corrected, corrected)],
            "m_c": [(ok, ok), (ok, ok)],
        }
        summary, rows = self.run_pulse()
        self.assertEqual(set(rows), set(self.games))
        self.assertEqual(rows["m_a"]["revision"], 100)
        self.assertEqual(rows["m_b"]["minute"], 46)
        self.assertEqual(self.reads.count("scores"), 2)
        self.assertEqual(self.reads.count("matches/m_c"), 1)
        self.assertEqual(len(self.calls), 2)
        self.assertEqual((summary["errors"], summary["recovered"]), (0, 2))
        self.sleep.assert_called_once()
        self.assertLess(self.now - START, timedelta(seconds=12))
        self.assertTrue(all("grid" not in v for v in rows.values()))
        self.advance(181)
        self.assertEqual(self.app.forecasts(), {})

    def test_recheck_rejects_suspension_revision_rollback_and_persistent_gaps(self):
        for k in ("m_a", "m_b", "m_c", "m_d"):
            good = self.half(k, 100)
            broken = dict(good, stats=[])
            after = {
                "m_a": dict(good, suspended=True),
                "m_b": self.half(k, 99),
                "m_c": broken,
                "m_d": dict(good, status="finished"),
            }[k]
            self.games[k] = [(good, broken), (after, after)]
        summary, rows = self.run_pulse()
        self.assertFalse(rows)
        self.assertFalse(self.calls)
        self.assertEqual(self.reads.count("scores"), 2)
        self.assertEqual(summary["errors"], 2)
        self.assertEqual(summary["recovered"], 0)
        self.sleep.assert_called_once()
        self.assertIn("revision", self.output.getvalue())
        self.assertIn("halftime", self.output.getvalue())

    def test_transient_detail_and_score_conflict_recover_but_identity_is_final(self):
        busy = self.enterContext(
            HTTPError("https://private.invalid", 503, "busy", {}, io.BytesIO())
        )
        for k in ("m_a", "m_b", "m_c", "m_d"):
            good = self.half(k, 99)
            broken = {
                "m_a": busy,
                "m_b": dict(good, score={"home": 0, "away": 0}),
                "m_c": dict(good, homeTeam="wrong"),
                "m_d": dict(
                    good, stats=[{"teamId": "home"}, {"teamId": "away", "xg": 0}]
                ),
            }[k]
            newer = self.half(k, 100)
            self.games[k] = [(good, broken), (newer, newer)]
        summary, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a", "m_b", "m_d"})
        self.assertEqual(self.reads.count("matches/m_c"), 1)
        self.assertEqual(summary["errors"], 1)
        self.assertNotIn("private.invalid", self.output.getvalue())
        self.assertIn("fixture", self.output.getvalue())

    def test_model_failure_never_replays_or_logs_payload(self):
        good = self.half("m_a", 99)
        self.games["m_a"] = [(good, good)] * 2
        failure = MagicMock(side_effect=ValueError("private payload"))
        self.app.invoke = failure
        summary, rows = self.run_pulse()
        self.assertFalse(rows)
        self.assertEqual(summary["errors"], 1)
        self.assertIn("model", self.output.getvalue())
        self.assertNotIn("private payload", self.output.getvalue())
        self.sleep.assert_not_called()
        failure.assert_called_once()

    def test_no_retries_for_normal_delivery_or_idle_period(self):
        good = self.half("m_a", 99)
        self.games["m_a"] = [(good, good)] * 2
        out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a"})
        self.assertEqual(out["errors"], 0)
        self.assertEqual(self.reads, ["scores", "matches/m_a"])
        self.dispatch.reset_mock()
        self.games.clear()
        self.advance(2)
        self.run_pulse()
        self.assertEqual(self.reads, ["scores", "matches/m_a"])
        self.sleep.assert_not_called()

    def test_failed_shared_reread_keeps_healthy_sibling(self):
        good = self.half("m_a", 99)
        gap = self.half("m_b", 99, stats=[])
        self.games = {"m_a": [(good, good)] * 2, "m_b": [(gap, gap)] * 2}

        def fetch(path):
            if path == "scores" and self.now > START:
                raise TimeoutError("private upstream")
            return self.fetch(path)

        with patch.object(sport_stream, "fetch", side_effect=fetch):
            out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a"})
        self.assertEqual(out["errors"], 1)
        self.assertEqual(len(self.calls), 1)
        self.assertNotIn("private upstream", self.output.getvalue())
        self.sleep.assert_called_once()

    def test_freshness_still_applies_after_inference(self):
        good = self.half(
            "m_a", 99, freshAt=(START - timedelta(seconds=179)).isoformat()
        )
        self.games["m_a"] = [(good, good)] * 2

        def slow(model, request):
            self.advance(3)
            return self.infer(model, request)

        self.app.invoke = slow
        out, rows = self.run_pulse()
        self.assertFalse(rows)
        self.assertEqual(self.app.read_state("pulse")["rows"], {})
        self.assertEqual(out["errors"], 1)
        self.assertEqual(len(self.calls), 1)
        self.sleep.assert_not_called()

    def test_initial_board_timeout_recovers_once(self):
        good = self.half("m_a", 100)
        self.games["m_a"] = [(good, good)] * 2

        def fetch(path):
            if path == "scores" and self.now == START:
                raise TimeoutError("late")
            return self.fetch(path)

        with patch.object(sport_stream, "fetch", side_effect=fetch):
            out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a"})
        self.assertEqual(out["errors"], 0)
        self.sleep.assert_called_once()

    def test_board_can_fail_twice_but_cannot_overwrite_the_previous_report(self):
        good = self.half("m_a", 100)
        self.games["m_a"] = [(good, good)] * 2
        self.app.publish("pulse", {"active": 0}, {})
        old = self.app.read_state("pulse")
        with (
            patch.object(sport_stream, "fetch", side_effect=TimeoutError()) as read,
            self.assertRaises(TimeoutError),
        ):
            self.run_pulse()
        self.assertEqual(read.call_count, 2)
        self.assertEqual(self.app.read_state("pulse"), old)
        self.sleep.assert_called_once()

    def test_revision_counter_can_restart_only_in_a_new_generation(self):
        # The same match can be tracked again. Revision 99 from a prior
        # generation must never outrank revision 1 in the current one.
        for mid in ("m_a", "m_b", "m_c", "m_d"):
            old = self.half(mid, 99, generation=40)
            new = self.half(mid, 1, generation=41)
            gap = dict(new, stats=[])
            self.games[mid] = {
                "m_a": [(old, new), (new, new)],
                "m_b": [(new, old), (new, new)],
                "m_c": [(new, gap), (old, old)],
                "m_d": [(old, dict(old, stats=[])), (new, new)],
            }[mid]
        out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a", "m_b", "m_d"})
        self.assertEqual({row["revision"] for row in rows.values()}, {1})
        self.assertEqual(self.reads.count("matches/m_a"), 1)
        self.assertEqual(self.reads.count("matches/m_b"), 2)
        self.assertEqual(len(self.calls), 3)
        self.assertEqual((out["recovered"], out["errors"]), (2, 1))

    def test_sibling_moving_out_of_halftime_while_waiting_is_withheld(self):
        for mid, update in {
            "m_a": dict(status="in_play", period="second_half", minute=46),
            "m_b": dict(score={"home": 2, "away": 0}),
            "m_c": dict(reds={"home": 0, "away": 1}),
            "m_d": dict(generation=41, revision=1),
            "m_e": dict(status="finished"),
            "m_f": {},
        }.items():
            first = self.half(mid, 99, generation=40)
            later = {**first, "revision": 100, **update}
            self.games[mid] = [(first, first), (later, later)]
        waiting = self.half("m_retry", 20)
        self.games["m_retry"] = [(waiting, dict(waiting, stats=[])), (waiting, waiting)]
        out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_retry", "m_f"})
        self.assertEqual((out["recovered"], out["scored"]), (1, 2))
        self.assertEqual(len(self.calls), 7)
        self.assertEqual(len({c["match_id"] for c in self.calls}), 7)
        self.sleep.assert_called_once()

    def test_malformed_model_time_or_probability_never_reaches_the_reader(self):
        for mid in ("m_a", "m_b", "m_c"):
            good = self.half(mid, 7)
            self.games[mid] = [(good, good)] * 2

        def mismatched(model, req):
            answer = self.infer(model, req)
            if req["input"]["match_id"] == "om_a":
                answer["output"]["minute"] = 25
            elif req["input"]["match_id"] == "om_b":
                answer["output"]["wdl"] = [True, 0, 0]
            return answer

        self.app.invoke = mismatched
        out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_c"})
        self.assertEqual(out["errors"], 2)
        self.assertEqual(len(self.calls), 3)
        self.sleep.assert_not_called()

    def play(self, mid, minute, phase="second_half", added=0, **updates):
        return self.half(
            mid, 13, status="in_play", period=phase, minute=minute, minuteAdded=added, **updates
        )

    def test_running_clock(self):
        # The same clock can be written 90+11 or 101. Never count both.
        self.now = datetime.fromisoformat(KICK) + timedelta(hours=3, minutes=5)
        for mid, minute, added, phase in (
            ("m_a", 90, 11, "second_half"),
            ("m_b", 101, None, "second_half"),
            ("m_c", 101, 11, "second_half"),
            ("m_d", 48, None, "first_half"),
            ("m_e", 90, 20, "second_half"),
        ):
            detail = self.play(mid, minute, phase, added)
            self.games[mid] = [(detail, detail)] * 2
        out, rows = self.run_pulse()
        for mid, expected in (
            ("m_a", (90, 11)),
            ("m_b", (90, 11)),
            ("m_c", (90, 11)),
            ("m_d", (45, 3)),
            ("m_e", (90, 20)),
        ):
            self.assertEqual((rows[mid]["minute"], rows[mid]["added"]), expected)
        self.assertEqual(rows["m_a"]["wdl"], rows["m_b"]["wdl"])
        self.assertGreater(rows["m_e"]["wdl"][0], rows["m_a"]["wdl"][0])
        self.assertEqual(out["errors"], 0)
        self.assertFalse(self.calls)

    def test_red_cards_change_the_running_forecast(self):
        for mid, reds in {
            "m_a": {"home": 0, "away": 0},
            "m_b": {"home": 1, "away": 0},
            "m_c": {"home": 0, "away": 1},
        }.items():
            detail = self.play(mid, 70, score={"home": 1, "away": 1}, reds=reds)
            self.games[mid] = [(detail, detail)] * 2
        detail = self.half("m_d", 13)
        self.games["m_d"] = [(detail, detail)] * 2
        out, rows = self.run_pulse()
        self.assertEqual((out["scored"], out["errors"]), (4, 0))
        for mid, reds in (("m_a", (0, 0)), ("m_b", (1, 0)), ("m_c", (0, 1))):
            want = inplay.ctmc_outcome(1.4, 0.4, 70, 1, 1, *reds, CLOCK)
            for got, p in zip(rows[mid]["wdl"], want):
                self.assertAlmostEqual(got, p)
            self.assertEqual(rows[mid]["method"], "production_clock")
        self.assertLess(rows["m_b"]["wdl"][0], rows["m_a"]["wdl"][0])
        self.assertGreater(rows["m_c"]["wdl"][0], rows["m_a"]["wdl"][0])
        # Halftime alone still uses the trained calibration.
        self.assertEqual([c["match_id"] for c in self.calls], ["om_d"])
        self.assertEqual(rows["m_d"]["method"], "test_clock")
        self.clock.assert_called_once()

    def test_missing_cards_withhold_the_running_forecast(self):
        for mid, reds in {
            "m_a": None,
            "m_b": {"home": 1},
            "m_c": {"home": True, "away": 0},
            "m_d": {"home": -1, "away": 0},
        }.items():
            detail = self.play(mid, 70, reds=reds)
            self.games[mid] = [(detail, detail)] * 2
        late = self.play("m_e", 70)
        self.games["m_e"] = [(dict(late, reds=None),) * 2, (late, late)]
        out, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_e"})
        self.assertEqual((out["errors"], out["recovered"]), (4, 1))
        self.assertEqual(self.causes("m_a"), [("detail", "incomplete_cards")])
        self.assertFalse(self.calls)

    def test_unusable_clock_or_grid_never_falls_back(self):
        half, live = self.half("m_a", 13), self.play("m_b", 70)
        self.games = {"m_a": [(half, half)] * 2, "m_b": [(live, live)] * 2}
        for answer, reads, cause in (
            (TimeoutError("private"), 2, "TimeoutError"),
            (dict(CLOCK, version="inplay-v9"), 1, "model_version"),
            (None, 1, "model_version"),
        ):
            with self.subTest(cause):
                self.dispatch.reset_mock()
                self.clock.reset_mock()
                (self.app.base / "gaps.json").unlink(missing_ok=True)
                if isinstance(answer, Exception):
                    self.clock.side_effect = answer
                else:
                    self.clock.side_effect, self.clock.return_value = None, answer
                self.now = START
                out, rows = self.run_pulse()
                self.assertEqual(set(rows), {"m_a"})
                self.assertEqual(out["errors"], 1)
                self.assertEqual(self.clock.call_count, reads)
                self.assertEqual(self.causes("m_b"), [("clock", cause)])
        self.clock.return_value = CLOCK
        self.dispatch.reset_mock()
        (self.app.base / "gaps.json").unlink()
        with patch.object(sys.modules[__name__], "GRID", [[1.0]]):
            _, rows = self.run_pulse()
        self.assertEqual(set(rows), {"m_a"})
        self.assertEqual(self.causes("m_b"), [("clock", "invalid_grid")])
        self.assertNotIn("private", self.output.getvalue())

    def test_blend_collection_is_private_and_needs_a_fresh_preview(self):
        kick = forecast_blend.START + timedelta(days=3)
        match = dict(
            id="m_a",
            date=str(kick.date()),
            time_utc=kick.isoformat(),
            status="not_started",
            home_team=dict(id="home", name="A"),
            away_team=dict(id="away", name="B"),
            league=dict(id="l_4WFCIZ", name="Premier League"),
            forecast=dict(home=0.5, draw=0.3, away=0.2),
            rates=dict(home=1.5, away=1),
        )
        row = dict(
            fixture_id="m_a",
            home="home",
            away="away",
            kickoff=kick.isoformat(),
            issued=(kick - timedelta(hours=1)).isoformat(),
            key="k",
            source="s",
            release=self.app.PINS,
            grid=GRID,
            wdl=[0.6, 0.2, 0.2],
        )
        end = dict(match, status="finished", score_home=2, score_away=0, forecast=None)
        for delay, n in ((5, 1), (50, 0)):
            with self.subTest(delay), patch.object(ml_modal, "fixtures") as calendar:
                (self.app.base / "blend.json").unlink(missing_ok=True)
                self.now = kick - timedelta(minutes=5 + delay)
                self.app.publish("rolling", {}, {"m_a": row})
                self.now = kick - timedelta(minutes=5)
                calendar.return_value = [match]
                self.app.blend()
                self.now = kick + timedelta(hours=2)
                calendar.return_value = [end]
                self.app.blend()
                self.assertEqual(calendar.call_args.kwargs, {"status": "all"})
                report = self.app.blend_report()
                self.assertEqual({r["n"] for r in report["results"]}, {n})
        self.assertNotIn("blend", str(self.app.forecasts()))

    def test_invalid_or_finished_stoppage_cannot_reach_model(self):
        self.now = datetime.fromisoformat(KICK) + timedelta(minutes=120)
        for mid, changes in {
            "m_a": dict(minute=99, minuteAdded=6),
            "m_b": dict(minuteAdded=True),
            "m_c": dict(minuteAdded=-1),
            "m_d": dict(minuteAdded="8"),
            "m_e": dict(status="finished"),
            "m_f": dict(suspended=True),
            "m_g": dict(period="extra_time"),
            "m_h": dict(minute=71, minuteAdded=2),
        }.items():
            detail = dict(
                self.half(mid, 9),
                status="in_play",
                period="second_half",
                minute=90,
                minuteAdded=10,
            )
            detail.update(changes)
            self.games[mid] = [(detail, detail)] * 2
        out, rows = self.run_pulse()
        self.assertEqual(out["scored"], 0)
        self.assertFalse(rows)
        self.assertFalse(self.calls)
