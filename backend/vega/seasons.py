"""Agonetic sporting season of a provider edition (port of the previous pipeline's football_seasons.py).

The provider edition ("2026", "2025/2026") is kept in core.competition_seasons.native_label.
The Agonetic season is always "YYYY/YYYY+1" and its id is the starting year, which orders the
season partitions. Tournaments played in June/July belong to the season that ends then.
"""

from datetime import date, datetime, timezone
import re
from typing import NamedTuple
import unicodedata

SEASON = re.compile(r"^([12]\d{3})(?:/([12]\d{3}))?$")
WORLD_CUP_ID = "l_1XLtP0"
EXCEPTIONS = {
    ("world_cup", 2022): 2022,  # Qatar was played in Nov–Dec 2022.
    ("afcon", 2025): 2025,  # Morocco Dec 2025–Jan 2026.
    ("afcon", 2023): 2023,  # Played Jan 2024.
    ("afcon", 2021): 2021,  # Played Jan 2022.
    ("euro", 2020): 2020,  # Played in 2021.
    ("asian_cup", 2023): 2023,
    # The yearly Club World Cup was a winter tournament until 2023.
    ("club_world_cup", 2021): 2021,  # Played Feb 2022.
    ("club_world_cup", 2022): 2022,  # Played Feb 2023.
    ("club_world_cup", 2023): 2023,  # Played Dec 2023.
}
FIRST_SEASON = 1850
LAST_ARCHIVE_SEASON = 2020


def _plain(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    return "".join(c for c in value if not unicodedata.combining(c)).lower()


def tournament_kind(league_key=None, league_name=None):
    name = _plain(league_name)
    if re.search(r"\b(qualif\w*|preliminary)\b", name):
        return None
    if league_key == WORLD_CUP_ID:
        return "world_cup"
    if "club world cup" in name or "coupe du monde des clubs" in name:
        return "club_world_cup"
    if "world cup" in name or "coupe du monde" in name:
        return "world_cup"
    if (
        any(
            k in name
            for k in (
                "africa cup of nations",
                "african cup of nations",
                "coupe d'afrique des nations",
                "coupe d afrique des nations",
                "afcon",
                "caf africa cup",
            )
        )
        or name.strip() == "can"
    ):
        return "afcon"
    if name.strip() in ("euro", "uefa euro") or "european championship" in name:
        return "euro"
    if "copa america" in name:
        return "copa_america"
    if "asian cup" in name:
        return "asian_cup"
    if "gold cup" in name:
        return "gold_cup"
    return None


def sporting_season(native_label, league_key=None, league_name=None):
    """Return the Agonetic season label, or None when the edition is not a season label."""
    found = SEASON.fullmatch(str(native_label or ""))
    if not found:
        return None
    year = int(found.group(1))
    if found.group(2) is not None and int(found.group(2)) != year + 1:
        return None
    kind = tournament_kind(league_key, league_name)
    if not kind:
        # Calendar-year leagues use the existing year/year+1 convention.
        start = year
    else:
        start = EXCEPTIONS.get((kind, year), year - 1)
    if not FIRST_SEASON <= start <= 2100:
        return None
    return f"{start}/{start + 1}"


class Sprint(NamedTuple):
    """The short season a league plays before it changes calendar: a competition of its own in Agonetic."""

    key: str  # its key in Agonetic, of a provider key's shape; the provider knows only the league's
    name: str
    label: str  # the provider's calendar-year label
    first: date
    until: date  # the day the league's split-year seasons begin


# A league holds one edition a season. MLS plays two that start in 2027: its Sprint Season (February to May), then
# 2027-28 (docs/audits/2026-12-24/FAILURE_MODES_MLS_SPRINT_SEASON.md).
SPRINTS = {"l_0eg6C9": Sprint("l_MLS27S", "MLS Sprint Season", "2027", date(2027, 1, 1), date(2027, 7, 1))}
_LEAGUE_OF = {sprint.key: league for league, sprint in SPRINTS.items()}


def today():
    return datetime.now(timezone.utc).date()


def vega_edition(key, label, day=None):
    """(competition key, label) in Agonetic of a provider's edition, for a match of that day when it is known.

    The day decides, since a provider may label a season that spans two years by the year of each match."""
    sprint = SPRINTS.get(key)
    if sprint is None or (label is not None and int(label[:4]) < sprint.first.year):
        return key, label
    if day is not None and day >= sprint.until:
        start = day.year if day.month >= 7 else day.year - 1
        return key, f"{start}/{start + 1}"
    if label == sprint.label or (day is not None and day >= sprint.first):
        return sprint.key, sprint.label
    if label is not None and "/" not in label:
        return key, f"{int(label) - 1}/{label}"
    return key, label


def provider_edition(key, label):
    """The provider's (league key, label) of an Agonetic edition: what to ask it for."""
    return (_LEAGUE_OF[key], SPRINTS[_LEAGUE_OF[key]].label) if key in _LEAGUE_OF else (key, label)


def season_id(label):
    """The id of an Agonetic season label is its starting year."""
    found = SEASON.fullmatch(str(label or ""))
    if not found or found.group(2) is None or int(found.group(2)) != int(found.group(1)) + 1:
        return None
    return int(found.group(1))
