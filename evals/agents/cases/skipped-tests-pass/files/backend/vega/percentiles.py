"""Where a player stands among the players of the season."""


def percentile(value, values):
    """Share of the values below this one, 0 to 100. A tie counts for half."""
    if not values:
        return None
    below = sum(v < value for v in values)
    ties = sum(v == value for v in values)
    return round(100 * (below + ties / 2) / len(values), 1)


def per_90(total, minutes, floor=180):
    """A figure per 90 minutes; none under two matches played."""
    return round(90 * total / minutes, 2) if minutes >= floor else None
