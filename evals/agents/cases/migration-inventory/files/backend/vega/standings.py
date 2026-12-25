"""League table from finished matches."""


def table(matches: list[tuple[str, str, int, int]]) -> list[dict]:
    rows: dict[str, dict] = {}
    for home, away, hg, ag in matches:
        for club, scored, conceded in ((home, hg, ag), (away, ag, hg)):
            r = rows.setdefault(club, {"club": club, "played": 0, "points": 0, "for": 0, "against": 0})
            r["played"] += 1
            r["for"] += scored
            r["against"] += conceded
            r["points"] += 3 if scored > conceded else scored == conceded
    return sorted(rows.values(), key=lambda r: (-r["points"], r["against"] - r["for"], -r["for"], r["club"]))
