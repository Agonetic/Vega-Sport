import unittest

from vega.share_card import HEIGHT, WIDTH, curve, headline

MATCH = {
    "home": {"name": "Nice"}, "away": {"name": "Lens"}, "score": [2, 1], "minutes": 90,
    "forecast": [{"minute": 0, "home": 0.5}, {"minute": 45, "home": 0.25}, {"minute": 90, "home": 1}],
}


class ShareCard(unittest.TestCase):
    def test_the_curve_fills_the_picture(self):
        self.assertEqual(curve(MATCH), [(0, HEIGHT / 2), (WIDTH / 2, HEIGHT * 0.75), (WIDTH, 0)])

    def test_the_headline(self):
        self.assertEqual(headline(MATCH), "Nice 2–1 Lens")
