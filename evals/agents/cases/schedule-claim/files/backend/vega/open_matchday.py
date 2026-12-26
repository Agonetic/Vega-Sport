"""Open-matchday: fixtures and results of the leagues the main provider does not cover."""
from datetime import timedelta

EVERY = timedelta(hours=6)

# Name of the competition in the source -> our id. Anything else is a friendly.
COMPETITIONS = {
    "Hungary - NB I": "l_hun1",
    "Hungary - NB II": "l_hun2",
    "Bulgaria - First League": "l_bul1",
    "Ukraine - Premier League": "l_ukr1",
    "North Macedonia - First League": "l_mkd1",
}
FRIENDLY = "l_friendly"


def competition(name):
    return COMPETITIONS.get(name, FRIENDLY)


def rows(lines):
    """The matches of a file of the source, ready to be stored."""
    return [
        {
            "match_id": f"om_{line['id']}",
            "competition": competition(line["competition"]),
            "home": line["home"],
            "away": line["away"],
            "kickoff": line["date"],
            "score": line.get("score"),
        }
        for line in lines
    ]
