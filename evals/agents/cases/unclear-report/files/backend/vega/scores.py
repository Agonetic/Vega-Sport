"""Final score of a finished match, rebuilt from its events."""

# Opta period ids: 1 and 2 are the halves, 3 and 4 the extra time, 5 the shoot-out.
GOALS = ("goal", "penalty_goal")


def final_score(events):
    """(home, away) from the goal events. An own goal counts for the other side."""
    home = away = 0
    for e in events:
        if e["period"] > 2:
            continue
        for_home = e["side"] == "home"
        if e["type"] == "own_goal":
            for_home = not for_home
        elif e["type"] not in GOALS:
            continue
        home += for_home
        away += not for_home
    return home, away
