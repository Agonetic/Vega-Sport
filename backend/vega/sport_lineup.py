"""MatchNet with the confirmed elevens. A second private forecast beside the original row."""

from datetime import datetime, timedelta
from difflib import SequenceMatcher
from hashlib import sha256
import json
import re
import unicodedata
from urllib.error import HTTPError
from urllib.request import urlopen

from .ml_grid import derive_grid_markets, validate_score_grid
from .ml_modal import API
from .sport_feed import encode
from .sport_stream import checked, preview_request

WINDOW = timedelta(hours=2)
KEEPER = 11  # the public API's goalkeeper position
LETTERS = str.maketrans(
    {"ß": "ss", "ø": "o", "ł": "l", "đ": "d", "ð": "d", "æ": "ae", "œ": "oe", "þ": "th", "ı": "i"}
)


class LineupGap(ValueError):
    """Fixed reasons only. Never a payload or a name."""


def fetch(mid):
    url = API.removesuffix("fixtures") + "matches/" + mid + "/lineups"
    try:
        with urlopen(url, timeout=12) as response:
            return json.load(response)["data"]
    except HTTPError as exc:
        if exc.code != 404:
            raise
        exc.close()
        return None


def tokens(name):
    text = re.sub("['’`]", "", str(name or "").casefold()).translate(LETTERS)
    text = unicodedata.normalize("NFKD", text)
    return re.findall("[a-z0-9]+", text.encode("ascii", "ignore").decode())


def same(a, b):
    """Every word of the shorter name is in the longer one. Initials count, but need a full word beside them."""
    short, long = sorted((tokens(a), tokens(b)), key=len)
    left, full = list(long), False
    for word in sorted(short, key=len, reverse=True):
        hit = next((w for w in left if w == word), None)
        if hit:
            full = full or len(word) > 2
        else:
            hit = next(
                (w for w in left if w[0] == word[0] and 1 in (len(w), len(word))), None
            )
        if not hit:
            return False
        left.remove(hit)
    return full


def variant(name, known):
    """The known surname, spelled the same or nearly so. Only for two players in one shirt."""
    surname = (tokens(known) or [""])[-1]
    return any(
        w == surname
        or min(len(w), len(surname)) > 3
        and SequenceMatcher(None, w, surname).ratio() > 0.85
        for w in tokens(name)
    )


def identify(name, shirt, squad):
    """One Opta player of the club, or None. A shirt separates namesakes and proves nothing alone."""
    worn = {k for k, seat in squad.items() if str(seat[1]) == str(shirt)}
    hits = [k for k, seat in squad.items() if same(name, seat[0])]
    if len(hits) > 1:
        hits = [k for k in hits if k in worn]
    if not hits and shirt is not None:
        hits = [k for k in worn if variant(name, squad[k][0])]
    return hits[0] if len(hits) == 1 else None


def eleven(side, squad):
    starters = side.get("starters") or []
    if side.get("confirmed") is not True:
        raise LineupGap("unconfirmed")
    if len(starters) != 11:
        raise LineupGap("incomplete")
    if sum(p["position_id"] == KEEPER for p in starters) != 1:
        raise LineupGap("goalkeeper")
    ids = [identify(p["name"], p["shirt_number"], squad) for p in starters]
    if None in ids or len(set(ids)) != 11:
        raise LineupGap("unknown_player")
    result = []
    for p, k in zip(starters, ids):
        role = squad[k][2]
        if p["position_id"] == KEEPER:
            role = "Goalkeeper"
        elif role in ("Substitute", "Goalkeeper"):
            # No outfield start this season. The pitch runs from the own goal at 0.
            x = p["pitch_x"]
            role = "Defender" if x < 0.4 else "Midfielder" if x < 0.6 else "Striker"
        result.append([k, role])
    return result


def forecast(m, row, state, payload, invoke, clock):
    """Return the line-up forecast, or raise why there is none. Never change the row."""
    start = datetime.fromisoformat(row["kickoff"])
    now = clock()
    if now >= start:
        return None
    if not payload:
        raise LineupGap("unpublished")
    if not state.get("roster"):
        raise LineupGap("no_roster")
    if (payload["match_id"], payload["home_team"]["id"], payload["away_team"]["id"]) != (
        row["fixture_id"],
        row["home"],
        row["away"],
    ):
        raise LineupGap("foreign")
    r = state["fixtures"][row["opta_id"]]
    squads = {
        side[0] + "_starters": eleven(
            payload[side], state["roster"].get(r[side + "_team_id"], {})
        )
        for side in ("home", "away")
    }
    key = sha256(encode([row["key"], squads])).hexdigest()
    prior = row.get("lineup")
    if prior and prior["key"] == key and "over" in prior:
        return prior
    request = dict(
        preview_request(m, r, state, now), **squads, xi_published=now.isoformat()
    )
    out = checked(invoke, "matchnet", "preview", request)
    if out["method"] != "rolling_xi":
        raise ValueError("the scorer ignored the line-up")
    grid = validate_score_grid(out["grid"], expected_size=17)
    wdl = [0.0, 0.0, 0.0]
    for home, cells in enumerate(grid):
        for away, p in enumerate(cells):
            wdl[1 + (away > home) - (home > away)] += p
    issued = clock()
    if issued >= start:
        return None
    over = derive_grid_markets(grid)["p_over_25"]
    return dict(key=key, wdl=wdl, over=over, issued=issued.isoformat())
