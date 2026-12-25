"""Strength of a club: Elo with home advantage, moved after each match by the margin."""
HOME, K = 62.0, 20.0


def expected(home: float, away: float) -> float:
    return 1 / (1 + 10 ** ((away - home - HOME) / 400))


def update(home: float, away: float, goals: tuple[int, int]) -> tuple[float, float]:
    result = 1.0 if goals[0] > goals[1] else 0.0 if goals[0] < goals[1] else 0.5
    margin = max(1.0, abs(goals[0] - goals[1])) ** 0.5
    d = K * margin * (result - expected(home, away))
    return round(home + d, 1), round(away - d, 1)
