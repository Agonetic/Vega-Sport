"""Agonetic models over agg: cohorts and percentiles, and the daily pass that runs the other models.

Every formula is the one the site uses today, as written in docs/calculs on main:
04-clubs/02 (centiles) and 05-joueurs/02 (centiles saison).

The indices, roles, distributions, similarities, club levels and squad profiles are worked out where they
are shown. Nothing reads agg.team_index, agg.player_index, agg.player_role_scores, agg.cohort_distributions,
agg.team_similar, agg.player_similar, agg.team_levels, agg.competition_strength and agg.team_squad_profile,
nor the Europe cohorts (universe 'europe'): they are no longer written, and keep their old rows.

Each published result carries the agg.calc_runs row that produced it.
"""

from contextlib import contextmanager
from contextvars import ContextVar
import re

from .api_schema import CLUB_INDICATORS
from . import club_indicators

MODEL_VERSION = "statarena-descriptive-v1"
FORMULA_VERSION = "docs-calculs-2026-11-09"
# The formula_version of the daily pass's own run (record_daily_pass), kept from the club levels it used to write.
LEVELS_VERSION = "levels-elo-v1"

EUROPE_LEAGUES = {
    "l_4WFCIZ": "ENG",
    "l_0ErfuF": "ESP",
    "l_1Isor4": "GER",
    "l_0ALvwF": "ITA",
    "l_3FJFUl": "FRA",
    "l_4QexZg": "POR",
    "l_4H43wr": "NED",
}
CUP_NAME = re.compile(
    r"\b(cup|coupe|copa|coppa|pokal|beker|ta[cç]a|super ?cup|supercopa|supercoppa|supercoupe|"
    r"superta[cç]a|community shield|troph[ée]e des champions|johan cruijff schaal)\b",
    re.I,
)

MIN_TEAMS = 5
MIN_PLAYERS = 30
MIN_MINUTES = 450
POSITION_GROUPS = ("G", "D", "M", "O")
GROUP_LABEL = {"G": "Gardiens", "D": "Défenseurs", "M": "Milieux", "O": "Milieux offensifs et attaquants"}

# Club indicators (docs/calculs/04-clubs/01): label, category, direction, decimals, unit.
# Direction 1: higher is better; -1: lower is better (percentile inverted); 0: style.
TEAM_INDICATORS = {
    "ppm": ("Points / match", "results", 1, 2, None),
    "xpts_pm": ("xPts / match", "results", 1, 2, None),
    "goals_for_pm": ("Buts marqués / match", "attack", 1, 2, None),
    "xg_pm": ("xG / match", "attack", 1, 2, None),
    "npxg_pm": ("xG hors penalty / match", "attack", 1, 2, None),
    "xg_open_pm": ("xG en jeu ouvert / match", "attack", 1, 2, None),
    "big_chances_pm": ("Grosses occasions / match", "attack", 1, 1, None),
    "shots_pm": ("Tirs / match", "attack", 1, 1, None),
    "shots_on_target_pm": ("Tirs cadrés / match", "attack", 1, 1, None),
    "xg_per_shot": ("xG par tir (hors penalty)", "attack", 1, 2, None),
    "box_shots_pct": ("Tirs dans la surface", "attack", 1, 0, "%"),
    "touches_box_pm": ("Ballons dans la surface / match", "attack", 1, 1, None),
    "finishing_pm": ("Finition (buts − xG) / match", "finishing", 1, 2, None),
    "keeper_pm": ("Buts évités par le gardien / match", "finishing", 1, 2, None),
    "conversion_pct": ("Conversion des tirs", "finishing", 1, 1, "%"),
    "xgot_pm": ("xG cadrés (xGOT) / match", "finishing", 1, 2, None),
    "placement_pm": ("Qualité de frappe (xGOT − xG) / match", "finishing", 1, 2, None),
    "goals_against_pm": ("Buts encaissés / match", "defence", -1, 2, None),
    "xga_pm": ("xG concédés / match", "defence", -1, 2, None),
    "npxga_pm": ("xG concédés hors penalty / match", "defence", -1, 2, None),
    "shots_against_pm": ("Tirs concédés / match", "defence", -1, 1, None),
    "big_chances_against_pm": ("Grosses occasions concédées / match", "defence", -1, 1, None),
    "touches_box_against_pm": ("Ballons adverses dans la surface / match", "defence", -1, 1, None),
    "shots_on_target_against_pm": ("Tirs cadrés concédés / match", "defence", -1, 1, None),
    "xg_open_against_pm": ("xG concédés en jeu ouvert / match", "defence", -1, 2, None),
    "clean_sheets_pct": ("Matchs sans encaisser", "defence", 1, 0, "%"),
    "possession_pct": ("Possession", "control", 0, 1, "%"),
    "passes_pm": ("Passes / match", "control", 0, 0, None),
    "passes_against_pm": ("Passes adverses / match", "control", 0, 0, None),
    "pass_accuracy_pct": ("Passes réussies", "control", 1, 1, "%"),
    "field_tilt_pct": ("Territoire (field tilt)", "control", 1, 1, "%"),
    "box_share_pct": ("Part des ballons dans les surfaces", "control", 1, 1, "%"),
    "directness_pct": ("Jeu long", "control", 0, 1, "%"),
    "crosses_pm": ("Centres réussis / match", "control", 0, 1, None),
    "ppda_approx": ("PPDA (approx.)", "pressing", -1, 1, None),
    "def_actions_adj": ("Tacles + interceptions (ajusté poss.)", "pressing", 0, 1, None),
    "duels_pct": ("Duels gagnés", "pressing", 1, 1, "%"),
    "aerials_pct": ("Duels aériens gagnés", "pressing", 1, 1, "%"),
    "fouls_pm": ("Fautes / match", "pressing", 0, 1, None),
    "xg_set_pm": ("xG sur CPA / match", "set_pieces", 1, 2, None),
    "xg_set_against_pm": ("xG concédés sur CPA / match", "set_pieces", -1, 2, None),
    "set_share_pct": ("Part des CPA dans les xG", "set_pieces", 0, 0, "%"),
    "corners_pm": ("Corners / match", "set_pieces", 1, 1, None),
    "corners_against_pm": ("Corners concédés / match", "set_pieces", -1, 1, None),
    "yellow_pm": ("Cartons jaunes / match", "discipline", -1, 2, None),
    "red_pm": ("Cartons rouges / match", "discipline", -1, 2, None),
    "red_total": ("Cartons rouges", "discipline", -1, 0, None),
}
MIN_COVERED_MATCHES = 5  # minimum covered matches for a club indicator percentile to be ranked
assert set(TEAM_INDICATORS) == set(club_indicators.INDICATORS) and set(CLUB_INDICATORS) <= set(club_indicators.INDICATORS), "club indicators drifted"

# Ranked player metrics (docs/calculs/05-joueurs): per 90, or a ratio in %.
# key: (label, category, direction, decimals, ratio?)
PLAYER_RANKED = {
    "goals": ("Buts", "finishing", 1, 2, False),
    "xg": ("xG", "finishing", 1, 2, False),
    "npxg": ("xG hors penalty", "finishing", 1, 2, False),
    "xgot": ("xG cadrés (xGOT)", "finishing", 1, 2, False),
    "total_shots": ("Tirs", "finishing", 1, 2, False),
    "shots_on_target": ("Tirs cadrés", "finishing", 1, 2, False),
    "touches_opp_box": ("Ballons dans la surface", "finishing", 1, 2, False),
    "assists": ("Passes décisives", "creation", 1, 2, False),
    "chances_created": ("Occasions créées", "creation", 1, 2, False),
    "big_chances_created": ("Grosses occasions créées", "creation", 1, 2, False),
    "passes_into_final_third": ("Passes dans le dernier tiers", "progression", 1, 2, False),
    "dribbles_succeeded": ("Dribbles réussis", "progression", 1, 2, False),
    "touches": ("Ballons touchés", "progression", 1, 1, False),
    "accurate_passes": ("Passes réussies", "passing", 1, 1, False),
    "accurate_passes_total": ("Passes tentées", "passing", 1, 1, False),
    "pass_completion": ("Précision des passes", "passing", 1, 1, True),
    "defensive_actions": ("Actions défensives", "defending", 1, 2, False),
    "tackles": ("Tacles", "defending", 1, 2, False),
    "interceptions": ("Interceptions", "defending", 1, 2, False),
    "recoveries": ("Récupérations", "defending", 1, 2, False),
    "duels_won": ("Duels gagnés", "defending", 1, 2, False),
    "duel_success": ("Duels gagnés %", "defending", 1, 1, True),
    "clearances": ("Dégagements", "defending", 1, 2, False),
    "shot_blocks": ("Tirs bloqués", "defending", 1, 2, False),
    "duels_lost": ("Duels perdus", "security", -1, 2, False),
    "saves": ("Arrêts", "goalkeeping", 1, 2, False),
    "goals_prevented": ("Buts évités", "goalkeeping", 1, 2, False),
}


# Runs -------------------------------------------------------------------


def _start_run(conn, kind, definition, *, version=FORMULA_VERSION):
    revision = conn.execute("SELECT coalesce(max(revision), 0) FROM core.matches").fetchone()[0]
    return conn.execute(
        """INSERT INTO agg.calc_runs(kind, model_version, formula_version, data_revision, cohort_definition, cutoff_at)
           VALUES (%s, %s, %s, %s, %s, now()) RETURNING id""",
        (kind, MODEL_VERSION, version, revision, definition),
    ).fetchone()[0]


def _publish(conn, run, kind, definition):
    conn.execute(
        "UPDATE agg.calc_runs SET status='superseded' WHERE kind=%s AND cohort_definition=%s AND status='published' AND id<>%s",
        (kind, definition, run),
    )
    # clock_timestamp(), not now(): inside a transaction now() is its start, the run's own
    # started_at, and every run read as lasting 0 ms.
    conn.execute("UPDATE agg.calc_runs SET status='published', finished_at=clock_timestamp() WHERE id=%s", (run,))


# Cohorts ----------------------------------------------------------------


def _is_league(kind, name, country):
    if kind is not None:
        return kind == "league"
    return not CUP_NAME.search(name or "") and country not in ("INT", "UEFA", "INT-2", None)


def _upsert_cohort(conn, key, *, entity, label, season, universe, scope, group, per_match, competitions):
    # Read first: every pass over an edition comes here, and a row that stands is neither written nor locked.
    held = conn.execute("SELECT id, label, universe::text, stat_scope::text, per_match FROM agg.cohorts WHERE key=%s", (key,)).fetchone()
    cohort = held[0] if held and held[1:] == (label, universe, scope, per_match) else conn.execute(
        """INSERT INTO agg.cohorts(key, entity_type, label, season_id, universe, stat_scope, position_group, min_minutes, per_match)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (key) DO UPDATE SET label=EXCLUDED.label, universe=EXCLUDED.universe, stat_scope=EXCLUDED.stat_scope,
             per_match=EXCLUDED.per_match, updated_at=now()
           RETURNING id""",
        (key, entity, label, season, universe, scope, group, MIN_MINUTES if entity == "player" else None, per_match),
    ).fetchone()[0]
    for competition in competitions:
        conn.execute(
            "INSERT INTO agg.cohort_competitions(cohort_id, competition_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
            (cohort, competition),
        )
    return cohort


def ensure_cohorts(conn, edition):
    """The cohorts of an edition: its clubs and its players of the 4 position groups."""
    found = conn.execute(
        """SELECT cs.season_id, c.id, c.name, c.kind::text, c.country_code
           FROM core.competition_seasons cs JOIN core.competitions c ON c.id = cs.competition_id
           WHERE cs.id=%s""",
        (edition,),
    ).fetchone()
    if not found:
        return []
    season, competition, name, kind, country = found
    universe = "league" if _is_league(kind, name, country) else "competition"
    cohorts = [
        _upsert_cohort(conn, f"team:{season}:cs:{edition}", entity="team", label=name, season=season,
                       universe=universe, scope="league", group=None, per_match=False, competitions=[competition])
    ]
    for group in POSITION_GROUPS:
        cohorts.append(
            _upsert_cohort(conn, f"player:{season}:cs:{edition}:{group}", entity="player",
                           label=f"{name} · {GROUP_LABEL[group]}", season=season, universe=universe, scope="league",
                           group=group, per_match=False, competitions=[competition])
        )
    return cohorts


def mark_cohort(conn, cohort):
    """Queue one cohort for recalculation. Marked again before it is recalculated, it keeps its
    first_queued_at (migration 133), so its wait has an end (process_cohorts)."""
    conn.execute(
        """INSERT INTO ops.dirty_scopes(scope_kind, cohort_id) VALUES ('cohort', %s)
           ON CONFLICT (scope_kind, player_id, team_id, competition_season_id, cohort_id)
           DO UPDATE SET revision = ops.dirty_scopes.revision + 1, queued_at = now()""",
        (cohort,),
    )


def mark_cohorts(conn, edition):
    """After an edition's aggregates change: its cohorts are queued for recalculation."""
    cohorts = ensure_cohorts(conn, edition)
    for cohort in cohorts:
        mark_cohort(conn, cohort)
    return cohorts


def _cohort(conn, cohort):
    row = conn.execute(
        "SELECT key, entity_type::text, season_id, position_group, min_minutes FROM agg.cohorts WHERE id=%s",
        (cohort,),
    ).fetchone()
    key, entity, season, group, min_minutes = row
    editions = [
        r[0]
        for r in conn.execute(
            """SELECT cs.id FROM agg.cohort_competitions cc
               JOIN core.competition_seasons cs ON cs.competition_id = cc.competition_id AND cs.season_id = %s
               WHERE cc.cohort_id = %s ORDER BY cs.id""",
            (season, cohort),
        )
    ]
    return {
        "key": key, "entity": entity, "season": season, "group": group,
        "min_minutes": min_minutes, "editions": editions,
    }


# Percentiles --------------------------------------------------------------


def _ranked_insert(table, entity_column, value_column, covered_column, directions, min_n, min_covered=0):
    """Shared percentile/rank statement over `u(entity, key, value, covered)`.

    percentile = round(100 × (#below + ½ #equal) / n), inverted for direction -1;
    rank = 1 + number strictly better; no percentile below `min_n` eligible values
    or when `covered < min_covered` (keeps value & covered inspectable without polluting ranks).
    Returns whether a row moved.
    """
    dirs = ", ".join(f"('{k}', {d})" for k, d in directions.items())
    elig = f"u.value IS NOT NULL AND coalesce(u.covered, 0) >= {int(min_covered)}" if min_covered > 0 else "u.value IS NOT NULL"
    return f"""
, d(key, dir) AS (VALUES {dirs})
, r AS (
  SELECT u.*, d.dir, ({elig}) AS eligible_rank,
    count(u.value) FILTER (WHERE {elig}) OVER (PARTITION BY u.key) AS n,
    rank() OVER (PARTITION BY u.key, ({elig}) ORDER BY u.value ASC NULLS LAST) AS lo,
    count(*) OVER (PARTITION BY u.key, ({elig}), u.value) AS ties,
    rank() OVER (PARTITION BY u.key, ({elig}) ORDER BY CASE WHEN d.dir = -1 THEN u.value END ASC NULLS LAST,
                                                        CASE WHEN d.dir <> -1 THEN u.value END DESC NULLS LAST) AS rnk
  FROM u JOIN d USING (key)
)
, fresh AS MATERIALIZED (
  SELECT entity, key, value::real AS value, covered,
    CASE WHEN eligible_rank AND n >= {min_n} THEN
      CASE WHEN dir = -1 THEN 100 - round(100.0 * ((lo - 1) + 0.5 * ties) / n)
           ELSE round(100.0 * ((lo - 1) + 0.5 * ties) / n) END END::smallint AS percentile,
    CASE WHEN eligible_rank THEN rnk END::integer AS rank
  FROM r WHERE value IS NOT NULL
)
-- Only what moved is written (W2): most of a recalculation is its rows' keys and indexes, and a cohort is queued after
-- any pass over one of its editions, changed or not.
, gone AS (
  DELETE FROM {table} t USING (
    SELECT {entity_column} AS entity, metric_key AS key FROM {table} WHERE cohort_id = %(cohort)s
    EXCEPT SELECT entity, key FROM fresh) x
  WHERE t.cohort_id = %(cohort)s AND t.{entity_column} = x.entity AND t.metric_key = x.key
  RETURNING 1
)
, written AS (
INSERT INTO {table} AS t (cohort_id, {entity_column}, metric_key, {value_column}, {covered_column}, percentile, rank)
SELECT %(cohort)s, x.* FROM (
  SELECT * FROM fresh
  EXCEPT SELECT {entity_column}, metric_key, {value_column}, {covered_column}, percentile, rank FROM {table} WHERE cohort_id = %(cohort)s) x
ON CONFLICT (cohort_id, {entity_column}, metric_key) DO UPDATE SET {value_column} = EXCLUDED.{value_column},
  {covered_column} = EXCLUDED.{covered_column}, percentile = EXCLUDED.percentile, rank = EXCLUDED.rank
WHERE (t.{value_column}, t.{covered_column}, t.percentile, t.rank)
  IS DISTINCT FROM (EXCLUDED.{value_column}, EXCLUDED.{covered_column}, EXCLUDED.percentile, EXCLUDED.rank)
RETURNING 1
)
SELECT EXISTS (SELECT FROM gone) OR EXISTS (SELECT FROM written)
"""


_TEAM_COLUMNS = None


def _team_columns(conn):
    global _TEAM_COLUMNS
    if _TEAM_COLUMNS is None:
        _TEAM_COLUMNS = [
            c
            for (c,) in conn.execute(
                """SELECT column_name FROM information_schema.columns
                   WHERE table_schema='agg' AND table_name='team_season_stats'
                     AND data_type IN ('smallint','integer','bigint','real','double precision','numeric')
                     AND column_name NOT IN ('team_id','competition_season_id','season_id')
                   ORDER BY ordinal_position"""
            )
        ]
    return _TEAM_COLUMNS


def _team_values_sql(conn):
    """Each club's indicators over the cohort's editions (club_indicators.INDICATORS, the
    expressions api.team_season publishes) and the matches each of them stands on (VI-23 B10:
    not every match of the club)."""
    sums = ", ".join(f"sum(s.{c})::double precision AS {c}" for c in _team_columns(conn))
    indicators = ", ".join(f"({value}) AS {key}, ({covered}) AS {key}__covered"
                           for key, (value, covered) in club_indicators.INDICATORS.items())
    unpivot = ", ".join(f"('{key}', v.{key}, v.{key}__covered)" for key in club_indicators.INDICATORS)
    return f"""
WITH t AS (
  SELECT s.team_id, {sums}
  FROM agg.team_season_stats s
  WHERE s.competition_season_id = ANY(%(editions)s)
  GROUP BY s.team_id
), v AS (SELECT t.team_id, {indicators} FROM t)
, u AS (
  SELECT v.team_id AS entity, x.key, x.value::double precision AS value, x.covered::integer AS covered
  FROM v CROSS JOIN LATERAL (VALUES {unpivot}) AS x(key, value, covered)
)"""


# Each player's group over a cohort's editions: the one he played the most minutes in. Both lists are read by match and
# hashed: joined row by row, the line-up of every player-match was searched on its own (380,000 blocks for Europe).
PLAYER_GROUPS = """
WITH picked AS MATERIALIZED (
  SELECT id FROM core.matches
  -- The group reads the matches the statistics read: finished ones (VI-23 stage 5, §14.2).
  WHERE competition_season_id = ANY(%(editions)s) AND season_id = %(season)s AND status = 'finished'
), s AS MATERIALIZED (
  SELECT match_id, player_id, position_id, minutes_played FROM core.player_match_stats
  WHERE season_id = %(season)s AND match_id = ANY(ARRAY(SELECT id FROM picked))
), lp AS MATERIALIZED (
  -- The line-up carries the position: the statistics rows of PitchAPI have none.
  SELECT match_id, player_id, position_id FROM core.lineup_players
  WHERE season_id = %(season)s AND match_id = ANY(ARRAY(SELECT id FROM picked))
)
SELECT DISTINCT ON (player_id) player_id, g FROM (
  SELECT s.player_id, core.position_group(coalesce(s.position_id, lp.position_id)) AS g, sum(s.minutes_played) AS minutes
  FROM s LEFT JOIN lp ON lp.match_id = s.match_id AND lp.player_id = s.player_id
  WHERE core.position_group(coalesce(s.position_id, lp.position_id)) IS NOT NULL
  GROUP BY 1, 2) x
ORDER BY player_id, minutes DESC NULLS LAST, g"""

# The groups already read in the current pass: {(season, editions): (version, {group: players})}. An edition's four cohorts are
# due together and read the same matches. Each write to a match moves its edition's version, so a group read at another version
# is read again: a cohort never gets the groups of an older match than its statistics.
_PASS_GROUPS = ContextVar("pass_groups", default=None)


@contextmanager
def _shared_groups():
    token = _PASS_GROUPS.set({})
    try:
        yield
    finally:
        _PASS_GROUPS.reset(token)


def _player_group(conn, c):
    known = _PASS_GROUPS.get()
    key = (c["season"], tuple(c["editions"]))
    version = None
    if known is not None:
        # Asked before the groups: a match written in between leaves a version that the next cohort finds changed.
        version = conn.execute(
            "SELECT array_agg(version ORDER BY resource_id) FROM ops.resource_versions WHERE resource_kind = 'competition_season' AND resource_id = ANY(%s)",
            (c["editions"],),
        ).fetchone()[0]
        if key in known and known[key][0] == version:
            return known[key][1].get(c["group"], [])
    groups = {}
    for player, group in conn.execute(PLAYER_GROUPS, {"season": c["season"], "editions": c["editions"]}):
        groups.setdefault(group, []).append(player)
    if known is not None:
        known[key] = (version, groups)
    return groups.get(c["group"], [])


def _player_values_sql():
    items = []
    for key, (_, _, _, _, ratio) in PLAYER_RANKED.items():
        if ratio:
            # A rate over the matches where both of its terms exist, all of them played.
            items.append(
                f"('{key}', CASE WHEN m.{key}_n >= m.appearances THEN core.pct(m.{key}_num, m.{key}_den) END, m.minutes)"
            )
        else:
            # Per 90 only if the metric covers every minute played (docs: count = matches
            # and minutes = minutes totales), so 3 matches never rank against 30.
            items.append(
                f"('{key}', CASE WHEN m.{key}_min = m.minutes THEN core.per90(m.{key}_sum, m.minutes) END, m.{key}_min)"
            )
    sums = ["sum(s.appearances)::integer AS appearances", "sum(s.minutes)::integer AS minutes"]
    for key, (_, _, _, _, ratio) in PLAYER_RANKED.items():
        parts = ("num", "den", "n") if ratio else ("sum", "n", "min")
        sums += [f"sum(s.{key}_{p})::double precision AS {key}_{p}" for p in parts]
    return f"""
WITH m AS (
  SELECT s.player_id, {", ".join(sums)}
  FROM agg.player_season_stats s
  WHERE s.competition_season_id = ANY(%(editions)s)
    AND s.player_id = ANY(%(players)s)
  GROUP BY s.player_id
  HAVING sum(s.minutes) >= %(min_minutes)s
), u AS (
  SELECT m.player_id AS entity, x.key, x.value::double precision AS value, x.covered::integer AS covered
  FROM m CROSS JOIN LATERAL (VALUES {", ".join(items)}) AS x(key, value, covered)
)"""


def refresh_cohort(conn, cohort):
    """A cohort's percentiles and, when a row of them moved, its size and the run that moved it."""
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(92010, %s)", (cohort,))
        c = _cohort(conn, cohort)
        # A club cohort's run names the indicators' definition it read (club_indicators.VERSION).
        run = _start_run(conn, "percentiles", c["key"], version=club_indicators.VERSION if c["entity"] == "team" else FORMULA_VERSION)
        params = {"cohort": cohort, "editions": c["editions"], "season": c["season"],
                  "group": c["group"], "min_minutes": c["min_minutes"] or 0}
        if c["entity"] == "team":
            directions = {k: v[2] for k, v in TEAM_INDICATORS.items()}
            moved = conn.execute(
                _team_values_sql(conn) + _ranked_insert("agg.team_percentiles", "team_id", "value", "covered_matches", directions, MIN_TEAMS, min_covered=MIN_COVERED_MATCHES),
                params,
            ).fetchone()[0]
            size = conn.execute("SELECT count(DISTINCT team_id) FROM agg.team_percentiles WHERE cohort_id=%s", (cohort,)).fetchone()[0]
        else:
            directions = {k: v[2] for k, v in PLAYER_RANKED.items()}
            moved = conn.execute(
                _player_values_sql() + _ranked_insert("agg.player_percentiles", "player_id", "value_p90", "covered_minutes", directions, MIN_PLAYERS),
                {**params, "players": _player_group(conn, c)},
            ).fetchone()[0]
            size = conn.execute("SELECT count(DISTINCT player_id) FROM agg.player_percentiles WHERE cohort_id=%s", (cohort,)).fetchone()[0]
        # The size is compared too: a merge of clubs or players takes their percentiles away by itself.
        conn.execute(
            "UPDATE agg.cohorts SET size=%s, calc_run_id=%s, updated_at=now() WHERE id=%s AND (%s OR size IS DISTINCT FROM %s)",
            (size, run, cohort, moved, size),
        )
        _publish(conn, run, "percentiles", c["key"])


# Orchestration -------------------------------------------------------------


def record_daily_pass(conn, season):
    """The season's published run of kind 'levels': worker.due_seasons reads its date as that of the last daily pass."""
    with conn.transaction():
        run = _start_run(conn, "levels", f"season:{season}", version=LEVELS_VERSION)
        _publish(conn, run, "levels", f"season:{season}")


# The longest a queued cohort waits, counted from its first change not yet recalculated
# (FAILURE_MODES §18): a cohort that keeps changing, such as a league during a match window or
# one whose seasons a backfill rewrites every few minutes, is still recalculated about hourly.
COHORT_MAX_WAIT_SECONDS = 3600


def process_cohorts(conn, *, limit=50, min_age_seconds=600, max_wait_seconds=COHORT_MAX_WAIT_SECONDS):
    """Recalculate queued cohorts, the earliest due first. A cohort is due `min_age_seconds` after
    its last change, so a match day recalculates a league a few times, not once per match, and at
    the latest `max_wait_seconds` after its first change not yet recalculated."""
    due = "least(queued_at + make_interval(secs => %(delay)s), first_queued_at + make_interval(secs => %(wait)s))"
    claimed = conn.execute(
        f"""SELECT id, cohort_id, revision, now() FROM ops.dirty_scopes
            WHERE scope_kind='cohort' AND {due} <= now()
            ORDER BY {due}, id LIMIT %(limit)s""",
        {"delay": min_age_seconds, "wait": max_wait_seconds, "limit": limit},
    ).fetchall()
    with _shared_groups():
        for ident, cohort, revision, claimed_at in claimed:
            refresh_cohort(conn, cohort)
            if not conn.execute("DELETE FROM ops.dirty_scopes WHERE id=%s AND revision=%s", (ident, revision)).rowcount:
                # Marked again while it was recalculated: the recalculation read every change made
                # before the claim, so the wait starts again from there.
                conn.execute("UPDATE ops.dirty_scopes SET first_queued_at=%s WHERE id=%s", (claimed_at, ident))
            conn.execute(
                """INSERT INTO ops.resource_versions(resource_kind, resource_id, published_at) VALUES ('cohort', %s, now())
                   ON CONFLICT (resource_kind, resource_id) DO UPDATE SET version = ops.resource_versions.version + 1,
                     published_at = now(), updated_at = now()""",
                (cohort,),
            )
    return len(claimed)


def refresh_daily(conn, season, *, elo=True, global_models=True):
    """Once a day per active season: the club and player power rankings (power.py), then the models
    that read them. The clubs' Elo runs over every match at once: a pass over several seasons
    computes it once first (elo=False here).
    Global models (inplay, returns) run once per pass in worker.daily() via global_models=False (#165).

    A rejected xG fit (xg.FitFailed: nothing was written) does not stop the season's other
    models, which do not read the xG: it is logged at once, the pass goes on to its end,
    recounts included, and the rejection is raised then, so that the worker logs the season's
    step as failed and waits before trying again (VI-23 stage 4, FAILURE_MODES §10.3). Any other
    error stops the pass where it happens, as before, a later one included."""
    from . import calculator, power

    # First: a step below that fails, night after night, leaves the date it reads (record_daily_pass) and its request.
    calculator.queue_played_editions(conn, season)
    if elo:
        power.refresh_elo(conn)
    # Compute S-1 BEFORE S when calendar-year matches of the previous award year changed (#160),
    # so S reads S-1's fresh level cells and prior once instead of being immediately invalidated.
    if power.previous_year_changed(conn, season):
        power.refresh_players(conn, season - 1)
    power.refresh_players(conn, season)
    record_daily_pass(conn, season)
    # The calculator keeps each edition's performance histogram (055) with its aggregates;
    # this pass recounts them all, so one missed refresh never outlives the day.
    editions = conn.execute(
        "SELECT DISTINCT competition_season_id FROM agg.player_season_stats WHERE season_id=%s ORDER BY 1", (season,)
    ).fetchall()
    for (edition,) in editions:
        with conn.transaction():
            conn.execute("SELECT agg.refresh_performance_distribution(%s)", (edition,))
    # The same for the player list's rows (060): every edition of the season that has a
    # statistics row or a line-up row, and those that still hold rows, so an edition whose
    # appearances are gone is emptied.
    editions = conn.execute(
        """SELECT DISTINCT m.competition_season_id FROM core.matches m
           WHERE m.season_id = %(season)s
             AND (EXISTS (SELECT 1 FROM core.player_match_stats s WHERE s.season_id = m.season_id AND s.match_id = m.id)
               OR EXISTS (SELECT 1 FROM core.lineup_players l WHERE l.season_id = m.season_id AND l.match_id = m.id))
           UNION SELECT competition_season_id FROM agg.player_list_editions WHERE season_id = %(season)s
           ORDER BY 1""",
        {"season": season},
    ).fetchall()
    # The forecasts of the matches still to play and the leagues' projections (forecast.py),
    # from the strengths the Elo has just settled.
    from . import embedding, forecast, inplay, xg

    forecast.refresh(conn, season)
    # The same forecast carried through a match's minutes (inplay.py); hoisted per pass when global_models=False.
    if global_models:
        inplay.refresh(conn)
    # Agonetic's own expected goals of the season's shots (xg.py). A rejected fit has written
    # nothing: the models below still run, and the rejection is raised once they have.
    rejected = None
    try:
        xg.refresh(conn, season)
    except xg.FitFailed as error:
        rejected = error
        print(f"daily models season={season} xg=rejected error={type(error).__name__}", flush=True)
    # Post-shot trajectory tags & Agonetic xGOT from Opta F24 qualifiers (postshot_xgot.py).
    from . import postshot_xgot

    postshot_xgot.refresh(conn, season)
    # The players' whole profile as a short vector, for "players like him" (embedding.py).
    embedding.refresh(conn, season)
    # What each player brings to his team, for « Remplaçant » (team_fit.py, VI-40).
    from . import team_fit

    team_fit.refresh(conn, season)
    # The players below the ranking's minutes who already play like its regulars (breakout.py).
    from . import breakout

    breakout.refresh(conn, season)
    # The source's action values of each player's league, set among his role (actions.py).
    from . import actions

    actions.refresh(conn, season)
    if global_models:
        # How playing time comes back after an absence, and who is coming back now (returns.py).
        from datetime import datetime, timezone

        from . import returns

        returns.refresh(conn, datetime.now(timezone.utc).date())
    for (edition,) in editions:
        with conn.transaction():
            # The blanks that are zeros (068) first: the list's rows read them.
            conn.execute("SELECT agg.refresh_match_zeros(%s)", (edition,))
            conn.execute("SELECT agg.refresh_player_list(%s)", (edition,))
    if rejected is not None:
        raise rejected


def refresh_season(conn, season):
    """Everything for one season, from its aggregates (backfill, tests)."""
    with conn.transaction():
        editions = [r[0] for r in conn.execute(
            "SELECT DISTINCT competition_season_id FROM agg.team_season_stats WHERE season_id=%s ORDER BY 1", (season,)
        )]
        cohorts = sorted({c for e in editions for c in ensure_cohorts(conn, e)})
    with _shared_groups():
        for cohort in cohorts:
            refresh_cohort(conn, cohort)
    refresh_daily(conn, season)
    return cohorts
