"""The private trial of the past odds (docs/calculs/06-accueil-et-matchs/03-pronostics-et-projections.md, « L'essai privé
des cotes passées »): would the forecast be better if it read, in the prices of the matches already played, what they
say of two clubs beyond itself?

Never the prices of the match forecast: those of the matches that kicked off before its forecast was written. Each gives
a gap, the goals its prices stand for (implied) against those the forecast had for it. From a league's gaps come a level
and a home gap of the league, an attack and a defence gap of each club, pulled to zero and fading with time
(correction). The corrected forecast is the published one with its two expected goals multiplied by what these say.

Read-only and printed, nothing more: `python -m vega.worker --past-odds` replays it on the forecasts kept before each
kick-off (agg.match_forecast_log, 194) and the prices collected (core.market_odds, 262). The settings and the verdict
below were written before the first price was read and do not move during the trial.
"""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from math import exp, log, sqrt
from statistics import mean, stdev

import numpy as np
from psycopg.rows import namedtuple_row

from . import forecast

# Chosen on the matches of July 2022 to June 2024 of the same fourteen leagues.
HALF_LIFE = timedelta(days=20)  # a gap counts for half as much after it
MEMORY = 8 * HALF_LIFE  # and no more after it
SHRINKAGE = 1.0  # the pull to zero, in matches
RHO = -0.06  # of the grid the prices are read on
# Two weeks of prices before the first match scored, and one verdict: on every match until the end of the season.
WARM_UP = timedelta(days=14)
END = datetime(2027, 7, 1, tzinfo=timezone.utc)

# Every forecast kept of the editions whose prices are read, with its match and the prices read before the kick-off.
READ = """
WITH priced AS (
  SELECT DISTINCT m.season_id, m.competition_season_id
  FROM core.market_odds o JOIN core.matches m ON m.id = o.match_id AND m.season_id = o.season_id
)
SELECT cs.competition_id AS league, m.kickoff_at AS kickoff, m.home_team_id AS home, m.away_team_id AS away,
  m.status = 'finished' AS finished, coalesce(m.home_score_90, m.home_score) AS home_score,
  coalesce(m.away_score_90, m.away_score) AS away_score, f.computed_at, f.home_goals, f.away_goals, f.rho,
  ARRAY[f.home_win, f.draw, f.away_win] AS chances, o.home AS price_home, o.draw AS price_draw, o.away AS price_away,
  o.goals_line, o.goals_over, o.goals_under
FROM priced p
JOIN core.competition_seasons cs ON cs.id = p.competition_season_id
JOIN core.matches m ON m.competition_season_id = p.competition_season_id AND m.season_id = p.season_id
JOIN agg.match_forecast_log f ON f.match_id = m.id AND f.season_id = m.season_id AND f.computed_at < m.kickoff_at
LEFT JOIN core.market_odds o ON o.match_id = m.id AND o.season_id = m.season_id AND o.fetched_at < m.kickoff_at
ORDER BY m.kickoff_at, m.id"""


def fair(prices):
    """The chances prices stand for, the bookmakers' margin taken out: 1/price to the power at which they add up to 1."""
    low, high = 0.5, 2.0
    for _ in range(50):
        power = (low + high) / 2
        low, high = (power, high) if sum(p**-power for p in prices) > 1 else (low, power)
    return [p**-power for p in prices]


def over(grid, line=2.5):
    """P(more goals than `line`) of a score grid."""
    return sum(p for i, row in enumerate(grid) for j, p in enumerate(row) if i + j > line)


def implied(result, goals, total):
    """The two expected goals whose grid gives a match's prices back: `result` (home, draw, away), its home wins against
    its away wins; `goals` (line, over, under), the line passed or not. Without these (line None), `total` goals in all.
    None for prices no grid gives back."""
    win, _, loss = fair(result)
    line = goals[0]
    above, below = (total, 1) if line is None else fair(goals[1:])
    target = np.array([log(win / loss), log(above / below)])

    def read(u):
        home, away = map(exp, u)
        grid = forecast.score_grid(home, away, RHO)
        win, _, loss = forecast.outcome(grid)
        above = home + away if line is None else over(grid, line)
        return np.array([log(win / loss), log(above if line is None else above / (1 - above))])

    u = np.array([0.4 + 0.35 * target[0], 0.15 - 0.35 * target[0]])
    try:
        for _ in range(8):
            at = read(u)
            slopes = np.column_stack([(read(u + step) - at) / 1e-4 for step in 1e-4 * np.eye(2)])
            u += np.clip(np.linalg.solve(slopes, target - at), -0.5, 0.5)
        return (exp(u[0]), exp(u[1])) if abs(target - read(u)).max() < 1e-6 else None
    except (ArithmeticError, ValueError):
        return None


def design(matches, place):
    """Two rows per match, its home then its away goals, on the gaps: the league's level and home gap, then each club's
    attack and defence."""
    x = np.zeros((2 * len(matches), 2 + 2 * len(place)))
    for i, (home, away) in enumerate(matches):
        h, a = 2 + 2 * place[home], 2 + 2 * place[away]
        x[2 * i, [0, 1, h, a + 1]] = 1, 0.5, 1, 1
        x[2 * i + 1, [0, 1, a, h + 1]] = 1, -0.5, 1, 1
    return x


def correction(past, home, away, at):
    """What a league's gaps `past`, [(kick-off, home, away, gap of the home goals, of the away goals)], say at `at` of
    the goals of home v away: the logarithms of two factors, 0 and 0 without any."""
    past = [m for m in past if at - MEMORY <= m[0] < at]
    place = {club: i for i, club in enumerate(dict.fromkeys([home, away, *(club for m in past for club in m[1:3])]))}
    x = design([m[1:3] for m in past], place)
    weights = np.repeat([0.5 ** ((at - m[0]) / HALF_LIFE) for m in past], 2)
    gaps = np.array([gap for m in past for gap in m[3:]])
    fit = np.linalg.solve(x.T @ (weights[:, None] * x) + SHRINKAGE * np.eye(x.shape[1]), x.T @ (weights * gaps))
    return design([(home, away)], place) @ fit


def replay(matches):
    """[(the forecast's log loss on the result, the corrected one's, the forecast's on 2.5 goals, the corrected one's)] of
    the matches of READ played from two weeks after the first prices until END."""
    past = defaultdict(list)
    for m in matches:
        if m.price_home is not None:
            goals = implied((m.price_home, m.price_draw, m.price_away), (m.goals_line, m.goals_over, m.goals_under),
                            m.home_goals + m.away_goals)
            if goals is not None:
                past[m.league].append((m.kickoff, m.home, m.away, log(goals[0] / m.home_goals), log(goals[1] / m.away_goals)))
    start = min((games[0][0] for games in past.values()), default=END) + WARM_UP
    scored = []
    for m in matches:
        if not (m.finished and start <= m.kickoff < END) or None in (m.home_score, m.away_score):
            continue
        up_home, up_away = correction(past[m.league], m.home, m.away, m.computed_at)
        published = forecast.score_grid(m.home_goals, m.away_goals, m.rho)
        corrected = forecast.score_grid(m.home_goals * exp(up_home), m.away_goals * exp(up_away), m.rho)
        outcome = 1 + (m.away_score > m.home_score) - (m.home_score > m.away_score)
        passed = m.home_score + m.away_score > 2.5
        scored.append((-log(m.chances[outcome]), -log(forecast.outcome(corrected)[outcome]),
                       *(-log(over(grid) if passed else 1 - over(grid)) for grid in (published, corrected))))
    return scored


def compare(before, after):
    """(mean gap, its 95 % interval) of two losses paired match by match; below 0, the second is better. The matches count
    as independent: on 2022 to 2024, blocks of two weeks gave the same width."""
    gaps = [b - a for a, b in zip(before, after)]
    half = 1.96 * stdev(gaps) / sqrt(len(gaps))
    return mean(gaps), mean(gaps) - half, mean(gaps) + half


def report(conn, now):
    """The trial's lines: what both forecasts score, and the verdict once the season is over."""
    matches = conn.cursor(row_factory=namedtuple_row).execute(READ).fetchall()
    scored = replay(matches)
    lines = [f"past odds: priced={sum(m.price_home is not None for m in matches)} "
             f"with_goals={sum(m.goals_line is not None for m in matches)} scored={len(scored)}"]
    if len(scored) < 2:
        return lines
    result, corrected, goals, goals_corrected = zip(*scored)
    found = {"result": (result, corrected), "over 2.5": (goals, goals_corrected)}
    for name, (before, after) in found.items():
        gap, low, high = compare(before, after)
        lines.append(f"past odds: {name} forecast={mean(before):.4f} corrected={mean(after):.4f} gap={gap:+.4f} [{low:+.4f}, {high:+.4f}]")
    # Better: the result's whole interval below 0, and the goals no worse.
    better = compare(*found["result"])[2] < 0 and compare(*found["over 2.5"])[0] <= 0
    lines.append(f"past odds: verdict={'waiting until ' + END.date().isoformat() if now < END else 'better' if better else 'not proven'}")
    return lines
