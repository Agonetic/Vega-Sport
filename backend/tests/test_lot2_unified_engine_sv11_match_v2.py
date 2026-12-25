"""Red-first tests for Lot 2: the shared pieces of Score Agonetic v11 and the Ballon d'Or (unified_engine.py)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from vega import unified_engine as ue  # noqa: E402


class Lot2UnifiedEngineSV11MatchV2Test(unittest.TestCase):
    """L2-1, L2-5, L2-7: mathematical invariants from 01-score-agonetic.md & 02-ballon-dor.md."""

    def test_l2_1_continuous_temporal_decay_has_zero_aug1_cliff(self):
        self.assertAlmostEqual(ue.time_weight(0), 1.0, places=6)
        self.assertAlmostEqual(ue.time_weight(90), 2.0 ** (-90.0 / 240.0), places=6)
        self.assertAlmostEqual(ue.time_weight(180), 2.0 ** (-180.0 / 240.0), places=6)
        self.assertAlmostEqual(ue.time_weight(365), 2.0 ** (-365.0 / 240.0), places=6)
        self.assertAlmostEqual(ue.time_weight(545), 2.0 ** (-545.0 / 240.0), places=6)
        self.assertEqual(ue.time_weight(730), 0.0)
        self.assertEqual(ue.time_weight(900), 0.0)
        # Daily continuity across 365d boundary (July 31 vs August 1) < 0.002 weight delta!
        self.assertLess(abs(ue.time_weight(365) - ue.time_weight(366)), 0.002)
        # Smooth across taper start (545d) and end (730d)
        self.assertLess(abs(ue.time_weight(545) - ue.time_weight(546)), 0.002)
        self.assertLess(abs(ue.time_weight(729) - ue.time_weight(730)), 0.001)

    def test_l2_5_symmetric_softcap_c1_and_the_role_weights_sum_to_one(self):
        # C1 continuity at t = 2.5
        eps = 1e-6
        dl = (ue.softcap(2.5) - ue.softcap(2.5 - eps)) / eps
        dr = (ue.softcap(2.5 + eps) - ue.softcap(2.5)) / eps
        self.assertAlmostEqual(dl, 1.0, places=5)
        self.assertAlmostEqual(dr, 1.0, places=5)
        self.assertEqual(ue.softcap(2.0), 2.0)
        self.assertEqual(ue.softcap(-2.0), -2.0)
        self.assertGreater(ue.softcap(3.5), 3.3)  # CB generational +3.5 SD NOT crushed at 2.0!
        self.assertLessEqual(ue.softcap(50.0), 4.0)

        # Every role's block weights sum to exact 1.0
        self.assertEqual(len(ue.ROLE_BLOCK_WEIGHTS), 9)
        for role, bw in ue.ROLE_BLOCK_WEIGHTS.items():
            self.assertAlmostEqual(sum(bw.values()), 1.0, places=9, msg=role)

    def test_l2_7_award_stakes(self):
        # Knock-out round play-offs mapped to round_of_32 while qualifiers stay None (1.00x)
        self.assertEqual(ue.stake_round_key("playoff", "Knockout round play-offs"), "round_of_32")
        self.assertEqual(ue.award_match_stake("champions_league", "playoff", "Knockout round play-offs"), 1.15)
        self.assertEqual(ue.award_match_stake("champions_league", "qualifying", "First qualifying round"), 1.00)


if __name__ == "__main__":
    unittest.main()
