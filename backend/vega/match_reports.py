"""Transfermarkt's match reports: which games are ours, and the half of an event the Opta files leave out.

The rules and the ways it can go wrong: panna/FAILURE_MODES.md section 24 (PN-170 to PN-180). The reader
(transfermarkt.py) asks for the pages and calls `write_games` and `write_report`; the importer (panna/halves.py) reads the
reports with `load` and `halves`; `settle_match_reports` applies those that came since the last sync.
"""

from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import NamedTuple

LOCK = "hashtextextended('vega_v2_panna_sync', 0)"
KINDS = {"GOAL": "goal", "CARD": "card", "SUBSTITUTE": "substitution", "SHOOTOUT": "kick"}
OURS = {"goal": "goal", "substitution": "substitution", "yellow_card": "card", "second_yellow": "card", "red_card": "card"}
OWN_GOAL, KICK_SCORED = 206, 601  # their actionId
SHOOT_OUT = "after_shootout"
MIN_AGE = timedelta(days=2)  # the provider completes a report in the day after the match
CLUB_RESULTS = 3

# The Opta competition -> Transfermarkt's codes: the leagues and cups that need reports (PN-175). A code is checked by its
# own results: a list whose clubs and scores are not ours links nothing. Without a code, the clubs' lists serve (PN-181).
CODES = {
    # Leagues without a raw file.
    "Bulgarian_First_League": ("BU1",), "Ukrainian_Premier_League": ("UKR1",), "Cyprus_First": ("ZYP1",), "Botola_Pro": ("MAR1",),
    "Bosnian_Premier": ("BOS1",), "Maltese_Premier": ("MAL1",), "Slovenian_Liga": ("SL1",), "Armenian_Premier": ("ARM1",),
    "Tunisian_Ligue_1": ("TUN1",), "NZ_National_League": ("NZNL", "NNLP"), "Kazakhstan_Premier": ("KAS1",), "Azerbaijan_Premier": ("AZ1",),
    "Ligat_Haal": ("ISR1", "ISRF", "ISRP", "ISRA"), "NB_I": ("UNG1",), "Romanian_Liga_I": ("RO1",), "Macedonian_First": ("MAZ1",),
    "Veikkausliiga": ("FI1",), "Icelandic_Premier": ("IS1",), "Irish_Premier": ("IR1",), "Ligue_1": ("FR1",), "EPL": ("GB1",), "Serie_A": ("IT1",),
    "Championship": ("GB2",), "League_One": ("GB3",), "League_Two": ("GB4",), "Primeira_Liga": ("PO1",), "Super_Lig": ("TR1",), "Eredivisie": ("NL1",),
    "Serbian_Super_Liga": ("SER1",), "Slovak_Liga": (), "Liga_MX": (), "Argentine_Liga_Profesional": (), "Danish_Superliga": ("DK1",), "Croatian_HNL": ("KR1",), "Czech_Liga": ("TS1",),
    # National cups.
    "Turkish_Cup": ("TRP",), "Taca_de_Portugal": ("POPO",), "Taca_da_Liga": ("POCP",), "Coupe_de_France": ("FRC",), "Trophee_Champions": ("FRCH",),
    "Svenska_Cupen": ("SEC",), "Scottish_Cup": ("SFA",), "Scottish_League_Cup": ("SCP",), "Polish_Cup": ("POPU",), "FA_Cup": ("FAC",), "League_Cup": ("CGB",),
    "DBU_Pokalen": ("DKP",), "KNVB_Beker": ("NLP",), "Schweizer_Pokal": ("SCC",), "Suomen_Cup": ("FIS",), "Cupa_Romaniei": ("ROMP",),
    "Ukrainian_Cup": ("UKRP",), "Slovenian_Cup": ("SLP",), "Austrian_Cup": ("ofb",), "Belgian_Cup": ("CCB",), "Greek_Cup": ("GRP",), "Magyar_Kupa": ("UNGP",),
    "Copa_del_Rey": ("CDR",), "Supercopa": ("SUC",), "Coppa_Italia": ("CIT",), "Croatian_Cup": ("KRC",), "Czech_Cup": ("TSP",), "Bulgarian_Cup": ("BULP",),
    "Azerbaijan_Cup": ("ASPK",), "Serbian_Cup": ("SERP",), "DFB_Pokal": ("DFB",), "Tunisian_Cup": ("TUNP",), "UAE_Presidents_Cup": ("UAEP",),
    "Slovak_Cup": ("SKC",), "Israeli_Cup": (), "Tunisian_Super_Cup": ("TUSC",), "Gulf_Champions_League": (),
    # Continental clubs, with their qualifying rounds.
    "UCL": ("CL", "CLQ"), "UEL": ("EL", "ELQ"), "Conference_League": ("UCOL", "ECLQ"), "UEFA_Super_Cup": ("USC",), "CAF_CL": ("ACL",),
    "CAF_Confederation_Cup": ("CAFC",), "OFC_Champions_League": ("OCL",), "AFC_Champions_League_Elite": ("ACLE", "ACEQ"), "Club_World_Cup": ("KLUB",),
    "FIFA_Intercontinental_Cup": ("FIC1",), "Concacaf_Champions_Cup": ("CCL",), "CONMEBOL_Libertadores": ("CLI",),
    # National teams.
    "Intl_Friendlies": ("FS",), "CAF_WC_Qualifiers": ("WMQ2",), "AFC_WC_Qualifiers": ("WMQ1",), "Concacaf_WC_Qualifiers": ("WMQ3",), "UEFA_WC_Qualifiers": ("WMQ6",),
    "AFCON_Qualifiers": ("AFCQ",), "Asian_Cup_Qualifiers": ("ACQU",), "AFC_Asian_Cup": ("AFAC",), "Gulf_Cup_of_Nations": ("AGUC",), "AFCON": ("AFCN",),
    "Concacaf_Nations_League": ("CNLA", "CNLB", "CNLC", "CNLQ", "CNNF"), "UEFA_Nations_League": ("UNLA", "UNLB", "UNLC", "UNLD", "UNFI"),
    "UEFA_Euros": ("EURO",), "World_Cup": ("FIWC",), "Copa_America": ("COPA",), "CONCACAF_Gold_Cup": ("GOCU",),
}


class Game(NamedTuple):
    """A game of a season's list. The score is the final one: the kicks of a shoot-out count in it."""

    key: str
    day: date
    home: str
    away: str
    home_score: int | None
    away_score: int | None
    minutes: int
    shoot_out: bool
    winner: str | None
    code: str | None = None


class Action(NamedTuple):
    """A row of a report. `home`: the side it counts for, so the side credited for an own goal."""

    kind: str
    home: bool
    minute: int
    added: int
    own: bool = False
    scored: bool | None = None
    player: str | None = None

    @property
    def clock(self) -> int:
        """The minute on the clock of its half, one more than the full minutes played."""
        return self.minute + self.added

    @property
    def period(self) -> str:
        return "first_half" if self.minute <= 45 else "second_half" if self.minute <= 90 else "extra_time"


class Report(NamedTuple):
    home: str
    away: str
    score: tuple[int, int]  # without the kicks of a shoot-out
    minutes: int
    shoot_out: bool
    actions: list[Action]


# Reading the answers ---------------------------------------------------------


def _number(value, low, high) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ValueError(f"not a number from {low} to {high}")
    return value


def _club(value) -> str:
    key = str((value or {}).get("clubId") or "")
    if not key.isdigit():
        raise ValueError("no club")
    return key


def _minutes(record) -> int:
    return _number((record.get("extendedDetails") or {}).get("duration"), 1, 130)


def parse_games(data) -> list[Game]:
    """The finished games of /competition/{code}/fixtures or /club/{id}/fixtures; ValueError when its form changed."""
    if not isinstance(data, dict) or not isinstance(data.get("fixtures", data.get("games")), list):
        raise ValueError("no fixtures")
    out = []
    for game in data["games"] if "fixtures" not in data else [g for day in data["fixtures"] for g in day["games"]]:
        if not game.get("isFinished"):
            continue
        try:
            score, winner = game["score"], game["score"].get("knockoutWinnerClubId")
            if score.get("home") is None or score.get("away") is None:
                continue
            out.append(Game(str(int(game["id"])), date.fromisoformat(game["baseDetails"]["date"]["dateTimeUTC"][:10]), _club(game["homeClub"]),
                            _club(game["awayClub"]), _number(score["home"], 0, 99), _number(score["away"], 0, 99), _minutes(game),
                            score["additionType"] == SHOOT_OUT, str(winner) if winner else None, game["baseDetails"].get("competitionId")))
        except (KeyError, TypeError, AttributeError) as error:
            raise ValueError(f"game: {error}") from None
    return out


def parse_report(data) -> Report:
    """A /game/{id}; ValueError when its form changed."""
    try:
        home, away, actions = _club(data["homeClub"]), _club(data["awayClub"]), []
        for row in data["actions"]:
            kind = KINDS.get(row["type"])
            if kind is None or row.get("clubId") is None or row.get("minute") is None:
                continue
            club, code = str(row["clubId"]), row["actionId"]
            if club not in (home, away):
                continue
            actions.append(Action(kind, club == home, _number(row["minute"], 0, 130), _number(row.get("addedTime") or 0, 0, 60),
                                  kind == "goal" and code == OWN_GOAL, code == KICK_SCORED if kind == "kick" else None,
                                  str(row["activePlayerId"]) if row.get("activePlayerId") else None))
        shoot_out = data["score"]["additionType"] == SHOOT_OUT
        score = (_number(data["score"]["home"], 0, 99), _number(data["score"]["away"], 0, 99))
        if shoot_out:
            score = _sides(a for a in actions if a.kind == "goal")
        return Report(home, away, score, _minutes(data), shoot_out, actions)
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError(f"report: {error}") from None


def _sides(actions) -> tuple[int, int]:
    count = Counter(a.home for a in actions)
    return count[True], count[False]


# Which game is which match (PN-173) ------------------------------------------


def _known_clubs(games, matches, clubs) -> dict:
    """{team: club}: the reviewed links, then those that three results of the same day and score make."""
    by_result = defaultdict(list)
    for game in games:
        by_result[(game.day, game.home_score, game.away_score)].append(game)
    votes = Counter()
    for _mid, day, home, away, hs, as_ in matches:
        for game in by_result.get((day, hs, as_), ()):
            votes[(home, game.home)] += 1
            votes[(away, game.away)] += 1
    best_team, best_club = defaultdict(list), defaultdict(list)
    for (team, club), n in votes.items():
        best_team[team].append(n)
        best_club[club].append(n)

    def alone(counts, n):
        return n == max(counts) and all(2 * other <= n for other in sorted(counts)[:-1])

    known, taken = dict(clubs), set(clubs.values())
    for (team, club), n in votes.items():
        if n >= CLUB_RESULTS and team not in known and club not in taken and alone(best_team[team], n) and alone(best_club[club], n):
            known[team] = club
    return known


def pair(games: list[Game], matches: list[tuple], clubs: dict) -> dict[str, int]:
    """{game: match}. `matches`: (id, day, home team, away team, score); `clubs`: {team: club}, the reviewed links."""
    known = _known_clubs(games, matches, clubs)
    teams = {club: team for team, club in known.items()}
    by_club = defaultdict(list)
    for game in games:
        by_club[game.home].append(game)
        by_club[game.away].append(game)
    out, used = {}, Counter()
    for mid, day, home, away, hs, as_ in matches:
        found = []
        for game in {g.key: g for team in (home, away) for g in by_club.get(known.get(team), ())}.values():
            if abs((game.day - day).days) > 1:
                continue
            sides = [(known.get(home), game.home, home), (known.get(away), game.away, away)]
            if any(club != theirs if club else teams.get(theirs, team) != team for club, theirs, team in sides):
                continue
            both = all(club for club, _t, _o in sides)
            if both or game.minutes > 90 or game.shoot_out or (hs, as_) == (game.home_score, game.away_score):
                found.append((abs((game.day - day).days), game.key))
        found.sort()
        if found and (len(found) == 1 or found[0][0] < found[1][0]):
            out[found[0][1]] = mid
            used[found[0][1]] += 1
    seen = Counter(out.values())
    return {key: mid for key, mid in out.items() if used[key] == 1 and seen[mid] == 1}


# The half of our events (PN-170 to PN-174) -----------------------------------


def _agrees(actions, facts) -> bool:
    goals = [a for a in actions if a.kind == "goal"]
    return _sides(goals) == tuple(facts.final) or _sides(a for a in goals if a.minute <= 90) == tuple(facts.at_90)


def halves(rows, actions, facts) -> list[str | None]:
    """The period of each of `rows` (panna/halves.Row, with the scorer's side) by the report, None when it does not say."""
    if not actions or not _agrees(actions, facts):
        return [None] * len(rows)
    out, extra = [], any(a.minute > 90 for a in actions)
    for row in rows:
        kind, found = OURS.get(row.kind), set()
        if kind and row.minute is not None and row.team in (facts.home, facts.away):
            found = {a.period for a in actions if a.kind == kind and (a.home != a.own) == (row.team == facts.home)
                     and 0 <= a.clock - row.minute <= 1}
            # A change between two periods is printed in either one (PN-171).
            edge = row.minute if (kind == "substitution" and row.minute == 45) or (extra and row.minute == 90) else None
            if edge and any(a.kind == kind and (a.minute, a.added) == (edge, 0) for a in actions):
                found = set()
        out.append(found.pop() if len(found) == 1 else None)
    return out


def own_goals(rows, actions, facts) -> set[int]:
    """The goals among `rows` that the report lists as own goals (PN-180)."""
    out = set()
    if actions and any(a.own for a in actions) and _agrees(actions, facts):
        for i, row in enumerate(rows):
            if row.kind == "goal" and row.minute is not None and row.team in (facts.home, facts.away):
                fits = [a.own for a in actions if a.kind == "goal" and (a.home != a.own) == (row.team == facts.home) and 0 <= a.clock - row.minute <= 1]
                if fits and all(fits):
                    out.add(i)
    return out


def load(conn, sid: int, mids) -> dict[int, list[Action]]:
    """The reports read of the matches of `mids`."""
    out: dict[int, list[Action]] = defaultdict(list)
    for mid, *row in conn.execute(
        """SELECT match_id, kind, home, minute, added, own_goal, scored, player_key FROM ops.match_report_actions
           WHERE season_id = %s AND match_id = ANY(%s) ORDER BY match_id, n""", (sid, list(mids))).fetchall():
        out[mid].append(Action(*row))
    return out


# What the reader asks for and writes (PN-175, PN-179) ------------------------

# A finished match whose events are Opta's own, with an event of unknown half or goals that do not give the score. One pass
# over the events of the season, or an index probe for each of `mids`.
_IN_NEED = """
  WITH told AS (
    SELECT match_id, team_id, event_type = 'goal' AND period IS DISTINCT FROM 'penalties' AS goal, period IS NULL AND minute IS NOT NULL AS unknown
    FROM core.match_events
    WHERE season_id = %(sid)s AND (%(mids)s::integer[] IS NULL OR match_id = ANY(%(mids)s))
      AND (event_type = 'goal' OR (period IS NULL AND minute IS NOT NULL))),
  said AS (
    SELECT s.match_id, bool_or(s.unknown) AS unknown, count(*) FILTER (WHERE s.goal AND s.team_id = m.home_team_id) AS home,
           count(*) FILTER (WHERE s.goal AND s.team_id = m.away_team_id) AS away
    FROM told s JOIN core.matches m ON m.id = s.match_id GROUP BY s.match_id)
  SELECT m.id, m.season_id, m.match_date, c.provider_key AS code, co.kind::text AS kind, m.competition_season_id AS edition
  FROM core.matches m
  JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
  JOIN core.competitions co ON co.id = cs.competition_id
  JOIN core.provider_ids c ON c.entity_type = 'competition' AND c.provider = 'opta' AND c.entity_id = co.id AND c.is_current
  JOIN ops.family_provenance p ON p.match_id = m.id AND p.family = 'events' AND p.provider = 'opta'
  LEFT JOIN said s ON s.match_id = m.id
  WHERE m.season_id = %(sid)s AND m.status = 'finished' AND m.match_date <= %(before)s AND c.provider_key = ANY(%(codes)s)
    AND (%(mids)s::integer[] IS NULL OR m.id = ANY(%(mids)s))
    AND (s.unknown OR (coalesce(s.home, 0), coalesce(s.away, 0)) IS DISTINCT FROM (m.home_score::bigint, m.away_score::bigint))
    AND NOT EXISTS (SELECT 1 FROM ops.match_reports r WHERE r.match_id = m.id)
    AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)"""


def _queue(conn, now, kind: str, keys, current: int, sid: int) -> int:
    return conn.execute(
        """INSERT INTO ops.transfermarkt_reads(kind, provider_key, priority, next_due_at)
           SELECT %s, key, %s, %s FROM unnest(%s::text[]) key ON CONFLICT DO NOTHING""",
        (kind, min(9, max(1, current - sid + 1)), now, sorted(keys))).rowcount


def _queue_reports(conn, now, current: int, sid: int, mids) -> int:
    keys = [key for key, in conn.execute("SELECT game_key FROM ops.provider_games WHERE match_id = ANY(%s)", (list(mids),)).fetchall()]
    return _queue(conn, now, "report", keys, current, sid)


def _in_need(conn, now, sid: int, mids=None) -> list[tuple]:
    return conn.execute(_IN_NEED, {"sid": sid, "before": (now - MIN_AGE).date(), "codes": list(CODES), "mids": None if mids is None else list(mids)}).fetchall()


def _at_their_clubs(conn, wanted: dict[int, tuple[set[str], set[int]]]) -> set[str]:
    """The club lists to read for the matches that the lists of their competition, all read, do not have (PN-181).
    `wanted`: {match: (those lists, the years they may be in)}."""
    read = {key for key, in conn.execute(
        "SELECT provider_key FROM ops.transfermarkt_reads WHERE kind = 'fixtures' AND read_at IS NOT NULL AND provider_key = ANY(%s)",
        (sorted(set().union(*(keys for keys, _years in wanted.values()))),)).fetchall()}
    missing = [mid for mid, (keys, _years) in wanted.items() if keys <= read]
    out = set()
    for mid, day, first, second in conn.execute(
        """WITH known AS (
             SELECT entity_id AS team, provider_key AS club FROM core.provider_ids i
             WHERE entity_type = 'team' AND provider = 'transfermarkt' AND is_current
               AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type = 'team' AND l.provider = 'transfermarkt'
                               AND l.provider_key = i.provider_key AND l.quarantined_at IS NOT NULL)
             UNION SELECT m.home_team_id, g.home_club FROM ops.provider_games g JOIN core.matches m ON m.id = g.match_id
             UNION SELECT m.away_team_id, g.away_club FROM ops.provider_games g JOIN core.matches m ON m.id = g.match_id),
           one AS (SELECT team, min(club) AS club FROM known GROUP BY team HAVING count(DISTINCT club) = 1)
           SELECT m.id, m.match_date, h.club, a.club FROM core.matches m
           LEFT JOIN one h ON h.team = m.home_team_id LEFT JOIN one a ON a.team = m.away_team_id
           WHERE m.id = ANY(%s) AND NOT EXISTS (SELECT 1 FROM ops.provider_games g WHERE g.match_id = m.id)""", (missing,)).fetchall():
        if club := first or second:
            out.update(f"{club}:{year}" for year in wanted[mid][1])
    return out


def enqueue(conn, now, current: int) -> int:
    """Queue the lists of the seasons with a match in need, and the reports of those already linked."""
    queued = 0
    for (sid,) in conn.execute("SELECT id FROM core.seasons ORDER BY id DESC").fetchall():
        needs = _in_need(conn, now, sid)
        if not needs:
            continue
        starts = dict(conn.execute("SELECT competition_season_id, min(match_date) FROM core.matches WHERE season_id = %s AND competition_season_id = ANY(%s) GROUP BY 1",
                                   (sid, list({n[5] for n in needs}))).fetchall())
        wanted = {}
        for mid, _sid, day, code, kind, edition in needs:
            first = starts[edition]
            # A season inside one calendar year is the provider's year before; a national-team competition has no rule.
            years = {day.year - 1, day.year} if kind == "international" else {sid - 1 if first.year == sid and first.month <= 6 else sid}
            wanted[mid] = {f"{theirs}:{year}" for theirs in CODES[code] for year in years}, years
        lists = set().union(*(keys for keys, _years in wanted.values())) | _at_their_clubs(conn, wanted)
        queued += _queue(conn, now, "fixtures", lists, current, sid) + _queue_reports(conn, now, current, sid, [n[0] for n in needs])
    return queued


def write_games(conn, code: str, year: int, games: list[Game], now, current: int) -> int:
    """Keep a season's list, link its games to our matches and queue the reports those need. A link made stays; a game no
    longer listed stays too."""
    conn.cursor().executemany(
        """INSERT INTO ops.provider_games AS o (game_key, competition_code, season_year, played_on, home_club, away_club, home_score, away_score,
                                                minutes, shoot_out, winner_club)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (game_key) DO UPDATE SET played_on = EXCLUDED.played_on, home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score,
             minutes = EXCLUDED.minutes, shoot_out = EXCLUDED.shoot_out, winner_club = EXCLUDED.winner_club
           WHERE (o.played_on, o.home_score, o.away_score, o.minutes, o.shoot_out, o.winner_club)
             IS DISTINCT FROM (EXCLUDED.played_on, EXCLUDED.home_score, EXCLUDED.away_score, EXCLUDED.minutes, EXCLUDED.shoot_out, EXCLUDED.winner_club)""",
        [(g.key, g.code or code, year, g.day, g.home, g.away, g.home_score, g.away_score, g.minutes, g.shoot_out, g.winner) for g in games])
    if not games:
        return 0
    ours = [key for key, theirs in CODES.items() if code in theirs]
    matches = conn.execute(
        """SELECT m.id, m.match_date, m.home_team_id, m.away_team_id, coalesce(m.home_score_90, m.home_score), coalesce(m.away_score_90, m.away_score), m.season_id
           FROM core.matches m
           JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
           JOIN core.provider_ids c ON c.entity_type = 'competition' AND c.provider = 'opta' AND c.entity_id = cs.competition_id AND c.is_current
           WHERE (c.provider_key = ANY(%s) OR %s) AND m.match_date BETWEEN %s AND %s AND m.status = 'finished'
             AND m.home_team_id IS NOT NULL AND m.away_team_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)""",
        (ours, code.isdigit(), min(g.day for g in games) - timedelta(days=1), max(g.day for g in games) + timedelta(days=1))).fetchall()
    clubs = dict(conn.execute(
        """SELECT i.entity_id, i.provider_key FROM core.provider_ids i
           WHERE i.entity_type = 'team' AND i.provider = 'transfermarkt' AND i.is_current AND i.entity_id = ANY(%s)
             AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type = 'team' AND l.provider = 'transfermarkt'
                             AND l.provider_key = i.provider_key AND l.quarantined_at IS NOT NULL)""",
        (list({t for m in matches for t in m[2:4]}),)).fetchall())
    linked = pair(games, [m[:6] for m in matches], clubs)
    conn.execute(
        """UPDATE ops.provider_games g SET match_id = n.mid FROM unnest(%s::text[], %s::integer[]) n(key, mid)
           WHERE g.game_key = n.key AND g.match_id IS NULL AND NOT EXISTS (SELECT 1 FROM ops.provider_games o WHERE o.match_id = n.mid)""",
        (list(linked), list(linked.values())))
    found = set(linked.values())
    for sid in {m[6] for m in matches if m[0] in found}:
        _queue_reports(conn, now, current, sid, {n[0] for n in _in_need(conn, now, sid, found)})
    return len(games)


def write_report(conn, key: str, report: Report) -> int:
    """Keep the report of a linked game; nothing when its clubs are not those of the list."""
    row = conn.execute(
        """SELECT m.id, m.season_id FROM ops.provider_games g JOIN core.matches m ON m.id = g.match_id
           WHERE g.game_key = %s AND (g.home_club, g.away_club) = (%s, %s)""", (key, report.home, report.away)).fetchone()
    if row is None:
        return 0
    mid, sid = row
    conn.execute("DELETE FROM ops.match_report_actions WHERE season_id = %s AND match_id = %s", (sid, mid))
    conn.cursor().executemany(
        """INSERT INTO ops.match_report_actions(season_id, match_id, n, kind, home, minute, added, own_goal, scored, player_key)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""", [(sid, mid, n, *action) for n, action in enumerate(report.actions)])
    conn.execute(
        """INSERT INTO ops.match_reports(match_id, season_id, game_key, home_score, away_score, minutes, shoot_out)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (match_id) DO UPDATE SET season_id = EXCLUDED.season_id, game_key = EXCLUDED.game_key, home_score = EXCLUDED.home_score,
             away_score = EXCLUDED.away_score, minutes = EXCLUDED.minutes, shoot_out = EXCLUDED.shoot_out, read_at = now(), applied_at = NULL""",
        (mid, sid, key, *report.score, report.minutes, report.shoot_out))
    return len(report.actions)


# Applying the reports that came since the last sync (PN-177) -----------------


def apply_reports(conn, *, dry_run: bool = False, chunk_size: int = 500) -> dict[str, int]:
    """Settle the stored events of the matches whose report has not been used yet. The caller holds the sync's lock."""
    from .panna.halves import facts_of, seat_events
    from .panna.ingest import _bump_matches_tx
    from .panna.reconcile import _run_tx_with_retry

    total: Counter = Counter(reports=0, matches=0, events=0, shots=0)
    waiting = defaultdict(list)
    for sid, mid in conn.execute(
        """SELECT r.season_id, r.match_id FROM ops.match_reports r JOIN core.matches m ON m.id = r.match_id AND m.season_id = r.season_id
           WHERE r.applied_at IS NULL ORDER BY 1, 2""").fetchall():
        waiting[sid].append(mid)
    for sid, all_mids in waiting.items():
        for start in range(0, len(all_mids), chunk_size):
            chunk = all_mids[start:start + chunk_size]

            def _apply(sid=sid, chunk=chunk) -> Counter:
                facts = facts_of(conn, chunk, lock=not dry_run)
                changed = {mid: match.changes for mid, match in seat_events(conn, sid, chunk, facts=facts, appended=False, dry_run=dry_run).items()
                           if match.changes}
                found = Counter(reports=len(chunk), matches=len(changed),
                                events=sum(old.period != new.period for rows in changed.values() for old, new in rows))
                if dry_run:
                    return found
                found["shots"] = conn.execute(
                    """UPDATE core.shots s SET period = e.period, updated_at = now()
                       FROM core.match_events e
                       WHERE e.season_id = %(sid)s AND e.match_id = ANY(%(mids)s) AND e.event_type = 'goal' AND e.period IS NOT NULL
                         AND s.season_id = %(sid)s AND s.match_id = ANY(%(mids)s) AND s.match_id = e.match_id AND s.outcome = 'goal'
                         AND s.player_id = e.player_id AND s.minute = e.minute AND s.period IS NULL""",
                    {"sid": sid, "mids": chunk}).rowcount
                if changed:
                    _bump_matches_tx(conn, set(changed), calculate={mid for mid, rows in changed.items() if any(new.kind == "goal" for _o, new in rows)},
                                     players={p for rows in changed.values() for old, _new in rows for p in (old.player, old.related) if p is not None})
                conn.execute("UPDATE ops.match_reports SET applied_at = now() WHERE match_id = ANY(%s)", (chunk,))
                return found

            total.update(_run_tx_with_retry(conn, _apply, label=f"apply_match_reports:{sid}:{start}"))
    return dict(total)


def settle_match_reports(conn, *, dry_run: bool = False) -> dict:
    """The command `--mode settle-match-reports`."""
    if not conn.execute(f"SELECT pg_try_advisory_lock({LOCK})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    try:
        return {"status": "ok", "dry_run": dry_run, **apply_reports(conn, dry_run=dry_run)}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({LOCK})")
