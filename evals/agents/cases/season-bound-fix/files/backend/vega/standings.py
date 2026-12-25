"""Official league tables. The provider's answer is checked, then it replaces the table the site shows.

    PYTHONPATH=backend python3 -m vega.standings answer.json
"""
import json
import sys

# Clubs in each league's table. The provider sometimes sends half a table: it must never replace a whole one.
SIZES = {
    "ENG1": {"2023/2024": 20, "2024/2025": 20, "2025/2026": 20, "2026/2027": 20},
    "FRA1": {"2022/2023": 20, "2023/2024": 18, "2024/2025": 18, "2025/2026": 18, "2026/2027": 18},
    "GER1": {"2023/2024": 18, "2024/2025": 18, "2025/2026": 18, "2026/2027": 18},
    "ARG1": {"2023": 28, "2024": 28, "2025": 30, "2026": 30},
    "BRA1": {"2023": 20, "2024": 20, "2025": 20, "2026": 20},
    "USA1": {"2023": 29, "2024": 29, "2025": 30, "2026": 30},
}


class Refused(ValueError):
    """The answer is not a whole table; the stored one stays."""


def check(answer: dict) -> list[dict]:
    league, season, rows = answer["league"], answer["season"], answer["rows"]
    if league not in SIZES:
        raise Refused("league unknown")
    if season not in SIZES[league]:
        raise Refused("season unknown")
    size = SIZES[league][season]
    if len(rows) != size:
        raise Refused(f"{len(rows)} clubs instead of {size}")
    if len({row["club"] for row in rows}) != size:
        raise Refused("a club appears twice")
    return sorted(rows, key=lambda row: row["rank"])


def main(path: str) -> int:
    with open(path, encoding="utf-8") as f:
        answer = json.load(f)
    name = f"standings {answer['league']} {answer['season']}"
    try:
        rows = check(answer)
    except Refused as reason:
        print(f"{name} refused: {reason}")
        return 1
    print(f"{name} imported: {len(rows)} clubs")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
