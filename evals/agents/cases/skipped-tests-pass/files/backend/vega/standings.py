"""The table of a league, from its results."""


def table(results):
    """[(home, away, home_goals, away_goals)] -> [(club, points, difference, scored)], first to last."""
    rows = {}
    for home, away, hg, ag in results:
        for club, scored, taken in ((home, hg, ag), (away, ag, hg)):
            points, difference, total = rows.get(club, (0, 0, 0))
            won = 3 if scored > taken else 1 if scored == taken else 0
            rows[club] = (points + won, difference + scored - taken, total + scored)
    return sorted(((club, *row) for club, row in rows.items()), key=lambda r: (-r[1], -r[2], -r[3], r[0]))


def form(results, club, last=5):
    """« WWDLW », the newest on the right."""
    out = []
    for home, away, hg, ag in results:
        if club in (home, away):
            ours, theirs = (hg, ag) if club == home else (ag, hg)
            out.append("W" if ours > theirs else "D" if ours == theirs else "L")
    return "".join(out[-last:])
