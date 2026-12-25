"""Private live E2E. No stale score, wrong team, duplicate fixture, stale prior,
unsupported period, malformed packet, late issuance or unobserved halftime stats.
A transient failure cannot block the next job or turn into a permanent rejection.
A finished match the source does not have yet is listed, but never asks the models again.
"""

import contextlib
from datetime import UTC, datetime, timedelta
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from test_ml_modal import FIXTURE, ROW, PINS
from vega import ml_modal, sport_lineup
from vega import sport_stream as stream
from vega.ml_modal import receive, drain

NOW = datetime(2026, 12, 15, 12, tzinfo=UTC)
KICK = "2026-12-15T13:00:00Z"
F = dict(
    FIXTURE,
    date="2026-12-15",
    status="not_started",
    time_utc=KICK,
    score_home=None,
    score_away=None,
)
MID = F["id"]
R = dict(
    ROW,
    match_date=F["date"],
    match_status="Fixture",
    home_team_id="h",
    away_team_id="a",
    venue_neutral="False",
)
STATE = dict(
    summary=dict(
        produced="2026-12-14T23:00:00Z",
        observed=NOW.isoformat(),
        digest="abc",
        through="2026-12-14",
        gaps=0,
    ),
    fixtures={R["match_id"]: R},
    history=[],
)
HALF = dict(
    match=MID,
    homeTeam="t_1",
    awayTeam="t_2",
    score=dict(home=1, away=0),
    reds=dict(home=0, away=0),
    freshAt="2026-12-15T13:48:00Z",
    kickoffAt=KICK,
    suspended=False,
    status="half_time",
    revision=7,
    period="first_half",
    families=dict(score="live", stats="live", events="live"),
    stats=[dict(teamId=t, xg=0.4, revision=7) for t in ("t_1", "t_2")],
)


class Stream(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.t = datetime.fromisoformat(HALF["freshAt"])

    def invoke(self, model, req):
        data = req["input"]
        self.calls.append(req["mode"])
        out = {"match_id": data["match_id"]}
        if model == "matchnet":
            self.assertNotIn("forecast", data)
            self.assertNotIn("home_score", data["fixture"])
            out.update(grid=[[1.0]], registered=False, completed=len(data["completed"]))
        else:
            out.update(wdl=[0.4, 0.4, 0.2], phase=data["phase"])
        return dict(output=out)

    def test_delivery(self):
        row = stream.prematch(F, STATE, PINS, self.invoke, None, lambda: NOW)
        self.assertEqual(self.calls, ["preview", "update"])
        self.assertEqual(
            row, stream.prematch(F, STATE, PINS, self.invoke, row, lambda: NOW)
        )
        self.assertEqual(len(self.calls), 2)
        for f in [
            dict(F, status="finished"),
            dict(F, time_utc=NOW.isoformat()),
            dict(F, season="other"),
        ]:
            self.assertIsNone(
                stream.prematch(f, STATE, PINS, self.invoke, row, lambda: NOW)
            )
        clock = iter([NOW, datetime.fromisoformat(KICK)])
        self.assertIsNone(
            stream.prematch(F, STATE, PINS, self.invoke, None, lambda: next(clock))
        )
        self.assertIsNone(
            stream.prematch(
                F,
                dict(STATE, fixtures={"a": R, "b": R}),
                PINS,
                self.invoke,
                None,
                lambda: NOW,
            )
        )
        self.assertIsNone(
            stream.prematch(
                F,
                dict(
                    STATE,
                    summary=dict(STATE["summary"], produced="2026-12-11T00:00:00Z"),
                ),
                PINS,
                self.invoke,
                None,
                lambda: NOW,
            )
        )
        data = stream.inplay(row, HALF, self.t)
        self.assertEqual(data["phase"], "half_time")
        self.assertEqual(data["home"], 1)
        for patch in [
            dict(status="finished"),
            dict(period="extra_time"),
            dict(homeTeam="other"),
            dict(stats=[]),
            dict(suspended=True),
            dict(freshAt=KICK),
            dict(kickoffAt=NOW.isoformat()),
            dict(families={}),
            dict(match="other"),
            dict(stats=[dict(s, xg=None) for s in HALF["stats"]]),
            dict(freshAt=(self.t + timedelta(seconds=30)).isoformat()),
        ]:
            with self.assertRaises(ValueError):
                stream.inplay(row, dict(HALF, **patch), self.t)
        self.assertEqual(
            stream.inplay(
                row,
                dict(HALF, status="in_play", period="second_half", minute=70),
                self.t,
            )["minute"],
            70,
        )
        self.assertIsNone(stream.select(row, None, self.t))
        self.assertIsNone(stream.select(row, None, NOW + timedelta(days=2)))
        self.assertEqual(stream.select(row, None, NOW)["fixture_id"], MID)

    def test_queue(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for club in ["retry", "ok"]:
                receive(
                    root,
                    "tacticrl",
                    dict(
                        mode="signing",
                        club_id=club,
                        player_id="player",
                        as_of_date="2026-01-01",
                    ),
                    PINS,
                )

            def score(m, r):
                if r["club_id"] == "retry":
                    raise RuntimeError("retry")
                return dict(ok=True)

            out = drain(root, root / "done", PINS, score)
            self.assertEqual((out["deferred"], out["processed"]), (1, 1))
            self.assertEqual(len(list((root / "done").glob("*.json"))), 1)

    def test_calendar_reconciliation(self):
        # A final score correction, incomplete Opta packet or unknown match
        # removes that result from the next update. Never synthesize a stint.
        game = dict(F, status="finished", score_home=2, score_away=2)
        source = dict(
            STATE,
            fixtures={"a": dict(R, match_status="Played")},
            history=[{"match": {"match_id": R["match_id"], "match_date": F["date"]}}],
        )
        first = stream.reconcile(source, [game])
        self.assertEqual(len(first["history"]), 1)
        self.assertEqual(first["missing"], [])
        for other in [dict(game, score_home=1), dict(game, season="other")]:
            revised = stream.reconcile(source, [other])
            self.assertEqual(revised["history"], [])
            self.assertEqual(revised["missing"], [MID])
            self.assertNotEqual(first["calendar"], revised["calendar"])
        self.assertEqual(stream.reconcile(source, [])["history"], [])
        self.assertEqual(len(source["history"]), 1)

    def played(self):
        """One result the source has, and one finished match it does not have yet."""
        game = dict(
            F,
            id="m_done",
            date="2026-12-13",
            status="finished",
            score_home=2,
            score_away=2,
        )
        result = dict(
            R, match_id="done", match_date=game["date"], match_status="Played"
        )
        source = dict(
            STATE,
            fixtures={"next": R, "done": result},
            history=[{"match": {"match_id": "done", "match_date": game["date"]}}],
        )
        return source, game, dict(game, id="m_awaited", date="2026-12-14")

    def test_only_a_verified_result_asks_the_models_again(self):
        source, game, awaited = self.played()

        def refresh(prior, *calendar):
            state = stream.reconcile(source, calendar)
            row = stream.prematch(F, state, PINS, self.invoke, prior, lambda: NOW)
            return state, row

        _, first = refresh(None)
        self.assertEqual((first["completed"], len(self.calls)), (0, 2))
        state, row = refresh(first, awaited)
        self.assertEqual(state["missing"], ["m_awaited"])
        self.assertIs(row, first)
        self.assertEqual(len(self.calls), 2)
        _, verified = refresh(first, awaited, game)
        self.assertNotEqual(verified["key"], first["key"])
        self.assertEqual((verified["completed"], len(self.calls)), (1, 4))
        self.assertIs(refresh(verified, game)[1], verified)
        # The corrected score no longer agrees with the source: the result leaves the inputs.
        _, corrected = refresh(verified, awaited, dict(game, score_home=1))
        self.assertNotEqual(corrected["key"], verified["key"])
        self.assertEqual((corrected["completed"], len(self.calls)), (0, 6))

    def test_a_row_stays_as_issued_through_kickoff(self):
        # The real scheduled job, offline. One match finishes before kickoff without a
        # result in the source, another is verified after kickoff.
        sdk = MagicMock()
        sdk.is_local.return_value = False
        sdk.App.return_value.function.side_effect = lambda **kw: lambda f: f
        worker = Path(__file__).parents[1] / "tools" / "modal_sport.py"
        spec = importlib.util.spec_from_file_location("offline_roll", worker)
        app = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modal=sdk):
            spec.loader.exec_module(app)
        app.base = app.source = Path(self.enterContext(tempfile.TemporaryDirectory()))
        app.datetime = MagicMock(wraps=datetime)
        app.invoke, app.blend = self.invoke, MagicMock()
        source, game, awaited = self.played()
        (app.source / "current.json").write_text(json.dumps(source))

        def roll(now, phase, finished):
            app.datetime.now.side_effect = lambda tz: now

            def fixtures(first, last, status="played"):
                return finished if status == "played" else [dict(F, status=phase)]

            with (
                patch.object(ml_modal, "fixtures", fixtures),
                patch.object(sport_lineup, "fetch", return_value=None),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                summary = app.roll()
            return summary["pending_history"], app.read_state("rolling")["rows"][MID]

        _, issued = roll(NOW, "not_started", [])
        self.assertEqual(
            roll(NOW + timedelta(minutes=15), "not_started", [awaited]),
            (["m_awaited"], issued),
        )
        self.assertEqual(
            roll(self.t, "in_play", [awaited, game]), (["m_awaited"], issued)
        )
        self.assertEqual(self.calls, ["preview", "update"])

    def test_live_grid_and_suspension(self):
        # Never pair an unconditional kickoff grid with new live probabilities.
        row = stream.prematch(F, STATE, PINS, self.invoke, None, lambda: NOW)
        live = dict(
            key=row["key"],
            phase="half_time",
            fresh=HALF["freshAt"],
            wdl=[0.6, 0.3, 0.1],
        )
        self.assertNotIn("grid", stream.select(row, live, self.t))
        self.assertIsNone(stream.select(row, live, self.t + timedelta(minutes=4)))
        self.assertIsNone(stream.select(row, dict(live, key="other"), self.t))

    def test_latest_lem(self):
        # A cached forecast must not acquire post-kickoff results. Missing xG stays unknown.
        records = {
            "a": {"day": "2026-12-13", "home": "h", "away": "x", "xg": [1.2, 0.7]},
            "b": {"day": "2026-12-14", "home": "x", "away": "h", "xg": [0.4, None]},
            "c": {"day": "2026-12-15", "home": "h", "away": "a", "xg": [2, 1]},
        }
        report = stream.recent(records, "h", F["date"])
        self.assertEqual([x["fixture_id"] for x in report], ["b", "a"])
        self.assertIsNone(report[0]["xg_for"])
        self.assertEqual(report[0]["xg_against"], 0.4)
