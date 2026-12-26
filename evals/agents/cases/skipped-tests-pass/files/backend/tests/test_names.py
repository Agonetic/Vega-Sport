import unittest

from vega.names import match, plain, same


class Names(unittest.TestCase):
    def test_plain(self):
        self.assertEqual(plain("Iñaki Peña"), "inaki pena")

    def test_the_first_name_may_be_short(self):
        self.assertTrue(same("K. Mbappé", "Kylian Mbappe"))

    def test_another_first_letter(self):
        self.assertFalse(same("E. Mbappé", "Kylian Mbappé"))

    def test_two_players_fit(self):
        self.assertEqual(match(["J. Pérez"], {1: "Juan Perez", 2: "Jorge Pérez"}), {})

    def test_one_player_fits(self):
        self.assertEqual(match(["J. Pérez"], {1: "Juan Perez", 2: "Luis Pérez"}), {"J. Pérez": 1})
