import unittest

from vega.per90 import per90, ranked


class Per90(unittest.TestCase):
    def test_a_rate(self):
        self.assertEqual(per90(10, 1800), 0.5)

    def test_nobody_is_ranked_under_900_minutes(self):
        self.assertFalse(ranked(890))
