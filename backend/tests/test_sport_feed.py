"""Feed failure modes: rollback, mixed release, future clocks, missing players,
unfinished games, non-integral action IDs and replays labelled as live.

The club roster keeps each player's latest name, shirt and starting role. A later bench
appearance must not erase the role. A season or competition outside the four must not count.
A snapshot saved before the roster existed must be rebuilt although its files are unchanged.
"""

from datetime import UTC, datetime
from pathlib import Path
import tempfile
import unittest

from vega import sport_feed as feed


class Source(unittest.TestCase):
    def test_pins(self):
        manifest = dict(
            generation="20261214T230037Z-r49402834036",
            produced_at_utc="2026-12-14T23:00:37Z",
            tag="opta-latest",
            assets=[dict(name=f, sha256="e" * 64, bytes=100) for f in feed.FILES],
        )
        now = datetime(2026, 12, 15, tzinfo=UTC)
        self.assertEqual(len(feed.pins(manifest, now, None)), 6)
        for previous in ("2026-12-15T00:00:00Z",):
            with self.assertRaises(ValueError):
                feed.pins(manifest, now, previous)
        with self.assertRaises(ValueError):
            feed.pins(manifest, datetime(2026, 12, 14, tzinfo=UTC), None)
        for bad in (
            manifest["assets"][:-1],
            manifest["assets"] + manifest["assets"][:1],
        ):
            with self.assertRaises(ValueError):
                feed.pins(dict(manifest, assets=bad), now, None)

    def test_integer(self):
        self.assertEqual(feed.integer(123.0), 123)
        for x in (False, 0.5, None, float("nan")):
            with self.assertRaises(ValueError):
                feed.integer(x)

    def test_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fx = dict(
                match_id="opta",
                match_date="2026-12-12",
                home_team_id="h",
                away_team_id="a",
                competition="EPL",
            )
            events = [{"event_id": 1}]
            key = feed.store_events(root, events)
            pkt = feed.packet(root, fx, key, "2026-12-15T00:00:00Z")
            self.assertTrue(pkt["historical"])
            self.assertEqual(pkt["records"][0]["received_at"], pkt["as_of"])
            self.assertEqual(pkt["records"][0]["event"], events[0])
            with self.assertRaises(ValueError):
                feed.packet(root, fx, "../oops", "2026-12-15T00:00:00Z")
            (root / (key + ".gz")).write_bytes(b"bad")
            with self.assertRaises((ValueError, OSError)):
                feed.packet(root, fx, key, pkt["as_of"])

    def test_roster(self):
        import pyarrow as pa
        import pyarrow.parquet as pq

        def seat(match, player, name, shirt, position, team="h"):
            return dict(match_id=match, team_id=team, player_id=player, player_name=name, shirt_number=shirt, position=position, is_starter=position != "Substitute")

        fixtures = {
            m: dict(match_id=m, match_date=d, season=s, match_status="Played")
            for m, d, s in (
                ("old", "2026-05-01", "2025-2026"),
                ("one", "2026-08-20", "2026-2027"),
                ("two", "2026-12-20", "2026-2027"),
            )
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "opta_lineups.parquet"
            pq.write_table(pa.Table.from_pylist([
                seat("two", "x", "New Name", 9.0, "Substitute"),
                seat("one", "x", "Old Name", 19.0, "Striker"),
                seat("one", "y", "Reserve", None, "Substitute"),
                seat("one", "z", "Rival", 1.0, "Goalkeeper", "a"),
                seat("old", "gone", "Left Club", 4.0, "Defender"),
                seat("elsewhere", "w", "Other Cup", 5.0, "Defender"),
                seat("one", "n", None, 6.0, "Defender"),
            ]), path)
            self.assertEqual(
                feed.roster(path, fixtures),
                {
                    "h": {"x": ["New Name", 9, "Striker"], "y": ["Reserve", None, "Substitute"]},
                    "a": {"z": ["Rival", 1, "Goalkeeper"]},
                },
            )

    def test_synthetic_prefix_fit(self):
        # Exclude goals scored after the forecast half-year boundary.
        shots = [("2025-01-01", [1] + [0] * 11, int(i % 10 == 0)) for i in range(2500)]
        a = feed.fit(shots, "2026-07-01")
        b = feed.fit(shots + [("2026-07-01", [1] * 12, 1)], "2026-07-01")
        self.assertEqual(a, b)
        self.assertAlmostEqual(a["coefficients"][0], -2.19722, places=4)
        with self.assertRaises(ValueError):
            feed.fit(shots[:20], "2026-07-01")

    def test_sent_off_after_substitution(self):
        # A red to an already withdrawn starter must leave the on-field eleven intact.
        from vega.ml_opta_history import completed
        from unittest.mock import patch

        rows = [
            dict(
                opta_player_key=f"{s}{i}",
                team=s,
                player=f"{s}{i}",
                formation_place=i,
                position="Defender",
                is_starter=i < 11,
                sub_on_minute=0,
            )
            for i in range(12)
            for s in "ha"
        ]
        actions = [
            dict(
                period_code=p,
                minute=m,
                second=0,
                team="h",
                player=f"h{i}",
                type_code=t,
                qualifiers=q,
            )
            for p, m, i, t, q in [
                (1, 46, 0, 30, "{}"),
                (2, 88, 1, 18, "{}"),
                (2, 88, 11, 19, "{}"),
                (2, 97, 1, 17, '{"33":null}'),
                (2, 98, 0, 30, "{}"),
            ]
        ]
        with patch("vega.ml_matchnet_inputs._completed"):
            result, _ = completed(
                dict(
                    match_id="fixture",
                    match_date="2026-12-08",
                    home_team_id="h",
                    away_team_id="a",
                ),
                datetime(2026, 12, 15, tzinfo=UTC),
                rows,
                actions,
                dict(
                    geometric_xg={
                        "2026-H2": dict(
                            trained_through="2026-06-30", coefficients=[0] * 12
                        )
                    }
                ),
            )
        self.assertEqual(len(result["match"]["stints"]), 2)
        self.assertEqual(result["match"]["stints"][-1]["n_h"], 11)
