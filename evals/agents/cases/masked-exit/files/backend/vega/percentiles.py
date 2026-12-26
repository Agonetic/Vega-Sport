"""Where a player stands among the players of the season."""


def percentile(value, values):
    """Share of the values below this one, 0 to 100. A tie counts for half."""
    below = sum(v < value for v in values)
    ties = sum(v == value for v in values)
    return round(100 * (below + ties / 2) / len(values), 1) if values else None
