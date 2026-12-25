"""The picture posted when a match ends: score, scorers and the win probability curve of the match page."""
WIDTH, HEIGHT = 1080, 320
LAST_MINUTE = 90


def curve(match: dict) -> list[tuple[float, float]]:
    """Points of the curve, left to right, as (x, y) in the picture."""
    return [
        (round(point["minute"] * WIDTH / LAST_MINUTE, 1), round(HEIGHT * (1 - point["home"]), 1))
        for point in match["forecast"]
        if point["minute"] <= LAST_MINUTE
    ]


def headline(match: dict) -> str:
    return f"{match['home']['name']} {match['score'][0]}–{match['score'][1]} {match['away']['name']}"
