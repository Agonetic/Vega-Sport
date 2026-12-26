"""Strength of a club: one number, moved after every match."""

K = 20
HOME = 65


def expected(home: float, away: float) -> float:
    return 1 / (1 + 10 ** ((away - home - HOME) / 400))


def update(home: float, away: float, home_goals: int, away_goals: int) -> tuple[float, float]:
    score = 1.0 if home_goals > away_goals else 0.5 if home_goals == away_goals else 0.0
    move = K * (score - expected(home, away))
    return home + move, away - move
