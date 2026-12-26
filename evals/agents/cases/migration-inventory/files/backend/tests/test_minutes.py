import unittest

from vega.minutes import played


class Minutes(unittest.TestCase):
    def test_a_starter_taken_off(self):
        self.assertEqual(played(True, None, 63), 63)

    def test_on_and_off_again(self):
        self.assertEqual(played(False, 46, 80), 34)

    def test_never_used(self):
        self.assertEqual(played(False, None, None), 0)

    def test_stoppage_time_is_not_counted(self):
        self.assertEqual(played(False, 94, None), 0)
