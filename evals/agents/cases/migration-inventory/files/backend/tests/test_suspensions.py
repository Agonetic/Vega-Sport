import unittest

from vega.suspensions import misses


class Suspensions(unittest.TestCase):
    def test_every_fifth_yellow(self):
        self.assertEqual([misses(n, False) for n in (0, 4, 5, 6, 10)], [0, 0, 1, 0, 1])

    def test_two_yellows_in_a_match(self):
        self.assertEqual(misses(5, True, second_yellow=True), 1)
