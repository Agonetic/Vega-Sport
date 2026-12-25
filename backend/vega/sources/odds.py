"""Bookmakers' odds of the coming matches (The Odds API, api.the-odds-api.com, v4), for two uses that never mix.
Both need a key (V2_ODDS_API_KEY): without one the adapter has nothing due.

The model's (scopes « market: »), as soon as there is a key: the median prices of a match's result and of its goals over
the European bookmakers (region « eu »), for the leagues of MARKET, every other night, one row per match until its
kick-off (core.market_odds, 262). Private: vega/past_odds.py measures with them what the prices of the matches already
played would add to the forecast; no route and no page reads them.

The site's (scopes « odds: »), asleep unless V2_ODDS_SHOWN is « true » too: the full-time result (1 X 2) of the licensed
French bookmakers (region « fr »: Betclic, Winamax, Unibet, PMU, NetBet) for the leagues of LEAGUES, once a day by
default (V2_ODDS_PERIOD_HOURS shortens it on a paid plan), which a coming match's page shows.

A call costs one credit per market and region. The free plan's 500 credits a month cover the model's reading (14 leagues,
two markets, every other night: 448 at most) or the site's (420), not both.

For the site, an event is linked to a match of its league's current editions that kicks off within six
hours of it and whose two clubs carry its two names (normalized, one inside the other), when
exactly one does; the link is kept (core.provider_ids, entity « match »). Each bookmaker's
latest prices are kept per match, with the first ones read (the opening line); an event
that names no match is counted unmatched and not written. The model's reading writes no link: it names the clubs of the
league's coming matches again at each reading (designated, match_of).
"""

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import os
from statistics import median
from urllib.parse import urlencode

from . import SourceError, normalize
from .sportscore import _closest

BASE = "https://api.the-odds-api.com/v4/sports/"
PROVIDER = "oddsapi"
# The leagues read: the source's key -> (competition name, country code) in the base.
LEAGUES = {
    "soccer_france_ligue_one": ("Ligue 1", "FRA"),
    "soccer_france_ligue_two": ("Ligue 2", "FRA"),
    "soccer_epl": ("Premier League", "ENG"),
    "soccer_efl_champ": ("Championship", "ENG"),
    "soccer_spain_la_liga": ("LaLiga", "ESP"),
    "soccer_italy_serie_a": ("Serie A", "ITA"),
    "soccer_germany_bundesliga": ("Bundesliga", "GER"),
    "soccer_netherlands_eredivisie": ("Eredivisie", "NED"),
    "soccer_portugal_primeira_liga": ("Liga Portugal", "POR"),
    "soccer_belgium_first_div": ("First Division A", "BEL"),
    "soccer_uefa_champs_league": ("Champions League", "INT-2"),
    "soccer_usa_mls": ("MLS", "USA"),
    "soccer_brazil_campeonato": ("Serie A", "BRA"),
    "soccer_saudi_arabia_pro_league": ("Saudi Pro League", "KSA"),
}
WINDOW = timedelta(hours=6)
# The model's leagues: the divisions its settings were chosen on.
MARKET = {
    "soccer_epl": ("Premier League", "ENG"),
    "soccer_efl_champ": ("Championship", "ENG"),
    "soccer_england_league1": ("League One", "ENG"),
    "soccer_england_league2": ("League Two", "ENG"),
    "soccer_spain_la_liga": ("LaLiga", "ESP"),
    "soccer_spain_segunda_division": ("LaLiga2", "ESP"),
    "soccer_italy_serie_a": ("Serie A", "ITA"),
    "soccer_italy_serie_b": ("Serie B", "ITA"),
    "soccer_germany_bundesliga": ("Bundesliga", "GER"),
    "soccer_germany_bundesliga2": ("2. Bundesliga", "GER"),
    "soccer_france_ligue_one": ("Ligue 1", "FRA"),
    "soccer_france_ligue_two": ("Ligue 2", "FRA"),
    "soccer_netherlands_eredivisie": ("Eredivisie", "NED"),
    "soccer_portugal_primeira_liga": ("Liga Portugal", "POR"),
}
# Every other night, whatever the hour: the pass that reads the sources runs from 1:00 to 5:00 UTC (vega/schedule.py).
MARKET_PERIOD = timedelta(hours=44)


def scopes(now):
    if not os.environ.get("V2_ODDS_API_KEY"):
        return {}
    due = {f"market:{sport}": MARKET_PERIOD for sport in MARKET}
    if os.environ.get("V2_ODDS_SHOWN") == "true":
        period = timedelta(hours=float(os.environ.get("V2_ODDS_PERIOD_HOURS") or 24))
        due |= {f"odds:{sport}": period for sport in LEAGUES}
    return due


def _time(value):
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _events(body):
    """[(event, kick-off, home, away, its bookmakers as sent)] of a sport's answer."""
    if not isinstance(body, list):
        raise SourceError("INVALID_RESPONSE")
    events = []
    for event in body:
        if not isinstance(event, dict):
            continue
        ident, home, away, kickoff = event.get("id"), event.get("home_team"), event.get("away_team"), _time(event.get("commence_time"))
        if isinstance(ident, str) and isinstance(home, str) and isinstance(away, str) and kickoff:
            events.append((ident, kickoff, home, away, event.get("bookmakers") or []))
    return events


def _price(value):
    return isinstance(value, (int, float)) and value > 1


def parse(body):
    """[(event, kick-off, home, away, [(bookmaker key, title, last update, home, draw, away)])]
    of a sport's events; a bookmaker without the three prices is left out."""
    events = []
    for ident, kickoff, home, away, sent in _events(body):
        books = []
        for book in sent:
            market = next((m for m in book.get("markets") or [] if m.get("key") == "h2h"), None)
            prices = {o.get("name"): o.get("price") for o in (market or {}).get("outcomes") or []}
            trio = (prices.get(home), prices.get("Draw"), prices.get(away))
            if not isinstance(book.get("key"), str) or not all(map(_price, trio)):
                continue
            books.append((book["key"], str(book.get("title") or book["key"]), _time(book.get("last_update")), *map(float, trio)))
        events.append((ident, kickoff, home, away, books))
    return events


def middle_prices(sent, home, away):
    """The median prices of an event's bookmakers: (home, draw, away, how many, goals line, over, under, how many); None
    when none prices the result. Medians: the region's betting exchanges quote absurd prices until somebody plays. The
    goals are read on the half line most bookmakers quote, 2.5 when tied; without one, three None and 0."""
    results, goals = [], defaultdict(list)
    for book in sent:
        for market in book.get("markets") or []:
            outcomes = market.get("outcomes") or []
            prices = {o.get("name"): o.get("price") for o in outcomes}
            if market.get("key") == "h2h":
                trio = [prices.get(name) for name in (home, "Draw", away)]
                if all(map(_price, trio)):
                    results.append(trio)
            elif market.get("key") == "totals":
                pair, lines = [prices.get("Over"), prices.get("Under")], {o.get("point") for o in outcomes}
                line = lines.pop() if len(lines) == 1 else None
                if isinstance(line, (int, float)) and line % 1 == 0.5 and all(map(_price, pair)):
                    goals[line].append(pair)
    if not results:
        return None
    result = *map(median, zip(*results)), len(results)
    if not goals:
        return *result, None, None, None, 0
    line = min(goals, key=lambda at: (-len(goals[at]), abs(at - 2.5)))
    return *result, line, *map(median, zip(*goals[line])), len(goals[line])


def same_club(a, b):
    """Two spellings of one club: normalized, one inside the other (« Paris Saint Germain » and
    « Paris Saint-Germain FC »)."""
    x, y = normalize(a), normalize(b)
    return bool(x and y) and (x in y or y in x)


def link(conn, league, ident, kickoff, home, away):
    """The match an event names, or None."""
    row = conn.execute("SELECT entity_id FROM core.provider_ids WHERE entity_type='match' AND provider=%s AND provider_key=%s", (PROVIDER, ident)).fetchone()
    if row:
        return row[0]
    name, country = league
    candidates = conn.execute(
        """SELECT m.id, ht.name, at.name FROM core.matches m
           JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.archive_key IS NULL AND cs.cup_key IS NULL
           JOIN core.competitions c ON c.id = cs.competition_id AND c.name = %s AND c.country_code = %s
           JOIN core.teams ht ON ht.id = m.home_team_id JOIN core.teams at ON at.id = m.away_team_id
           WHERE m.kickoff_at BETWEEN %s AND %s""",
        (name, country, kickoff - WINDOW, kickoff + WINDOW),
    ).fetchall()
    found = [m for m, h, a in candidates if same_club(h, home) and same_club(a, away)]
    if len(found) != 1:
        return None
    if conn.execute("SELECT 1 FROM core.provider_ids WHERE entity_type='match' AND provider=%s AND entity_id=%s", (PROVIDER, found[0])).fetchone():
        return None
    conn.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('match', %s, %s, %s)", (PROVIDER, ident, found[0]))
    return found[0]


def coming(conn, league, now):
    """A league's matches still to play, [(match, season, kick-off, home club, away club)], and {club: every name the base
    knows it by}."""
    name, country = league
    matches = conn.execute(
        """SELECT m.id, m.season_id, m.kickoff_at, m.home_team_id, m.away_team_id FROM core.matches m
           JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.archive_key IS NULL AND cs.cup_key IS NULL
           JOIN core.competitions c ON c.id = cs.competition_id AND c.name = %s AND c.country_code = %s
           WHERE m.status = 'not_started' AND m.kickoff_at > %s""",
        (name, country, now),
    ).fetchall()
    ids = sorted({club for match in matches for club in match[3:]})
    clubs = defaultdict(set)
    for club, known in conn.execute(
        """SELECT id, name FROM core.teams WHERE id = ANY(%s)
           UNION SELECT entity_id, name FROM core.entity_names WHERE entity_type = 'team' AND entity_id = ANY(%s)""",
        (ids, ids),
    ).fetchall():
        clubs[club].add(known)
    return matches, clubs


def designated(names, clubs):
    """{name: club} of the source's names of a league's clubs ({club: its known names}): the only club one of whose names
    holds it or is held in it, else the closest by its distinctive words, as the tables' (sportscore._closest). A club two
    names designate is neither's."""
    found = {}
    for name in names:
        held = [club for club, known in clubs.items() if any(same_club(k, name) for k in known)]
        if len(held) == 1:
            found[name] = held[0]
    left = sorted(set(names) - set(found))
    found |= _closest(left, {club: known for club, known in clubs.items() if club not in found.values()})
    twice = Counter(found.values())
    return {name: club for name, club in found.items() if twice[club] == 1}


def match_of(matches, kickoff, home, away):
    """The match (id, season) of two clubs around a kick-off, or None: the only one within six hours of it. A club the
    source's name did not designate (None) may be anyone: the other one plays once in such a window."""
    if home is None and away is None:
        return None
    found = [(match, season) for match, season, start, *sides in matches
             if abs(start - kickoff) <= WINDOW and all(club in (None, side) for club, side in zip((home, away), sides))]
    return found[0] if len(found) == 1 else None


def prepare(conn, get, scope, now):
    """The answer of the model's reading, read with no transaction open: the base ends a session left idle in one for 60 s,
    and the nightly pass goes on with that session. The site's reading, asleep, still reads in its run."""
    use, sport = scope.split(":", 1)
    if use != "market":
        return None
    query = urlencode({"regions": "eu", "markets": "h2h,totals", "oddsFormat": "decimal", "dateFormat": "iso",
                       "commenceTimeFrom": now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    return get(f"{BASE}{sport}/odds/?{query}", headers={"x-api-key": os.environ["V2_ODDS_API_KEY"]})


def write_market(conn, sport, body, now):
    """The model's reading of one league (262): the median prices of its matches still to play."""
    try:
        events = [(kickoff, home, away, middle_prices(sent, home, away)) for _, kickoff, home, away, sent in _events(body)]
    except (AttributeError, TypeError) as error:
        raise SourceError("INVALID_RESPONSE") from error
    matches, known = coming(conn, MARKET[sport], now)
    clubs = designated({name for _, home, away, _ in events for name in (home, away)}, known)
    written = unmatched = 0
    for kickoff, home, away, prices in events:
        # The source lists the matches under way too: their prices know the score.
        if kickoff <= now or prices is None:
            continue
        found = match_of(matches, kickoff, clubs.get(home), clubs.get(away))
        if found is None:
            unmatched += 1
            continue
        written += conn.execute(
            """INSERT INTO core.market_odds(match_id, season_id, kickoff_at, home, draw, away, bookmakers, goals_line, goals_over,
                 goals_under, goals_bookmakers, fetched_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (match_id) DO UPDATE SET season_id = EXCLUDED.season_id, kickoff_at = EXCLUDED.kickoff_at, home = EXCLUDED.home,
                 draw = EXCLUDED.draw, away = EXCLUDED.away, bookmakers = EXCLUDED.bookmakers, goals_line = EXCLUDED.goals_line,
                 goals_over = EXCLUDED.goals_over, goals_under = EXCLUDED.goals_under, goals_bookmakers = EXCLUDED.goals_bookmakers,
                 fetched_at = EXCLUDED.fetched_at""",
            (*found, kickoff, *prices, now),
        ).rowcount
    return written, unmatched


def run(conn, get, scope, now, prepared=None):
    use, sport = scope.split(":", 1)
    if use == "market":
        return write_market(conn, sport, prepared, now)
    query = urlencode({"apiKey": os.environ["V2_ODDS_API_KEY"], "regions": "fr", "markets": "h2h", "oddsFormat": "decimal", "dateFormat": "iso"})
    events = parse(get(f"{BASE}{sport}/odds/?{query}"))
    written = unmatched = 0
    for ident, kickoff, home, away, books in events:
        match = link(conn, LEAGUES[sport], ident, kickoff, home, away)
        if match is None:
            unmatched += 1
            continue
        season = conn.execute("SELECT season_id FROM core.matches WHERE id = %s", (match,)).fetchone()[0]
        for key, title, updated, h, d, a in books:
            conn.execute(
                """INSERT INTO core.match_odds(season_id, match_id, bookmaker, title, home, draw, away, first_home, first_draw, first_away, updated_at, fetched_at)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (season_id, match_id, bookmaker) DO UPDATE SET title = EXCLUDED.title, home = EXCLUDED.home, draw = EXCLUDED.draw,
                     away = EXCLUDED.away, updated_at = EXCLUDED.updated_at, fetched_at = EXCLUDED.fetched_at""",
                (season, match, key, title, h, d, a, h, d, a, updated, now),
            )
            written += 1
    return written, unmatched
