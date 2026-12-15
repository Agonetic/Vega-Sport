"""Private workflow failures. Reject swapped model inputs, stale receipts,
promoted challenger claims, mismatched player or cutoff, unpaired or non-blind
judgements. A provider label can never become executable HTML.
"""

import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

from vega import ml_review as review
from vega import ml_pilot as pilot


class Pilot(unittest.TestCase):
    def test_blind_brief(self):
        record = dict(
            brief="b",
            club="c",
            window="winter",
            analyst="a",
            control=dict(minutes=50, players=["1", "2"]),
            vega=dict(minutes=30, players=["1", "3"]),
        )
        blind, key = pilot.blind(record)
        self.assertEqual(set(blind), {"brief", "lists"})
        self.assertNotIn("vega", json.dumps(blind))
        self.assertEqual(set(blind["lists"]), {"A", "B"})
        result = dict(
            brief="b",
            reviewer="other",
            scores={"A": 4, "B": 4},
            packet=hashlib.sha256(pilot.wire(blind)).hexdigest(),
        )
        self.assertEqual(pilot.evaluate([(record, key, result)])["minutes_saved_fraction"], 0.4)
        self.assertFalse(pilot.evaluate([(record, key, result)])["target_observed"])
        # Padding must not disguise a second vote or a second club.
        for value in (" a ", " ", "A", None):
            with self.assertRaises(ValueError):
                pilot.evaluate([(record, key, dict(result, reviewer=value))])
        with self.assertRaises(ValueError):
            pilot.blind(dict(record, club=" c "))
        for bad in (dict(result, reviewer="a"), dict(result, brief="c"), dict(result, scores={"A": 5})):
            with self.assertRaises(ValueError):
                pilot.evaluate([(record, key, bad)])
        with self.assertRaises(ValueError):
            pilot.evaluate([(record, key, result)] * 2)
        with self.assertRaises(ValueError):
            pilot.evaluate([(dict(record, vega=record["control"]), key, result)])

    def test_manifest_boundary(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for name in review.FILES:
                (root / name).write_text("{}")
            digest = review.seal(root)
            with self.assertRaises(ValueError):
                review.load(root, "a" * 64)
            (root / "lem.json").write_text("null")
            with self.assertRaises(ValueError):
                review.load(root, digest)
            with self.assertRaises(FileExistsError):
                review.seal(root)

    @unittest.skipUnless(os.getenv("VEGA_REVIEW_ARCHIVE"), "private paired outputs required")
    def test_actual_prediction_outputs(self):
        root = Path(os.environ["VEGA_REVIEW_ARCHIVE"])
        pin = os.environ["VEGA_REVIEW_DIGEST"]
        payload = review.load(root, pin)
        original = review.render(payload, pin)
        for label in ("TacticRL", "MatchNet", "LEM", "PSxG", "LiveWP"):
            self.assertIn(label, original)
        self.assertNotIn("https://", original)
        for keys, v in (
            # An unrelated or promoted ablation cannot justify a recruitment claim.
            (("ablation", "archive"), "foreign"),
            (("ablation", "promote"), True),
            # A re-sealed report must not swap paired evidence or inflate a player profile.
            (("feed", "receipts", 0, "sealed_at"), "2029-01-01T00:00:00Z"),
            (("feed", "profiles", "fixtures"), 99),
            (("feed", "profiles", "teams", next(iter(payload["feed"]["profiles"]["teams"])), "xg"), 99),
            (("feed", "receipts", 0, "score10", 0), 2),
            (
                ("feed", "receipts", 0, "shots", 1, "event_id"),
                payload["feed"]["receipts"][0]["shots"][0]["event_id"],
            ),
            (("matchnet", "horizons", "J2", "paired"), {}),
            (("matchnet", "horizons", "T60", "benchmarks"), {}),
            (("matchnet", "horizons", "T60", "systems", "matchnet_v51", "paired_common"), {}),
            (("matchnet", "inventory", "J2", "competitions"), {}),
            (("signing", "fit", "source", "team"), payload["signing"]["fit"]["destination"]["team"]),
            # Geometry on hidden players and unpinned transfer comparisons cannot be certified.
            (("optical", "matches", 0, "partial_blocked_segments"), 999999999),
            (("lem", "external"), {"promote": True}),
            (("ht", "promote"), True),
            (("signing", "fit", "forecast_adjustment"), 1),
            (("matchnet", "settlement_sha256"), "b" * 64),
            (("feed", "receipts", 0, "heads_sha256"), "a" * 64),
            (("signing", "fit", "candidate", "player_id"), "wrong"),
        ):
            item = review.load(root, pin)
            cursor = item
            for key in keys[:-1]:
                cursor = cursor[key]
            cursor[keys[-1]] = v
            with self.assertRaises(ValueError):
                review.render(item, pin)
        payload["signing"]["fit"]["candidate"]["player_name"] = "</script><script>window.fail=1</script>"
        self.assertNotIn("<script>window.fail", review.render(payload, pin))
