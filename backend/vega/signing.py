"""« S'il signe là »: a player's chance of being a regular at another club, and what he would do there.

A regular plays more than half of the club's league minutes from his arrival to the end of its season. The chance is a
logistic regression on the arrivals the base holds (since July 2022: each reads the twelve months before it), then moved by
the fee, which says how much the club counts on him. What he would do is read stat by stat, per 90 minutes: his rate
against his league's players of his line, moved by the two leagues, the two clubs and his age, as it moved for the
players who changed club before him.

Everything is domestic league football. A window opens on 1 January or 1 July; what precedes it is read on the twelve
months before, in two halves. For a player of today the window opens today. The arrival itself is seen in the line-ups:
a player listed by a club that had not listed him for three years, after another club.

The served figures are judged forward: each window from the third is forecast by a model fitted on the windows before it
(`judge`), and a model that does no better than the average chance is not published. The nearest past transfers, the
bars « announced, then happened » and the past windows' largest transfers all come from those forecasts, never from a
model that had seen the answer.

The API works a pair (player, club) out from the pieces written here (backend/api/src/signing.mjs, the same formulas:
`vector`, `translate`, held equal by a test). Measures: docs/calculs/05-joueurs/15-s-il-signe-la.md; failure modes:
docs/FAILURE_MODES_SIGNING.md.
"""

from collections import defaultdict
from datetime import date, timedelta
from math import exp, isfinite, log, log1p, sqrt
from warnings import catch_warnings, simplefilter

import numpy as np
from psycopg.types.json import Jsonb

from .lineup import year_of
from .sources.tm_history import LEAGUES

MODEL_VERSION = "signing-v1"
FIVE = tuple(sorted(LEAGUES.values()))  # the destinations served: the five big leagues' PitchAPI keys
REFIT_AFTER = timedelta(days=30)
FIRST_WINDOW = date(2022, 7, 1)  # the first with twelve months of players before it: the base starts in July 2021
MIN_MINUTES = 900  # of league football in the twelve months before: below, nothing is said
MIN_GAMES = 8  # league matches left to the club after the arrival
MIN_AFTER = 600  # measured minutes after the move, for a stat's fit
MIN_MOVES = 200  # moves of a line below which a stat is not fitted for it
MIN_FIT = 3000  # arrivals below which nothing is fitted
MIN_JUDGED = 400  # arrivals in the five leagues forecast forward, below which nothing is published
AWAY = 6  # half-years without the club before a player counts as arriving
GONE = timedelta(days=400)  # the longest silence between his last club and this one
RIDGE = 1.0  # prior precision of a standardised coefficient
SKILL_PRIOR = 900.0  # minutes at which half of a skill's gap to his line is believed
TEAM_PRIOR = 1500.0  # minutes of the league's average mixed into a club's line
USUAL_MINUTES = 1200.0  # the minutes a stat's range is given for
MIN_PEERS = 8

LINE = {"centre_back": "D", "full_back": "D", "defensive_midfielder": "M", "central_midfielder": "M", "winger": "A", "centre_forward": "A"}
LINES = ("D", "M", "A")
STATS = ("goals", "shots", "box_touches", "key_passes", "assists", "dribbles", "passes", "final_third_passes", "tackles", "interceptions")
_SUMS = {  # the source's columns behind STATS and the skills; a blank is a zero where his touches are known (power.py)
    "goals": "goals", "shots": "total_shots", "box_touches": "touches_opp_box", "key_passes": "chances_created", "assists": "assists",
    "dribbles": "dribbles_succeeded", "passes": "accurate_passes_total", "final_third_passes": "passes_into_final_third",
    "tackles": "tackles", "interceptions": "interceptions", "accurate": "accurate_passes", "npxg": "npxg",
    "duels_won": "duels_won", "duels_lost": "duels_lost"}
COLUMNS = ("measured", *_SUMS)
COL = {name: i for i, name in enumerate(COLUMNS)}
FEATURES = ("share", "recent", "starts", "winter", "gap", "gap_up", "share_gap", "level_gap", "club_in_league", "from_in_league",
            "age", "age_curve", "defender", "midfielder", "same_league", "regulars", "top_rival",
            "npxg", "key_passes", "pass_rate", "dribbles", "defence", "final_third", "duels", "five", "five_winter")

# The fee's effect on the chance (logit): constant, loan, ln(1 + M€), and ln(1 + M€) − ln(16) above 15 M€. The prior is
# its fit on 3,851 arrivals of 2015 to January 2023 whose fee is public; the base's own arrivals update it.
FEE_HINGE = log(16.0)
FEE_PRIOR = (-0.0963, -0.0141, 0.1217, 0.4332)
FEE_PRIOR_COV = (
    (0.00316, -0.00316, -0.00156, 0.00279),
    (-0.00316, 0.00609, 0.00156, -0.00279),
    (-0.00156, 0.00156, 0.00138, -0.00378),
    (0.00279, -0.00279, -0.00378, 0.02759),
)


def sigmoid(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))


def fee_terms(fee, loan=False):
    """The price's design row; `fee` in millions of euros, 0 for a free transfer or a loan."""
    ln = 0.0 if loan else log1p(max(fee, 0.0))
    return (1.0, 1.0 if loan else 0.0, ln, max(ln - FEE_HINGE, 0.0))


def windows(first, today):
    """Every opening day of a window from `first` to `today`."""
    out, day = [], first
    while day <= today:
        out.append(day)
        day = date(day.year, 7, 1) if day.month == 1 else date(day.year + 1, 1, 1)
    return out


def shift(day, halves):
    """The opening day `halves` windows after `day` (before when negative)."""
    n = day.year * 2 + (day.month >= 7) + halves
    return date(n // 2, 7 if n % 2 else 1, 1)


# The formulas a pair is worked out with. backend/api/src/signing.mjs repeats these two. --------------------------------


def vector(player, club, winter):
    """The chance's features for a player (piece of `Before.player`) at a club (piece of `Before.club`)."""
    gap = (club["elo"] - player["elo"]) / 100
    regulars, top = club["roles"].get(player["role"], (0, 0.0))
    five = 1.0 if club["five"] else 0.0
    return [player["share"], player["recent"], player["starts"], float(winter), gap, max(gap, 0.0), player["share"] * gap,
            (club["level"] - player["level"]) / 100, (club["elo"] - club["level"]) / 100, (player["elo"] - player["level"]) / 100,
            player["age"], (player["age"] - 26) ** 2, float(player["line"] == "D"), float(player["line"] == "M"),
            float(club["league"] == player["league"]), float(regulars), top, *player["skills"], five, five * float(winter)]


def stat_terms(player, club, stat, winter):
    """(the stat's design row, the rate it starts from), or None where one of the leagues does not publish the stat."""
    own, league, around = player["rates"][stat]
    there, team = club["lines"][player["line"]][stat]
    if not league or not there:
        return None
    dx, dl = own - league, (club["level"] - player["level"]) / 100
    return [1.0, dx, dl, dx * dl, (player["elo"] - player["level"]) / 100, (club["elo"] - club["level"]) / 100,
            around, team, player["age"] - 26, float(winter)], there


def translate(model, player, club, stat, winter):
    """(expected per 90 there, low, high: the range holds eight times out of ten), or None."""
    terms = stat_terms(player, club, stat, winter)
    fitted = model["stats"].get(player["line"], {}).get(str(stat))
    if terms is None or fitted is None:
        return None
    mean = max(terms[1] + sum(a * b for a, b in zip(terms[0], fitted["coef"])), 0.01 * terms[1])
    spread = sqrt(fitted["noise"][0] * mean * 90 / USUAL_MINUTES + fitted["noise"][1] * mean * mean)
    return mean, max(0.0, mean + fitted["range"][0] * spread), mean + fitted["range"][1] * spread


def chance(model, player, club, winter, fee=0.0, loan=False):
    z = model["intercept"] + sum(c * (x - m) / s for c, x, m, s in zip(model["coef"], vector(player, club, winter), model["mean"], model["scale"]))
    return float(sigmoid(z + sum(a * b for a, b in zip(model["fee"], fee_terms(fee, loan)))))


# Fits -----------------------------------------------------------------------------------------------------------------


def logistic(X, y, *, offset=None, mean=None, precision=None, steps=40):
    """Coefficients at the maximum of the posterior: Newton's steps, a normal prior of `mean` and `precision` (a matrix)."""
    offset = np.zeros(len(y)) if offset is None else offset
    mean = np.zeros(X.shape[1]) if mean is None else np.asarray(mean, float)
    beta = mean.copy()
    for _ in range(steps):
        p = sigmoid(offset + X @ beta)
        gradient = X.T @ (y - p) - precision @ (beta - mean)
        step = np.linalg.solve((X.T * (p * (1 - p))) @ X + precision, gradient)
        beta += step
        if np.abs(step).max() < 1e-9:
            break
    return beta


def fit_chance(arrivals):
    """{mean, scale, coef, intercept, fee} from arrivals ({x, y, fee, loan})."""
    X, y = np.array([a["x"] for a in arrivals]), np.array([a["y"] for a in arrivals], float)
    mean, scale = X.mean(0), X.std(0)
    scale = np.where(scale > 1e-9, scale, 1.0)
    Z = np.c_[np.ones(len(X)), (X - mean) / scale]
    beta = logistic(Z, y, precision=np.diag([1e-6] + [RIDGE] * X.shape[1]))
    priced = [i for i, a in enumerate(arrivals) if a["fee"] is not None]
    fee = np.array(FEE_PRIOR)
    if priced:
        F = np.array([fee_terms(arrivals[i]["fee"], arrivals[i]["loan"]) for i in priced])
        fee = logistic(F, y[priced], offset=(Z @ beta)[priced], mean=FEE_PRIOR, precision=np.linalg.inv(np.array(FEE_PRIOR_COV)))
    return {"mean": mean.tolist(), "scale": scale.tolist(), "coef": beta[1:].tolist(), "intercept": float(beta[0]), "fee": fee.tolist()}


def score(model, arrivals):
    """The logit of each arrival, its fee read when it is known."""
    X = np.array([a["x"] for a in arrivals])
    z = model["intercept"] + ((X - model["mean"]) / model["scale"]) @ np.array(model["coef"])
    return z + np.array([0.0 if a["fee"] is None else float(np.dot(model["fee"], fee_terms(a["fee"], a["loan"]))) for a in arrivals])


def fit_stats(arrivals):
    """{line: {stat: {coef, noise, range}}}: weighted least squares, then the spread of what it misses."""
    out = {line: {} for line in LINES}
    for line in LINES:
        for s in range(len(STATS)):
            rows = [(*a["moved"][s], a["after"][s], a["measured"], a["after_minutes"]) for a in arrivals
                    if a["line"] == line and a["moved"][s] is not None and a["after_minutes"] >= MIN_AFTER and a["measured"] >= MIN_MINUTES]
            if len(rows) < MIN_MOVES:
                continue
            X, start, y = np.array([r[0] for r in rows]), np.array([r[1] for r in rows]), np.array([r[2] for r in rows])
            before, after = np.array([r[3] for r in rows], float), np.array([r[4] for r in rows], float)
            w = np.sqrt(1 / (1 / before + 1 / after))
            A = X * w[:, None]
            coef = np.linalg.solve(A.T @ A + 1e-6 * w.dot(w) * np.eye(X.shape[1]), A.T @ ((y - start) * w))
            mean = np.maximum(start + X @ coef, 0.01 * start)
            missed = y - mean
            V = np.c_[mean * 90 / after, mean ** 2]
            noise = np.maximum(np.linalg.lstsq(V, missed ** 2, rcond=None)[0], 1e-6)
            low, high = np.quantile(missed / np.sqrt(V @ noise), [0.1, 0.9])
            out[line][str(s)] = {"coef": coef.tolist(), "noise": noise.tolist(), "range": [float(low), float(high)], "moves": len(rows)}
    return out


def judge(arrivals):
    """Each arrival's `said`: the chance a model fitted on the earlier windows alone gave it (None in the first two)."""
    opened = sorted({a["window"] for a in arrivals})
    for a in arrivals:
        a["said"] = None
    for day in opened:
        # Known on the opening day: the seasons over by then, so the window before never is.
        known = [a for a in arrivals if a["over"] <= day]
        now = [a for a in arrivals if a["window"] == day and a["five"]]
        if len(known) < MIN_FIT / 2 or not now:
            continue
        for a, z in zip(now, score(fit_chance(known), now)):
            a["said"] = float(sigmoid(z))


BINS = (0.0, 0.2, 0.3, 0.4, 0.5, 0.6, 1.0)


def bars(judged):
    """[(arrivals, said %, regulars %)] by what was said, over the forecasts made forward."""
    said, y = np.array([a["said"] for a in judged]), np.array([a["y"] for a in judged], float)
    out = []
    for low, high in zip(BINS, BINS[1:]):
        inside = (said >= low) & ((said < high) | (high == 1.0))
        if inside.sum() >= 20:
            out.append([int(inside.sum()), round(100 * float(said[inside].mean())), round(100 * float(y[inside].mean()))])
    return out


LEAST, MOST = 3, 92  # the chances shown, in %: beyond, the arrivals say nothing finer


def dots(logits, shares):
    """{chance %: a hundred playing shares, in %, as those of the arrivals near that chance, exactly `chance` above half}."""
    order = np.argsort(shares)
    shares, logits = np.clip(np.asarray(shares)[order], 0, 1), np.asarray(logits)[order]
    regular = shares > 0.5
    out = {}
    for pc in range(LEAST, MOST + 1):
        weight = np.exp(-0.5 * ((logits - log(pc / (100 - pc))) / 0.2) ** 2) + 1e-12
        row = []
        for side, count in ((~regular, 100 - pc), (regular, pc)):
            total = np.cumsum(weight[side])
            at = np.searchsorted(total, (np.arange(count) + 0.5) / count * total[-1])
            row += [int(round(100 * v)) for v in shares[side][np.minimum(at, side.sum() - 1)]]
        out[str(pc)] = [min(v, 50) for v in row[: 100 - pc]] + [max(v, 51) for v in row[100 - pc:]]
    return out


# What precedes a window ------------------------------------------------------------------------------------------------


class Half:
    """The league football of a span of days: a row per player, club and league."""

    def __init__(self, keys, sums, minutes, squads, starts, first, last, games):
        self.player, self.team, self.league = (np.asarray(k, np.int64) for k in keys)
        self.sums, self.minutes = np.asarray(sums, float), np.asarray(minutes, float)
        self.squads, self.starts = np.asarray(squads, float), np.asarray(starts, float)
        self.first, self.last = first, last  # days, as ordinals
        self.games = games  # {(club, league): its matches}

    def __len__(self):
        return len(self.player)


def _totals(keys, values):
    """{key: the sum of its rows of `values`} (keys: a tuple of equal integer arrays)."""
    if not len(keys[0]):
        return {}
    unique, inverse = np.unique(np.stack(keys, 1), axis=0, return_inverse=True)
    out = np.zeros((len(unique), values.shape[1]))
    np.add.at(out, inverse.ravel(), values)
    return {(tuple(k) if len(k) > 1 else k[0]): v for k, v in zip(unique.tolist(), out)}


class Before:
    """A window's opening day seen from the twelve months before it: `older` then `newer` (Half), each club's Elo, each
    league's level, each player's role and birth date."""

    def __init__(self, day, older, newer, elo, levels, roles, births, five):
        self.day, self.elo, self.levels, self.roles, self.births, self.five = day, elo, levels, roles, births, five
        cat = lambda name: np.concatenate([getattr(older, name), getattr(newer, name)])
        player, team, league = cat("player"), cat("team"), cat("league")
        columns = np.c_[cat("minutes"), cat("squads"), cat("starts"), np.r_[np.zeros(len(older)), newer.minutes], cat("sums")]
        self.players = _totals((player,), columns)
        self.at_club = _totals((player, team), columns)
        line = np.array([LINES.index(LINE[roles[p]]) if roles.get(p) in LINE else -1 for p in player.tolist()], np.int64)
        kept = line >= 0
        self.league_lines = _totals((league[kept], line[kept]), columns[kept])
        self.team_lines = _totals((team[kept], line[kept]), columns[kept])
        self.games = defaultdict(float)
        self.league_games = defaultdict(lambda: defaultdict(float))
        for half in (older, newer):
            for (club, comp), n in half.games.items():
                self.games[club] += n
                self.league_games[club][comp] += n
        self.rivals = defaultdict(lambda: [0, 0.0])
        for (p, club), row in self.at_club.items():
            role = roles.get(p)
            if role is not None:
                entry = self.rivals[(club, role)]
                entry[0] += row[0] >= 1500
                entry[1] = max(entry[1], row[0] / 3000)
        in_league = _totals((player, league), columns)
        by = defaultdict(list)
        for (p, comp), row in in_league.items():
            if roles.get(p) in LINE and row[4] >= MIN_MINUTES:
                by[(comp, LINE[roles[p]])].append(self._skills(row[4:]))
        self.peers = {}
        for key, rows in by.items():
            if len(rows) >= MIN_PEERS:
                a = np.array(rows)
                with catch_warnings():  # a skill the league never publishes: no mean, and `player` reads it as the average
                    simplefilter("ignore", RuntimeWarning)
                    self.peers[key] = (np.nanmean(a, 0), np.nanstd(a, 0))

    @staticmethod
    def _skills(sums):
        """Seven rates of a player: chances, key passes, passing, dribbles, defence, final third, duels."""
        n = {k: float(sums[i]) for k, i in COL.items()}
        per = 90 / n["measured"] if n["measured"] else float("nan")
        part = lambda a, b: a / b if b else float("nan")
        return [n["npxg"] * per, n["key_passes"] * per, part(n["accurate"], n["passes"]), n["dribbles"] * per,
                (n["tackles"] + n["interceptions"]) * per, n["final_third_passes"] * per, part(n["duels_won"], n["duels_won"] + n["duels_lost"])]

    def _rate(self, row, stat):
        return 90 * float(row[4 + COL[STATS[stat]]]) / float(row[4]) if row is not None and row[4] > 0 else 0.0

    def _around(self, club, line, league, stat, without=None):
        """A club's line per 90 against its league's, drawn to it by TEAM_PRIOR minutes; `without`: a player's own row."""
        average = self._rate(self.league_lines.get((league, line)), stat)
        row = self.team_lines.get((club, line))
        if row is None:
            return 0.0
        column = 4 + COL[STATS[stat]]
        total, minutes = float(row[column]), float(row[4])
        if without is not None:
            total, minutes = total - float(without[column]), minutes - float(without[4])
        return 90 * (total + average * TEAM_PRIOR / 90) / (max(minutes, 0.0) + TEAM_PRIOR) - average

    def league_of(self, club):
        leagues = self.league_games.get(club)
        return max(sorted(leagues), key=leagues.get) if leagues else None

    def player(self, player, club):
        """A player of `club` as `vector` and `translate` read him, or None when too little is known."""
        row, role, league = self.players.get(player), self.roles.get(player), self.league_of(club)
        if row is None or role not in LINE or league is None or row[0] < MIN_MINUTES or row[4] < MIN_MINUTES / 2:
            return None
        if club not in self.elo or league not in self.levels or not self.games.get(club):
            return None
        line, played = LINE[role], 90 * self.games[club]
        skills = [0.0] * 7
        peers = self.peers.get((league, line))
        if peers is not None:
            believed = sqrt(row[4] / (row[4] + SKILL_PRIOR))
            with np.errstate(divide="ignore", invalid="ignore"):
                z = np.clip((np.array(self._skills(row[4:])) - peers[0]) / peers[1], -3, 3) * believed
            skills = [float(v) if isfinite(v) else 0.0 for v in z]
        born, own = self.births.get(player), self.at_club.get((player, club))
        n = LINES.index(line)
        return {"role": role, "line": line, "club": club, "league": league, "elo": self.elo[club], "level": self.levels[league],
                "share": min(1.1, float(row[0]) / played), "recent": min(0.8, float(row[3]) / played),
                "starts": float(row[2] / row[1]) if row[1] else 0.75, "age": (self.day - born).days / 365.25 if born else 26.0,
                "skills": skills, "minutes": float(row[0]), "measured": float(row[4]),
                "rates": [(self._rate(row, s), self._rate(self.league_lines.get((league, n)), s), self._around(club, n, league, s, own))
                          for s in range(len(STATS))]}

    def club(self, club, league=None):
        """A club as a destination; `league`: the one it plays in after the window, when it is known to change."""
        league = league or self.league_of(club)
        if club not in self.elo or league not in self.levels:
            return None
        return {"league": league, "five": league in self.five, "elo": self.elo[club], "level": self.levels[league],
                "roles": {role: (int(self.rivals[(club, role)][0]), float(self.rivals[(club, role)][1])) for role in LINE if (club, role) in self.rivals},
                "lines": {line: [(self._rate(self.league_lines.get((league, n)), s), self._around(club, n, league, s)) for s in range(len(STATS))]
                          for n, line in enumerate(LINES)}}


def seen_arrivals(day, halves):
    """[(player, club, his last club, its league, the day he is first seen there)] of the window opened on `day`.
    `halves`: {opening day: Half}, the window's own and those before."""
    now = halves[day]
    seen, last = defaultdict(set), defaultdict(list)
    for back in range(1, AWAY + 1):
        half = halves.get(shift(day, -back))
        for p, c, end in zip(half.player.tolist(), half.team.tolist(), half.last) if half else ():
            seen[p].add(c)
            last[p].append((end, c))
    spells = defaultdict(list)
    for p, c, league, first, end in zip(now.player.tolist(), now.team.tolist(), now.league.tolist(), now.first, now.last):
        spells[p].append((first, end, c, league))
    out = []
    for p, rows in spells.items():
        for first, _, club, league in rows:
            if club in seen[p] or any(o[2] == club and o[0] < first for o in rows):
                continue
            before = last[p] + [(o[1], o[2]) for o in rows if o[2] != club and o[1] < first]
            if before:
                end, origin = max(before)
                if first - end <= GONE.days:
                    out.append((p, club, origin, league, first))
    return out


def read_window(day, halves, before, calendar, fees, today):
    """The arrivals of a window whose seasons are over by `today`, with what the fits read of each."""
    out = []
    seen = seen_arrivals(day, halves)
    clubs = {}
    after = {}
    for calendar_year in (False, True):
        # A split season ends in June, a calendar year's in December.
        spans = 1 if calendar_year == (day.month == 7) else 2
        last = shift(day, spans)
        if last > today:
            continue
        parts = [halves[shift(day, n)] for n in range(spans)]
        after[calendar_year] = (last, _totals(
            (np.concatenate([h.player for h in parts]), np.concatenate([h.team for h in parts])),
            np.concatenate([np.c_[h.minutes, h.sums] for h in parts])),
            {k: sum(h.games.get(k, 0) for h in parts) for h in parts for k in h.games})
    for p, club, origin, league, first in seen:
        if calendar.get(league, False) not in after:
            continue
        over, totals, games = after[calendar.get(league, False)]
        played = games.get((club, league), 0)
        if (club, league) not in clubs:
            clubs[(club, league)] = before.club(club, league)
        there, who = clubs[(club, league)], before.player(p, origin)
        if played < MIN_GAMES or there is None or who is None:
            continue
        row = totals.get((p, club))
        winter = day.month == 1
        share = 0.0 if row is None else float(row[0]) / (90 * played)
        moved = [stat_terms(who, there, s, winter) for s in range(len(STATS))]
        minutes = 0.0 if row is None else float(row[1])
        fee, loan = fees.get((p, club, day), (None, False))
        out.append({"player": p, "club": club, "origin": origin, "window": day, "over": over, "five": there["five"], "line": who["line"],
                    "x": vector(who, there, winter), "share": share, "y": share > 0.5, "fee": fee, "loan": loan,
                    "before": who["share"], "age": who["age"], "gap": (there["elo"] - who["elo"]) / 100, "measured": who["measured"],
                    "moved": moved, "after_minutes": minutes,
                    "after": [90 * float(row[1 + COL[s]]) / minutes if minutes else 0.0 for s in STATS]})
    return out


# Database --------------------------------------------------------------------------------------------------------------

# The finished league matches of a span; every read below starts from them, their seasons' partitions alone.
_MATCHES = """
FROM core.matches m
JOIN core.competition_seasons cs ON cs.id = m.competition_season_id AND cs.archive_key IS NULL AND cs.cup_key IS NULL
JOIN agg.league_levels l ON l.competition_id = cs.competition_id AND l.universe = 'men'
"""
_SPAN = "m.season_id = ANY(%(seasons)s) AND m.status = 'finished' AND m.match_date >= %(start)s AND m.match_date < %(end)s"
SEASONS = "SELECT DISTINCT season_id FROM core.matches WHERE status = 'finished' AND match_date >= %(start)s AND match_date < %(end)s"
GAMES = f"""
SELECT t.team_id, cs.competition_id, count(*)::int {_MATCHES}
CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) t(team_id)
WHERE {_SPAN} AND t.team_id IS NOT NULL GROUP BY 1, 2"""
FIGURES = f"""
SELECT s.player_id, s.team_id, cs.competition_id, min(m.match_date), max(m.match_date), sum(s.minutes_played)::int,
  coalesce(sum(s.minutes_played) FILTER (WHERE s.touches IS NOT NULL), 0)::int,
  {", ".join(f"coalesce(sum(s.{c}) FILTER (WHERE s.touches IS NOT NULL), 0)::float8" for c in _SUMS.values())}
{_MATCHES}
JOIN core.player_match_stats s ON s.season_id = m.season_id AND s.match_id = m.id AND s.team_id IN (m.home_team_id, m.away_team_id)
WHERE {_SPAN} AND s.season_id = ANY(%(seasons)s) AND s.minutes_played > 0 GROUP BY 1, 2, 3"""
SQUADS = f"""
SELECT p.player_id, p.team_id, cs.competition_id, min(m.match_date), max(m.match_date), count(*)::int, count(*) FILTER (WHERE p.is_starter)::int
{_MATCHES}
JOIN core.lineup_players p ON p.season_id = m.season_id AND p.match_id = m.id AND p.team_id IN (m.home_team_id, m.away_team_id)
WHERE {_SPAN} AND p.season_id = ANY(%(seasons)s) GROUP BY 1, 2, 3"""
PENALTIES = f"""
SELECT e.player_id, e.team_id, cs.competition_id, count(*)::int
{_MATCHES}
JOIN core.match_events e ON e.season_id = m.season_id AND e.match_id = m.id AND e.event_type = 'goal' AND e.is_penalty
  AND e.is_own_goal IS NOT TRUE AND e.period IS DISTINCT FROM 'penalties'
WHERE {_SPAN} AND e.season_id = ANY(%(seasons)s) AND e.player_id IS NOT NULL GROUP BY 1, 2, 3"""
ELO = """
SELECT DISTINCT ON (e.team_id) e.team_id, e.elo_after::float8 FROM agg.team_elo e
WHERE e.kickoff_at < %(day)s AND e.kickoff_at >= %(day)s - interval '400 days' ORDER BY e.team_id, e.kickoff_at DESC, e.match_id DESC"""
LEVELS = """
SELECT l.competition_id, coalesce(s.level, l.level)::float8 FROM agg.league_levels l
LEFT JOIN LATERAL (SELECT x.level FROM agg.league_level_seasons x WHERE x.competition_id = l.competition_id AND x.season_id <= %(year)s
                   ORDER BY x.season_id DESC LIMIT 1) s ON true
WHERE l.universe = 'men'"""
ROLES = """
SELECT DISTINCT ON (player_id) player_id, role FROM agg.player_power
WHERE season_id IN (%(year)s, %(year)s - 1) AND universe = 'men' ORDER BY player_id, minutes DESC, season_id DESC"""
# A move's fee, in M€: 0 when free or on loan, unknown when the source gives none. The last of a window counts.
FEES = """
SELECT x.player_id, x.to_team_id, x.transfer_date, x.kind::text, x.fee_eur::float8 / 1e6 FROM core.player_transfers x
WHERE x.source = 'transfermarkt' AND NOT x.pending AND x.absent_since IS NULL AND x.to_team_id IS NOT NULL
  AND x.kind::text IN ('transfer', 'free', 'loan') AND x.transfer_date >= %(first)s - 60
ORDER BY x.transfer_date, x.id"""


def read_half(conn, start, end):
    """The league football of [start, end)."""
    args = {"start": start, "end": end, "seasons": [s for (s,) in conn.execute(SEASONS, {"start": start, "end": end}).fetchall()]}
    games = {(club, league): n for club, league, n in conn.execute(GAMES, args).fetchall()}
    rows, width = {}, len(COLUMNS)
    for p, c, league, first, last, minutes, *sums in conn.execute(FIGURES, args).fetchall():
        rows[(p, c, league)] = [first.toordinal(), last.toordinal(), minutes, 0, 0, sums]
    for p, c, league, first, last, squads, starts in conn.execute(SQUADS, args).fetchall():
        row = rows.setdefault((p, c, league), [first.toordinal(), last.toordinal(), 0, 0, 0, [0.0] * width])
        row[0], row[1], row[3], row[4] = min(row[0], first.toordinal()), max(row[1], last.toordinal()), squads, starts
    goals = COL["goals"]
    for p, c, league, penalties in conn.execute(PENALTIES, args).fetchall():
        row = rows.get((p, c, league))
        if row is not None:
            row[5][goals] = max(0.0, row[5][goals] - penalties)
    keys = list(rows)
    values = [rows[k] for k in keys]
    return Half([[k[i] for k in keys] for i in range(3)], np.array([v[5] for v in values], float).reshape(len(values), width),
                [v[2] for v in values], [v[3] for v in values], [v[4] for v in values], [v[0] for v in values], [v[1] for v in values], games)


def read_before(conn, day, older, newer, births, five):
    year = year_of(day - timedelta(days=1))
    return Before(day, older, newer, dict(conn.execute(ELO, {"day": day}).fetchall()), dict(conn.execute(LEVELS, {"year": year}).fetchall()),
                  dict(conn.execute(ROLES, {"year": year}).fetchall()), births, five)


def five_leagues(conn):
    return {i for (i,) in conn.execute(
        "SELECT entity_id FROM core.provider_ids WHERE entity_type = 'competition' AND provider = 'pitchapi' AND is_current AND provider_key = ANY(%s)",
        (list(FIVE),)).fetchall()}


def read_arrivals(conn, today):
    """Every arrival since FIRST_WINDOW whose season is over."""
    opened = windows(FIRST_WINDOW, today)
    halves = {day: read_half(conn, day, min(shift(day, 1), today)) for day in windows(shift(FIRST_WINDOW, -2), today)}
    births = dict(conn.execute("SELECT id, birth_date FROM core.players WHERE birth_date IS NOT NULL").fetchall())
    calendar = dict(conn.execute("SELECT id, coalesce(calendar_year, false) FROM core.competitions").fetchall())
    five, fees = five_leagues(conn), {}
    for p, club, when, kind, fee in conn.execute(FEES, {"first": FIRST_WINDOW}).fetchall():
        # The window it belongs to: May to October opens in July, the rest in January.
        day = date(when.year, 7, 1) if 5 <= when.month <= 10 else date(when.year + (when.month > 10), 1, 1)
        if kind != "transfer":
            fees[(p, club, day)] = (0.0, kind == "loan")
        elif fee is not None:
            fees[(p, club, day)] = (fee, False)
    out = []
    for day in opened:
        before = read_before(conn, day, halves[shift(day, -2)], halves[shift(day, -1)], births, five)
        out += read_window(day, halves, before, calendar, fees, today)
    return out


def build(arrivals):
    """The model served, and its arrivals in the five leagues; None when they are too few or it says nothing."""
    judge(arrivals)
    judged = [a for a in arrivals if a["said"] is not None]
    if len(arrivals) < MIN_FIT or len(judged) < MIN_JUDGED:
        return None
    y = np.array([a["y"] for a in judged], float)
    error, blind = float(np.mean((np.array([a["said"] for a in judged]) - y) ** 2)), float(y.mean() * (1 - y.mean()))
    if error >= blind:
        return None
    model = {**fit_chance(arrivals), "features": list(FEATURES), "stats": fit_stats(arrivals)}
    served = [a for a in arrivals if a["five"]]
    for a, z in zip(served, score(model, served)):
        a["logit"] = float(z)
    model.update(dots=dots([a["logit"] for a in served], [a["share"] for a in served]), bars=bars(judged), judged=len(judged),
                 since=min(a["window"] for a in judged).isoformat(), error=round(error, 5), blind=round(blind, 5))
    return model, served


def refresh(conn, today):
    """Fit the model when there is none of this version or the last is REFIT_AFTER old. Returns the arrivals fitted on, 0 when
    there are too few or they say nothing (the model in place stays), None when no fit was due. No transaction is open
    while the seasons are read."""
    last = conn.execute("SELECT max(as_of) FROM agg.signing_models WHERE version = %s", (MODEL_VERSION,)).fetchone()[0]
    if last is not None and today - last < REFIT_AFTER:
        return None
    arrivals = read_arrivals(conn, today)
    built = build(arrivals)
    if built is None:
        return 0
    model, served = built
    with conn.transaction():
        conn.execute("DELETE FROM agg.signing_models")
        number = conn.execute("INSERT INTO agg.signing_models(version, as_of, arrivals, priced, payload) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                              (MODEL_VERSION, today, len(arrivals), sum(a["fee"] is not None for a in arrivals), Jsonb(model))).fetchone()[0]
        with conn.cursor().copy("""COPY agg.signing_arrivals(model_id, player_id, from_team_id, team_id, opened_on, line, logit, before_share,
                                     age, gap, fee, loan, share, said) FROM STDIN""") as copy:
            for a in served:
                copy.write_row((number, a["player"], a["origin"], a["club"], a["window"], a["line"], a["logit"], a["before"], a["age"], a["gap"],
                                a["fee"], a["loan"], a["share"], a["said"]))
    return len(arrivals)


# The clubs of the five leagues' present editions: the last whose first match is at most 45 days ahead.
CLUBS = """
WITH editions AS (
  SELECT DISTINCT ON (cs.competition_id) cs.id, cs.competition_id, cs.season_id
  FROM core.competition_seasons cs
  CROSS JOIN LATERAL (SELECT min(m.match_date) AS opened FROM core.matches m WHERE m.competition_season_id = cs.id AND m.season_id = cs.season_id) f
  WHERE cs.competition_id = ANY(%(five)s) AND cs.archive_key IS NULL AND cs.cup_key IS NULL AND f.opened <= %(today)s + 45
  ORDER BY cs.competition_id, cs.season_id DESC)
SELECT DISTINCT t.team_id, e.competition_id FROM editions e
JOIN core.matches m ON m.competition_season_id = e.id AND m.season_id = e.season_id
CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) t(team_id) WHERE t.team_id IS NOT NULL"""


def _rounded(value):
    if isinstance(value, float):
        return round(value, 4)
    if isinstance(value, dict):
        return {k: _rounded(v) for k, v in value.items()}
    return [_rounded(v) for v in value] if isinstance(value, (list, tuple)) else value


def refresh_today(conn, today):
    """Write the players and the clubs as they stand today, once a day. Returns (players, clubs), or None when it is done
    or there is no model. Only the rows that changed are written."""
    done = conn.execute("SELECT max(as_of) FROM agg.signing_runs").fetchone()[0]
    if done == today or conn.execute("SELECT 1 FROM agg.signing_models WHERE version = %s", (MODEL_VERSION,)).fetchone() is None:
        return None
    middle = today - timedelta(days=183)
    births = dict(conn.execute("SELECT id, birth_date FROM core.players WHERE birth_date IS NOT NULL").fetchall())
    five = five_leagues(conn)
    newer = read_half(conn, middle, today)
    before = read_before(conn, today, read_half(conn, today - timedelta(days=365), middle), newer, births, five)
    clubs = {club: piece for club, league in conn.execute(CLUBS, {"five": list(five), "today": today}).fetchall()
             if (piece := before.club(club, league)) is not None}
    # His club: the last to list him, if it did in the last six months.
    last = {}
    for p, club, end in zip(newer.player.tolist(), newer.team.tolist(), newer.last):
        last[p] = max(last.get(p, (0, 0)), (end, club))
    players = {p: piece for p, (_, club) in last.items() if (piece := before.player(p, club)) is not None}
    with conn.transaction():
        for table, key, rows in (("agg.signing_players", "player_id", players), ("agg.signing_clubs", "team_id", clubs)):
            conn.execute(f"DELETE FROM {table} WHERE NOT {key} = ANY(%s)", (list(rows),))
            with conn.cursor() as cur:
                cur.executemany(
                    f"""INSERT INTO {table}({key}, data) VALUES (%s, %s)
                        ON CONFLICT ({key}) DO UPDATE SET data = EXCLUDED.data WHERE {table}.data IS DISTINCT FROM EXCLUDED.data""",
                    [(k, Jsonb(_rounded(v))) for k, v in sorted(rows.items())])
        conn.execute("DELETE FROM agg.signing_runs")
        conn.execute("INSERT INTO agg.signing_runs(as_of, players, clubs) VALUES (%s, %s, %s)", (today, len(players), len(clubs)))
    return len(players), len(clubs)


def daily(conn, today):
    """The worker's daily look: the model when it is due, then today's players and clubs. Returns (arrivals fitted on,
    players, clubs), None for what was not due."""
    return (refresh(conn, today), *(refresh_today(conn, today) or (None, None)))


def is_winter(day):
    """The next window from a day: the winter's from September to January, else the summer's."""
    return day.month >= 9 or day.month == 1
