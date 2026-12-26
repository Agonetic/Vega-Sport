import unittest

from vega.lineup import probable


class Lineup(unittest.TestCase):
    def test_an_injured_player_is_out(self):
        players = [{"id": "a"}, {"id": "b"}]
        self.assertEqual(probable(players, [{"minutes": {"a": 90, "b": 45}}], {"a"}), ["b"])
