"""Expected goals of a shot, from its distance, its angle and what came before it."""
import math

COEF = {"distance": -0.118, "angle": 1.32, "header": -0.61, "penalty": 2.9, "intercept": -0.92}


def angle(x: float, y: float) -> float:
    """Opening of the goal seen from the shot, in radians. x, y in metres from the middle of the goal line."""
    return abs(math.atan2(7.32 * x, x * x + y * y - (7.32 / 2) ** 2))


def xg(x: float, y: float, header: bool = False, penalty: bool = False) -> float:
    if penalty:
        return 0.79
    z = COEF["intercept"] + COEF["distance"] * math.hypot(x, y) + COEF["angle"] * angle(x, y) + COEF["header"] * header
    return round(1 / (1 + math.exp(-z)), 3)
