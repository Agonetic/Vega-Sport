"""Table of a league after each matchday."""


def table(matches: list[dict]) -> list[dict]:
    rows: dict[str, dict] = {}
    for m in matches:
        for me, other, i in (("home", "away", 0), ("away", "home", 1)):
            r = rows.setdefault(m[me], {"club": m[me], "played": 0, "points": 0, "goals_for": 0, "goals_against": 0})
            gf, ga = m["score"][i], m["score"][1 - i]
            r["played"] += 1
            r["points"] += 3 if gf > ga else 1 if gf == ga else 0
            r["goals_for"] += gf
            r["goals_against"] += ga
    return sorted(rows.values(), key=lambda r: (-r["points"], r["goals_against"] - r["goals_for"], -r["goals_for"]))
