import unittest

from vega.retry import give_up, wait


class Retry(unittest.TestCase):
    def test_the_wait_doubles_and_stops(self):
        self.assertEqual([wait(n) for n in (1, 2, 3)], [2, 4, 8])
        self.assertEqual(wait(40), 300)

    def test_a_missing_page_is_final(self):
        self.assertTrue(give_up(1, 404))
        self.assertFalse(give_up(1, 429))
