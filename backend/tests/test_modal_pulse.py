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

The chances created so far move the running rates only from the tenth minute, and only with
both teams' live xG. Missing, stale, foreign or invalid xG leaves the plain clock, never zero
xG and never a gap. The halftime model is unaffected. Each ten minutes the first forecast is
kept beside the plain clock for a later comparison. That record must not be public, must not
change once written, and must never stop a forecast.

A confirmed line-up adds a second pre-match forecast. A failed or missing line-up must leave
the original row as it was. After kickoff neither the grid nor the line-up forecast is served.

The blend collector writes only its private ledger. It must not use a stale preview. It also
reads the match's own public forecast in the last hour. If that read fails, the pair stays.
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
            detail = self.play(mid, minute, phase, added, stats=[])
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
            detail = self.play(mid, 70, score={"home": 1, "away": 1}, reds=reds, stats=[])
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

    def xg(self, home, away):
        return [{"teamId": "home", "xg": home}, {"teamId": "away", "xg": away}]

    def test_chances_move_the_running_forecast(self):
        level = dict(score={"home": 1, "away": 1})
        for mid, stats in {
            "m_a": self.xg(2.4, 0.1),
            "m_b": self.xg(0.1, 2.4),
            "m_c": self.xg(0, 0),
        }.items():
            detail = self.play(mid, 70, stats=stats, **level)
            self.games[mid] = [(detail, detail)] * 2
        half = self.half("m_d", 13)
        self.games["m_d"] = [(half, half)] * 2
        out, rows = self.run_pulse()
        self.assertEqual((out["scored"], out["errors"]), (4, 0))
        plain = inplay.ctmc_outcome(1.4, 0.4, 70, 1, 1, 0, 0, CLOCK)
        self.assertGreater(rows["m_a"]["wdl"][0], plain[0])
        self.assertGreater(rows["m_b"]["wdl"][2], plain[2])
        # No chances for either side is a real observation: both rates fall.
        self.assertGreater(rows["m_c"]["wdl"][1], plain[1])
        for mid in ("m_a", "m_b", "m_c"):
            self.assertEqual(rows[mid]["method"], "production_clock_chances")
            self.assertAlmostEqual(sum(rows[mid]["wdl"]), 1)
        self.assertEqual(rows["m_d"]["method"], "test_clock")
        self.assertEqual([c["match_id"] for c in self.calls], ["om_d"])

    def test_chances_match_the_tested_formula(self):
        # Worked by hand from the frozen coefficients. A flat profile leaves 2/7 at 70 minutes,
        # less a third of the fifth quarter-hour... so the share played is 1 - (1/7)(2/3 + 2).
        from math import exp, log

        played = 1 - (2 / 3 + 1 + 1) / 7
        self.assertAlmostEqual(1 - inplay.remaining(CLOCK["profile"], 65), played)
        own, other = log((3 + 1.9) / (3 + 1.4 * played)), log((3 + 0.3) / (3 + 0.4 * played))
        c = (0.5181023660209717, -0.1923953278209434, -0.06137227552957844, 0.25249735721881106, 0.042650678372194696, 0.06526238685479357)
        k = -0.0681876835759522
        up = exp(c[0] * own + c[1] * other + c[2] + c[3] * own * played + c[4] * played + c[5] * log(1.4) + k)
        down = exp(c[0] * other + c[1] * own - c[2] + c[3] * other * played + c[4] * played + c[5] * log(0.4) + k)
        detail = self.play("m_a", 65, stats=self.xg(1.9, 0.3))
        self.games["m_a"] = [(detail, detail)] * 2
        _, rows = self.run_pulse()
        for got, want in zip(rows["m_a"]["wdl"], inplay.ctmc_outcome(1.4 * up, 0.4 * down, 65, 1, 0, 0, 0, CLOCK)):
            self.assertAlmostEqual(got, want)

    def test_unusable_xg_leaves_the_plain_clock(self):
        live = {"score": "live", "events": "live", "stats": "live"}
        for i, updates in enumerate((
            dict(stats=None),
            dict(stats=self.xg(1, 1)[:1]),
            dict(stats=self.xg(None, 1)),
            dict(stats=self.xg(True, 1)),
            dict(stats=self.xg(-0.1, 1)),
            dict(stats=self.xg(float("nan"), 1)),
            dict(stats=[{"teamId": "home", "xg": 1}, {"teamId": "other", "xg": 1}]),
            dict(stats=self.xg(2, 0), families=dict(live, stats="core")),
        )):
            detail = self.play(f"m_{i}", 70, **updates)
            self.games[f"m_{i}"] = [(detail, detail)] * 2
        early = self.play("m_early", 9, "first_half", stats=self.xg(2, 0))
        self.games["m_early"] = [(early, early)] * 2
        out, rows = self.run_pulse()
        self.assertEqual((out["scored"], out["errors"], out["recovered"]), (9, 0, 0))
        self.assertEqual({r["method"] for r in rows.values()}, {"production_clock"})
        self.assertEqual(self.app.read_state("play").get("rows", {}), {})

    def test_first_forecast_of_each_ten_minutes_is_kept_privately(self):
        def at(minute, xg, phase="second_half"):
            detail = self.play("m_a", minute, phase, stats=self.xg(xg, 0.2))
            self.games["m_a"] = [(detail, detail)] * 2
            self.dispatch.reset_mock()
            self.now = START
            return self.run_pulse()[1]["m_a"]

        first = at(61, 1)
        kept = self.app.read_state("play")["rows"]["m_a"]
        self.assertEqual(list(kept), ["6"])
        self.assertEqual(kept["6"]["chances"], first["wdl"])
        plain = inplay.ctmc_outcome(1.4, 0.4, 61, 1, 0, 0, 0, CLOCK)
        for got, want in zip(kept["6"]["current"], plain):
            self.assertAlmostEqual(got, want)
        at(69, 3)
        self.assertEqual(self.app.read_state("play")["rows"]["m_a"], kept)
        at(70, 3)
        at(90, 3)
        self.assertEqual(sorted(self.app.read_state("play")["rows"]["m_a"]), ["6", "7"])
        self.assertNotIn("current", first)
        (self.app.base / "play.json").write_text("broken")
        self.assertEqual(at(80, 3)["method"], "production_clock_chances")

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
        cells = [[0.0] * 6 for _ in range(6)]
        cells[1][0], cells[3][1], cells[0][0], cells[0][1] = 0.4, 0.1, 0.3, 0.2
        public = dict(match="m_a", forecast=dict(match["forecast"], grid=cells))
        for delay, n, answer, goals in ((5, 1, public, 1), (5, 1, TimeoutError(), 0), (50, 0, public, 0)):
            with (
                self.subTest(delay=delay, goals=goals),
                patch.object(ml_modal, "fixtures") as calendar,
                patch.object(forecast_blend, "fetch", side_effect=[answer]) as read,
            ):
                (self.app.base / "blend.json").unlink(missing_ok=True)
                self.now = kick - timedelta(minutes=5 + delay)
                self.app.publish("rolling", {}, {"m_a": row})
                self.now = kick - timedelta(minutes=5)
                calendar.return_value = [match, dict(match, id="m_later", time_utc=(kick + timedelta(hours=3)).isoformat())]
                out = self.app.blend()
                self.assertEqual((out["paired"], out["goals"], out["lineups"]), (n, goals, 0))
                self.now = kick + timedelta(hours=2)
                calendar.return_value = [end]
                self.app.blend()
                read.assert_called_once_with("m_a")
                self.assertEqual(calendar.call_args.kwargs, {"status": "all"})
                report = self.app.blend_report()
                counts = {r["model"]: r["n"] for r in report["results"]}
                self.assertEqual((counts["matchnet"], counts["blend"]), (n, n))
                self.assertEqual((counts["matchnet_over"], counts["blend_over"]), (goals, goals))
                self.assertEqual((counts["lineup"], report["running"]["n"]), (0, 0))
        self.assertNotIn("blend", str(self.app.forecasts()))

    def roll(self, answer):
        """The scheduled pre-match job with one fixture an hour before kickoff."""
        from vega import sport_lineup

        kick = START + timedelta(hours=1)
        match = dict(id="m_a", date=str(kick.date()), time_utc=kick.isoformat(), status="not_started")
        row = dict(fixture_id="m_a", opta_id="o", home="home", away="away", kickoff=kick.isoformat(), release=self.app.PINS, key="k", grid=GRID, wdl=[0.6, 0.2, 0.2], source="s", day=match["date"], issued=START.isoformat())
        self.app.source = self.app.base
        (self.app.base / "current.json").write_text("{}")
        state = dict(missing=[], unverified=0, summary={}, fixtures={})
        with (
            patch.object(ml_modal, "fixtures", return_value=[match]),
            patch.object(sport_stream, "prematch", side_effect=lambda *a: dict(a[4] or row)),
            patch.object(sport_stream, "reconcile", return_value=state),
            patch.object(self.app, "completed_since", return_value=[]),
            patch.object(self.app, "blend", create=True),
            patch.object(sport_lineup, "fetch", side_effect=answer if isinstance(answer, Exception) else None, return_value={}),
            patch.object(sport_lineup, "forecast", side_effect=answer if isinstance(answer, Exception) else None, return_value=answer) as call,
        ):
            return self.app.roll(), self.app.read_state("rolling")["rows"]["m_a"], call

    def test_a_line_up_never_replaces_the_original_forecast(self):
        from vega.sport_lineup import LineupGap

        out, row, call = self.roll(LineupGap("unpublished"))
        self.assertNotIn("lineup", row)
        self.assertEqual(out["lineups"], dict(ready=0, waiting={"m_a": "unpublished"}))
        self.assertEqual(out["errors"], 0)
        found = dict(key="l", wdl=[0.5, 0.3, 0.2], issued=START.isoformat())
        out, row, call = self.roll(found)
        self.assertEqual((row["lineup"], row["wdl"], row["key"]), (found, [0.6, 0.2, 0.2], "k"))
        self.assertEqual(out["lineups"], dict(ready=1, waiting={}))
        self.assertEqual(self.app.forecasts()["m_a"]["lineup"], found)
        # An outage keeps the line-up forecast that was already issued.
        out, row, call = self.roll(TimeoutError("private"))
        self.assertEqual(row["lineup"], found)
        self.assertEqual(out["lineups"]["waiting"], {"m_a": "TimeoutError"})
        # Too far from kickoff there is nothing to read.
        self.now = START - timedelta(hours=3)
        (self.app.base / "rolling.json").unlink()
        out, row, call = self.roll(found)
        call.assert_not_called()
        self.assertNotIn("private", self.output.getvalue())

    def test_the_line_up_forecast_is_withheld_after_kickoff(self):
        detail = self.play("m_a", 70)
        self.games["m_a"] = [(detail, detail)] * 2
        original = self.app.publish

        def publish(name, summary, rows):
            if name == "rolling":
                rows["m_a"]["lineup"] = dict(wdl=[0.5, 0.3, 0.2])
            return original(name, summary, rows)

        with patch.object(self.app, "publish", publish):
            _, rows = self.run_pulse()
        self.assertNotIn("lineup", rows["m_a"])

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
