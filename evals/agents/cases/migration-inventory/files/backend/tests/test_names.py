import unittest

from vega.names import key, same


class Names(unittest.TestCase):
    def test_accents_and_dashes(self):
        self.assertEqual(key("Saint-Étienne"), "saint etienne")

    def test_a_longer_name(self):
        self.assertTrue(same("Kylian Mbappé", "Kylian Mbappé Lottin"))

    def test_one_word_is_not_enough(self):
        self.assertFalse(same("Ronaldo", "Ronaldo Nazário"))
