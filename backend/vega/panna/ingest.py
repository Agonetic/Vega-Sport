"""Streaming Parquet -> PostgreSQL COPY loaders for PannaData blocs A, B, C, and D."""

from array import array
from collections import Counter, defaultdict
from contextlib import contextmanager, ExitStack
from datetime import timedelta
from functools import wraps
import json
import os
from pathlib import Path
import random
import re
import sys
import tempfile
import time
import uuid

from psycopg import errors, sql
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from .. import joined_details, scope, stat_observations
from ..sources import normalize
from .catalog import (
    OPTA_GK_ZERO_COLS,
    OPTA_OUTFIELD_ZERO_COLS,
    OPTA_PLAYER_STATS_HEADER,
    OPTA_TO_PLAYER_STATS,
    camel_to_snake,
    normalize_country_code,
    normalize_opta_own_goal_teams,
    normalize_opta_shot_coords,
    opta_position_id,
    parse_date,
    resolve_season_id,
    safe_bigint,
    safe_int,
    safe_real,
    safe_smallint,
    safe_str,
)
from . import reviewed_own_goals, reviewed_replays, reviewed_results, shot_boundaries, untimed_goals
from .extra_time import settle_extra_time
from .halves import ACTIONS, KeptHalves, RawHalves, Row, _by_season, _without_raw, credit_own_goals, facts_of, order_halves
from .shot_evidence import goal_action, prior_credits, same_credit, shot_outcome as _map_shot_outcome, taker_label
from .reconcile import (
    FixtureCoverage,
    _in_transaction,
    _is_recognized_unplayed_raw,
    _map_status,
    _name_keys,
    _names_compatible,
    _player_names_compatible,
    _retained_club,
    _run_tx_with_retry,
    _unambiguous_bios,
    ensure_season,
    record_review,
    reconcile_competitions,
    reconcile_matches,
    reconcile_players_for_appearances,
    reconcile_players_from_bios_chunked,
    reconcile_teams,
)

BATCH_SIZE = 50_000


def _table_columns(conn, schema: str, table: str) -> list[str]:
    return [
        r[0]
        for r in conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_schema=%s AND table_name=%s ORDER BY ordinal_position",
            (schema, table),
        )
    ]


def _match_column(batch):
    keys = batch.column("match_id")
    return keys.dictionary_decode() if pa.types.is_dictionary(keys.type) else keys


def _match_keys(batch) -> list:
    """The raw match keys of `batch`, each once: a file of actions has some 1,600 rows a match."""
    return pc.unique(_match_column(batch)).to_pylist()


def _only_matches(batch, wanted):
    """The rows of `batch` whose match `wanted(key)` accepts, in their order. The consolidated files hold every match since
    2021 (9.7 million rows, 293 columns at most): a row must be known to be of use before it becomes Python objects."""
    keys = _match_column(batch)
    kept = [key for key in pc.unique(keys).to_pylist() if wanted(safe_str(key))]
    if not kept:
        return batch.slice(0, 0)
    return batch.filter(pc.is_in(keys, value_set=pa.array(kept, type=keys.type)))


def _copy_upsert(
    conn,
    target_table: str,
    cols: list[str],
    rows: list[tuple],
    conflict_cols: list[str],
    *,
    coalesce_update: bool = False,
    preserve_cols: set[str] | frozenset[str] | None = None,
    return_rowcount: bool = False,
    returning_col: str | tuple[str, ...] | None = None,
    changed_out: set | None = None,
) -> int:
    """Fast bulk upsert using a transaction-local TEMP staging table and psycopg3 COPY.

    `changed_out` receives `returning_col` of the rows really inserted or changed (tuples when it names several columns).
    A changed row says when: the calculations read `updated_at` (arrival_grades, probable)."""
    if not rows:
        return 0
    stage = "_panna_stage"
    preserve = preserve_cols or frozenset()
    col_ids = sql.SQL(", ").join(map(sql.Identifier, cols))
    conn.execute(sql.SQL("DROP TABLE IF EXISTS pg_temp.{}").format(sql.Identifier(stage)))
    conn.execute(
        sql.SQL("CREATE TEMP TABLE {} (LIKE core.{} INCLUDING DEFAULTS, _stage_ord integer NOT NULL) ON COMMIT DROP").format(
            sql.Identifier(stage), sql.Identifier(target_table)
        )
    )
    copy_cols = sql.SQL(", ").join([*map(sql.Identifier, cols), sql.Identifier("_stage_ord")])
    with conn.cursor() as cur:
        with cur.copy(
            sql.SQL("COPY pg_temp.{} ({}) FROM STDIN").format(sql.Identifier(stage), copy_cols)
        ) as copy:
            for ord_i, r in enumerate(rows, start=1):
                copy.write_row((*r, ord_i))
    update_cols = [c for c in cols if c not in conflict_cols]
    if update_cols:
        exprs = []
        target_refs = []
        value_refs = []
        for c in update_cols:
            t_col = sql.SQL("core.{t}.{c}").format(t=sql.Identifier(target_table), c=sql.Identifier(c))
            if c in preserve:
                v_expr = sql.SQL("coalesce(core.{t}.{c}, EXCLUDED.{c})").format(
                    c=sql.Identifier(c), t=sql.Identifier(target_table)
                )
            elif coalesce_update:
                v_expr = sql.SQL("coalesce(EXCLUDED.{c}, core.{t}.{c})").format(
                    c=sql.Identifier(c), t=sql.Identifier(target_table)
                )
            else:
                v_expr = sql.SQL("EXCLUDED.{c}").format(c=sql.Identifier(c))
            exprs.append(sql.SQL("{c} = {v}").format(c=sql.Identifier(c), v=v_expr))
            target_refs.append(t_col)
            value_refs.append(v_expr)
        if "updated_at" not in cols and "updated_at" in _table_columns(conn, "core", target_table):
            exprs.append(sql.SQL("updated_at = now()"))
        action = sql.SQL("DO UPDATE SET {sets} WHERE ({lhs}) IS DISTINCT FROM ({rhs})").format(
            sets=sql.SQL(", ").join(exprs),
            lhs=sql.SQL(", ").join(target_refs),
            rhs=sql.SQL(", ").join(value_refs),
        )
    else:
        action = sql.SQL("DO NOTHING")
    # PN-83 / F17: Deterministic DISTINCT ON keeping LAST input row via _stage_ord DESC!
    conflict_ids = sql.SQL(", ").join(map(sql.Identifier, conflict_cols))
    ret_sql = (
        sql.SQL(" RETURNING {rc}").format(rc=sql.SQL(", ").join(map(sql.Identifier, [returning_col] if isinstance(returning_col, str) else returning_col)))
        if returning_col
        else sql.SQL("")
    )
    res = conn.execute(
        sql.SQL(
            """INSERT INTO core.{t} ({cols})
               SELECT DISTINCT ON ({ck}) {cols} FROM pg_temp.{s} ORDER BY {ck}, _stage_ord DESC
               ON CONFLICT ({ck}) {action}{ret}"""
        ).format(
            t=sql.Identifier(target_table),
            cols=col_ids,
            ck=conflict_ids,
            s=sql.Identifier(stage),
            action=action,
            ret=ret_sql,
        )
    )
    if returning_col:
        ret_vals = [r[0] if isinstance(returning_col, str) else tuple(r) for r in res.fetchall() if r[0] is not None]
        if changed_out is not None:
            changed_out.update(ret_vals)
        return len(ret_vals) if return_rowcount else len(rows)
    return int(res.rowcount or 0) if return_rowcount else len(rows)


def _copy_missing_names(conn, sid, mids, names):
    """Only for files without the whole name column. A blank cell is an explicit new value."""
    conn.execute(sql.SQL("""
        WITH prior AS MATERIALIZED (
          SELECT t.*, count(*) OVER (PARTITION BY match_id,provider_shot_key) AS uses
          FROM {t} t WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s) AND provider_shot_key IS NOT NULL
        )
        UPDATE {s} s SET reported_player_name = t.reported_player_name, reviewed_scorer = NULL
        FROM prior t WHERE s.season_id = %(sid)s AND t.uses = 1
          AND t.match_id = s.match_id AND t.provider_shot_key = s.provider_shot_key AND s.player_id IS NULL
          AND t.reported_player_name IS NOT NULL AND t.reviewed_scorer IS NULL
          AND t.reported_player_key IS NOT DISTINCT FROM s.reported_player_key
          AND (s.match_id,s.provider_shot_key) IN (
            SELECT match_id, provider_shot_key FROM {s} WHERE season_id = %(sid)s AND provider_shot_key IS NOT NULL
            GROUP BY match_id, provider_shot_key HAVING count(*) = 1)
          AND ({old_attempt}) IS NOT DISTINCT FROM ({new_attempt})
    """).format(**names), {"sid": sid, "mids": mids})


def _replace_shot_labels(conn, sid, mids, names, period_changes):
    """A spelling change cannot replace the shots, purge xG or invalidate any player's figures."""
    changes = conn.execute(sql.SQL("""
        SELECT s.match_id, bool_and(({old_facts}) IS NOT DISTINCT FROM ({new_facts})),
               (bool_and(s.provider_shot_key IS NOT NULL AND (
                 -- A corrected clock can reorder kicks even when only one
                 -- attempt changes period. Neither kick is eligible for xG.
                 (s.period IS NOT DISTINCT FROM 'penalties' AND t.period IS NOT DISTINCT FROM 'penalties'
                  AND t.provider_shot_key IS NOT NULL)
                 OR
                 (t.provider_shot_key,t.team_id,t.minute,t.x,t.y,t.body_part,t.situation,t.outcome,t.is_own_goal)
                 IS NOT DISTINCT FROM
                 (s.provider_shot_key,s.team_id,s.minute,s.x,s.y,s.body_part,s.situation,s.outcome,s.is_own_goal)))
                -- A change in clock precision can swap the ordinals of a
                -- played shot and a kick. Probabilities are keyed by ordinal.
                OR (bool_or(s.period='penalties' AND t.period IS DISTINCT FROM 'penalties')
                    AND bool_or(t.period='penalties' AND s.period IS DISTINCT FROM 'penalties')))
               AND bool_or((s.period IS NOT DISTINCT FROM 'penalties') <> (t.period IS NOT DISTINCT FROM 'penalties')
                           OR (s.period = 'penalties' AND t.period = 'penalties'
                               AND s.provider_shot_key <> t.provider_shot_key))
        FROM {s} s
        LEFT JOIN {t} t ON t.season_id = %(sid)s AND t.match_id = s.match_id AND t.shot_no = s.shot_no
        WHERE s.season_id = %(sid)s AND s.match_id = ANY(%(mids)s)
        GROUP BY s.match_id
        HAVING count(*) = (SELECT count(*) FROM {t} t WHERE t.season_id = %(sid)s AND t.match_id = s.match_id)
        ORDER BY s.match_id
    """).format(**names), {"sid": sid, "mids": mids}).fetchall()
    only = [mid for mid, same, _ in changes if same]
    if period_changes is not None:
        period_changes.update((sid, mid) for mid, _, rescore in changes if rescore)
    if not only:
        return set(), 0
    count = conn.execute(sql.SQL("""
        UPDATE {t} t SET reported_player_name = s.reported_player_name, reviewed_scorer = s.reviewed_scorer,
                         reported_player_key = s.reported_player_key, updated_at = now()
        FROM {s} s WHERE s.season_id = %(sid)s AND t.season_id = %(sid)s AND t.match_id = s.match_id
          AND t.shot_no = s.shot_no AND t.match_id = ANY(%(mids)s)
          AND (t.reported_player_name,t.reviewed_scorer,t.reported_player_key)
              IS DISTINCT FROM (s.reported_player_name,s.reviewed_scorer,s.reported_player_key)
    """).format(**names), {"sid": sid, "mids": only}).rowcount
    return set(only), count


def _replace_matches(conn, target_table: str, cols: list[str], rows: list[tuple], *,
                     rejects_joined_shot=None, labels_only=None, period_changes=None, preserve_missing_names=False,
                     event_players: set[int] | None = None) -> tuple[int, set[tuple[int, int]]]:
    """Give each (season, match) of `rows` exactly these rows, and leave alone a match that has them already.

    `cols` begins with season_id, match_id and the number of the row in the match. Returns the rows written and the
    matches changed. Compare even omitted (NULL) facts, excluding database-maintained metadata."""
    cols, rows = joined_details.supplement(conn, target_table, cols, rows, rejects_joined_shot=rejects_joined_shot)
    if target_table == "shots" and "is_blocked" in cols:
        # A missing flag can be filled from the joined feed before applying
        # the file loader's default for an otherwise unknown block.
        flag = cols.index("is_blocked")
        for i, row in enumerate(rows):
            if row[flag] is None:
                rows[i] = (*row[:flag], False, *row[flag + 1:])
    table, stage = sql.Identifier("core", target_table), sql.Identifier("pg_temp", "_panna_matches")
    # The temporary copy has no trigger to stamp shots. Comparing its empty
    # version would rewrite unchanged attempts and prevent label-only updates.
    metadata = ("updated_at", "shot_version") if target_table == "shots" else ("updated_at",)
    compared = [c for c in _table_columns(conn, "core", target_table) if c not in metadata]
    names = dict(t=table, s=stage, cols=sql.SQL(", ").join(map(sql.Identifier, cols)), no=sql.Identifier(cols[2]),
                 stored=sql.SQL(", ").join(sql.Identifier("t", c) for c in compared),
                 given=sql.SQL(", ").join(sql.Identifier("s", c) for c in compared))
    if labels_only is not None:
        assert target_table == "shots"
        facts = [c for c in compared if c not in ("reported_player_name", "reviewed_scorer", "reported_player_key")]
        names.update(old_facts=sql.SQL(", ").join(sql.Identifier("t", c) for c in facts),
                     new_facts=sql.SQL(", ").join(sql.Identifier("s", c) for c in facts))
        if preserve_missing_names:
            names.update(old_attempt=sql.SQL(", ").join(sql.Identifier("t", c) for c in facts if c != "shot_no"),
                         new_attempt=sql.SQL(", ").join(sql.Identifier("s", c) for c in facts if c != "shot_no"))
    conn.execute(sql.SQL("DROP TABLE IF EXISTS {s}").format(**names))
    conn.execute(sql.SQL("CREATE TEMP TABLE _panna_matches (LIKE {t} INCLUDING DEFAULTS) ON COMMIT DROP").format(**names))
    with conn.cursor() as cur, cur.copy(sql.SQL("COPY {s} ({cols}) FROM STDIN").format(**names)) as copy:
        for r in rows:
            copy.write_row(r)
    changed: set[tuple[int, int]] = set()
    written = 0
    for sid in sorted({r[0] for r in rows}):
        if preserve_missing_names:
            _copy_missing_names(conn, sid, sorted({r[1] for r in rows if r[0] == sid}), names)
        mids = [mid for mid, in conn.execute(sql.SQL(
            """SELECT n.match_id FROM (
                 SELECT s.match_id, count(*) AS given, count(*) FILTER (WHERE ({stored}) IS NOT DISTINCT FROM ({given})) AS same
                 FROM {s} s LEFT JOIN {t} t ON t.season_id = %(sid)s AND t.match_id = s.match_id AND t.{no} = s.{no}
                 WHERE s.season_id = %(sid)s GROUP BY s.match_id) n
               WHERE n.same <> n.given
                  OR n.given <> (SELECT count(*) FROM {t} t WHERE t.season_id = %(sid)s AND t.match_id = n.match_id)
               ORDER BY n.match_id""").format(**names), {"sid": sid}).fetchall()]
        if mids and labels_only is not None:
            labels, count = _replace_shot_labels(conn, sid, mids, names, period_changes)
            labels_only.update((sid, mid) for mid in labels)
            written += count
            mids = [mid for mid in mids if mid not in labels]
        if mids:
            # A scorer or substitute can be absent from both lineups and
            # player stats. Publish the names leaving as well as arriving,
            # and only for matches whose event rows actually changed.
            returning = sql.SQL("")
            if event_players is not None:
                assert target_table == "match_events"
                returning = sql.SQL(" RETURNING player_id, related_player_id")
                removed = conn.execute(
                    sql.SQL("DELETE FROM core.match_events WHERE season_id=%s AND match_id=ANY(%s)") + returning,
                    (sid, mids),
                )
                event_players.update(pid for pair in removed for pid in pair if pid is not None)
            else:
                _bulk_delete_by_season_match(conn, target_table, [(sid, mid) for mid in mids])
            inserted = conn.execute(sql.SQL(
                "INSERT INTO {t} ({cols}) SELECT {cols} FROM {s} WHERE season_id = %s AND match_id = ANY(%s) ORDER BY match_id, {no}"
            ).format(**names) + returning, (sid, mids))
            written += inserted.rowcount
            if event_players is not None:
                event_players.update(pid for pair in inserted for pid in pair if pid is not None)
            changed.update((sid, mid) for mid in mids)
    return written, changed


def _opta_match_map_with_status(conn) -> tuple[dict[str, tuple[int, int]], set[str]]:
    out: dict[str, tuple[int, int]] = {}
    retired: set[str] = set()
    for pkey, mid, sid, is_cur in conn.execute(
        """SELECT p.provider_key, m.id, m.season_id, p.is_current
           FROM core.provider_ids p
           JOIN core.matches m ON m.id = p.entity_id
           WHERE p.entity_type='match' AND p.provider='opta'
           ORDER BY p.is_current DESC, p.updated_at DESC"""
    ):
        out[pkey] = (mid, sid)
        if not is_cur:
            retired.add(pkey)
    return out, retired


def _opta_effective_match_map(conn) -> dict[str, tuple[int, int]]:
    """Return ONLY active (is_current=true) Opta match keys for daily write-capable loaders (PN-52).

    Prevents retired/superseded Opta match keys (from Opta-vs-Opta, PitchAPI+Opta merges, or detached keys)
    from re-inserting duplicate lineups, stats, xmetrics, or shot aggregates.
    """
    match_map, retired = _opta_match_map_with_status(conn)
    return {k: v for k, v in match_map.items() if k not in retired}


def _lock_and_verify_current_opta_matches(conn, pairs: set[tuple[str, int]], *, sides=None,
                                          aliases=None) -> set[tuple[str, int]]:
    """Lock target `core.matches` rows in sorted ID order (`FOR NO KEY UPDATE`) and return ONLY the exact
    `(opta_match_key, vega_match_id)` pairs that remain `is_current=true` under the lock (R2-P1).
    """
    if not pairs:
        return set()
    ordered = sorted(pairs)
    mids = sorted({vmid for _omid, vmid in ordered})
    locked = conn.execute("""SELECT id, home_team_id, away_team_id FROM core.matches
                             WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE""", (mids,))
    if sides is not None:
        for mid, home, away in locked:
            h, a = _retained_club(home, aliases), _retained_club(away, aliases)
            if h is not None and a is not None and h != a:
                # Match on the retained identity but keep the fixture's original foreign keys.
                sides[mid, h] = ("home", home)
                sides[mid, a] = ("away", away)
    return {
        (r[0], int(r[1]))
        for r in conn.execute(
            """SELECT u.omid, u.vmid
               FROM unnest(%s::text[], %s::integer[]) AS u(omid, vmid)
               WHERE EXISTS (
                 SELECT 1 FROM core.provider_ids pi
                 WHERE pi.entity_type = 'match' AND pi.provider = 'opta'
                   AND pi.provider_key = u.omid AND pi.entity_id = u.vmid AND pi.is_current
               )""",
            ([omid for omid, _vmid in ordered], [vmid for _omid, vmid in ordered]),
        ).fetchall()
    }


def _opta_team_map(conn, *, aliases=None) -> dict[str, int]:
    from .reep import load_quarantined_reep_keys

    from .native_identity import native_holds, undisputed_keys

    native = native_holds(conn, "team")
    undisputed = undisputed_keys(conn, "team") if native else set()  # a club another key names keeps its line-ups too (PN-201)
    quarantined = load_quarantined_reep_keys(conn, "team", "opta")
    merged = dict(conn.execute("SELECT id, merged_into FROM core.teams WHERE merged_into IS NOT NULL").fetchall())
    if aliases is not None:
        aliases.update(merged)
    out: dict[str, int] = {}
    for pkey, tid in conn.execute(
        """SELECT provider_key, entity_id
           FROM core.provider_ids
           WHERE entity_type='team' AND provider='opta'
           ORDER BY is_current DESC, updated_at DESC"""
    ):
        if pkey in quarantined:
            continue
        if pkey not in out:
            tid = _retained_club(tid, merged)
            if tid is None:
                continue
            if not native or not native.blocked(pkey, tid) or pkey in undisputed:
                out[pkey] = tid
    return out


def _opta_player_map(conn, *, held=None) -> dict[str, int]:
    from .reep import load_quarantined_reep_keys

    from .native_identity import _identity_holds, native_holds

    native = _identity_holds(conn, "player") if held is not None else native_holds(conn, "player")
    quarantined = load_quarantined_reep_keys(conn, "player", "opta")
    merged = dict(conn.execute("SELECT id, merged_into FROM core.players WHERE merged_into IS NOT NULL").fetchall())
    out: dict[str, int] = {}
    for pkey, pid in conn.execute(
        """SELECT provider_key, entity_id
           FROM core.provider_ids
           WHERE entity_type='player' AND provider='opta'
           ORDER BY is_current DESC, updated_at DESC"""
    ):
        if pkey in quarantined:
            continue
        if pkey not in out and (held is None or pkey not in held):
            seen = set()
            while pid in merged and pid not in seen:
                seen.add(pid)
                pid = merged[pid]
            if not native or not native.blocked(pkey, pid):
                out[pkey] = pid
            elif held is not None:
                held[pkey] = pid
    return out


def _games_by_season(match_season_pairs):
    """Group (match, season) pairs in season encounter order, with sorted unique match IDs."""
    seasons = defaultdict(set)
    for mid, sid in match_season_pairs:
        seasons[sid].add(mid)
    return {sid: sorted(ids) for sid, ids in seasons.items()}


def _mark_family_opta(conn, match_season_pairs: set[tuple[int, int]], families: tuple[str, ...], *, observations=None) -> set[tuple[int, int]]:
    """The families of these (match, season) come from Opta. Returns the (season, match) this was news for: their coverage
    or their provider moved, which the site shows and counts (agg.editions) even where every row was already the same."""
    changed: set[tuple[int, int]] = set()
    if not match_season_pairs:
        return changed
    season_of = dict(match_season_pairs)
    mids = sorted({m for m, _ in match_season_pairs})
    by_sid = _games_by_season(sorted(match_season_pairs))
    for fam in families:
        for sid, season_mids in by_sid.items():
            changed.update(conn.execute(
                sql.SQL("""UPDATE core.match_coverage SET {f} = 'ok', updated_at = now()
                           WHERE season_id = %s AND match_id = ANY(%s) AND {f} <> 'ok' RETURNING season_id, match_id""").format(
                    f=sql.Identifier(fam)
                ),
                (sid, season_mids),
            ).fetchall())
        changed.update((season_of[mid], mid) for mid, in conn.execute(
            """INSERT INTO ops.family_provenance(match_id, family, provider, updated_at)
               SELECT m, %s::ops.fetch_family, 'opta'::core.provider, now() FROM unnest(%s::integer[]) AS m
               ON CONFLICT (match_id, family) DO UPDATE SET provider='opta', updated_at=now()
               WHERE ops.family_provenance.provider IS DISTINCT FROM 'opta'
               RETURNING match_id""",
            (fam, mids),
        ).fetchall())
        changed |= stat_observations.supplement(conn, season_of, fam, observations)
        # A late file can fill the gap after the very last scheduled retry.
        # The planner sees only rows with a due date, so close these here.
        conn.execute("DELETE FROM ops.missing_match_data WHERE match_id=ANY(%s) AND family=%s", (mids, fam))
        # PN-83 / P1-11: Clear PitchAPI's stale ops.family_state.fingerprint on Opta takeover so a future
        # PitchAPI rollback/re-ingest always detects the change and rewrites rows cleanly.
        conn.execute(
            """UPDATE ops.family_state
               SET fingerprint = NULL, updated_at = now()
               WHERE match_id = ANY(%s) AND family = %s::ops.fetch_family AND fingerprint IS NOT NULL""",
            (mids, fam),
        )
    return changed


def _again_after_deadlock(load):
    """`load` again from its first row when another writer and one of its transactions blocked each other: the matches
    already written are found equal and left alone. For the loaders whose transactions are not played again one by one."""

    @wraps(load)
    def loader(conn, *args, **how):
        for wait in (0.1, 0.5, 2.0):
            try:
                return load(conn, *args, **how)
            except (errors.DeadlockDetected, errors.SerializationFailure) as error:
                if conn.closed:
                    raise
                print(json.dumps({"event": "panna_loader_again", "loader": load.__name__, "error": type(error).__name__}), file=sys.stderr, flush=True)
                time.sleep(wait * random.uniform(0.5, 1.5))
        return load(conn, *args, **how)

    return loader


def _bulk_delete_by_season_match(conn, table: str, pairs: list[tuple[int, int]]):
    by_sid: dict[int, list[int]] = defaultdict(list)
    for sid, vmid in pairs:
        by_sid[sid].append(vmid)
    for sid, mids in by_sid.items():
        conn.execute(
            sql.SQL("DELETE FROM core.{} WHERE season_id=%s AND match_id = ANY(%s)").format(sql.Identifier(table)),
            (sid, mids),
        )


_PARTITIONED_MATCH_TABLES = frozenset({"match_actions", "opta_shot_aggregates", "opta_player_xmetrics"})


# A match that the fixtures file changed in this run is read again whole, whatever changed: a venue, a referee or an
# attendance alone moves its version and not its date (reconcile.reconcile_matches).
_UNTOLD_SINCE = """NOT EXISTS (SELECT 1 FROM ops.resource_versions v
                               WHERE v.resource_kind = 'match' AND v.resource_id = m.id AND v.updated_at >= %s)"""
_SETTLED_CUTOFF = f"""WHERE m.status = 'finished'
             AND m.match_date IS NOT NULL
             AND m.match_date < current_date - (%s::integer)
             AND m.updated_at < %s
             AND {_UNTOLD_SINCE}"""


def _settled_historical_matches(
    conn, recent_days: int | None, *, sync_started_at=None, family: str | None = None
) -> set[int]:
    """Old finished matches untouched during this sync. A supplied family requires Opta provenance.
    Loaders without a family check their own tables for coverage."""
    if not recent_days or int(recent_days) <= 0:
        return set()
    cutoff = (int(recent_days), sync_started_at, sync_started_at)
    if family is None:
        rows = conn.execute(
            f"""SELECT m.id FROM core.matches m
           {_SETTLED_CUTOFF}""",
            cutoff,
        )
    else:
        rows = conn.execute(
            f"""SELECT m.id
           FROM core.matches m
           JOIN ops.family_provenance fp
             ON fp.match_id = m.id
            AND fp.family = %s::ops.fetch_family
            AND fp.provider = 'opta'::core.provider
           {_SETTLED_CUTOFF}""",
            (family, *cutoff),
        )
    return {int(r[0]) for r in rows.fetchall()}


def _mark_present_in_partitioned_table(
    conn,
    table: str,
    unseen_by_sid: dict[int, set[int]],
    checked_present: dict[int, bool],
) -> None:
    """Probe partitioned PK (season_id, match_id) via EXISTS LIMIT 1 and cache presence per match_id."""
    if table not in _PARTITIONED_MATCH_TABLES:
        raise ValueError(f"unsupported partitioned match table: {table}")
    q = sql.SQL(
        """SELECT u.mid
           FROM unnest(%s::integer[]) AS u(mid)
           WHERE EXISTS (
             SELECT 1 FROM core.{tbl} t
             WHERE t.season_id = %s::smallint AND t.match_id = u.mid
             LIMIT 1
           )"""
    ).format(tbl=sql.Identifier(table))
    for sid, mids in unseen_by_sid.items():
        mid_list = sorted(mids)
        present = {int(r[0]) for r in conn.execute(q, (mid_list, int(sid))).fetchall()}
        for mid in mid_list:
            checked_present[mid] = mid in present


def _probe_batch_settled_presence(
    conn,
    table: str,
    raw_match_ids,
    match_map: dict[str, tuple[int, int]],
    candidate_settled: set[int],
    checked_present: dict[int, bool],
) -> None:
    unseen_by_sid: dict[int, set[int]] = defaultdict(set)
    for raw in raw_match_ids:
        omid = safe_str(raw)
        if not omid:
            continue
        entry = match_map.get(omid)
        if entry is None:
            continue
        vmid, sid = entry
        if vmid in candidate_settled and vmid not in checked_present:
            unseen_by_sid[sid].add(vmid)
    if unseen_by_sid:
        _mark_present_in_partitioned_table(conn, table, unseen_by_sid, checked_present)


def _resolve_coach(conn, raw_official: str | None, cache: dict[str, int]) -> int | None:
    if not raw_official:
        return None
    name = None
    if raw_official.startswith("{") or raw_official.startswith("["):
        try:
            obj = json.loads(raw_official)
            if isinstance(obj, dict):
                name = safe_str(obj.get("name") or obj.get("matchName") or obj.get("firstName"))
            elif isinstance(obj, list):
                for item in obj:
                    if isinstance(item, dict) and str(item.get("type", "")).lower() in ("manager", "coach", "head coach", ""):
                        name = safe_str(item.get("name") or item.get("matchName"))
                        if name:
                            break
        except ValueError:
            name = None
    else:
        name = safe_str(raw_official)
    if not name:
        return None
    if name in cache:
        return cache[name]
    matches = conn.execute("SELECT id FROM core.coaches WHERE lower(name)=lower(%s) LIMIT 2", (name,)).fetchall()
    if len(matches) > 1:
        return None
    cid = matches[0][0] if matches else conn.execute("INSERT INTO core.coaches(name) VALUES (%s) RETURNING id", (name,)).fetchone()[0]
    cache[name] = cid
    return cid


# ---------------------------------------------------------------------------
# BLOC A: Fixtures, Players Bio, Squads
# ---------------------------------------------------------------------------

def _require_native_batch(conn):
    if not conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'')").fetchone()[0]:
        raise ValueError("NATIVE_IDENTITY_GUARD_REQUIRED")


def load_fixtures(
    conn,
    path: Path,
    country_cache: set[str],
    season_cache: set[int],
    *,
    dry_run: bool = False,
    reep_index=None,
    verified_asset=None,
    countries=None,
    identity_only: bool = False,
) -> tuple[int, int, dict]:
    pf = pq.ParquetFile(path)
    eligible = []
    calendar = []
    calendar_competitions = set()
    total_rows = 0
    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        cols = batch.to_pydict()
        n = batch.num_rows
        total_rows += n
        for i in range(n):
            mid = safe_str(cols["match_id"][i])
            if not mid:
                continue
            comp = safe_str(cols["competition"][i]) if "competition" in cols else None
            if scope.excluded_opta(comp, (countries or (verified_asset or {}).get("countries", {})).get(comp)):
                continue
            season_raw = safe_str(cols["season"][i]) if "season" in cols else None
            mday = parse_date(cols["match_date"][i]) if "match_date" in cols else None
            if verified_asset and comp:
                # Winter breaks and date-only future fixtures still establish
                # the source's competition scope, independently of our joins.
                calendar_competitions.add(comp)
            if verified_asset and mday and "2026-12-08" <= mday.isoformat() <= "2027-06-30":
                calendar.append(dict(match_id=mid, competition=comp, match_date=mday,
                                     **{k: safe_str(cols[k][i]) if k in cols else None
                                        for k in ("home_team_id", "away_team_id", "match_status")}))
            sid = resolve_season_id(comp, season_raw, mday)
            if sid is None:
                continue
            eligible.append({
                "match_id": mid,
                "season_id": sid,
                "season_raw": season_raw,
                "competition": comp,
                "match_date": mday,
                "match_status": safe_str(cols["match_status"][i]) if "match_status" in cols else None,
                "home_team": safe_str(cols["home_team"][i]) if "home_team" in cols else None,
                "away_team": safe_str(cols["away_team"][i]) if "away_team" in cols else None,
                "home_team_id": safe_str(cols["home_team_id"][i]) if "home_team_id" in cols else None,
                "away_team_id": safe_str(cols["away_team_id"][i]) if "away_team_id" in cols else None,
                "home_score": safe_smallint(cols["home_score"][i]) if "home_score" in cols else None,
                "away_score": safe_smallint(cols["away_score"][i]) if "away_score" in cols else None,
                "home_score_ht": safe_smallint(cols["home_score_ht"][i]) if "home_score_ht" in cols else None,
                "away_score_ht": safe_smallint(cols["away_score_ht"][i]) if "away_score_ht" in cols else None,
                "venue_id": safe_str(cols["venue_id"][i]) if "venue_id" in cols else None,
                "venue_name": safe_str(cols["venue_name"][i]) if "venue_name" in cols else None,
                "venue_latitude": safe_real(cols["venue_latitude"][i]) if "venue_latitude" in cols else None,
                "venue_longitude": safe_real(cols["venue_longitude"][i]) if "venue_longitude" in cols else None,
                # The consolidated fixture file uses the strings "True" and "False".
                "venue_neutral": "venue_neutral" in cols and (
                    cols["venue_neutral"][i] is True or cols["venue_neutral"][i] == "True"),
                "referee_id": safe_str(cols["referee_id"][i]) if "referee_id" in cols else None,
                "referee_name": safe_str(cols["referee_name"][i]) if "referee_name" in cols else None,
                "attendance": safe_int(cols["attendance"][i], lo=0) if "attendance" in cols else None,
            })

    # Compare reports before splitting editions. A repeated key can straddle two chunks.
    first, conflicts = {}, set()
    for fx in eligible:
        key = fx["match_id"]
        other = first.setdefault(key, fx)
        if other is not fx and (
            _map_status(fx["match_status"]) != _map_status(other["match_status"])
            or _is_recognized_unplayed_raw(fx["match_status"]) != _is_recognized_unplayed_raw(other["match_status"])
            or any(fx[field] != other[field] for field in (
                "competition", "season_id", "match_date", "home_team_id", "away_team_id",
                "home_score", "away_score", "home_score_ht", "away_score_ht"))
        ):
            conflicts.add(key)
    if conflicts:
        eligible = [fx for fx in eligible if fx["match_id"] not in conflicts]
    comp_codes = {fx["competition"] for fx in eligible if fx["competition"]}
    if identity_only:
        # A deferred checkpoint already owns the complete fixture import.
        # Only unbound team keys can benefit from schedule evidence here.
        _require_native_batch(conn)
        with conn.transaction():
            _, team_stats = reconcile_teams(conn, eligible, country_cache)
        return total_rows, team_stats["newly_linked"], {"identity_only": True, "teams": team_stats}
    if dry_run:
        with conn.transaction():
            conn.execute("SET TRANSACTION READ ONLY")
            _, team_stats = reconcile_teams(conn, eligible, country_cache, dry_run=True, reep_index=reep_index)
        return total_rows, 0, {"eligible_fixtures": len(eligible), "teams": team_stats}

    # Commit competitions & teams first (no fixture locks held), then reconcile matches in bounded
    # complete-edition chunks (<= 25 editions per transaction) so advisory locks stay tiny and Tier 5
    # always sees complete editions without exhausting max_locks_per_transaction.
    with conn.transaction():
        for key in sorted(conflicts):
            record_review(conn, "match", "opta", key, key, [], "MATCH_LINK_CONFLICT",
                          context="Conflicting fixture reports in one import")
        comp_map = reconcile_competitions(conn, comp_codes, country_cache)
        team_map, team_stats = reconcile_teams(conn, eligible, country_cache, dry_run=False, reep_index=reep_index)

    by_edition: dict[tuple[str | None, int], list[dict]] = defaultdict(list)
    for fx in eligible:
        by_edition[(fx["competition"], fx["season_id"])].append(fx)
    ed_keys = sorted(by_edition.keys(), key=lambda k: (k[0] or "", k[1]))

    match_stats = {"matched_existing": 0, "created": 0, "skipped_quarantined_team": 0, "quarantined_match": len(conflicts), "updated": 0}
    coverage = FixtureCoverage()
    ed_chunk_size = 25
    for start in range(0, len(ed_keys), ed_chunk_size):
        chunk_fixtures: list[dict] = []
        for ek in ed_keys[start : start + ed_chunk_size]:
            chunk_fixtures.extend(by_edition[ek])
        with conn.transaction():
            linked, chunk_stats = reconcile_matches(conn, chunk_fixtures, comp_map, team_map, season_cache, coverage=coverage)
            stat_observations.record_opta(conn, "summary", (
                (linked[fx["match_id"]][0], tuple(fx[k] for k in (
                    "season_id", "competition", "match_date", "match_status", "home_team_id", "away_team_id",
                    "home_score", "away_score", "home_score_ht", "away_score_ht", "venue_id", "referee_id", "attendance")))
                for fx in chunk_fixtures if fx["match_id"] in linked
            ))
        for k in match_stats:
            match_stats[k] += chunk_stats.get(k, 0)

    if (verified_asset and verified_asset.get("sha256") and verified_asset.get("updated_at")
            and conn.execute("SELECT to_regclass('ops.opta_source_calendars')").fetchone()[0]):
        with conn.transaction():
            pin_opta_calendar(conn, calendar, competitions=calendar_competitions, asset_sha256=verified_asset["sha256"],
                              published=verified_asset["updated_at"])
    written = match_stats["created"] + match_stats["updated"] + match_stats["matched_existing"]
    # A full calendar cannot have fewer distinct fixtures than the matches
    # currently linked to this provider. Do not let a fragment authorize retirements.
    covered = (not conflicts and not coverage.unresolved_draw and len(first) >= coverage.current_matches
               and bool(written or coverage.confirmed_unchanged))
    return total_rows, written, {"eligible_fixtures": len(eligible), "teams": team_stats, "matches": match_stats,
                                 "calendar_covered": covered}


def read_players_bio_map(path: Path, *, native_identity: bool = False) -> tuple[int, list[dict], dict[str, dict]]:
    """Read opta_players.parquet into (total_rows, bio_rows, bio_map) without mutating RDS."""
    pf = pq.ParquetFile(path)
    bio_rows = []
    total_rows = 0
    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        cols = batch.to_pydict()
        n = batch.num_rows
        total_rows += n
        h_col = "height_cm" if "height_cm" in cols else ("height" if "height" in cols else None)
        for i in range(n):
            pid = safe_str(cols["player_id"][i])
            if not pid:
                continue
            first_name = safe_str(cols["first_name"][i]) if "first_name" in cols else None
            last_name = safe_str(cols["last_name"][i]) if "last_name" in cols else None
            full_name = (
                f"{first_name} {last_name}".strip()
                if first_name and last_name
                else (safe_str(cols["player_name"][i]) if "player_name" in cols else None)
            )
            entry = {
                "player_id": pid,
                "player_name": safe_str(cols["player_name"][i]) if "player_name" in cols else None,
                "first_name": first_name,
                "last_name": last_name,
                "full_name": full_name,
                "dob": parse_date(cols["dob"][i]) if "dob" in cols else None,
                "country_code": normalize_country_code(cols["nationality"][i]) if "nationality" in cols else None,
                "height_cm": safe_smallint(cols[h_col][i]) if h_col else None,
            }
            # The public profile builder fills DOB, nationality and height from
            # legacy Reep. None may independently establish a native identity.
            if native_identity:
                entry.update(dob=None, country_code=None, height_cm=None)
            bio_rows.append(entry)
    bio_map = _unambiguous_bios(bio_rows)
    return total_rows, list(bio_map.values()), bio_map


def load_players_bio(conn, path: Path, country_cache: set[str], *, native_identity: bool = False) -> tuple[int, int, dict[str, dict]]:
    total_rows, bio_rows, bio_map = read_players_bio_map(path, native_identity=native_identity)
    if native_identity:
        # Names support independent lineup and roster checks. No global
        # name/DOB pre-link, and no rewrite of an existing profile here.
        return total_rows, 0, bio_map
    _, stats = reconcile_players_from_bios_chunked(conn, bio_rows, country_cache)
    return total_rows, stats["enriched"] + stats["linked_by_dob"], bio_map


def load_squads(conn, path: Path, season_cache: set[int], *,
                verified_asset: dict | None = None, bio_map: dict | None = None) -> tuple[int, int]:
    from .native_identity import persist_squads

    pf = pq.ParquetFile(path)
    team_map = _opta_team_map(conn)
    comp_map = dict(
        conn.execute("SELECT provider_key, entity_id FROM core.provider_ids WHERE entity_type='competition' AND provider='opta' AND is_current").fetchall()
    )
    total_rows = 0
    pairs: set[tuple[int, int, int]] = set()
    members = []
    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        cols = batch.to_pydict()
        n = batch.num_rows
        total_rows += n
        for i in range(n):
            league = safe_str(cols["league"][i]) if "league" in cols else None
            if scope.excluded_opta(league, (verified_asset or {}).get("countries", {}).get(league)):
                continue
            season_raw = safe_str(cols["season"][i]) if "season" in cols else None
            tid_raw = safe_str(cols["team_id"][i]) if "team_id" in cols else None
            sid = resolve_season_id(league, season_raw)
            if verified_asset is not None:
                # Preserve raw keys before filtering by the known club/edition.
                pid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
                bio = (bio_map or {}).get(pid, {})
                members.append((pid, tid_raw, league, season_raw, sid, bio.get("full_name") or bio.get("player_name")))
            if sid is None or not tid_raw or tid_raw not in team_map or league not in comp_map:
                continue
            pairs.add((team_map[tid_raw], comp_map[league], sid))
    written = 0
    with conn.transaction():
        if verified_asset is not None:
            written = persist_squads(conn, path, verified_asset, members)
        if pairs:
            editions = {
                (cid, sid): eid
                for eid, cid, sid in conn.execute("SELECT id, competition_id, season_id FROM core.competition_seasons")
            }
            ts_pairs = []
            for tid, cid, sid in sorted(pairs):
                ensure_season(conn, sid, season_cache)
                ed = editions.get((cid, sid))
                if ed:
                    ts_pairs.append((tid, ed))
            if ts_pairs:
                result = conn.execute(
                    "INSERT INTO core.team_seasons(team_id, competition_season_id) SELECT * FROM unnest(%s::integer[], %s::integer[]) ON CONFLICT DO NOTHING",
                    ([p[0] for p in ts_pairs], [p[1] for p in ts_pairs]),
                )
                written += result.rowcount if verified_asset is not None else len(ts_pairs)
    return total_rows, written


# ---------------------------------------------------------------------------
# BLOC B: Lineups, Events, Shot Events, Shot Aggregates, Player Stats, xMetrics
# ---------------------------------------------------------------------------

def _reconcile_players_two_pass(
    conn,
    pf: pq.ParquetFile,
    match_map: dict[str, tuple[int, int]],
    team_map: dict[str, int],
    bio_map: dict[str, dict],
    country_cache: set[str],
    *,
    reep_index=None,
    unlinked_only: bool = False,
    protected_lineups: dict[int, set[str | None]] | None = None,
) -> dict[str, int]:
    """Pass 1 global player reconciliation across ALL matches in a Parquet file before writing rows (PN-36/PN-61).

    Prevents batch-order duplication when a player appears first in an Opta-only cup match and later in shared PitchAPI league matches.
    Also preserves full PitchAPI lineup observations for ops.reep_links bio-only players with 0 prior opta_lineup_details (PN-61).
    """
    from .reep import load_quarantined_reep_keys, load_unverified_reep_opta_players

    native = conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL").fetchone()[0]
    already_linked = _opta_player_map(conn)
    quarantined_opids = load_quarantined_reep_keys(conn, "player", "opta")

    # PN-61 / P0-2: Identify active Stage 0 Reep Opta player links not yet PitchAPI-lineup verified so we NEVER strip
    # their (vega_match_id, vega_team_id, shirt_number) observations before verification on a PitchAPI match!
    reep_unverified_opids = set() if unlinked_only else load_unverified_reep_opta_players(conn)

    # For general unlinked player reconciliation (excludes matches already marked opta-owned)
    pitch_mids = {
        r[0]
        for r in conn.execute(
            """SELECT DISTINCT lp.match_id
               FROM core.lineup_players lp
               JOIN core.provider_ids pi
                 ON pi.entity_type = 'player' AND pi.provider = 'pitchapi'
                AND pi.is_current AND pi.entity_id = lp.player_id
               WHERE lp.season_id >= 2021
                 AND NOT EXISTS (
                   SELECT 1 FROM ops.family_provenance fp
                   WHERE fp.match_id = lp.match_id AND fp.family = 'lineups' AND fp.provider = 'opta'
                 )"""
        )
    }
    # R3-P1-1: For unverified Path B Reep links, query exact un-overwritten (match_id, player_id) PitchAPI lineup pairs
    # so previously synced matches already in core.opta_lineup_details NEVER crowd out fresh PitchAPI matches!
    reep_unverified_pitch_mp: set[tuple[int, int]] = set()
    if reep_unverified_opids:
        unverified_vpids = sorted({already_linked[k] for k in reep_unverified_opids if k in already_linked})
        if unverified_vpids:
            for mid_u, pid_u in conn.execute(
                """SELECT lp.match_id, lp.player_id
                   FROM core.lineup_players lp
                   WHERE lp.season_id >= 2021
                     AND lp.player_id = ANY(%s)
                     AND NOT EXISTS (
                       SELECT 1 FROM core.opta_lineup_details o
                       WHERE o.season_id = lp.season_id AND o.match_id = lp.match_id AND o.player_id = lp.player_id
                     )
                     AND (
                       EXISTS (
                         SELECT 1 FROM ops.family_state fs
                         WHERE fs.match_id = lp.match_id AND fs.family = 'lineups' AND fs.status = 'ok'
                       )
                       OR EXISTS (
                         SELECT 1 FROM ops.family_provenance fp
                         WHERE fp.match_id = lp.match_id AND fp.family = 'lineups' AND fp.provider <> 'opta'
                       )
                     )""",
                (unverified_vpids,),
            ):
                reep_unverified_pitch_mp.add((mid_u, pid_u))

    # P0-2 / R2-P0-3 (Case 3C): For unlinked Stage 0 Path A, keep matches with genuine PitchAPI lineup coverage
    # (family_state='ok' or non-opta family_provenance — NEVER bare calendar provider='pitchapi'!)
    reep_verify_pitch_mids = set(pitch_mids)
    if reep_index is not None:
        reep_verify_pitch_mids.update(
            r[0]
            for r in conn.execute(
                """SELECT DISTINCT lp.match_id
                   FROM core.lineup_players lp
                   WHERE lp.season_id >= 2021
                     AND (
                       EXISTS (
                         SELECT 1 FROM ops.family_state fs
                         WHERE fs.match_id = lp.match_id AND fs.family = 'lineups' AND fs.status = 'ok'
                       )
                       OR EXISTS (
                         SELECT 1 FROM ops.family_provenance fp
                         WHERE fp.match_id = lp.match_id AND fp.family = 'lineups' AND fp.provider <> 'opta'
                       )
                     )"""
            )
        )

    avail = set(pf.schema_arrow.names)
    scan_cols = [c for c in ("match_id", "team_id", "player_id", "player_name", "shirt_number") if c in avail]
    if native and "minutes_played" in avail:
        scan_cols.append("minutes_played")
    # One observation per player and game. A later copy can dispute a vote,
    # never add another one. A player's last game matters as much as the first.
    observations: dict[str, dict[int, dict]] = defaultdict(dict)
    unlinked_fallback: dict[str, dict] = {}
    linked_seen: set[str] = set()

    for batch in pf.iter_batches(batch_size=BATCH_SIZE, columns=scan_cols):
        batch = _only_matches(batch, match_map.__contains__)
        cols = batch.to_pydict()
        has_name = "player_name" in cols
        has_shirt = "shirt_number" in cols
        has_team = "team_id" in cols
        for i in range(batch.num_rows):
            omid = safe_str(cols["match_id"][i])
            vmid = match_map[omid][0]
            opid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
            vtid = team_map.get(safe_str(cols["team_id"][i]) or "") if has_team else None
            if native and protected_lineups is not None and vmid in pitch_mids:
                # A prelinked player can be held by the comparison below.
                # A teammate must not then take over the entire fixture.
                protected_lineups[vmid].add(opid if vtid else None)
            if not opid or opid in quarantined_opids:
                continue
            linked = opid in already_linked
            if linked:
                if unlinked_only:
                    continue
                if not vtid or (vmid not in pitch_mids and (vmid, already_linked[opid]) not in reep_unverified_pitch_mp):
                    linked_seen.add(opid)
                    continue
            if not vtid:
                continue
            obs = {
                "vega_match_id": vmid,
                "vega_team_id": vtid,
                "player_id": opid,
                "player_name": safe_str(cols["player_name"][i]) if has_name else None,
                "shirt_number": safe_smallint(cols["shirt_number"][i]) if has_shirt else None,
            }
            if native:
                minutes = safe_smallint(cols["minutes_played"][i]) if "minutes_played" in cols else None
                obs["played"] = minutes > 0 if minutes is not None and minutes >= 0 else None
            if linked or vmid in reep_verify_pitch_mids:
                prior = observations[opid].setdefault(vmid, obs)
                if prior != obs:
                    prior["conflicting_copy"] = True
            elif opid not in unlinked_fallback:
                unlinked_fallback[opid] = obs

    unlinked_and_verify_obs = [row for games in observations.values() for row in games.values()]
    unlinked_and_verify_obs.extend(obs for opid, obs in unlinked_fallback.items() if opid not in observations)

    linked_bio_rows: list[dict] = []
    from .native_identity import native_holds
    if bio_map and native_holds(conn, "player") is None:
        for opid in sorted(linked_seen):
            if opid in bio_map and opid not in observations:
                b = bio_map[opid]
                linked_bio_rows.append(b if "player_id" in b else {"player_id": opid, **b})

    if not unlinked_and_verify_obs and not linked_bio_rows:
        return already_linked

    # Native matching compares all candidates across the file before opening
    # its own retryable write transaction. An existing caller owns its scope.
    if native or _in_transaction(conn):
        global_obs = list(unlinked_and_verify_obs)
        for b in linked_bio_rows:
            global_obs.append({"player_id": b["player_id"]})
        return reconcile_players_for_appearances(conn, global_obs, bio_map, country_cache, reep_index=reep_index)

    # PN-85: Enrich already-linked players in short bounded ascending-PK chunks (FOR NO KEY UPDATE, 0 locks on no-ops)
    # before running unlinked/Stage-0 reconciliation inside a deadlock-retryable transaction!
    if linked_bio_rows:
        reconcile_players_from_bios_chunked(conn, linked_bio_rows, country_cache)
    if not unlinked_and_verify_obs:
        return already_linked

    def _run_appearances():
        attempt_countries = set(country_cache)
        res_map = reconcile_players_for_appearances(
            conn, unlinked_and_verify_obs, bio_map, attempt_countries, reep_index=reep_index,
        )
        return res_map, attempt_countries

    res_map, committed_countries = _run_tx_with_retry(
        conn, _run_appearances, label="reconcile_players_appearances",
    )
    country_cache.update(committed_countries)
    return res_map


# Re-evaluate the eleven after deleting stale forecasts. A retained forecast
# with independent match facts must still lose its starting place.
_CROWDED_LINEUPS = """
WITH RECURSIVE sheet AS NOT MATERIALIZED (
  SELECT lp.season_id, lp.match_id, lp.team_id, lp.player_id, lp.is_starter,
         d.player_id IS NOT NULL AS has_detail, d.formation_place,
         (lp.is_starter IS TRUE AND d.team_id IS NOT DISTINCT FROM lp.team_id
          AND d.formation_place IS NOT NULL AND d.formation_place BETWEEN 1 AND 11
          AND lower(coalesce(d.position, '')) <> 'substitute'
          AND (d.sub_on_minute IS NULL OR d.sub_on_minute <= 0)) AS placed
  FROM unnest(%s::smallint[], %s::integer[], %s::integer[]) AS u(sid, mid, tid)
  JOIN (SELECT match_id, provider AS source FROM ops.family_provenance WHERE family='lineups') f
    ON f.match_id = u.mid AND f.source = 'opta'
  JOIN core.lineup_players lp
    ON lp.season_id = u.sid AND lp.match_id = u.mid AND lp.team_id = u.tid
  LEFT JOIN core.opta_lineup_details d
    ON d.season_id = lp.season_id AND d.match_id = lp.match_id AND d.player_id = lp.player_id
), crowded AS (
  SELECT season_id, match_id, team_id
  FROM sheet GROUP BY 1, 2, 3
  HAVING count(*) FILTER (WHERE is_starter) > 11
     AND count(*) FILTER (WHERE placed) = 11
     AND count(DISTINCT formation_place) FILTER (WHERE placed) = 11
)
"""


# PN-87. A positive arrival time can contradict an explicit start. Require
# the team's entire set of eleven starts to agree across the two Opta files.
_DISPUTED_STARTERS = """
WITH disputed AS (
    SELECT d.match_id, d.team_id, d.player_id
    FROM unnest(%(mids)s::integer[]) u(mid)
    JOIN (SELECT match_id, provider AS source FROM ops.family_provenance WHERE family='lineups') f
      ON f.match_id = u.mid AND f.source = 'opta'
    CROSS JOIN LATERAL (
        SELECT match_id, team_id, player_id FROM core.opta_lineup_details
        WHERE season_id = %(sid)s::smallint AND match_id = f.match_id AND disputed_starter
        OFFSET 0
    ) d
), confirmed AS MATERIALIZED (
    SELECT a.match_id, a.team_id
    FROM (SELECT DISTINCT match_id, team_id FROM disputed) a
    JOIN (SELECT match_id, provider AS source FROM ops.family_provenance WHERE family='player_stats') f
      ON f.match_id = a.match_id AND f.source = 'opta'
    JOIN core.matches m ON m.id=a.match_id AND m.season_id=%(sid)s::smallint
                       AND a.team_id IN (m.home_team_id, m.away_team_id)
    JOIN core.lineup_players lp ON lp.season_id=%(sid)s::smallint AND lp.match_id=a.match_id AND lp.team_id=a.team_id
    LEFT JOIN core.opta_lineup_details d
      ON d.season_id=lp.season_id AND d.match_id=lp.match_id AND d.team_id=lp.team_id AND d.player_id=lp.player_id
    LEFT JOIN core.opta_player_match_extra x
      ON x.season_id=lp.season_id AND x.match_id=lp.match_id AND x.team_id=lp.team_id AND x.player_id=lp.player_id
    LEFT JOIN core.provider_ids p ON p.entity_type='player' AND p.provider='opta' AND p.is_current
                                 AND p.entity_id=lp.player_id AND p.provider_key=d.opta_player_key
    WHERE (lp.is_starter OR d.disputed_starter)
      AND NOT EXISTS (SELECT 1 FROM core.provider_ids t
                      WHERE t.entity_type='team' AND t.provider='opta' AND t.entity_id=a.team_id
                        AND t.provider_key=ANY(%(held_teams)s::text[]))
    GROUP BY a.match_id, a.team_id
    HAVING count(*)=11 AND count(DISTINCT d.formation_place) FILTER (
        WHERE d.formation_place BETWEEN 1 AND 11 AND lower(btrim(d.position)) NOT IN ('', 'substitute')
          AND p.entity_id IS NOT NULL AND p.provider_key <> ALL(%(held_players)s::text[]) AND x.game_started=1
    )=11
    AND (SELECT count(*) FROM core.opta_player_match_extra other
         WHERE other.season_id=%(sid)s::smallint AND other.match_id=a.match_id
           AND other.team_id=a.team_id AND other.game_started=1)=11
)
UPDATE core.lineup_players lp SET is_starter=(c.team_id IS NOT NULL), updated_at=now()
FROM disputed r LEFT JOIN confirmed c USING (match_id, team_id)
WHERE lp.season_id=%(sid)s::smallint AND lp.match_id=r.match_id AND lp.team_id=r.team_id
  AND lp.player_id=r.player_id AND lp.is_starter IS DISTINCT FROM (c.team_id IS NOT NULL)
RETURNING lp.season_id, lp.match_id, lp.player_id
"""


def _settle_disputed_starters(conn, pairs):
    """Both loaders hold the match lock until the corrected sheet is published."""
    from .reep import load_quarantined_reep_keys

    if not pairs:
        return
    held_players = sorted(load_quarantined_reep_keys(conn, "player", "opta"))
    held_teams = sorted(load_quarantined_reep_keys(conn, "team", "opta"))
    by_sid = defaultdict(list)
    for sid, mid in pairs:
        by_sid[sid].append(mid)
    for sid, mids in by_sid.items():
        yield from conn.execute(_DISPUTED_STARTERS, {
            "sid": sid, "mids": mids, "held_players": held_players, "held_teams": held_teams,
        })


def load_lineups(
    conn,
    path: Path,
    bio_map: dict[str, dict],
    country_cache: set[str],
    *,
    reep_index=None,
    recover_identities: bool = False,
    identity_only: bool = False,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    match_map = _opta_effective_match_map(conn)
    if identity_only:
        # No enrichment of existing players and no second pass over lineup
        # facts, including matches inside the normal incremental window.
        _require_native_batch(conn)
        pf = pq.ParquetFile(path)
        _reconcile_players_two_pass(conn, pf, match_map, _opta_team_map(conn), bio_map, country_cache,
                                    unlinked_only=True)
        return pf.metadata.num_rows, 0
    # PN-119. A deferred identity can predate the write window. Pass 2 stays incremental.
    identity_matches = match_map if recover_identities else None
    skip_mids = _settled_historical_matches(conn, recent_days, family="lineups", sync_started_at=sync_started_at)
    if skip_mids:
        match_map = {k: v for k, v in match_map.items() if v[0] not in skip_mids}
    aliases = {}
    team_map = _opta_team_map(conn, aliases=aliases)
    pf = pq.ParquetFile(path)
    # PN-36: Global Pass 1 reconciles all players across all competitions before writing any lineup row.
    protected = defaultdict(set)
    pmap = _reconcile_players_two_pass(conn, pf, identity_matches if recover_identities else match_map,
                                       team_map, bio_map, country_cache, reep_index=reep_index,
                                       protected_lineups=protected)
    incomplete = {mid for mid, keys in protected.items() if any(key not in pmap for key in keys)}
    if incomplete:
        match_map = {key: pair for key, pair in match_map.items() if pair[0] not in incomplete}
    # During a rolling deploy the database may still predate migrations 197 or 330.
    detail_columns = _table_columns(conn, "core", "opta_lineup_details")
    has_opta_player_key = "opta_player_key" in detail_columns
    tracks_disputes = "disputed_starter" in detail_columns

    total_rows = 0
    written = 0
    coach_cache: dict[str, int] = {}

    superseded, _, _ = _player_stat_plan(pf, match_map, team_map, pmap, family="lineups")
    for read, batch in _appearance_batches(pf, match_map, superseded):
        total_rows += read
        if not batch.num_rows:
            continue
        cols, n = batch.to_pydict(), batch.num_rows
        obs = []
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vega_mid, sid = match_map[omid]
            otid = safe_str(cols["team_id"][i]) if "team_id" in cols else None
            vtid = team_map.get(otid) if otid else None
            opid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
            if not opid or not vtid:
                continue
            pos_val = safe_str(cols["position"][i]) if "position" in cols else None
            sub_on_val = safe_smallint(cols["sub_on_minute"][i]) if "sub_on_minute" in cols else None
            raw_starter = bool(cols["is_starter"][i]) if cols["is_starter"][i] is not None else False
            declared = raw_starter and (pos_val or "").strip().lower() != "substitute"
            # NULL preserves a prior decision on replay via COALESCE. Resolve
            # any new dispute to true or false under the same match lock.
            disputed = tracks_disputes and declared and (sub_on_val or 0) > 0
            norm_starter = None if disputed else declared and (sub_on_val or 0) <= 0
            obs.append({
                "omid": omid,
                "vega_match_id": vega_mid,
                "season_id": sid,
                "vega_team_id": vtid,
                "player_id": opid,
                "position": pos_val,
                "position_side": safe_str(cols["position_side"][i]) if "position_side" in cols else None,
                "sub_position": safe_str(cols["sub_position"][i]) if "sub_position" in cols else None,
                "formation_place": safe_smallint(cols["formation_place"][i]) if "formation_place" in cols else None,
                "shirt_number": safe_smallint(cols["shirt_number"][i]) if "shirt_number" in cols else None,
                "is_starter": norm_starter,
                "minutes_played": safe_smallint(cols["minutes_played"][i]) if "minutes_played" in cols else None,
                "sub_on_minute": sub_on_val,
                "sub_off_minute": safe_smallint(cols["sub_off_minute"][i]) if "sub_off_minute" in cols else None,
                "captain": bool(cols["captain"][i]) if "captain" in cols and cols["captain"][i] is not None else False,
                "team_average_age": safe_real(cols["team_average_age"][i]) if "team_average_age" in cols else None,
                "team_formation": safe_str(cols["team_formation"][i]) if "team_formation" in cols else None,
                "team_official_json": safe_str(cols["team_official_json"][i]) if "team_official_json" in cols else None,
            })
        if not obs:
            continue

        # Narrow an overfull XI using only declared starters. A reserve may
        # inherit a formation place even when they never entered the match.
        by_tm_obs = defaultdict(list)
        for row in obs:
            if row["is_starter"]:
                by_tm_obs[(row["season_id"], row["vega_match_id"], row["vega_team_id"])].append(row)
        for starters in by_tm_obs.values():
            if len(starters) <= 11:
                continue
            placed = [r for r in starters if 1 <= (r["formation_place"] or 0) <= 11]
            if len(placed) == len({r["formation_place"] for r in placed}) == 11:
                confirmed = placed
            elif all(r["minutes_played"] is not None for r in starters):
                confirmed = [r for r in starters if r["minutes_played"] > 0]
            else:
                continue
            keys = {r["player_id"] for r in confirmed}
            if len(keys) == 11:
                for row in starters:
                    row["is_starter"] = row["player_id"] in keys

        def _write_lineups_batch(obs_batch=obs):
            attempt_coaches = dict(coach_cache)
            sides = {}
            live_pairs = _lock_and_verify_current_opta_matches(
                conn, {(r["omid"], r["vega_match_id"]) for r in obs_batch}, sides=sides, aliases=aliases,
            )
            lineups_rows = {}
            lp_rows = []
            det_rows = []
            touched = set()
            for r in obs_batch:
                if (r["omid"], r["vega_match_id"]) not in live_pairs:
                    continue
                slot = sides.get((r["vega_match_id"], r["vega_team_id"]))
                if slot is None:
                    continue
                side, team_id = slot
                vpid = pmap.get(r["player_id"])
                if not vpid:
                    continue
                key = (r["season_id"], r["vega_match_id"], team_id)
                touched.add((r["vega_match_id"], r["season_id"]))
                if key not in lineups_rows:
                    coach_id = _resolve_coach(conn, r["team_official_json"], attempt_coaches)
                    lineups_rows[key] = (*key, side, True, coach_id, r.get("team_formation"))
                pos_id = opta_position_id(r["position"], r["position_side"], r["sub_position"], formation=r.get("team_formation"))
                lp_rows.append((
                    *key, vpid,
                    r["is_starter"], r["shirt_number"], pos_id, r["captain"], r["formation_place"],
                ))
                base_det = (
                    *key, vpid,
                    r["position"], r["position_side"], r["sub_position"], r["formation_place"],
                    r["minutes_played"], r["sub_on_minute"], r["sub_off_minute"], r["team_average_age"],
                )
                if has_opta_player_key:
                    base_det += (r["player_id"],)
                if tracks_disputes:
                    base_det += (True if r["is_starter"] is None else None,)
                det_rows.append(base_det)
            if not lp_rows:
                return 0, attempt_coaches
            stat_observations.record_opta(conn, "lineups", ((r[1], r) for r in (*lineups_rows.values(), *lp_rows)))
            changed = _mark_family_opta(conn, touched, ("lineups",))
            _copy_upsert(
                conn, "lineups",
                ["season_id", "match_id", "team_id", "side", "confirmed", "coach_id", "formation"],
                list(lineups_rows.values()),
                ["season_id", "match_id", "team_id"],
                coalesce_update=True,
                returning_col=("season_id", "match_id"),
                changed_out=changed,
            )
            # PN-38: Preserve PitchAPI fine-grained tactical position_id (and pitch_x/pitch_y).
            written_players = set()
            _copy_upsert(
                conn, "lineup_players",
                ["season_id", "match_id", "team_id", "player_id", "is_starter", "shirt_number", "position_id", "is_captain", "lineup_order"],
                lp_rows,
                ["season_id", "match_id", "player_id"],
                coalesce_update=True,
                preserve_cols={"position_id"},
                returning_col=("season_id", "match_id", "player_id"),
                changed_out=written_players,
            )
            det_cols = [
                "season_id", "match_id", "team_id", "player_id", "position", "position_side", "sub_position",
                "formation_place", "minutes_played", "sub_on_minute", "sub_off_minute", "team_average_age",
            ]
            if has_opta_player_key:
                det_cols.append("opta_player_key")
            if tracks_disputes:
                det_cols.append("disputed_starter")
            _copy_upsert(
                conn, "opta_lineup_details",
                det_cols,
                det_rows,
                ["season_id", "match_id", "player_id"],
                returning_col=("season_id", "match_id", "player_id"),
                changed_out=written_players,
            )
            changed.update(row[:2] for row in written_players)
            # P1-8 + PN-92B: Handle teams split across batch boundaries AND prune stale pre-match PitchAPI forecast
            # rows lacking opta_lineup_details (when zero facts) + normalize all remaining non-XI rows via LEFT JOIN!
            touched_keys = sorted(lineups_rows.keys())
            tk_params = ([k[0] for k in touched_keys], [k[1] for k in touched_keys], [k[2] for k in touched_keys])
            changed.update(conn.execute(
                _CROWDED_LINEUPS + """,
                   cand_pids AS (
                     SELECT season_id, match_id, team_id, player_id
                     FROM sheet JOIN crowded USING (season_id, match_id, team_id)
                     WHERE is_starter AND NOT has_detail
                   ),
                   alias_tree(root_id, pid) AS (
                     SELECT player_id, player_id FROM cand_pids
                     UNION
                     SELECT t.root_id, p.id FROM core.players p JOIN alias_tree t ON p.merged_into = t.pid
                   ),
                   cand_opta_aliases AS (
                     SELECT DISTINCT t.root_id AS player_id, pi.provider_key
                     FROM alias_tree t
                     JOIN core.provider_ids pi
                       ON pi.entity_type = 'player' AND pi.provider = 'opta' AND pi.entity_id = t.pid
                   )
                   DELETE FROM core.lineup_players lp
                   USING cand_pids c
                   WHERE lp.season_id = c.season_id AND lp.match_id = c.match_id
                     AND lp.team_id = c.team_id AND lp.player_id = c.player_id
                     AND lp.is_starter IS TRUE
                     AND NOT EXISTS (
                       SELECT 1 FROM core.player_match_stats pms
                       WHERE pms.season_id = lp.season_id AND pms.match_id = lp.match_id AND pms.player_id = lp.player_id
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.match_events ev
                       WHERE ev.season_id = lp.season_id AND ev.match_id = lp.match_id
                         AND (ev.player_id = lp.player_id OR ev.related_player_id = lp.player_id)
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.shots sh
                       WHERE sh.season_id = lp.season_id AND sh.match_id = lp.match_id
                         AND (sh.player_id = lp.player_id OR sh.keeper_id = lp.player_id)
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.match_actions ma
                       WHERE ma.season_id = lp.season_id AND ma.match_id = lp.match_id
                         AND (
                           ma.player_id = lp.player_id
                           OR (
                             ma.player_id IS NULL
                             AND ma.source_player_key IS NOT NULL
                             AND EXISTS (
                               SELECT 1 FROM cand_opta_aliases ca
                               WHERE ca.player_id = lp.player_id AND ca.provider_key = ma.source_player_key
                             )
                           )
                         )
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.player_heatmaps hm
                       WHERE hm.season_id = lp.season_id AND hm.match_id = lp.match_id AND hm.player_id = lp.player_id
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.pass_network_nodes pn
                       WHERE pn.season_id = lp.season_id AND pn.match_id = lp.match_id AND pn.player_id = lp.player_id
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.pass_network_edges pe
                       WHERE pe.season_id = lp.season_id AND pe.match_id = lp.match_id
                         AND (pe.from_player_id = lp.player_id OR pe.to_player_id = lp.player_id)
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.player_physical_match ppm
                       WHERE ppm.season_id = lp.season_id AND ppm.match_id = lp.match_id AND ppm.player_id = lp.player_id
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.player_match_advanced pma
                       WHERE pma.season_id = lp.season_id AND pma.match_id = lp.match_id AND pma.player_id = lp.player_id
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM core.player_match_half_stats pmh
                       WHERE pmh.season_id = lp.season_id AND pmh.match_id = lp.match_id AND pmh.player_id = lp.player_id
                     )
                   RETURNING lp.season_id, lp.match_id""",
                tk_params,
            ).fetchall())
            changed.update(conn.execute(
                _CROWDED_LINEUPS + """
                   UPDATE core.lineup_players lp
                   SET is_starter = s.placed
                   FROM sheet s JOIN crowded USING (season_id, match_id, team_id)
                   WHERE lp.season_id = s.season_id AND lp.match_id = s.match_id
                     AND lp.team_id = s.team_id AND lp.player_id = s.player_id
                     AND lp.is_starter IS DISTINCT FROM s.placed
                   RETURNING lp.season_id, lp.match_id""",
                tk_params,
            ).fetchall())
            if tracks_disputes:
                # Even a repeated dispute can have new evidence about a player's identity.
                disputed_pairs = {row[:2] for row in lp_rows if row[4] is None}
                settled = set(_settle_disputed_starters(conn, changed | disputed_pairs))
                written_players.update(settled)
                changed.update(row[:2] for row in settled)
            _publish_matches_tx(conn, changed)
            return len(written_players), attempt_coaches

        batch_written, committed_coaches = _run_tx_with_retry(
            conn, _write_lineups_batch, label=f"load_lineups:{total_rows}",
        )
        coach_cache.update(committed_coaches)
        written += batch_written
    return total_rows, written


def _map_event_type(raw: str | None) -> tuple[str | None, bool, bool]:
    s = (raw or "").strip().lower()
    if "own" in s and "goal" in s:
        return "goal", True, False
    if ("penalty" in s or re.search(r"(?:^|[^a-z])pen(?:[^a-z]|$)", s)) and "goal" in s:
        return "goal", False, True
    if "goal" in s:
        return "goal", False, False
    if "sub" in s:
        return "substitution", False, False
    # PN-94: Match Opta "second_yellow", "second yellow", "2nd_yellow", "2nd yellow" BEFORE yellow/red
    # so second yellows map to core.event_type 'second_yellow' (023_events_discipline.sql, normalize.py:618).
    if ("second" in s or "2nd" in s) and "yellow" in s:
        return "second_yellow", False, False
    if "red" in s:
        return "red_card", False, False
    if "yellow" in s:
        return "yellow_card", False, False
    return None, False, False


def _opt_num(v) -> tuple[int, float]:
    return (0, 0.0) if v is None else (1, float(v))


def _opt_str(v) -> tuple[int, str]:
    return (0, "") if v is None else (1, str(v))


def _opta_event(cols: dict, i: int, team_map: dict, player_map: dict) -> tuple | None:
    kind, own, penalty = _map_event_type(safe_str(cols["event_type"][i]))
    if not kind:
        return None
    minute = safe_smallint(cols["minute"][i])
    second = safe_smallint(cols["second"][i]) or 0
    event_id = safe_str(cols["event_id"][i]) if "event_id" in cols else None
    team = team_map.get(safe_str(cols["team_id"][i]) or "")
    # The related player is the substitute coming on, never the player who assisted a goal.
    if kind == "substitution":
        player = player_map.get(safe_str(cols["player_off_id"][i]) or "") if "player_off_id" in cols else None
        related = player_map.get(safe_str(cols["player_on_id"][i]) or "") if "player_on_id" in cols else None
    else:
        player = player_map.get(safe_str(cols["player_id"][i]) or "")
        related = None
    return (minute if minute is not None else -1, second, team, kind, minute, None, player, related, own, penalty, event_id)


def _ev_sort_key(x: tuple) -> tuple:
    return (
        x[0], x[1], _opt_str(x[3]), _opt_str(x[10]),
        _opt_num(x[2]), _opt_num(x[4]), _opt_str(x[5]),
        _opt_num(x[6]), _opt_num(x[7]), bool(x[8]), bool(x[9]),
    )

def _with_kept_halves(evs: list[tuple], kept: KeptHalves, vmid: int, sheet=None) -> list[tuple] | None:
    """The event rows of a match in the order of play, with the half stored for them, else the one that is certain (PN-126,
    PN-134), and their proven own goals credited (PN-144)."""
    if sheet and sheet.untimed:
        # A previous first-half guess came from the same 00:00 placeholders.
        # A complete, independently confirmed scorer sequence supersedes that guess.
        return untimed_goals.ordered(sheet.untimed, evs)
    told = kept.events(vmid, [Row(r[3], r[4], r[1], r[2], r[6], own=r[8]) for r in evs],
                       partners=[r[7] for r in evs] if vmid in kept.clocks else None)
    if told is None or (vmid in kept.own_reviews and len(evs) > 32767):
        return None  # never replace a verified list with an incomplete or conflicting replay
    # A complete reviewed sheet can distinguish a converted kick from a goal
    # on the rebound even when the file calls both simply "goal".
    review = kept.own_reviews.get(vmid)
    if review and review.scored_penalties:
        evs = [(*r[:9], True, *r[10:]) if r[3] == "goal" and (r[2], r[6], r[4]) in review.scored_penalties
               else r for r in evs]
    # In the file's order: a side credited must not move two goals of one second.
    clocks = kept.clocks.get(vmid)
    def position(pair):
        r, (half, _, _) = pair
        key = _ev_sort_key((*r[:5], half, *r[6:]))
        if clocks:
            stamp = clocks.get((r[3], r[2], r[6], r[7], r[4]))
            # Never break a reviewed tie by internal team or player ID.
            key = (key[0], stamp.order if stamp and stamp.order is not None else key[1], *key[2:])
        return kept.rank(vmid, r[3], r[4], r[6], half), key
    order = sorted(zip(evs, told), key=position)
    ordered = [(*r[:2], team, *r[3:5], half, *r[6:8], own, *r[9:]) for r, (half, team, own) in order]
    facts = kept.facts.get(vmid)
    if facts is None:
        return ordered
    return normalize_opta_own_goal_teams(ordered, facts.home, facts.away, *facts.final)


_EVENT_FIELDS = ["season_id", "match_id", "seq", "team_id", "event_type", "minute", "period",
                 "player_id", "related_player_id", "is_own_goal", "is_penalty"]


def _event_rows(sid, vmid, ordered):
    return [(sid, vmid, seq, *event[2:10]) for seq, event in enumerate(ordered[:32767], start=1)]


@_again_after_deadlock
def load_events(
    conn,
    path: Path,
    *,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    match_map = _opta_effective_match_map(conn)
    skip_mids = _settled_historical_matches(conn, recent_days, family="events", sync_started_at=sync_started_at)
    if skip_mids:
        match_map = {k: v for k, v in match_map.items() if v[0] not in skip_mids}
    team_map = _opta_team_map(conn)
    player_map = _opta_player_map(conn)
    pf = pq.ParquetFile(path)
    total_rows = 0
    by_match: dict[tuple[int, int, str], list[tuple]] = defaultdict(list)
    observed_goals = defaultdict(list)
    replays = reviewed_replays.Replays()

    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        total_rows += batch.num_rows
        batch = _only_matches(batch, match_map.__contains__)
        cols = batch.to_pydict()
        n = batch.num_rows
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            event = _opta_event(cols, i, team_map, player_map)
            if event is not None:
                if omid in replays.clocks.keys:
                    replays.clocks.observe(omid, event[3], cols, i)
                if event[3] == "goal":
                    reviewed_own_goals.observe(observed_goals, omid, cols, i)
                    replays.goal(omid, cols, i, event[6])
                by_match[(sid, vmid, omid)].append(event)

    selected_entries = list(by_match.items())

    written = 0
    for chunk_start in range(0, len(selected_entries), 1000):
        chunk = selected_entries[chunk_start:chunk_start + 1000]
        rows = []
        touched = set()
        with conn.transaction():
            live_cur_pairs = _lock_and_verify_current_opta_matches(
                conn, {(omid, vmid) for (_sid, vmid, omid), _events in chunk},
            )
            kept = KeptHalves(conn, [(s, m) for (s, m, o), _evs in chunk if (o, m) in live_cur_pairs],
                              "match_events", incoming_goals=observed_goals)
            sheets = replays.sheets(conn, ((s, m, o) for (s, m, o), _ in chunk if (o, m) in live_cur_pairs),
                                    kept.own_reviews, lock=True)
            kept.fixed_duration = {m for m, sheet in sheets.items() if sheet and sheet.result}
            for (sid, vmid, omid), evs in chunk:
                if (omid, vmid) not in live_cur_pairs or not replays.clocks.permits(omid):
                    continue
                evs = _with_kept_halves(evs, kept, vmid, sheets.get(vmid))
                if evs is None or not reviewed_replays.permits(sheets, vmid, evs, kept.facts.get(vmid)):
                    continue
                touched.add((vmid, sid))
                rows.extend(_event_rows(sid, vmid, evs))
            rows = joined_details.preserve_played_lists(conn, "events", rows, touched)
            if rows:
                stat_observations.record_opta(conn, "events", ((r[1], r) for r in rows))
                marked = _mark_family_opta(conn, touched, ("events",))
                event_players: set[int] = set()
                count, changed = _replace_matches(
                    conn, "match_events", _EVENT_FIELDS, rows, event_players=event_players,
                )
                written += count
                changed |= marked
                # The goals say what extra time added to the file's 90-minute score (PN-150).
                settle_extra_time(conn, {(sid_t, mid_t) for mid_t, sid_t in touched if mid_t not in kept.own_reviews},
                                  changed_out=changed)
                # A substitution can narrow an overfull Opta lineup only if eleven starters remain.
                touched_ev_m = sorted(touched)
                changed.update(conn.execute(
                    """WITH touched_m(mid, sid) AS (
                         SELECT * FROM unnest(%s::integer[], %s::smallint[])
                       ),
                       over11_teams AS (
                         SELECT lp.season_id, lp.match_id, lp.team_id, fp.provider, m.source AS match_source,
                                count(*) FILTER (WHERE lp.is_starter) AS starters,
                                EXISTS (
                                  SELECT 1 FROM core.provider_ids pi
                                  WHERE pi.entity_type = 'match' AND pi.provider = 'pitchapi' AND pi.entity_id = lp.match_id
                                ) AS has_pitch
                         FROM touched_m tm
                         JOIN core.lineup_players lp
                           ON lp.season_id = tm.sid AND lp.match_id = tm.mid
                         JOIN core.matches m ON m.id = tm.mid AND m.season_id = tm.sid
                         LEFT JOIN ops.family_provenance fp ON fp.match_id = tm.mid AND fp.family = 'lineups'
                         WHERE lp.team_id IS NOT NULL
                         GROUP BY 1, 2, 3, 4, 5
                         HAVING count(*) FILTER (WHERE lp.is_starter) > 11
                       ),
                       sub_on AS (
                         SELECT DISTINCT ot.season_id, ot.match_id, ot.team_id, e.related_player_id AS player_id
                         FROM over11_teams ot
                         JOIN core.match_events e
                           ON e.season_id = ot.season_id AND e.match_id = ot.match_id
                         WHERE e.event_type = 'substitution' AND e.related_player_id IS NOT NULL
                           AND (e.team_id IS NULL OR e.team_id = ot.team_id)
                       ),
                       candidates AS (
                         SELECT ot.season_id, ot.match_id, ot.team_id, lp.player_id, ot.starters,
                                count(*) OVER (PARTITION BY ot.season_id, ot.match_id, ot.team_id) AS substitutes
                         FROM over11_teams ot
                         JOIN sub_on so
                           ON so.season_id = ot.season_id AND so.match_id = ot.match_id AND so.team_id = ot.team_id
                         JOIN core.lineup_players lp
                           ON lp.season_id = ot.season_id AND lp.match_id = ot.match_id
                          AND lp.team_id = ot.team_id AND lp.player_id = so.player_id
                         LEFT JOIN core.opta_lineup_details d
                           ON d.season_id = lp.season_id AND d.match_id = lp.match_id AND d.player_id = lp.player_id
                         WHERE (ot.provider = 'opta' OR (
                                  ot.provider IS NULL AND ot.match_source = 'opta' AND NOT ot.has_pitch
                                ))
                           AND lp.is_starter AND (NOT ot.has_pitch OR d.player_id IS NOT NULL)
                           AND (d.formation_place IS NULL OR d.formation_place NOT BETWEEN 1 AND 11)
                       )
                       UPDATE core.lineup_players lp
                       SET is_starter = false
                       FROM candidates c
                       WHERE lp.season_id = c.season_id AND lp.match_id = c.match_id
                         AND lp.team_id = c.team_id AND lp.player_id = c.player_id
                         AND lp.is_starter AND c.starters - c.substitutes >= 11
                       RETURNING lp.season_id, lp.match_id""",
                    ([m for m, _s in touched_ev_m], [s for _m, s in touched_ev_m]),
                ).fetchall())
                _publish_matches_tx(conn, changed, event_players=event_players)
    return total_rows, written


_SHOTS_AGG_PENDING_TAG = "_shots_agg_pending"
_PERIOD_JOURNALS = ("kick_periods:", "missing_periods:", "halves:", "load_shots:periods:", "replay_shots:periods:")


def _record_shots_agg_pending_tx(cur, asset_name: str, sid_mids: list[tuple[int, int]]) -> None:
    clean = sorted({(int(s), int(m)) for s, m in sid_mids})
    payload = json.dumps({"sid_mids": [[s, m] for s, m in clean]}, separators=(",", ":"))
    cur.execute(
        """INSERT INTO ops.panna_sync_state(release_tag, asset_name, status, checkpoint, updated_at)
           VALUES (%s, %s, 'pending', %s, now())
           ON CONFLICT (release_tag, asset_name) DO UPDATE
           SET status = 'pending', checkpoint = EXCLUDED.checkpoint, updated_at = now()""",
        (_SHOTS_AGG_PENDING_TAG, asset_name, payload),
    )


def _norm_shot_event_id(raw) -> str | None:
    """Normalize Opta shot `event_id` including finite float-encoded integers (e.g. `1001.0` -> `'1001'` — P0-5)."""
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return str(raw)
    if isinstance(raw, float):
        import math

        if not math.isfinite(raw):
            return None
        if raw.is_integer():
            return str(int(raw))
        return str(raw)
    s = safe_str(raw)
    if not s:
        return None
    if s.endswith(".0") and s[:-2].isdigit():
        return s[:-2]
    return s


def _drain_shots_agg_pending(conn, calc_conn=None, *, chunk_size: int = 200, prefix: str = "") -> int:
    """Rescore period corrections and purge stale imports in PK-ordered chunks.

    Before deleting a match's `agg.shot_xg`, compares stored rows against the latest `agg.xg_models` scoring
    formula: if a match was ALREADY freshly rescored by `xg.refresh` (zero orphan shot_nos AND every valid
    `core.shots` row already carries the exact fresh `model_id` & `xg` within `1e-4`), it is skipped so a
    delayed drain NEVER wipes freshly rescored `agg.shot_xg`!
    """
    from .. import xg as _xg_mod
    from .ownership import _can_delete_agg, _chunked, _delete_agg_pk_ordered, _load_agg_table_pks, _run_agg_tx_with_retry

    rows = conn.execute(
        """SELECT asset_name, checkpoint FROM ops.panna_sync_state
           WHERE release_tag = %s AND status = 'pending' AND starts_with(asset_name, %s)""",
        (_SHOTS_AGG_PENDING_TAG, prefix),
    ).fetchall()
    if not rows:
        return 0
    agg_target = calc_conn or conn
    if not _can_delete_agg(agg_target):
        return 0
    asset_names: list[str] = []
    sid_mids: set[tuple[int, int]] = set()
    period_changes: set[tuple[int, int]] = set()
    for aname, ckpt in rows:
        asset_names.append(aname)
        if not ckpt:
            continue
        try:
            data = json.loads(ckpt)
        except ValueError:
            continue
        periods_only = aname.startswith(_PERIOD_JOURNALS)
        for pair in data.get("sid_mids") or ():
            if isinstance(pair, (list, tuple)) and len(pair) == 2:
                (period_changes if periods_only else sid_mids).add((int(pair[0]), int(pair[1])))
    agg_pks = _load_agg_table_pks(agg_target)
    has_xg_models_tbl = bool(agg_target.execute("SELECT to_regclass('agg.xg_models') IS NOT NULL").fetchone()[0])
    deleted = 0
    all_ok = True
    # Broader imports can be partial. Keep their usual invalidation contract
    # even when an older period journal for the same match is still pending.
    batches = ((refresh, batch) for refresh, pairs in ((False, sid_mids), (True, period_changes - sid_mids))
               for batch in _chunked(sorted(pairs), chunk_size))
    for refresh, batch in batches:
        sids = [s for s, _m in batch]
        mids = [m for _s, m in batch]

        skipped_unknown_model = False

        def _do_del(sids_=sids, mids_=mids, rescore=refresh):
            nonlocal skipped_unknown_model
            if not sids_:
                return 0
            # R2-P1-7 + R3-P1-6: Lock target agg.shot_xg rows PK-ordered FOR UPDATE FIRST, THEN read latest xg_model
            # and verify staleness INSIDE the same tx under held locks; preserve journal if another model version exists!
            locked_any = agg_target.execute(
                """SELECT 1 FROM agg.shot_xg sx
                   WHERE (sx.season_id, sx.match_id) IN (SELECT * FROM unnest(%s::smallint[], %s::integer[]))
                   ORDER BY sx.season_id, sx.match_id, sx.shot_no
                   FOR UPDATE""",
                (sids_, mids_),
            ).fetchall()
            if not locked_any and not rescore:
                return 0
            latest_model = _xg_mod._latest(agg_target) if has_xg_models_tbl else None
            if latest_model is None and has_xg_models_tbl:
                if agg_target.execute("SELECT EXISTS (SELECT 1 FROM agg.xg_models)").fetchone()[0]:
                    skipped_unknown_model = True
                    return 0
            if latest_model is not None:
                # Filter out matches whose agg.shot_xg is ALREADY provably fresh under latest_model!
                params_m = {
                    "model": latest_model[0],
                    "penalty": latest_model[2],
                    **dict(zip(_xg_mod.TERMS, latest_model[3:])),
                    "sids": sids_,
                    "mids": mids_,
                }
                if rescore:
                    # A shoot-out is excluded from xG, but all on-pitch shots
                    # retain their probabilities, even during a delayed retry.
                    matches = defaultdict(list)
                    for sid, mid in zip(sids_, mids_):
                        matches[sid].append(mid)
                    return sum(agg_target.execute(
                        _xg_mod.REFRESH_MATCHES, dict(params_m, season=sid, matches=ids)
                    ).fetchone()[0] for sid, ids in matches.items())
                stale_rows = agg_target.execute(
                    f"""WITH cand(season_id, match_id) AS (
                          SELECT * FROM unnest(%(sids)s::smallint[], %(mids)s::integer[])
                        ),
                        expected AS (
                          SELECT z.season_id, z.match_id, z.shot_no, z.shot_version,
                            {_xg_mod._shot_probability_sql(repair=True)} AS exp_xg
                          FROM (
                            SELECT s.season_id, s.match_id, s.shot_no, s.shot_version,
                                   s.situation IS NOT DISTINCT FROM 'penalty' AS penalty,
                                   coalesce(s.situation::text, 'regular_play') AS situation,
                                   coalesce(s.body_part::text, 'right_foot') AS body,
                                   {_xg_mod._GEOMETRY}
                            {_xg_mod._SHOTS}
                              AND (s.season_id, s.match_id) IN (SELECT season_id, match_id FROM cand)
                          ) z
                          WHERE NOT z.penalty OR %(penalty)s::float8 IS NOT NULL
                        ),
                        stored AS (
                          SELECT sx.season_id, sx.match_id, sx.shot_no, sx.xg, sx.model_id, sx.shot_version
                          FROM agg.shot_xg sx
                          JOIN cand c ON c.season_id = sx.season_id AND c.match_id = sx.match_id
                        )
                        SELECT DISTINCT c.season_id, c.match_id
                        FROM cand c
                        WHERE EXISTS (
                          -- Orphan or wrong-model or drifted stored row
                          SELECT 1 FROM stored st
                          LEFT JOIN expected ex
                            ON ex.season_id = st.season_id AND ex.match_id = st.match_id AND ex.shot_no = st.shot_no
                          WHERE st.season_id = c.season_id AND st.match_id = c.match_id
                            AND (ex.shot_no IS NULL OR st.shot_version IS DISTINCT FROM ex.shot_version
                                 OR st.model_id <> %(model)s OR abs(st.xg - ex.exp_xg) > 1e-4)
                        ) OR EXISTS (
                          -- Missing expected shot row while stored rows exist (partial/stale)
                          SELECT 1 FROM expected ex
                          WHERE ex.season_id = c.season_id AND ex.match_id = c.match_id
                            AND EXISTS (SELECT 1 FROM stored st WHERE st.season_id = c.season_id AND st.match_id = c.match_id)
                            AND NOT EXISTS (
                              SELECT 1 FROM stored st
                              WHERE st.season_id = ex.season_id AND st.match_id = ex.match_id AND st.shot_no = ex.shot_no
                            )
                        )""",
                    params_m,
                ).fetchall()
                if not stale_rows:
                    return 0
                sids_ = [int(r[0]) for r in stale_rows]
                mids_ = [int(r[1]) for r in stale_rows]
            return _delete_agg_pk_ordered(
                agg_target,
                sql.Identifier("agg"),
                sql.Identifier("shot_xg"),
                "sx",
                agg_pks.get("shot_xg"),
                sql.SQL("(sx.season_id, sx.match_id) IN (SELECT * FROM unnest(%s::smallint[], %s::integer[]))"),
                (sids_, mids_),
            )

        ok, cnt = _run_agg_tx_with_retry(agg_target, _do_del, label="shots_agg_purge")
        if not ok or skipped_unknown_model:
            all_ok = False
            break
        deleted += int(cnt or 0)
    if all_ok and asset_names:
        with conn.transaction():
            conn.execute(
                "DELETE FROM ops.panna_sync_state WHERE release_tag = %s AND asset_name = ANY(%s)",
                (_SHOTS_AGG_PENDING_TAG, asset_names),
            )
    return deleted


def _bump_shots_invalidation_tx(conn, touched_sid_mids: list[tuple[int, int]], *, asset_prefix: str = "shots") -> None:
    """Bump core.matches.revision, queue ops.dirty_scopes (before ops.resource_versions!), and journal agg.shot_xg purge (PN-80)."""
    mids = {int(m) for _s, m in touched_sid_mids}
    _bump_matches_tx(conn, mids, calculate=mids)
    _journal_shots_agg_tx(conn, touched_sid_mids, asset_prefix=asset_prefix)


def _journal_shots_agg_tx(conn, sid_mids: list[tuple[int, int]], *, asset_prefix: str) -> None:
    with conn.cursor() as cur:
        _record_shots_agg_pending_tx(cur, f"{asset_prefix}:{min(m for _s, m in sid_mids)}:{uuid.uuid4().hex[:8]}", sid_mids)


def _bump_matches_tx(conn, changed: set[int], *, calculate: set[int], players: set[int] = frozenset(),
                     events: bool = False) -> None:
    """Bump the `changed` matches with their editions and `players`; queue the teams of `calculate` before the versions."""
    mids = sorted(changed)
    conn.execute("UPDATE core.matches SET revision = revision + 1, updated_at = now() WHERE id = ANY(%s)", (mids,))
    m_meta = conn.execute(
        """SELECT competition_season_id, home_team_id, away_team_id, id,
                  CASE WHEN archive_key IS NOT NULL THEN season_id END
           FROM core.matches
           WHERE id = ANY(%s) AND competition_season_id IS NOT NULL""",
        (mids,),
    ).fetchall()
    eds = sorted({int(r[0]) for r in m_meta})
    team_ed_pairs = sorted({
        (int(ed), int(tid))
        for ed, htid, atid, mid, _ in m_meta
        for tid in (htid, atid)
        if tid is not None and mid in calculate
    })
    if team_ed_pairs:
        # R6-P0-1: Enqueue scoped 'team_season' (never 'competition_season' -> STANDINGS_STALE_SQL!).
        conn.execute(
            """INSERT INTO ops.dirty_scopes(scope_kind, player_id, team_id, competition_season_id)
               SELECT 'team_season'::ops.scope_kind, NULL::integer, u.tid, u.ed
               FROM unnest(%s::integer[], %s::integer[]) AS u(ed, tid)
               ON CONFLICT (scope_kind, player_id, team_id, competition_season_id, cohort_id) DO UPDATE
               SET revision = ops.dirty_scopes.revision + 1, queued_at = now()""",
            ([ed for ed, _ in team_ed_pairs], [tid for _, tid in team_ed_pairs]),
        )
    archives = {("archive_season", r[4]) for r in m_meta if r[4] is not None} if events else set()
    ver_pairs = sorted(archives | {("home", 1)} | {("match", m) for m in mids} | {("competition_season", e) for e in eds}
                       | {("player", int(p)) for p in players})
    conn.execute(
        """INSERT INTO ops.resource_versions(resource_kind, resource_id)
           SELECT k::ops.resource_kind, i FROM unnest(%s::text[], %s::integer[]) AS t(k, i)
           ON CONFLICT (resource_kind, resource_id) DO UPDATE
           SET version = ops.resource_versions.version + 1, updated_at = now()""",
        ([k for k, _ in ver_pairs], [i for _, i in ver_pairs]),
    )


def _publish_matches_tx(conn, changed: set[tuple[int, int]], *, event_players: set[int] | None = None) -> None:
    """What a loader has really changed in the (season, match) of `changed`: the matches, their editions, their teams to
    calculate again, and all their players. A file that rewrites its last 60 days every night publishes only what moved."""
    if not changed:
        return
    players = set(event_players or ())
    for sid, mids in _by_season(changed).items():
        players.update(p for p, in conn.execute(
            """SELECT player_id FROM core.player_match_stats WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s)
               UNION SELECT player_id FROM core.lineup_players WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s)""",
            {"sid": sid, "mids": mids}).fetchall())
    mids = {mid for _sid, mid in changed}
    _bump_matches_tx(conn, mids, calculate=mids, players=players, events=event_players is not None)


def _publish_shot_changes_tx(conn, pairs, changed, labels_only, *, asset_prefix, marked=(), players=None,
                             period_changes=frozenset()):
    """The new shots can prove a score or change the side credited for an own goal."""
    facts = changed.union(marked)
    settle_extra_time(conn, pairs, changed_out=facts)
    credited = credit_own_goals(conn, pairs)
    facts.update((sid, mid) for sid, mid in pairs if mid in credited)
    _publish_matches_tx(conn, facts, event_players=players)
    if labels_only - facts:
        _bump_matches_tx(conn, {mid for _, mid in labels_only - facts}, calculate=set())
    if changed - period_changes:
        _journal_shots_agg_tx(conn, sorted(changed - period_changes), asset_prefix=asset_prefix)
    if changed & period_changes:
        # A lineup retry drains only replay_shots, never the main loader.
        _journal_shots_agg_tx(conn, sorted(changed & period_changes), asset_prefix=f"{asset_prefix}:periods")


def _map_body_part(raw: str | None) -> str | None:
    s = (raw or "").strip().lower().replace("_", "").replace(" ", "")
    if not s:
        return None
    if "right" in s:
        return "right_foot"
    if "left" in s:
        return "left_foot"
    if "head" in s:
        return "header"
    return "other"


def _map_situation(raw: str | None) -> str | None:
    """Map Opta/PitchAPI shot situation text to `core.shot_situation` enum (PN-84).

    Handles `openplay`/`regularplay`/`regular` BEFORE penalty checks and matches penalty
    strictly via `'penalty' in s or s == 'pen'` (never substring `'pen'` in `'openplay'`).
    """
    s = (raw or "").strip().lower().replace("_", "").replace("-", "").replace(" ", "")
    if not s:
        return None
    if s in ("openplay", "regularplay", "regular", "open") or "openplay" in s or "regularplay" in s:
        return "regular_play"
    if "corner" in s:
        return "from_corner"
    if "penalty" in s or s == "pen":
        return "penalty"
    if "fast" in s or "counter" in s:
        return "fast_break"
    if "throw" in s:
        return "throw_in_set_piece"
    if "free" in s:
        return "free_kick"
    if "individual" in s:
        return "individual_play"
    if "set" in s:
        return "set_piece"
    if "owngoal" in s:
        return None
    return "regular_play"


def _keep_shot_credits(mid, shots, credits, held):
    """Keep a disputed link only on the unique attempt already credited to that player under the match lock."""
    counts = Counter(s[2] for s in shots)
    restored = list(shots)
    for i, s in enumerate(shots):
        source = s[19]
        if not source or not s[2] or counts[s[2]] != 1:
            continue
        pid = held.get(source[1])
        if same_credit(credits.get((mid, s[2])), pid, s[3], s[5], s[1], s[14]):
            restored[i] = (*s[:6], pid, *s[7:19], None)
    return restored


def _complete_partial_shots(conn, rows, touched):
    """Compare keys within the Opta feed, never against PitchAPI's different event IDs.

    The separate played-list check still protects a published list during a handover.
    """
    from .ownership import _is_opta_owned, _load_match_family_provenance

    incoming, by_season = defaultdict(Counter), defaultdict(set)
    for sid, mid, _no, _team, key, *_ in rows:
        incoming[mid][key] += 1
        by_season[sid].add(mid)
    owners, pitch = _load_match_family_provenance(conn, sorted(incoming))
    held = set()
    for sid, mids in by_season.items():
        mids = {mid for mid in mids if _is_opta_owned(mid, "shots", owners, pitch)}
        if not mids:
            continue
        for mid, key in conn.execute(
            """SELECT match_id,provider_shot_key FROM core.shots
               WHERE season_id=%s AND match_id=ANY(%s)""", (sid, sorted(mids))):
            incoming[mid][key] -= 1
            if not key or incoming[mid][key] < 0:
                held.add((mid, sid))
    touched.difference_update(held)
    return [r for r in rows if (r[1], r[0]) not in held] if held else rows


def load_shot_events(
    conn,
    path: Path,
    *,
    calc_conn=None,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    from .native_identity import withheld_opta_matches

    match_map = _opta_effective_match_map(conn)
    skip_mids = _settled_historical_matches(conn, recent_days, family="shots", sync_started_at=sync_started_at)
    skip_mids = skip_mids | withheld_opta_matches(conn)
    if skip_mids:
        match_map = {k: v for k, v in match_map.items() if v[0] not in skip_mids}
    team_map = _opta_team_map(conn)
    held, disputed = {}, set()
    player_map = _opta_player_map(conn, held=held)
    pf = pq.ParquetFile(path)
    total_rows = 0
    by_match: dict[tuple[int, int, str], list[tuple]] = defaultdict(list)
    penalty_takers = defaultdict(dict)
    clock_sources = defaultdict(dict)

    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        total_rows += batch.num_rows
        batch = _only_matches(batch, match_map.__contains__)
        cols = batch.to_pydict()
        n = batch.num_rows
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            otid = safe_str(cols["team_id"][i])
            opid = safe_str(cols["player_id"][i])
            vtid = team_map.get(otid or "")
            vpid = player_map.get(opid or "")
            source = None if vpid is not None else (otid, opid, cols["player_name"][i] if "player_name" in cols else None)
            if opid in held:
                disputed.add(vmid)
            ev_id = _norm_shot_event_id(cols["event_id"][i]) if "event_id" in cols else None
            minute = safe_smallint(cols["minute"][i])
            second = safe_smallint(cols["second"][i]) if "second" in cols else None
            raw_x = safe_real(cols["x"][i])
            raw_y = safe_real(cols["y"][i])
            xg = safe_real(cols["xg"][i]) if "xg" in cols else None
            xgot = safe_real(cols["xgot"][i]) if "xgot" in cols else None
            raw_gy = safe_real(cols["goalmouth_y"][i]) if "goalmouth_y" in cols else None
            raw_gz = safe_real(cols["goalmouth_z"][i]) if "goalmouth_z" in cols else None
            # PN-79 / OP-02: Scale raw Opta [0..100] coords -> Agonetic 105x68m frame & null (0,0) sentinels!
            x, y, gy, gz = normalize_opta_shot_coords(raw_x, raw_y, raw_gy, raw_gz)
            is_goal = bool(cols["is_goal"][i]) if "is_goal" in cols and cols["is_goal"][i] is not None else False
            type_id = safe_smallint(cols["type_id"][i]) if "type_id" in cols else None
            outcome = _map_shot_outcome(is_goal, type_id)
            is_on_target = None if outcome is None else (outcome in ("goal", "saved"))
            body_part = _map_body_part(safe_str(cols["body_part"][i])) if "body_part" in cols else None
            situation = _map_situation(safe_str(cols["situation"][i])) if "situation" in cols else None
            is_og = bool(cols["is_own_goal"][i]) if "is_own_goal" in cols and cols["is_own_goal"][i] is not None else False
            is_blk = bool(cols["is_blocked"][i]) if "is_blocked" in cols and cols["is_blocked"][i] is not None else None
            if opid and ev_id and situation == "penalty" and minute is not None and minute >= 90:
                penalty_takers[vmid, omid][ev_id] = opid
            if ev_id in shot_boundaries.catalog():
                clock_sources[vmid, omid][ev_id] = otid, opid, situation, is_blk
            elif minute is not None and (((vtid is None or vpid is None) and 45 <= minute <= 57)
                                        or (minute >= 90 and (vtid is None or vpid is None or is_goal or situation == "penalty"))):
                clock_sources[vmid, omid][ev_id] = otid, opid
            row_tup = (
                minute if minute is not None else -1, second, ev_id, vtid, None, minute, vpid, x, y, xg, xgot,
                is_on_target, gy, gz, outcome, situation, body_part, is_blk, is_og, source,
            )
            by_match[(sid, vmid, omid)].append(row_tup)

    selected_entries = list(by_match.items())

    def _sh_sort_key(s: tuple) -> tuple:
        return (
            s[0], s[1] or 0, _opt_str(s[2]), _opt_num(s[3]), _opt_str(s[4]), _opt_num(s[5]),
            _opt_num(s[6]), _opt_num(s[7]), _opt_num(s[8]), _opt_num(s[9]), _opt_num(s[10]),
            bool(s[11]), _opt_num(s[12]), _opt_num(s[13]), _opt_str(s[14]), _opt_str(s[15]),
            _opt_str(s[16]), bool(s[17]), bool(s[18]),
        )

    written = 0
    for chunk_start in range(0, len(selected_entries), 1000):
        chunk = selected_entries[chunk_start:chunk_start + 1000]

        def _write_shots_chunk(chunk_=chunk):
            rows = []
            touched = set()
            live_cur_pairs = _lock_and_verify_current_opta_matches(
                conn, {(omid, vmid) for (_sid, vmid, omid), _shots in chunk_},
            )

            if disputed:
                check = defaultdict(set)
                for (season, match, owner), _ in chunk_:
                    if match in disputed and (owner, match) in live_cur_pairs:
                        check[season].add(match)
                credits = {}
                for season, mids in check.items():
                    credits.update(prior_credits(conn, season, mids))
                chunk_ = [(pair, _keep_shot_credits(pair[1], rows, credits, held) if pair[1] in disputed else rows)
                          for pair, rows in chunk_]
            incoming = {
                m: [(s[2], Row("shot", s[5], s[1], s[3], s[6], None, s[15] == "penalty", s[14] == "goal",
                                    own=s[18], outcome=s[14], x=s[7], y=s[8])) for s in shots]
                for (_, m, o), shots in chunk_ if (o, m) in live_cur_pairs
            }
            kept = KeptHalves(conn, [(s, m) for (s, m, o), _sh in chunk_ if (o, m) in live_cur_pairs], "shots",
                              incoming_shots=incoming,
                              incoming_sources={m: clock_sources.get((m, o)) for (_, m, o), _ in chunk_ if (o, m) in live_cur_pairs})
            book = reviewed_results.reviewed_keys()
            kept.fixed_duration = reviewed_results.applied(conn, [m for o, m in live_cur_pairs if o in book])
            for (sid, vmid, omid), shots in chunk_:
                if (omid, vmid) not in live_cur_pairs:
                    continue
                if vmid in disputed:
                    # A less precise reissue may still describe a previously
                    # credited kick. Require the exact action and stored shot
                    # before keeping the credit. Don't copy the action clock.
                    multiplicity = Counter(s[2] for s in shots)
                    for i, s in enumerate(shots):
                        if s[1] is not None or not s[19] or multiplicity[s[2]] != 1:
                            continue
                        club, actor = s[19][:2]
                        player = held.get(actor)
                        if player is None:
                            continue
                        key, attempt = incoming[vmid][i]
                        known = attempt._replace(player=player)
                        tick = kept.replay_second(vmid, key, known, actor, club)
                        if tick is not None:
                            shots[i] = (*s[:6], player, *s[7:19], None)
                            incoming[vmid][i] = (key, known._replace(second=tick))
                told = {}
                if vmid not in kept.attested:
                    # What settle_shots_by_order adds to these rows (PN-182), before they are compared with the base.
                    told = order_halves([(s[2], s[5], s[1]) for s in shots])
                halves = kept.shots(vmid, incoming[vmid], takers=penalty_takers.get((vmid, omid)),
                                    sources=clock_sources.get((vmid, omid)), whole_file=True)
                if halves is None:
                    continue
                keys = Counter(s[2] for s in shots) if vmid in kept.reviewed else None
                shots = sorted(((*s[:4], half, *s[5:]) for s, half in zip(shots, halves)), key=_sh_sort_key)
                touched.add((vmid, sid))
                for shot_no, s in enumerate(shots, start=1):
                    if shot_no > 32767:
                        break
                    period = s[4] or told.get(s[2])
                    label = taker_label(s[19], kept.reviewed.get(vmid), s[2], s[3], s[5], s[1], period,
                                        s[14], s[18], s[7], s[8], action=goal_action(kept.raw_shots.get(vmid), s[2]),
                                        unique=keys is None or keys[s[2]] == 1)
                    rows.append((sid, vmid, shot_no, s[3], s[2], period, *s[5:19], s[1], *label,
                                 s[19][1] if s[19] else None))
            if "player_name" not in pf.schema_arrow.names:
                rows = _complete_partial_shots(conn, rows, touched)
            rows = reviewed_replays.preserve_shots(conn, kept.fixed_duration, rows, touched, kept.facts)
            rows = joined_details.preserve_played_lists(conn, "shots", rows, touched)
            if not rows:
                return 0
            # Names and report provenance are presentation metadata, not new statistical evidence.
            stat_observations.record_opta(conn, "shots", ((r[1], r[:-3]) for r in rows))
            marked = _mark_family_opta(conn, touched, ("shots",))
            labels_only, period_changes = set(), set()
            cnt, changed = _replace_matches(
                conn, "shots",
                ["season_id", "match_id", "shot_no", "team_id", "provider_shot_key", "period", "minute",
                 "player_id", "x", "y", "xg", "xgot", "is_on_target", "goal_crossed_y", "goal_crossed_z",
                 "outcome", "situation", "body_part", "is_blocked", "is_own_goal", "second",
                 "reported_player_name", "reviewed_scorer", "reported_player_key"],
                rows, rejects_joined_shot=kept.rejects_joined_shot,
                labels_only=labels_only, period_changes=period_changes, preserve_missing_names="player_name" not in pf.schema_arrow.names,
            )
            _publish_shot_changes_tx(conn, {(sid, mid) for mid, sid in touched}, changed, labels_only,
                                     marked=marked, asset_prefix="load_shots", period_changes=period_changes)
            return cnt

        written += _run_tx_with_retry(conn, _write_shots_chunk, label=f"load_shot_events:{chunk_start}")
    _drain_shots_agg_pending(conn, calc_conn=calc_conn)
    return total_rows, written


_REPEATED_SHOT = object()
_STORED_SHOT_DUPLICATES = """
    SELECT match_id, provider_shot_key FROM core.shots
    WHERE season_id = %s AND match_id = ANY(%s)
    GROUP BY match_id, provider_shot_key HAVING count(*) > 1
"""


def _stored_shot_duplicates(conn, matches):
    """Check each bounded batch again under the match locks when applying a repair."""
    by_season = defaultdict(list)
    for sid, mid in matches:
        by_season[sid].append(mid)
    repeated = defaultdict(set)
    for sid, mids in by_season.items():
        for mid, key in conn.execute(_STORED_SHOT_DUPLICATES, (sid, mids)):
            repeated[sid, mid].add(key)
    return repeated


def _merge_shot_repairs(items, repeated):
    """A current event must identify one attempt. Retired match aliases must also agree."""
    current = next((values for _, retired, values in items if not retired), None)
    if current is not None:
        return {key: value for key, value in current.items()
                if value is not _REPEATED_SHOT and key not in repeated}, []
    values = {}
    conflicts = set()
    for _, _, events in items:
        for key, value in events.items():
            if value is _REPEATED_SHOT or values.setdefault(key, value) != value:
                conflicts.add(key)
    for key in conflicts | repeated:
        values.pop(key, None)
    return values, sorted(conflicts)


_KEYED_SHOT_MATCHES = """
    SELECT m.id FROM unnest(%s::integer[]) AS m(id)
    CROSS JOIN LATERAL (
        SELECT 1 FROM core.shots s
        WHERE s.season_id=%s::smallint AND s.match_id=m.id AND s.provider_shot_key ~ '^[0-9]+$'
        LIMIT 1
    ) AS found"""

_SHOT_SENTINELS = """
    SELECT season_id, match_id, provider_shot_key
    FROM core.shots
    WHERE season_id=ANY(%s::smallint[]) AND provider_shot_key ~ '^[0-9]+$'
      AND ((x=0 AND y=0) OR (goal_crossed_y=0 AND goal_crossed_z=0))"""


def _clear_shot_sentinels(conn, pairs):
    by_season = defaultdict(set)
    for sid, mid in pairs:
        by_season[sid].add(mid)
    changed = []
    for sid, mids in sorted(by_season.items()):
        changed.extend(conn.execute(
            """UPDATE core.shots
               SET x = CASE WHEN x=0 AND y=0 THEN NULL ELSE x END,
                   y = CASE WHEN x=0 AND y=0 THEN NULL ELSE y END,
                   goal_crossed_y = CASE WHEN goal_crossed_y=0 AND goal_crossed_z=0 THEN NULL ELSE goal_crossed_y END,
                   goal_crossed_z = CASE WHEN goal_crossed_y=0 AND goal_crossed_z=0 THEN NULL ELSE goal_crossed_z END,
                   updated_at = now()
               WHERE season_id=%s AND match_id=ANY(%s) AND provider_shot_key ~ '^[0-9]+$'
                 AND ((x=0 AND y=0) OR (goal_crossed_y=0 AND goal_crossed_z=0))
               RETURNING season_id, match_id""", (sid, sorted(mids)),
        ).fetchall())
    return changed


def _shot_repair_chunks(conn, path, summary, chunk_size, *, coords):
    """Keep all active and retired observations of one match in the same repair."""
    match_map, retired_keys = _opta_match_map_with_status(conn)
    by_season = defaultdict(set)
    for mid, sid in match_map.values():
        by_season[sid].add(mid)
    keyed = {mid for sid, mids in by_season.items()
             for mid, in conn.execute(_KEYED_SHOT_MATCHES, (sorted(mids), sid))}
    current = {mid for key, (mid, _) in match_map.items() if key not in retired_keys}
    pf = pq.ParquetFile(path)
    schema = set(pf.schema_arrow.names)
    axes = ("x", "y", "goalmouth_y", "goalmouth_z")
    required = {"match_id", "event_id", *(axes if coords else ("situation",))}
    if missing := sorted(required - schema):
        raise ValueError(f"MISSING_REQUIRED_COLUMNS: opta_shot_events missing {missing}")
    # Narrow historical files can repair their own fields, but a key alone
    # cannot prove that the linked provider measured the same attempt.
    joined = set()
    if {"team_id", "player_id", "minute"} <= schema and {"type_id", "is_goal"} & schema:
        joined = joined_details.joined_matches(conn, "shots", keyed & current)
    if joined:
        teams = _opta_team_map(conn)
        players = _opta_player_map(conn)
        required |= schema & {"team_id", "player_id", "minute", "second", "is_goal", "is_own_goal",
                              "type_id", "situation", *axes}
    pending = defaultdict(dict)
    observations = defaultdict(list)
    for batch in pf.iter_batches(batch_size=BATCH_SIZE, columns=sorted(required)):
        cols = batch.to_pydict()
        for i, raw_match in enumerate(cols["match_id"]):
            omid = safe_str(raw_match)
            if not omid or omid not in match_map:
                continue
            mid, sid = match_map[omid]
            retired = omid in retired_keys
            if mid not in keyed or (retired and mid in current):
                continue
            key = _norm_shot_event_id(cols["event_id"][i])
            retain = mid in joined and not retired
            if not retain and (not key or not key.isdigit()):
                continue
            if coords or retain:
                raw = tuple(safe_real(cols[c][i]) if c in cols else None for c in axes)
                point = normalize_opta_shot_coords(*raw)
            if not coords or retain:
                situation = safe_str(cols["situation"][i]) if "situation" in cols else None
                mapped = _map_situation(situation)
            if retain:
                outcome = _map_shot_outcome(
                    bool("is_goal" in cols and cols["is_goal"][i]),
                    safe_smallint(cols["type_id"][i]) if "type_id" in cols else None,
                )
                shot = Row("shot", safe_smallint(cols["minute"][i]),
                           safe_smallint(cols["second"][i]) if "second" in cols else None,
                           teams.get(safe_str(cols["team_id"][i]) or ""),
                           players.get(safe_str(cols["player_id"][i]) or ""),
                           penalty=mapped == "penalty", goal=outcome == "goal",
                           own=bool("is_own_goal" in cols and cols["is_own_goal"][i]),
                           outcome=outcome, x=point[0], y=point[1])
                # Count even attempts without a usable id when checking uniqueness.
                observations[sid, mid, omid].append((key, shot, point, raw, situation))
            if key and key.isdigit():
                values = pending[sid, mid].setdefault((omid, retired), {})
                value = point if coords else (mapped,)
                values[key] = value if key not in values else _REPEATED_SHOT

    ordered = sorted(pending, key=lambda pair: (pair[1], pair[0]))
    summary["matches_scanned"] = len(ordered)
    step = max(1, int(chunk_size))
    for start in range(0, len(ordered), step):
        # The chunk remains intact through every transaction retry.
        chunk = {pair: pending.pop(pair) for pair in ordered[start:start + step]}
        evidence = {(*pair, key): observations.pop((*pair, key)) for pair, sources in chunk.items()
                    for key, _ in sources if (*pair, key) in observations}
        yield start, chunk, evidence


def _keep_repair_details(conn, active, targets, *, coords, lock):
    """Supplement only missing measurements of the same uniquely identified numeric shot."""
    pairs = {(sid, mid) for sid, mid, _ in active}
    known = joined_details.previous(conn, "shots", pairs, lock=lock)
    if not known:
        return
    incoming = {mid: [(key, shot) for key, shot, *_ in shots] for (_, mid, _), shots in active.items()}
    kept = KeptHalves(conn, pairs, "shots", incoming_shots=incoming)
    book = reviewed_results.reviewed_keys()
    kept.fixed_duration = reviewed_results.applied(conn, [m for _, m, o in active if o in book])
    rows = []
    missing = []
    for (sid, mid, _), shots in active.items():
        told = {} if mid in kept.attested else order_halves(
            [(key, shot.minute, shot.second) for key, shot in incoming[mid]]
        )
        for (key, shot, point, raw, situation), half in zip(shots, kept.shots(mid, incoming[mid])):
            row = dict(match_id=mid, provider_shot_key=key, minute=shot.minute, second=shot.second,
                       period=half or told.get(key), team_id=shot.team, player_id=shot.player, outcome=shot.outcome,
                       is_own_goal=shot.own, x=shot.x, y=shot.y, goal_crossed_y=point[2], goal_crossed_z=point[3])
            rows.append(row)
            if key in targets[sid, mid]:
                missing.append((targets[sid, mid], key, row, raw, situation))

    def rejected(row, old):
        return old["provider_shot_key"] != row["provider_shot_key"] or kept.rejects_joined_shot(row, old)

    joined_details.enrich(conn, "shots", known, rows, rejects_joined_shot=rejected)
    for values, key, row, raw, situation in missing:
        if coords:
            # Explicit (0,0) sentinels and invalid coordinates are corrections.
            xy, goal = values[key][:2], values[key][2:]
            if raw[:2] == xy == (None, None):
                xy = row["x"], row["y"]
            goal = tuple(row[c] if v is None and old is None else old for c, v, old in zip(
                ("goal_crossed_y", "goal_crossed_z"), raw[2:], goal
            ))
            if xy == (0, 0):
                xy = (None, None)
            if goal == (0, 0):
                goal = (None, None)
            values[key] = xy + goal
        elif not situation and "situation" in row:
            values[key] = (row["situation"],)


def _shot_repair_targets(conn, chunk, evidence, *, coords, lock):
    """Resolve current keys first. Retired keys must all agree on each measurement."""
    if lock:
        mids = sorted({mid for _, mid in chunk})
        conn.execute("SELECT id FROM core.matches WHERE id=ANY(%s) ORDER BY id FOR NO KEY UPDATE", (mids,))
        live = set(conn.execute(
            """SELECT entity_id, provider_key, NOT is_current FROM core.provider_ids p
               WHERE entity_type='match' AND provider='opta' AND entity_id=ANY(%s)
                 AND (is_current OR NOT EXISTS (
                     SELECT 1 FROM core.provider_ids c
                     WHERE c.entity_type='match' AND c.provider='opta' AND c.entity_id=p.entity_id AND c.is_current
                 ))""", (mids,),
        ).fetchall())
    repeated = _stored_shot_duplicates(conn, chunk)
    targets = {}
    active = {}
    for (sid, mid), sources in chunk.items():
        items = []
        for (omid, retired), keyed in sorted(sources.items()):
            if lock and (mid, omid, retired) not in live:
                continue
            items.append((omid, retired, keyed))
            if (sid, mid, omid) in evidence:
                active[sid, mid, omid] = evidence[sid, mid, omid]
        targets[sid, mid], conflicts = _merge_shot_repairs(items, repeated[sid, mid])
        if lock and conflicts:
            kind = "coord" if coords else "situation"
            record_review(
                conn, "match", "opta", f"retired_shot_{kind}_conflict:{mid}", f"match:{mid}",
                [mid], f"CONFLICTING_RETIRED_SHOT_{kind.upper()}",
                context=f"season={sid};event_ids={','.join(sorted(conflicts)[:10])}"[:500],
            )
    if active:
        _keep_repair_details(conn, active, targets, coords=coords, lock=lock)
    return [(sid, mid, key, *value) for (sid, mid), keyed in targets.items() for key, value in keyed.items()]


@contextmanager
def _shot_repair_file(path, scratch_dir, prefix):
    if path is not None:
        yield path
        return
    from .catalog import classify_asset, discover_github_assets
    from .sync import _materialize_ephemeral

    token = os.environ.get("GITHUB_TOKEN")
    assets = discover_github_assets(token=token, releases=("opta-latest",))
    target = next((a for a in assets if classify_asset(a["release_tag"], a["name"]) == "opta_shot_events"), None)
    if target is None:
        raise RuntimeError("MISSING_PANNADATA_ASSET: opta_shot_events")
    with ExitStack() as cleanup:
        if scratch_dir is None:
            scratch_dir = cleanup.enter_context(tempfile.TemporaryDirectory(prefix=prefix, ignore_cleanup_errors=True))
        path, temporary, _, _ = _materialize_ephemeral(target, Path(scratch_dir), token=token)
        if temporary:
            cleanup.callback(path.unlink, missing_ok=True)
        yield path


def repair_shot_coords(
    conn,
    opta_shot_events_path: Path | None = None,
    *,
    calc_conn=None,
    scratch_dir: Path | None = None,
    dry_run: bool = False,
    chunk_size: int = 500,
) -> dict:
    """Idempotent Parquet-sourced repair for raw [0..100] Opta coordinates in `core.shots` (PN-79 / OP-02 + PN-80 / OP-03).

    Streams authoritative raw [0..100] coordinates from `opta_shot_events.parquet`, computes the exact
    105x68m transform via `normalize_opta_shot_coords`, and updates ONLY Opta-keyed (`^[0-9]+$`) rows
    where stored values `IS DISTINCT FROM` target values — guaranteeing 0 double-scaling across retries!
    """

    summary = {
        "status": "ok",
        "dry_run": dry_run,
        "matches_scanned": 0,
        "matches_updated": 0,
        "rows_updated": 0,
        "sentinel_zeros_nulled": 0,
        "agg_shot_xg_purged": 0,
    }
    with _shot_repair_file(opta_shot_events_path, scratch_dir, "vega-panna-shots-") as path:
        dry_counted_keys: set[tuple[int, int, str]] = set()
        dry_updated_sms: set[tuple[int, int]] = set()
        for start, chunk, evidence in _shot_repair_chunks(
            conn, path, summary, chunk_size, coords=True,
        ):
            if dry_run:
                targets = _shot_repair_targets(conn, chunk, evidence, coords=True, lock=False)
                if not targets:
                    continue
                dry_counted_keys.update(row[:3] for row in targets)
                u_sids, u_mids, u_keys, u_x, u_y, u_gy, u_gz = map(list, zip(*targets))
                diff_rows = conn.execute(
                    """SELECT s.season_id, s.match_id, count(*)::int
                       FROM core.shots s
                       JOIN unnest(%s::smallint[], %s::integer[], %s::text[], %s::real[], %s::real[], %s::real[], %s::real[])
                         AS v(sid, mid, skey, nx, ny, ngy, ngz)
                         ON s.season_id = v.sid AND s.match_id = v.mid AND s.provider_shot_key = v.skey
                       WHERE s.provider_shot_key ~ '^[0-9]+$'
                         AND (s.x, s.y, s.goal_crossed_y, s.goal_crossed_z)
                             IS DISTINCT FROM (v.nx, v.ny, v.ngy, v.ngz)
                       GROUP BY 1, 2""",
                    (u_sids, u_mids, u_keys, u_x, u_y, u_gy, u_gz),
                ).fetchall()
                for ds_, dm_, dc_ in diff_rows:
                    dry_updated_sms.add((int(ds_), int(dm_)))
                summary["matches_updated"] += len(diff_rows)
                summary["rows_updated"] += sum(int(r[2]) for r in diff_rows)
                continue

            def _apply_coord_chunk():
                targets = _shot_repair_targets(conn, chunk, evidence, coords=True, lock=True)
                if not targets:
                    return 0, 0, 0
                u_sids, u_mids, u_keys, u_x, u_y, u_gy, u_gz = map(list, zip(*targets))
                changed_sms = conn.execute(
                    """UPDATE core.shots s
                       SET x = v.nx,
                           y = v.ny,
                           goal_crossed_y = v.ngy,
                           goal_crossed_z = v.ngz,
                           updated_at = now()
                       FROM unnest(%s::smallint[], %s::integer[], %s::text[], %s::real[], %s::real[], %s::real[], %s::real[])
                         AS v(sid, mid, skey, nx, ny, ngy, ngz)
                       WHERE s.season_id = v.sid
                         AND s.match_id = v.mid
                         AND s.provider_shot_key = v.skey
                         AND s.provider_shot_key ~ '^[0-9]+$'
                         AND (s.x, s.y, s.goal_crossed_y, s.goal_crossed_z)
                             IS DISTINCT FROM (v.nx, v.ny, v.ngy, v.ngz)
                       RETURNING s.season_id, s.match_id""",
                    (u_sids, u_mids, u_keys, u_x, u_y, u_gy, u_gz),
                ).fetchall()
                # Also null any remaining Opta (0,0) pitch OR goalmouth sentinels on verified matches!
                zero_sms = _clear_shot_sentinels(conn, zip(u_sids, u_mids))
                touched_sm = sorted({(int(s), int(m)) for s, m in (*changed_sms, *zero_sms)})
                if touched_sm:
                    _bump_shots_invalidation_tx(conn, touched_sm, asset_prefix="repair_shot_coords")
                return len(changed_sms) + len(zero_sms), len(zero_sms), len(touched_sm)

            c_rows, c_zeros, c_matches = _run_tx_with_retry(
                conn, _apply_coord_chunk, label=f"repair_shot_coords:{start}",
            )
            if c_matches:
                summary["rows_updated"] += c_rows
                summary["sentinel_zeros_nulled"] += c_zeros
                summary["matches_updated"] += c_matches

        # Sweep shots absent from the file once per partition. The seasons
        # through 2020 share the archive in core.ensure_season_partitions.
        partitions = conn.execute("SELECT array_agg(id) FROM core.seasons GROUP BY greatest(id, 2020)").fetchall()
        orphan_zero_rows = [
            row for seasons, in partitions for row in conn.execute(_SHOT_SENTINELS, (seasons,))
        ]
        if orphan_zero_rows:
            if dry_run:
                # P2-4 + R2-P2-2a: Exclude rows already counted in Parquet pass AND count orphan-zero matches!
                rem_zeros = [r for r in orphan_zero_rows if (int(r[0]), int(r[1]), str(r[2])) not in dry_counted_keys]
                rem_zero_sms = {(int(r[0]), int(r[1])) for r in rem_zeros} - dry_updated_sms
                summary["sentinel_zeros_nulled"] += len(rem_zeros)
                summary["rows_updated"] += len(rem_zeros)
                summary["matches_updated"] += len(rem_zero_sms)
            else:
                orphan_matches = sorted({(sid, mid) for sid, mid, _ in orphan_zero_rows})
                step = max(1, int(chunk_size))
                for start in range(0, len(orphan_matches), step):
                    def _apply_zero_chunk(pairs=orphan_matches[start:start + step]):
                        conn.execute("SELECT id FROM core.matches WHERE id=ANY(%s) ORDER BY id FOR NO KEY UPDATE",
                                     (sorted(mid for _, mid in pairs),))
                        z_sms = _clear_shot_sentinels(conn, pairs)
                        touched_z = sorted({(int(s), int(m)) for s, m in z_sms})
                        if touched_z:
                            _bump_shots_invalidation_tx(conn, touched_z, asset_prefix="repair_shot_zeros")
                        return len(z_sms), len(touched_z)

                    z_cnt, z_m_cnt = _run_tx_with_retry(
                        conn, _apply_zero_chunk, label=f"repair_shot_zeros:{start}",
                    )
                    if z_m_cnt:
                        summary["sentinel_zeros_nulled"] += z_cnt
                        summary["rows_updated"] += z_cnt
                        summary["matches_updated"] += z_m_cnt

        if not dry_run:
            summary["agg_shot_xg_purged"] = _drain_shots_agg_pending(conn, calc_conn=calc_conn)
        return summary


def repair_shot_situations(
    conn,
    opta_shot_events_path: Path | None = None,
    *,
    calc_conn=None,
    scratch_dir: Path | None = None,
    dry_run: bool = False,
    chunk_size: int = 500,
) -> dict:
    """Idempotent Parquet-sourced repair for Opta `core.shots.situation` (PN-84).

    Streams authoritative `["match_id", "event_id", "situation"]` from `opta_shot_events.parquet`,
    computes `expected_situation = _map_situation(...)`, updates ONLY Opta-keyed (`^[0-9]+$`) rows
    where `core.shots.situation IS DISTINCT FROM expected_situation` (zero touch on PitchAPI `^s_` shots!),
    bumps `core.matches.revision` + queues `ops.dirty_scopes` + invalidates stale `agg.shot_xg` via
    `_drain_shots_agg_pending`. 100% idempotent (2nd run reports 0 updates).
    """

    summary = {
        "status": "ok",
        "dry_run": dry_run,
        "matches_scanned": 0,
        "matches_updated": 0,
        "rows_updated": 0,
        "agg_shot_xg_purged": 0,
    }
    with _shot_repair_file(opta_shot_events_path, scratch_dir, "vega-panna-shot-sit-") as path:
        for start, chunk, evidence in _shot_repair_chunks(
            conn, path, summary, chunk_size, coords=False,
        ):
            if dry_run:
                targets = _shot_repair_targets(conn, chunk, evidence, coords=False, lock=False)
                if not targets:
                    continue
                u_sids, u_mids, u_keys, u_sits = map(list, zip(*targets))
                diff_rows = conn.execute(
                    """SELECT s.season_id, s.match_id, count(*)::int
                       FROM core.shots s
                       JOIN unnest(%s::smallint[], %s::integer[], %s::text[], %s::text[])
                         AS v(sid, mid, skey, exp_sit)
                         ON s.season_id = v.sid AND s.match_id = v.mid AND s.provider_shot_key = v.skey
                       WHERE s.provider_shot_key ~ '^[0-9]+$'
                         AND s.situation IS DISTINCT FROM v.exp_sit::core.shot_situation
                       GROUP BY 1, 2""",
                    (u_sids, u_mids, u_keys, u_sits),
                ).fetchall()
                summary["matches_updated"] += len(diff_rows)
                summary["rows_updated"] += sum(int(r[2]) for r in diff_rows)
                continue

            def _apply_sit_chunk():
                targets = _shot_repair_targets(conn, chunk, evidence, coords=False, lock=True)
                if not targets:
                    return 0, 0
                u_sids, u_mids, u_keys, u_sits = map(list, zip(*targets))
                changed_sms = conn.execute(
                    """UPDATE core.shots s
                       SET situation = v.exp_sit::core.shot_situation,
                           updated_at = now()
                       FROM unnest(%s::smallint[], %s::integer[], %s::text[], %s::text[])
                         AS v(sid, mid, skey, exp_sit)
                       WHERE s.season_id = v.sid
                         AND s.match_id = v.mid
                         AND s.provider_shot_key = v.skey
                         AND s.provider_shot_key ~ '^[0-9]+$'
                         AND s.situation IS DISTINCT FROM v.exp_sit::core.shot_situation
                       RETURNING s.season_id, s.match_id""",
                    (u_sids, u_mids, u_keys, u_sits),
                ).fetchall()
                touched_sm = sorted({(int(s), int(m)) for s, m in changed_sms})
                if touched_sm:
                    _bump_shots_invalidation_tx(conn, touched_sm, asset_prefix="repair_shot_situations")
                return len(changed_sms), len(touched_sm)

            c_rows, c_matches = _run_tx_with_retry(
                conn, _apply_sit_chunk, label=f"repair_shot_situations:{start}",
            )
            if c_matches:
                summary["rows_updated"] += c_rows
                summary["matches_updated"] += c_matches

        if not dry_run:
            summary["agg_shot_xg_purged"] = _drain_shots_agg_pending(conn, calc_conn=calc_conn)
        return summary


def load_shot_aggregates(
    conn,
    path: Path,
    *,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    match_map = _opta_effective_match_map(conn)
    candidate_settled = _settled_historical_matches(conn, recent_days, sync_started_at=sync_started_at)
    checked_present: dict[int, bool] = {}
    team_map = _opta_team_map(conn)
    player_map = _opta_player_map(conn)
    pf = pq.ParquetFile(path)
    total_rows = 0
    written = 0
    stat_cols = [
        "minutes_played", "total_shots", "shots_on_target", "shots_off_target", "shots_blocked",
        "shots_inside_box", "shots_outside_box", "shots_box_centre", "shots_box_left", "shots_box_right",
        "shots_right_foot", "shots_left_foot", "shots_header", "goals", "goals_inside_box",
        "shots_open_play", "shots_corner", "shots_penalty", "big_chance_created", "big_chance_missed",
        "big_chance_scored",
    ]
    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        n = batch.num_rows
        total_rows += n
        if candidate_settled:
            raw_mids = _match_keys(batch)
            _probe_batch_settled_presence(conn, "opta_shot_aggregates", raw_mids, match_map, candidate_settled, checked_present)
            if not any((omid := safe_str(m)) and omid in match_map and not checked_present.get(match_map[omid][0]) for m in raw_mids):
                continue
        batch = _only_matches(batch, lambda key: key in match_map and not checked_present.get(match_map[key][0]))
        cols, n = batch.to_pydict(), batch.num_rows
        raw_rows = []
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            vpid = player_map.get(safe_str(cols["player_id"][i]) or "")
            if not vpid:
                continue
            vtid = team_map.get(safe_str(cols["team_id"][i]) or "")
            vals = [safe_smallint(cols[c][i]) if c in cols else None for c in stat_cols]
            raw_rows.append((omid, (sid, vmid, vtid, vpid, *vals)))
        if raw_rows:
            def _write_aggregates_batch(raw_rows=raw_rows):
                live_pairs = _lock_and_verify_current_opta_matches(
                    conn, {(omid, r[1]) for omid, r in raw_rows},
                )
                rows = [r for omid, r in raw_rows if (omid, r[1]) in live_pairs]
                changed: set[tuple[int, int]] = set()
                count = _copy_upsert(
                    conn, "opta_shot_aggregates",
                    ["season_id", "match_id", "team_id", "player_id", *stat_cols],
                    rows,
                    ["season_id", "match_id", "player_id"],
                    returning_col=("season_id", "match_id"),
                    return_rowcount=True,
                    changed_out=changed,
                )
                _publish_matches_tx(conn, changed)
                return count

            written += _run_tx_with_retry(conn, _write_aggregates_batch, label=f"load_shot_aggregates:{total_rows}")
    return total_rows, written


def _record_stats_candidates(conn, pf, matches, teams, pmap):
    """Keep stats-only discoveries retryable without changing any lineup verdict."""
    from .native_identity import native_holds

    fields = ["match_id", "team_id", "player_id"]
    if not matches or not set(fields).issubset(pf.schema_arrow.names):
        return
    unknown = set()
    for batch in pf.iter_batches(batch_size=BATCH_SIZE, columns=fields):
        cols = _only_matches(batch, matches.__contains__).to_pydict()
        for mid, team, raw in zip(*(cols[k] for k in fields)):
            key = safe_str(raw)
            if key and key not in pmap and safe_str(mid) in matches and safe_str(team) in teams:
                unknown.add(key)
    if not unknown:
        return
    unknown.difference_update(native_holds(conn, "player").blocked_keys)
    conn.execute("""
        INSERT INTO ops.native_identity_candidates(entity_type,provider_key,candidate_ids,reason)
        SELECT 'player',k,'{}'::integer[],'unconfirmed_lineup' FROM unnest(%s::text[]) u(k)
        WHERE NOT EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='player'
                          AND p.provider='opta' AND p.provider_key=u.k)
        ORDER BY k ON CONFLICT DO NOTHING
    """, (sorted(unknown),))


def _protect_pending_minutes(conn, match_map, pmap):
    """Keep independent stats on a disputed player's games, even if a
    subsequent Opta file omits the player or splits teammates across batches.
    Provenance belongs to the whole fixture, not just the player row.
    """
    from .native_identity import INDEPENDENT_MINUTES_SQL

    waiting = {pid for key, ids in conn.execute("""
        SELECT provider_key,candidate_ids FROM ops.native_identity_candidates
        WHERE entity_type='player' AND cardinality(candidate_ids)>0
    """) if key not in pmap for pid in ids}
    if not waiting:
        return match_map
    protected = set()
    for sid, games in _games_by_season(match_map.values()).items():
        for pos in range(0, len(games), 512):
            protected.update(mid for mid, _, pid, _ in conn.execute(
                INDEPENDENT_MINUTES_SQL, (sid, games[pos:pos+512])) if pid in waiting)
    return {key: pair for key, pair in match_map.items() if pair[0] not in protected}


def _appearance_batches(pf, match_map, superseded=None, *, select_batch=None, columns=None):
    """The same match filter in both passes. Count every input row, even an earlier version of a player."""
    offset = 0
    for raw in pf.iter_batches(batch_size=BATCH_SIZE, columns=columns):
        batch = select_batch(raw) if select_batch else _only_matches(raw, match_map.__contains__)
        if superseded is not None:
            stale = superseded[offset:offset + batch.num_rows]
            offset += batch.num_rows
            if 1 in stale:
                batch = batch.filter([not flag for flag in stale])
        yield raw.num_rows, batch


def _player_stat_plan(pf, match_map, team_map, pmap, *, family="player_stats", select_batch=None):
    """Select the final appearance per player before computing coverage or any team total.

    Both scans use the same match filter. Offsets count those rows, regardless of record batch boundaries.
    Only the narrow first pass needs a row index. Release it before reading the full stats columns.
    """
    stats = family == "player_stats"
    fields = ("match_id", "player_id")
    if family != "xmetrics":
        fields += ("team_id",)
    if stats:
        fields += ("minsPlayed", "touches", "progressiveCarries", "successfulFinalThirdEntries")
    columns = [field for field in fields if field in pf.schema_arrow.names]
    superseded = bytearray(pf.metadata.num_rows)
    carries, entries = set(), set()
    if "player_id" not in columns or (family != "xmetrics" and "team_id" not in columns):
        return superseded, carries, entries

    # A match has only a few dozen players. Keep references to the mapped IDs and compact
    # row offsets, not a tuple and a dictionary entry for each of millions of appearances.
    last = defaultdict(lambda: ([], array("I")))
    if stats:
        has_carry, has_entry = bytearray(len(superseded)), bytearray(len(superseded))
    start = 0
    for _, batch in _appearance_batches(pf, match_map, select_batch=select_batch, columns=columns):
        if not batch.num_rows:
            continue
        data = batch.to_pydict()
        for i in range(batch.num_rows):
            if family != "xmetrics" and not team_map.get(safe_str(data["team_id"][i]) or ""):
                continue
            player = safe_str(data["player_id"][i])
            if not player:
                continue
            mid, _ = match_map[safe_str(data["match_id"][i])]
            pid = pmap.get(player)
            offset = start + i
            if stats:
                prog = "progressiveCarries" in data and (safe_smallint(data["progressiveCarries"][i]) or 0) > 0
                third = "successfulFinalThirdEntries" in data and (safe_smallint(data["successfulFinalThirdEntries"][i]) or 0) > 0
                minutes = safe_smallint(data["minsPlayed"][i]) if "minsPlayed" in data else None
                if not pid or ((minutes or 0) <= 0 and ("touches" not in data or safe_smallint(data["touches"][i]) is None)):
                    # Evidence of coverage does not require the player to have a public identity.
                    if prog:
                        carries.add(mid)
                    if third:
                        entries.add(mid)
                    continue
                has_carry[offset], has_entry[offset] = prog, third
            elif not pid:
                continue
            players, offsets = last[mid]
            if pid in players:
                slot = players.index(pid)
                superseded[offsets[slot]] = 1
                offsets[slot] = offset
            else:
                players.append(pid)
                offsets.append(offset)
        start += batch.num_rows
    if not stats:
        return superseded, carries, entries
    for mid, (_, offsets) in last.items():
        if any(has_carry[i] for i in offsets):
            carries.add(mid)
        if any(has_entry[i] for i in offsets):
            entries.add(mid)
    return superseded, carries, entries


_TEAM_TOTALS = (
    ("total_shots", "totalScoringAtt"),
    ("shots_on_target", "ontargetScoringAtt"),
    ("shots_off_target", "shotOffTarget"),
    ("blocked_shots", "blockedScoringAtt"),
    ("shots_woodwork", "hitWoodwork"),
    ("shots_inside_box", "attemptsIbox"),
    ("shots_outside_box", "attemptsObox"),
    ("big_chances_missed", "bigChanceMissed"),
    ("passes", "totalPass"),
    ("accurate_passes", "accuratePass"),
    ("own_half_passes", "totalBackZonePass"),
    ("opposition_half_passes", "totalFwdZonePass"),
    ("long_balls_accurate", "accurateLongBalls"),
    ("accurate_crosses", "accurateCross"),
    ("touches_opp_box", "touchesInOppBox"),
    ("corners", "cornerTaken"),
    ("offsides", "totalOffside"),
    ("throw_ins", "totalThrows"),
    ("tackles", "totalTackle"),
    ("interceptions", "interception"),
    ("clearances", "totalClearance"),
    ("shot_blocks", "outfielderBlock"),
    ("keeper_saves", "saves"),
    ("duels_won", "duelWon"),
    ("aerials_won", "aerialWon"),
    ("dribbles_succeeded", "wonContest"),
    ("fouls", "fouls"),
    ("yellow_cards", "yellowCard"),
    ("red_cards", "redCard"),
    ("poss_won_att_3rd", "possWonAtt3rd"),
    ("poss_won_mid_3rd", "possWonMid3rd"),
    ("poss_won_def_3rd", "possWonDef3rd"),
    ("recoveries", "ballRecovery"),
    ("final_third_entries", "finalThirdEntries"),
    ("penalty_area_entries", "penAreaEntries"),
)


def load_player_stats(
    conn,
    path: Path,
    bio_map: dict[str, dict],
    country_cache: set[str],
    *,
    reep_index=None,
    recover_identities: bool = False,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    match_map = _opta_effective_match_map(conn)
    # Same identity scope as load_lineups. Keep settled facts out of the write pass.
    identity_matches = match_map if recover_identities else None
    skip_mids = _settled_historical_matches(conn, recent_days, family="player_stats", sync_started_at=sync_started_at)
    if skip_mids:
        match_map = {k: v for k, v in match_map.items() if v[0] not in skip_mids}
    aliases = {}
    team_map = _opta_team_map(conn, aliases=aliases)
    extra_db_cols = set(_table_columns(conn, "core", "opta_player_match_extra")) - {
        "season_id", "match_id", "team_id", "player_id", "updated_at",
    }

    pf = pq.ParquetFile(path)
    src_cols = [f.name for f in pf.schema_arrow]
    extra_pairs = []
    seen_sn: set[str] = set()
    for sc in src_cols:
        if sc in OPTA_PLAYER_STATS_HEADER or sc in OPTA_TO_PLAYER_STATS:
            continue
        sn = camel_to_snake(sc)
        if sn in extra_db_cols and sn not in seen_sn:
            extra_pairs.append((sc, sn))
            seen_sn.add(sn)
    tracks_disputes = "game_started" in seen_sn and "disputed_starter" in _table_columns(conn, "core", "opta_lineup_details")

    pms_target_cols = [
        "season_id", "match_id", "team_id", "player_id", "position_id",
        *OPTA_TO_PLAYER_STATS.values(),
        "passes_into_final_third",
        "accurate_crosses_total", "aerials_total", "ground_duels_won", "ground_duels_total", "defensive_actions",
    ]
    adv_target_cols = [
        "season_id", "match_id", "team_id", "player_id", "minutes_played",
        "passes", "passes_into_box", "key_passes", "assists", "through_balls", "crosses",
        "carries", "progressive_carries", "take_ons", "take_ons_won", "dispossessed",
        "second_assists", "tackles", "interceptions", "blocks", "clearances",
        "duels_won", "aerials", "aerials_won", "claims", "claims_won", "sweeper_actions", "launches",
    ]

    # Only the verified lineup path may authorize native player claims. A
    # shorter stats file cannot clear a transfer, participation or name veto.
    if conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL").fetchone()[0]:
        pmap = _opta_player_map(conn)
        _record_stats_candidates(conn, pf, identity_matches if recover_identities else match_map, team_map, pmap)
        match_map = _protect_pending_minutes(conn, match_map, pmap)
    else:
        pmap = _reconcile_players_two_pass(conn, pf, identity_matches if recover_identities else match_map,
                                           team_map, bio_map, country_cache, reep_index=reep_index)
    # Include both PitchAPI-annotated GKs (core.players.position_id) and Opta-only GKs who started at slot 11.
    gk_player_ids = {
        int(r[0])
        for r in conn.execute(
            """SELECT id FROM core.players WHERE position_id IN (0, 11)
               UNION
               SELECT DISTINCT player_id FROM core.lineup_players WHERE position_id = 11"""
        ).fetchall()
    }
    pms_items = list(OPTA_TO_PLAYER_STATS.items())

    total_rows = 0
    written = 0
    # Accumulate team match stats across batches per (season_id, match_id, team_id)
    team_agg: dict[tuple[int, int, int], dict[str, int]] = {}
    team_agg_omids: dict[tuple[int, int, int], set[str]] = defaultdict(set)
    team_formations: dict[tuple[int, int, int], str] = {}

    superseded, match_has_prog_carries, match_has_f3_entries = _player_stat_plan(pf, match_map, team_map, pmap)
    for read, batch in _appearance_batches(pf, match_map, superseded):
        total_rows += read
        if not batch.num_rows:
            continue
        cols, n = batch.to_pydict(), batch.num_rows
        eligible_idx = []
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            vtid = team_map.get(safe_str(cols["team_id"][i]) or "") if "team_id" in cols else None
            opid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
            if not opid or not vtid:
                continue
            eligible_idx.append((i, omid, vmid, sid, vtid, opid))
        if not eligible_idx:
            continue

        def _write_pms_batch(elig=eligible_idx, cols_=cols):
            sides = {}
            live_pairs = _lock_and_verify_current_opta_matches(
                conn, {(omid, vmid) for _i, omid, vmid, _s, _t, _p in elig}, sides=sides, aliases=aliases,
            )
            live_sm = sorted({(sid, vmid) for _i, omid, vmid, sid, _t, _p in elig if (omid, vmid) in live_pairs})
            lp_pos_map: dict[tuple[int, int, int], int] = {}
            if live_sm:
                for s_id, m_id, p_id, lp_pos in conn.execute(
                    """SELECT lp.season_id, lp.match_id, lp.player_id, lp.position_id
                       FROM core.lineup_players lp
                       JOIN unnest(%s::smallint[], %s::integer[]) AS k(sid, mid)
                         ON lp.season_id = k.sid AND lp.match_id = k.mid
                       WHERE lp.position_id IS NOT NULL""",
                    ([s for s, _ in live_sm], [m for _, m in live_sm]),
                ).fetchall():
                    lp_pos_map[(int(s_id), int(m_id), int(p_id))] = int(lp_pos)
            pms_rows = []
            pms_pos_mins: dict[tuple[int, int, int], int] = {}
            non_gk_keys: set[tuple[int, int, int]] = set()
            extra_rows = []
            adv_rows = []
            pms_touched = set()
            adv_touched = set()
            batch_team_agg: dict[tuple[int, int, int], dict[str, int]] = {}
            batch_team_agg_omids: dict[tuple[int, int, int], set[str]] = defaultdict(set)
            batch_team_formations: dict[tuple[int, int, int], str] = {}

            for i, omid, vmid, sid, vtid, opid in elig:
                if (omid, vmid) not in live_pairs:
                    continue
                # Player and team figures, including the formation, must join
                # the same historical team as the fixture and its lineup.
                slot = sides.get((vmid, vtid))
                if slot is not None:
                    vtid = slot[1]
                vpid = pmap.get(opid)
                if not vpid:
                    continue
                pos_raw = safe_str(cols_["position"][i]) if "position" in cols_ else None
                pos_side_raw = safe_str(cols_["position_side"][i]) if "position_side" in cols_ else None
                sub_pos_raw = safe_str(cols_["sub_position"][i]) if "sub_position" in cols_ else None
                fm_raw = safe_str(cols_["team_formation"][i]) if "team_formation" in cols_ else None
                pos_id = opta_position_id(pos_raw, pos_side_raw, sub_pos_raw, formation=fm_raw)
                g = lambda name: safe_smallint(cols_[name][i]) if name in cols_ else None

                mins_played = g("minsPlayed")
                touches = g("touches")
                # PN-39: Skip unused bench substitutes (minsPlayed NULL/0 and touches NULL); they belong only in lineup_players.
                if (mins_played is None or mins_played <= 0) and touches is None:
                    continue
                is_measured = bool(mins_played and mins_played > 0 and touches is not None)
                lp_pos = lp_pos_map.get((sid, vmid, vpid))
                # Never let PitchAPI's occasional unknown-line sub code 0 override an explicit Opta outfield position.
                if lp_pos == 0 and pos_id is not None and pos_id not in (0, 11):
                    eff_pos = pos_id
                else:
                    eff_pos = lp_pos if lp_pos is not None else pos_id
                has_pos_gk_action = any(
                    (g(oc) or 0) > 0
                    for oc in ("saves", "savedIbox", "divingSave", "totalHighClaim", "punches", "accurateKeeperSweeper", "penaltySave")
                )
                is_gk = (
                    (eff_pos == 11)
                    or (pos_id in (0, 11))
                    or has_pos_gk_action
                    or (eff_pos == 0 and (vpid in gk_player_ids or pos_id is None))
                    or (eff_pos is None and vpid in gk_player_ids)
                )

                # PN-38 + GH #379: Fill Opta's sparse omitted NULL counting stats to 0 for active measured appearances,
                # and never copy Opta's outfield team goalsConceded or GK columns onto non-GK rows.
                mapped = []
                for opta_col, target_col in pms_items:
                    if target_col in OPTA_GK_ZERO_COLS and not is_gk:
                        mapped.append(None)
                        continue
                    val = g(opta_col)
                    if val is None and is_measured:
                        if target_col in OPTA_OUTFIELD_ZERO_COLS or (is_gk and target_col in OPTA_GK_ZERO_COLS):
                            val = 0
                    mapped.append(val)
                if not is_gk:
                    non_gk_keys.add((sid, vmid, vpid))
                else:
                    non_gk_keys.discard((sid, vmid, vpid))

                total_cross = g("totalCross")
                if total_cross is None and is_measured:
                    total_cross = 0
                aer_w, aer_l = g("aerialWon"), g("aerialLost")
                aer_tot = (aer_w or 0) + (aer_l or 0) if is_measured or aer_w is not None or aer_l is not None else None
                duel_w, duel_l = g("duelWon"), g("duelLost")
                gduel_w = max(0, (duel_w or 0) - (aer_w or 0)) if is_measured or duel_w is not None else None
                gduel_tot = (max(0, (duel_w or 0) + (duel_l or 0) - (aer_tot or 0))
                             if is_measured or duel_w is not None or duel_l is not None else None)
                tkl, intr, clr, blk = g("totalTackle"), g("interception"), g("totalClearance"), g("outfielderBlock")
                def_act = ((tkl or 0) + (intr or 0) + (clr or 0) + (blk or 0)
                           if is_measured or any(x is not None for x in (tkl, intr, clr, blk)) else None)

                f3_entries = g("successfulFinalThirdEntries")
                if f3_entries is None and is_measured and vmid in match_has_f3_entries:
                    f3_entries = 0

                pms_rows.append((sid, vmid, vtid, vpid, pos_id, *mapped, f3_entries, total_cross, aer_tot, gduel_w, gduel_tot, def_act))
                if mins_played is not None and mins_played > 0:
                    prev_m_pos = pms_pos_mins.get((sid, vmid, vpid), 0)
                    if mins_played > prev_m_pos:
                        pms_pos_mins[(sid, vmid, vpid)] = mins_played
                pms_touched.add((vmid, sid))
                if extra_pairs:
                    extra_rows.append((sid, vmid, vtid, vpid, *(g(sc) for sc, _ in extra_pairs)))

                # PN-81 / OP-04 + PC-3 (GH #401): Only write core.player_match_advanced & stamp advanced_players='ok'
                # when >= 1 raw Opta advanced metric is genuinely non-NULL; restore progressive_carries=0 when
                # measured and carries are tracked (either player has carries != NULL or match has progressiveCarries > 0).
                raw_carries = g("carries")
                raw_prog_carries = g("progressiveCarries")
                prog_carries = (
                    0
                    if (raw_prog_carries is None and is_measured and (raw_carries is not None or vmid in match_has_prog_carries))
                    else raw_prog_carries
                )
                passing = (
                    g("totalPass"), g("penAreaEntries"), g("totalAttAssist"), g("goalAssist"), g("totalThroughBall"),
                )
                contests = (g("totalContest"), g("wonContest"), g("dispossessed"), g("secondGoalAssist"))
                keeping = (g("totalHighClaim"), g("goodHighClaim"), g("totalKeeperSweeper"), g("totalLaunches"))
                raw_adv_vals = (
                    *passing, g("totalCross"), raw_carries, raw_prog_carries, *contests,
                    tkl, intr, blk, clr, duel_w, aer_w, aer_l, *keeping,
                )
                if any(v is not None for v in raw_adv_vals):
                    adv_rows.append((
                        sid, vmid, vtid, vpid, mins_played,
                        *passing, total_cross, raw_carries, prog_carries, *contests,
                        tkl, intr, blk, clr, duel_w, aer_tot, aer_w, *keeping,
                    ))
                    adv_touched.add((vmid, sid))

                # Team-level totals (staged locally so a deadlock retry NEVER double-counts!)
                tk = (sid, vmid, vtid)
                batch_team_agg_omids[tk].add(omid)
                acc = batch_team_agg.setdefault(tk, defaultdict(int))
                if is_measured and slot is not None:
                    acc["_players"] += 1
                    acc["_minutes"] += mins_played
                else:
                    acc["_incomplete"] += 1
                for tcol, ocol in _TEAM_TOTALS:
                    v = g(ocol)
                    if v is not None:
                        acc[tcol] += v
                if "team_formation" in cols_:
                    fm = safe_str(cols_["team_formation"][i])
                    if fm and tk not in batch_team_formations:
                        batch_team_formations[tk] = fm

            if not pms_rows:
                return 0, batch_team_agg, batch_team_agg_omids, batch_team_formations
            # PN-38 + PC-3 (GH #401): Preserve PitchAPI fine-grained tactical position_id and calibrated passes_into_final_third
            written_players = set()
            _copy_upsert(
                conn, "player_match_stats", pms_target_cols, pms_rows,
                ["season_id", "match_id", "player_id"],
                coalesce_update=True,
                preserve_cols={"position_id", "passes_into_final_third"},
                returning_col=("season_id", "match_id", "player_id"),
                changed_out=written_players,
            )
            # Codex PR#405-T2: Allow Opta re-ingestion to refresh passes_into_final_third on Opta-only matches
            # (where no current PitchAPI match link exists) so inferred zeros are not frozen forever.
            if "passes_into_final_third" in pms_target_cols:
                f3_idx = pms_target_cols.index("passes_into_final_third")
                sid_idx = pms_target_cols.index("season_id")
                mid_idx = pms_target_cols.index("match_id")
                pid_idx = pms_target_cols.index("player_id")
                f3_updates = [
                    (row[sid_idx], row[mid_idx], row[pid_idx], row[f3_idx])
                    for row in pms_rows
                    if row[f3_idx] is not None
                ]
                if f3_updates:
                    written_players.update(conn.execute(
                        """UPDATE core.player_match_stats s
                           SET passes_into_final_third = u.val,
                               updated_at = now()
                           FROM unnest(%s::smallint[], %s::integer[], %s::integer[], %s::smallint[]) AS u(sid, mid, pid, val)
                           WHERE s.season_id = u.sid
                             AND s.match_id = u.mid
                             AND s.player_id = u.pid
                             AND s.passes_into_final_third IS DISTINCT FROM u.val
                             AND NOT EXISTS (
                               SELECT 1 FROM core.provider_ids pa
                               WHERE pa.entity_type = 'match' AND pa.provider = 'pitchapi'
                                 AND pa.is_current AND pa.entity_id = s.match_id
                             )
                           RETURNING s.season_id, s.match_id, s.player_id""",
                        (
                            [u[0] for u in f3_updates],
                            [u[1] for u in f3_updates],
                            [u[2] for u in f3_updates],
                            [u[3] for u in f3_updates],
                        ),
                    ).fetchall())
            # GH #379: Self-heal any pre-existing polluted GK columns on Opta-owned non-GK rows during re-runs.
            if non_gk_keys:
                sorted_ngk = sorted(non_gk_keys)
                written_players.update(conn.execute(
                    """UPDATE core.player_match_stats s
                       SET saves = NULL,
                           saves_inside_box = NULL,
                           diving_saves = NULL,
                           high_claims = NULL,
                           punches = NULL,
                           sweeper_actions = NULL,
                           goals_conceded = NULL,
                           penalties_saved = NULL,
                           updated_at = now()
                       FROM unnest(%s::smallint[], %s::integer[], %s::integer[]) AS u(sid, mid, pid)
                       WHERE s.season_id = u.sid
                         AND s.match_id = u.mid
                         AND s.player_id = u.pid
                         AND NOT EXISTS (
                           SELECT 1 FROM core.provider_ids pa
                           WHERE pa.entity_type = 'match' AND pa.provider = 'pitchapi'
                             AND pa.is_current AND pa.entity_id = s.match_id
                         )
                         AND coalesce(s.saves, 0) = 0
                         AND coalesce(s.saves_inside_box, 0) = 0
                         AND coalesce(s.diving_saves, 0) = 0
                         AND coalesce(s.high_claims, 0) = 0
                         AND coalesce(s.punches, 0) = 0
                         AND coalesce(s.sweeper_actions, 0) = 0
                         AND coalesce(s.penalties_saved, 0) = 0
                         AND coalesce(s.shootout_penalties_saved, 0) = 0
                         AND coalesce(s.xgot_faced, 0) = 0
                         AND coalesce(s.goals_prevented, 0) = 0
                         AND NOT EXISTS (
                           SELECT 1 FROM core.shots sh
                           WHERE sh.season_id = s.season_id AND sh.match_id = s.match_id AND sh.keeper_id = s.player_id
                         )
                         AND (
                           s.goals_conceded IS NOT NULL
                           OR s.saves IS NOT NULL
                           OR s.saves_inside_box IS NOT NULL
                           OR s.diving_saves IS NOT NULL
                           OR s.high_claims IS NOT NULL
                           OR s.punches IS NOT NULL
                           OR s.sweeper_actions IS NOT NULL
                           OR s.penalties_saved IS NOT NULL
                         )
                       RETURNING s.season_id, s.match_id, s.player_id""",
                    (
                        [k[0] for k in sorted_ngk],
                        [k[1] for k in sorted_ngk],
                        [k[2] for k in sorted_ngk],
                    ),
                ).fetchall())
            if extra_pairs and extra_rows:
                _copy_upsert(
                    conn, "opta_player_match_extra",
                    ["season_id", "match_id", "team_id", "player_id", *(sn for _, sn in extra_pairs)],
                    extra_rows,
                    ["season_id", "match_id", "player_id"],
                    returning_col=("season_id", "match_id", "player_id"),
                    changed_out=written_players,
                )
            if adv_rows:
                _copy_upsert(conn, "player_match_advanced", adv_target_cols, adv_rows, ["season_id", "match_id", "player_id"],
                             coalesce_update=True, returning_col=("season_id", "match_id", "player_id"), changed_out=written_players)
            changed = _mark_family_opta(conn, pms_touched, ("player_stats",), observations=(pms_target_cols, pms_rows))
            if adv_touched:
                changed |= _mark_family_opta(conn, adv_touched, ("advanced_players",), observations=(adv_target_cols, adv_rows))
            # PN-91 (P1 #6): Synchronize opta_lineup_details.minutes_played STRICTLY from rows in THIS Opta batch
            # that affirmatively had minsPlayed > 0 (NEVER joining unrelated teammates' pre-existing phantom PMS rows!)
            if pms_pos_mins:
                pos_items = sorted(pms_pos_mins.items())
                written_players.update(conn.execute(
                    """UPDATE core.opta_lineup_details o
                       SET minutes_played = u.mins, updated_at = now()
                       FROM unnest(%s::smallint[], %s::integer[], %s::integer[], %s::smallint[]) AS u(sid, mid, pid, mins)
                       WHERE o.season_id = u.sid
                         AND o.match_id = u.mid
                         AND o.player_id = u.pid
                         AND o.minutes_played = 0
                       RETURNING o.season_id, o.match_id, o.player_id""",
                    (
                        [k[0] for k, _m in pos_items],
                        [k[1] for k, _m in pos_items],
                        [k[2] for k, _m in pos_items],
                        [m for _k, m in pos_items],
                    ),
                ).fetchall())
            # Astra P2: Bump the versions of the changed matches, their players and home inside write tx so conditional
            # scouting GETs never serve stale 304 ETags after real daily stats ingest!
            changed.update(row[:2] for row in written_players)
            if tracks_disputes:
                written_players.update(_settle_disputed_starters(conn, changed))
            _publish_matches_tx(conn, changed)
            return len(written_players), batch_team_agg, batch_team_agg_omids, batch_team_formations

        batch_writ, b_team_agg, b_team_omids, b_team_fms = _run_tx_with_retry(
            conn, _write_pms_batch, label=f"load_player_stats:{total_rows}",
        )
        written += batch_writ
        for tk, b_acc in b_team_agg.items():
            dst = team_agg.setdefault(tk, defaultdict(int))
            for k_col, val in b_acc.items():
                dst[k_col] += val
        for tk, omids_set in b_team_omids.items():
            team_agg_omids[tk].update(omids_set)
        for tk, fm in b_team_fms.items():
            if tk not in team_formations:
                team_formations[tk] = fm

    # Flush aggregated team_match_stats & lineup formations in bounded match chunks (Fable P2: avoids locking all matches at once!)
    if team_agg:
        tms_cols = ["season_id", "match_id", "team_id", "period", *(t for t, _ in _TEAM_TOTALS), "accurate_passes_pct"]
        sparse = {t for t, o in _TEAM_TOTALS if o in src_cols and OPTA_TO_PLAYER_STATS.get(o) in OPTA_OUTFIELD_ZERO_COLS}
        by_vmid: dict[int, list[tuple[tuple[int, int, int], dict]]] = defaultdict(list)
        for tk, acc in team_agg.items():
            by_vmid[tk[1]].append((tk, acc))
        sorted_vmids = sorted(by_vmid.keys())
        for chunk_start in range(0, len(sorted_vmids), 500):
            chunk_vmids = sorted_vmids[chunk_start:chunk_start + 500]
            chunk_items = [item for vmid in chunk_vmids for item in by_vmid[vmid]]

            def _write_tms_chunk(c_items=chunk_items):
                live_team_pairs = _lock_and_verify_current_opta_matches(
                    conn,
                    {(omid, tk[1]) for tk, _acc in c_items for omid in team_agg_omids.get(tk, ())},
                )
                # Only a complete Opta-only sheet can turn an omitted count into a team zero.
                # A partial feed or independent team figures must retain the existing value.
                candidates = {tk for tk, acc in c_items
                              if acc.get("_players", 0) >= 11 and not acc.get("_incomplete")
                              and all((oid, tk[1]) in live_team_pairs for oid in team_agg_omids[tk])}
                minutes = dict(conn.execute(
                    """SELECT m.id, 11 * CASE WHEN m.home_score_et IS NULL AND m.away_score_et IS NULL THEN 90 ELSE 120 END
                       FROM core.matches m
                       WHERE m.id=ANY(%s) AND m.source='opta' AND m.status='finished'
                         AND NOT EXISTS (
                           SELECT 1 FROM core.provider_ids p
                           WHERE p.entity_type='match' AND p.provider='pitchapi' AND p.entity_id=m.id
                         )
                         AND NOT EXISTS (
                           SELECT 1 FROM ops.stat_observations s
                           WHERE s.match_id=m.id AND s.family='team_stats' AND s.provider='pitchapi'
                         )""", (sorted({mid for _, mid, _ in candidates}),)
                ).fetchall()) if candidates and sparse else {}
                tms_rows = []
                touched_teams = set()
                live_formations = []
                for (sid, vmid, vtid), acc in c_items:
                    if not any((omid, vmid) in live_team_pairs for omid in team_agg_omids.get((sid, vmid, vtid), ())):
                        continue
                    touched_teams.add((vmid, sid))
                    p_tot, p_acc = acc.get("passes", 0), acc.get("accurate_passes", 0)
                    pct = (100.0 * p_acc / p_tot) if p_tot > 0 else None
                    row = [sid, vmid, vtid, "all"]
                    full = ((sid, vmid, vtid) in candidates and vmid in minutes and acc["_minutes"] >= minutes[vmid])
                    for c in tms_cols[4:-1]:
                        val = acc.get(c, 0 if full and c in sparse else None)
                        row.append(min(val, 32767) if val is not None else None)
                    row.append(pct)
                    tms_rows.append(tuple(row))
                    fm = team_formations.get((sid, vmid, vtid))
                    if fm:
                        live_formations.append(((sid, vmid, vtid), fm))
                if tms_rows:
                    changed: set[tuple[int, int]] = set()
                    _copy_upsert(conn, "team_match_stats", tms_cols, tms_rows, ["season_id", "match_id", "team_id", "period"],
                                 coalesce_update=True, returning_col=("season_id", "match_id"), changed_out=changed)
                    if live_formations:
                        # PN-81 / OP-04: Never clobber PitchAPI's formation while claiming only team_stats!
                        changed.update(conn.execute(
                            """UPDATE core.lineups AS l
                               SET formation = coalesce(v.fm, l.formation), updated_at = now()
                               FROM unnest(%s::smallint[], %s::integer[], %s::integer[], %s::text[]) AS v(sid, mid, tid, fm)
                               WHERE l.season_id = v.sid AND l.match_id = v.mid AND l.team_id = v.tid
                                 AND (
                                   l.formation IS NULL
                                   OR EXISTS (
                                     SELECT 1 FROM ops.family_provenance fp
                                     WHERE fp.match_id = l.match_id AND fp.family = 'lineups' AND fp.provider = 'opta'
                                   )
                                 )
                                 AND l.formation IS DISTINCT FROM coalesce(v.fm, l.formation)
                               RETURNING l.season_id, l.match_id""",
                            (
                                [k[0] for k, _ in live_formations],
                                [k[1] for k, _ in live_formations],
                                [k[2] for k, _ in live_formations],
                                [fm for _, fm in live_formations],
                            ),
                        ).fetchall())
                    changed |= _mark_family_opta(conn, touched_teams, ("team_stats",), observations=(tms_cols, tms_rows))
                    _publish_matches_tx(conn, changed)

            _run_tx_with_retry(conn, _write_tms_chunk, label=f"load_player_stats_tms:{chunk_start}")

    return total_rows, written


# Renew every played row's timestamp, but publish only changes to measured
# figures. Clearing an outfield placeholder is not a new keeper measurement.
_PLAYER_XMETRICS = """
WITH latest AS (
  SELECT DISTINCT ON (match_id, player_id) *
  FROM pg_temp._panna_xm_pms
  WHERE season_id=%(sid)s
  ORDER BY match_id, player_id, _stage_ord DESC
), evidence AS (
  SELECT d.*,
         (fp.provider='opta' AND NOT EXISTS (
            SELECT 1 FROM core.provider_ids pa
            WHERE pa.entity_type='match' AND pa.provider='pitchapi' AND pa.is_current AND pa.entity_id=d.match_id
         )) AS opta_owned,
         (lp.position_id=11 OR s.position_id=11
          OR lower(od.position)='goalkeeper' OR lower(od.sub_position)='goalkeeper'
          OR (coalesce(lp.position_id, s.position_id)=0
              AND coalesce(s.position_id,0) IN (0,11) AND coalesce(pl.position_id,0) IN (0,11))
          OR (coalesce(lp.position_id, s.position_id) IS NULL AND (
                pl.position_id IN (0,11) OR EXISTS (
                  SELECT 1 FROM core.seasons hist
                  WHERE EXISTS (
                    SELECT 1 FROM core.lineup_players prior
                    WHERE prior.season_id=hist.id AND prior.player_id=d.player_id AND prior.position_id=11
                  )
                )
              ))
          OR greatest(s.saves, s.diving_saves, s.high_claims, s.punches, s.saves_inside_box,
                      s.sweeper_actions, s.penalties_saved, s.shootout_penalties_saved, d.xgot_faced)>0
          OR d.goals_prevented<>0) AS keeper,
         (coalesce(s.saves,0)=0 AND coalesce(s.diving_saves,0)=0 AND coalesce(s.high_claims,0)=0
          AND coalesce(s.punches,0)=0 AND coalesce(s.saves_inside_box,0)=0 AND coalesce(s.sweeper_actions,0)=0
          AND coalesce(s.penalties_saved,0)=0 AND coalesce(s.shootout_penalties_saved,0)=0
          AND coalesce(s.xgot_faced,0)=0 AND coalesce(s.goals_prevented,0)=0) AS empty_keeper_stats
  FROM latest d
  JOIN core.matches m ON m.id=d.match_id
  JOIN core.player_match_stats s
    ON s.season_id=%(sid)s AND s.match_id=d.match_id AND s.player_id=d.player_id
  LEFT JOIN ops.family_provenance fp ON fp.match_id=d.match_id AND fp.family='player_stats'
  LEFT JOIN core.lineup_players lp
    ON lp.season_id=%(sid)s AND lp.match_id=d.match_id AND lp.player_id=d.player_id
  LEFT JOIN LATERAL (
    SELECT o.position, o.sub_position FROM core.opta_lineup_details o
    WHERE o.season_id=%(sid)s AND o.match_id=d.match_id AND o.player_id=d.player_id
      AND (m.source='opta' OR EXISTS (
        SELECT 1 FROM core.provider_ids p
        WHERE p.entity_type='match' AND p.provider='opta' AND p.is_current AND p.entity_id=d.match_id
      ))
    LIMIT 1
  ) od ON true
  LEFT JOIN core.players pl ON pl.id=d.player_id
  WHERE s.minutes_played>0
), patched AS (
  UPDATE core.player_match_stats t
  SET xg=CASE WHEN v.opta_owned THEN coalesce(v.xg, t.xg) ELSE coalesce(t.xg, v.xg) END,
      npxg=CASE WHEN v.opta_owned THEN coalesce(v.npxg, t.npxg) ELSE coalesce(t.npxg, v.npxg) END,
      xgot=CASE WHEN v.opta_owned THEN coalesce(v.xgot, t.xgot) ELSE coalesce(t.xgot, v.xgot) END,
      xa=CASE WHEN v.opta_owned THEN coalesce(v.xa, t.xa) ELSE coalesce(t.xa, v.xa) END,
      goals_prevented=CASE
        WHEN v.keeper AND v.opta_owned THEN coalesce(v.goals_prevented, t.goals_prevented)
        WHEN v.keeper THEN coalesce(t.goals_prevented, v.goals_prevented)
        WHEN v.opta_owned AND v.empty_keeper_stats THEN NULL
        ELSE t.goals_prevented END,
      xgot_faced=CASE
        WHEN v.keeper AND v.opta_owned THEN coalesce(v.xgot_faced, t.xgot_faced)
        WHEN v.keeper THEN coalesce(t.xgot_faced, v.xgot_faced)
        WHEN v.opta_owned AND v.empty_keeper_stats THEN NULL
        ELSE t.xgot_faced END,
      updated_at=now()
  FROM evidence v
  WHERE t.season_id=%(sid)s AND t.match_id=v.match_id AND t.player_id=v.player_id AND t.minutes_played>0
  RETURNING WITH (OLD AS prev, NEW AS curr)
    curr.season_id, curr.match_id,
    (prev.xg, prev.npxg, prev.xgot, prev.xa, prev.goals_prevented, prev.xgot_faced)
      IS DISTINCT FROM
    (curr.xg, curr.npxg, curr.xgot, curr.xa, coalesce(curr.goals_prevented, prev.goals_prevented),
     coalesce(curr.xgot_faced, prev.xgot_faced)) AS changed
)
SELECT DISTINCT season_id, match_id FROM patched WHERE changed
"""


@_again_after_deadlock
def load_xmetrics(
    conn,
    path: Path,
    *,
    recent_days: int | None = None,
    sync_started_at=None,
) -> tuple[int, int]:
    match_map = _opta_effective_match_map(conn)
    candidate_settled = _settled_historical_matches(conn, recent_days, sync_started_at=sync_started_at)
    checked_present: dict[int, bool] = {}
    team_map = _opta_team_map(conn)
    player_map = _opta_player_map(conn)
    pf = pq.ParquetFile(path)
    xm_cols = [
        ("minutes", safe_real), ("xg", safe_real), ("npxg", safe_real), ("xgot", safe_real), ("xa", safe_real),
        ("ibox_xg", safe_real), ("obox_xg", safe_real), ("goals_minus_xg", safe_real), ("npg_minus_npxg", safe_real),
        ("goals_minus_xgot", safe_real), ("placement_added", safe_real), ("xgot_placement", safe_real),
        ("targeting", safe_real), ("gsaa", safe_real), ("gsaa_per90", safe_real), ("xgot_faced", safe_real),
        ("goals_conceded", safe_smallint), ("passes_attempted", safe_smallint), ("passes_completed", safe_smallint),
        ("sum_xpass", safe_real), ("xpass_overperformance", safe_real), ("xpass_avg", safe_real),
        ("key_passes", safe_smallint), ("assists", safe_smallint), ("shots", safe_smallint),
        ("shots_on_target", safe_smallint), ("goals", safe_smallint), ("penalty_goals", safe_smallint),
        ("ibox_goals", safe_smallint), ("obox_goals", safe_smallint), ("chains_involved", safe_smallint),
        ("chain_actions", safe_smallint), ("successful_chains", safe_smallint), ("chain_goals", safe_smallint),
        ("chain_starts", safe_smallint), ("chain_xg", safe_real), ("aerial_woe", safe_real),
        ("aerial_poss_woe", safe_real), ("takeon_woe", safe_real), ("tackle_poss_woe", safe_real),
        ("containment_woe", safe_real),
    ]
    positions = {key: i for i, (key, _) in enumerate(xm_cols)}
    player_patch = [positions[key] for key in ("xg", "npxg", "xgot", "xa", "gsaa", "xgot_faced")]
    total_rows = 0
    written = 0
    # P1-7 + R2-P1-4b + R4-P1-5 + R5-P1-2 + R6-P1-1/2: Deduplicate per (sid, vmid, vpid) (matching
    # opta_player_xmetrics PK) keeping last row's team_id and metrics BEFORE summing into team_xg, AND track
    # every touched (sid, vmid) so Opta-only column-independent stale xG resets are 100% crash-idempotent
    # while preserving shot-backed opponent xg/xgot!
    player_xm_contrib: dict[tuple[int, int, int], tuple[int, float | None, float | None, float | None]] = {}
    team_xg_omids: dict[tuple[int, int, int], set[str]] = defaultdict(set)
    touched_xm_matches: dict[tuple[int, int], set[str]] = defaultdict(set)

    def current_rows(batch):
        if candidate_settled:
            _probe_batch_settled_presence(conn, "opta_player_xmetrics", _match_keys(batch), match_map,
                                          candidate_settled, checked_present)
        return _only_matches(batch, lambda key: key in match_map and not checked_present.get(match_map[key][0]))

    superseded, _, _ = _player_stat_plan(pf, match_map, team_map, player_map, family="xmetrics", select_batch=current_rows)
    for read, batch in _appearance_batches(pf, match_map, superseded, select_batch=current_rows):
        total_rows += read
        if not batch.num_rows:
            continue
        cols, n = batch.to_pydict(), batch.num_rows
        raw_xm = []
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            vpid = player_map.get(safe_str(cols["player_id"][i]) or "")
            if not vpid:
                continue
            vtid = team_map.get(safe_str(cols["team_id"][i]) or "")
            vals = [fn(cols[c][i]) if c in cols else None for c, fn in xm_cols]
            xg, npxg, xgot, xa, gsaa, xgot_f = (vals[pos] for pos in player_patch)
            raw_xm.append((
                omid,
                (sid, vmid, vtid, vpid, *vals),
                (sid, vmid, vtid, vpid, xg, npxg, xgot, xa, gsaa, xgot_f),
            ))
        if raw_xm:
            with conn.transaction():
                live_pairs = _lock_and_verify_current_opta_matches(
                    conn, {(omid, xm_r[1]) for omid, xm_r, _p in raw_xm},
                )
                xm_rows = []
                pms_patch = []
                for omid, xm_r, p_r in raw_xm:
                    if (omid, xm_r[1]) not in live_pairs:
                        continue
                    xm_rows.append(xm_r)
                    pms_patch.append(p_r)
                    sid_, vmid_, vtid_, vpid_, xg_, npxg_, xgot_, _xa_, _gsaa_, _xgf_ = p_r
                    touched_xm_matches[(sid_, vmid_)].add(omid)
                    if vtid_:
                        team_xg_omids[(sid_, vmid_, vtid_)].add(omid)
                        player_xm_contrib[(sid_, vmid_, vpid_)] = (vtid_, xg_, npxg_, xgot_)
                    else:
                        # R3-P1-5: Later duplicate row with NULL/unmapped team_id clears prior contribution!
                        player_xm_contrib.pop((sid_, vmid_, vpid_), None)
                if not xm_rows:
                    continue
                changed: set[tuple[int, int]] = set()
                written += _copy_upsert(
                    conn, "opta_player_xmetrics",
                    ["season_id", "match_id", "team_id", "player_id", *(c for c, _ in xm_cols)],
                    xm_rows,
                    ["season_id", "match_id", "player_id"],
                    returning_col=("season_id", "match_id"),
                    return_rowcount=True,
                    changed_out=changed,
                )
                with conn.cursor() as cur:
                    cur.execute("DROP TABLE IF EXISTS pg_temp._panna_xm_pms")
                    cur.execute(
                        """CREATE TEMP TABLE _panna_xm_pms (
                             _stage_ord bigint GENERATED ALWAYS AS IDENTITY,
                             season_id smallint NOT NULL,
                             match_id integer NOT NULL,
                             player_id integer NOT NULL,
                             xg real,
                             npxg real,
                             xgot real,
                             xa real,
                             goals_prevented real,
                             xgot_faced real
                           ) ON COMMIT DROP"""
                    )
                    with cur.copy(
                        "COPY pg_temp._panna_xm_pms (season_id, match_id, player_id, xg, npxg, xgot, xa, goals_prevented, xgot_faced) FROM STDIN"
                    ) as copy:
                        for sid_, vmid_, _vtid, vpid_, xg_, npxg_, xgot_, xa_, gsaa_, xgot_f_ in pms_patch:
                            copy.write_row((sid_, vmid_, vpid_, xg_, npxg_, xgot_, xa_, gsaa_, xgot_f_))
                    for sid in sorted({row[0] for row in pms_patch}):
                        changed.update(cur.execute(_PLAYER_XMETRICS, {"sid": sid}).fetchall())
                _publish_matches_tx(conn, changed)

    team_xg: dict[tuple[int, int, int], list[float | None]] = {}
    for (sid_, vmid_, _vpid_), (vtid_, xg_, npxg_, xgot_) in player_xm_contrib.items():
        tk = (sid_, vmid_, vtid_)
        # PN-82 / OP-05: Track None vs 0.0 per metric so all-NULL player metrics never fabricate 0.0!
        acc = team_xg.setdefault(tk, [None, None, None])
        for idx, val in enumerate((xg_, npxg_, xgot_)):
            if val is not None:
                acc[idx] = val if acc[idx] is None else (acc[idx] + val)

    by_xg_vmid: dict[int, list[tuple[tuple[int, int, int], list[float | None]]]] = defaultdict(list)
    for tk, vals in team_xg.items():
        if vals[0] is None and vals[1] is None and vals[2] is None:
            continue
        by_xg_vmid[tk[1]].append((tk, vals))
    by_touched_vmid: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for sm in sorted(touched_xm_matches.keys()):
        by_touched_vmid[sm[1]].append(sm)

    sorted_xg_vmids = sorted(by_touched_vmid)
    for chunk_start in range(0, len(sorted_xg_vmids), 500):
        chunk_vmids = sorted_xg_vmids[chunk_start:chunk_start + 500]
        chunk_items = [item for vmid in chunk_vmids for item in by_xg_vmid.get(vmid, ())]
        chunk_touched = [sm for vmid in chunk_vmids for sm in by_touched_vmid[vmid]]
        chunk_omid_pairs = {(omid, sm[1]) for sm in chunk_touched for omid in touched_xm_matches[sm]}
        with conn.transaction():
            live_tx_pairs = _lock_and_verify_current_opta_matches(conn, chunk_omid_pairs)
            # PN-82 / OP-05: Mirror player_match_stats's opta_owned guard on team_match_stats so
            # calibrated PitchAPI team xg/npxg/xgot are NEVER overwritten on PitchAPI-linked matches!
            opta_owned_mids = {
                int(r[0])
                for r in conn.execute(
                    """SELECT fp.match_id
                       FROM ops.family_provenance fp
                       WHERE fp.match_id = ANY(%s)
                         AND fp.family = 'team_stats'
                         AND fp.provider = 'opta'
                         AND NOT EXISTS (
                           SELECT 1 FROM core.provider_ids pa
                           WHERE pa.entity_type = 'match' AND pa.provider = 'pitchapi'
                             AND pa.is_current AND pa.entity_id = fp.match_id
                         )""",
                    (chunk_vmids,),
                ).fetchall()
            }
            opta_rows = []
            pitch_preserve_rows = []
            for (sid, vmid, vtid), v in chunk_items:
                if not any((omid, vmid) in live_tx_pairs for omid in team_xg_omids.get((sid, vmid, vtid), ())):
                    continue
                row_tup = (sid, vmid, vtid, "all", v[0], v[1], v[2])
                if vmid in opta_owned_mids:
                    opta_rows.append(row_tup)
                else:
                    pitch_preserve_rows.append(row_tup)
            upsert_changed_mids: set[int] = set()
            for group, policy in (
                (opta_rows, {"coalesce_update": True}),
                (pitch_preserve_rows, {"preserve_cols": {"xg", "npxg", "xgot"}}),
            ):
                if group:
                    _copy_upsert(
                        conn, "team_match_stats",
                        ["season_id", "match_id", "team_id", "period", "xg", "npxg", "xgot"],
                        group,
                        ["season_id", "match_id", "team_id", "period"],
                        returning_col="match_id", changed_out=upsert_changed_mids, **policy,
                    )
            # R6-P1-1 + R6-P1-2 + R7-P1-2: Unified crash-idempotent Opta-only stale-team xG reconciliation
            # across every touched Opta-owned match: for any column with 0 non-NULL core.opta_player_xmetrics
            # rows, converge xg/xgot to the exact core.shots sum (or NULL if no shots, untouched when already
            # equal within 1e-4!) and reset npxg to NULL! Never touches PitchAPI-linked matches.
            reconciled_mids: set[int] = set()
            live_opta_touched = [
                (sid, vmid)
                for sid, vmid in chunk_touched
                if vmid in opta_owned_mids
                and any((omid, vmid) in live_tx_pairs for omid in touched_xm_matches.get((sid, vmid), ()))
            ]
            if live_opta_touched:
                # R8-P1-2: Reconcile NULL -> known shot sums too!
                reconciled_mids = {
                    int(r[0])
                    for r in conn.execute(
                        """WITH targets AS (
                             SELECT k.season_id, k.match_id
                             FROM unnest(%s::smallint[], %s::integer[]) AS k(season_id, match_id)
                           ),
                           base AS (
                             SELECT t.season_id, t.match_id, t.team_id, t.xg, t.npxg, t.xgot,
                                    EXISTS (
                                      SELECT 1 FROM core.opta_player_xmetrics ox
                                      WHERE ox.season_id = t.season_id AND ox.match_id = t.match_id
                                        AND ox.team_id = t.team_id AND ox.xg IS NOT NULL
                                    ) AS has_ox_xg,
                                    EXISTS (
                                      SELECT 1 FROM core.opta_player_xmetrics ox
                                      WHERE ox.season_id = t.season_id AND ox.match_id = t.match_id
                                        AND ox.team_id = t.team_id AND ox.npxg IS NOT NULL
                                    ) AS has_ox_npxg,
                                    EXISTS (
                                      SELECT 1 FROM core.opta_player_xmetrics ox
                                      WHERE ox.season_id = t.season_id AND ox.match_id = t.match_id
                                        AND ox.team_id = t.team_id AND ox.xgot IS NOT NULL
                                    ) AS has_ox_xgot,
                                    (
                                      SELECT sum(sh.xg)::real FROM core.shots sh  -- PN-138: no shoot-out kick
                                      WHERE sh.season_id = t.season_id AND sh.match_id = t.match_id
                                        AND sh.period IS DISTINCT FROM 'penalties'
                                        AND sh.team_id = t.team_id AND sh.xg IS NOT NULL
                                    ) AS sh_xg,
                                    (
                                      SELECT sum(sh.xgot)::real FROM core.shots sh
                                      WHERE sh.season_id = t.season_id AND sh.match_id = t.match_id
                                        AND sh.period IS DISTINCT FROM 'penalties'
                                        AND sh.team_id = t.team_id AND sh.xgot IS NOT NULL
                                    ) AS sh_xgot
                             FROM core.team_match_stats t
                             JOIN targets k ON k.season_id = t.season_id AND k.match_id = t.match_id
                             WHERE t.period = 'all'
                           ),
                           flags AS (
                             SELECT season_id, match_id, team_id, sh_xg, sh_xgot,
                                    (NOT has_ox_xg AND (
                                      ((xg IS NULL) <> (sh_xg IS NULL))
                                      OR (xg IS NOT NULL AND sh_xg IS NOT NULL AND abs(xg - sh_xg) > 1e-4)
                                    )) AS fix_xg,
                                    (NOT has_ox_npxg AND npxg IS NOT NULL) AS fix_npxg,
                                    (NOT has_ox_xgot AND (
                                      ((xgot IS NULL) <> (sh_xgot IS NULL))
                                      OR (xgot IS NOT NULL AND sh_xgot IS NOT NULL AND abs(xgot - sh_xgot) > 1e-4)
                                    )) AS fix_xgot
                             FROM base
                           )
                           UPDATE core.team_match_stats t
                           SET xg = CASE WHEN f.fix_xg THEN f.sh_xg ELSE t.xg END,
                               npxg = CASE WHEN f.fix_npxg THEN NULL ELSE t.npxg END,
                               xgot = CASE WHEN f.fix_xgot THEN f.sh_xgot ELSE t.xgot END,
                               updated_at = now()
                           FROM flags f
                           WHERE t.season_id = f.season_id
                             AND t.match_id = f.match_id
                             AND t.team_id = f.team_id
                             AND t.period = 'all'
                             AND (f.fix_xg OR f.fix_npxg OR f.fix_xgot)
                           RETURNING t.match_id""",
                        (
                            [k[0] for k in live_opta_touched],
                            [k[1] for k in live_opta_touched],
                        ),
                    ).fetchall()
                }
            changed_tms_mids = {int(m) for m in upsert_changed_mids} | reconciled_mids
            if changed_tms_mids:
                conn.execute(
                    "SELECT id FROM core.matches WHERE id=ANY(%s) ORDER BY id FOR NO KEY UPDATE",
                    (sorted(changed_tms_mids),),
                )
                _bump_matches_tx(conn, changed_tms_mids, calculate=changed_tms_mids)
    return total_rows, written


# ---------------------------------------------------------------------------
# BLOC C: Full Opta Event-Stream Actions (events_<competition>.parquet)
# ---------------------------------------------------------------------------

_ACTION_COLS = ("event_id", "match_id", "ordinal", "team_id", "player_id", "x", "y", "end_x", "end_y", "season_id", "type_code",
                "period_code", "minute", "second", "outcome_code", "qualifiers", "source_team_key", "source_player_key")


def _copy_actions(conn, table: str, rows: list[tuple]) -> None:
    with conn.cursor() as cur, cur.copy(f"COPY {table} ({', '.join(_ACTION_COLS)}) FROM STDIN") as copy:
        for r in rows:
            copy.write_row(r)


def _same_actions(conn, rows: list[tuple], pairs: set[tuple[int, int]]) -> set[tuple[int, int]]:
    """Of the matches `pairs` of (season, match), those whose actions among `rows` are all stored as they are."""
    missing = _without_raw(conn, pairs)
    known = {pair for pair in pairs if pair[1] not in missing}
    if not known:
        return set()
    conn.execute("DROP TABLE IF EXISTS pg_temp._panna_actions")
    conn.execute("CREATE TEMP TABLE _panna_actions (LIKE core.match_actions) ON COMMIT DROP")
    _copy_actions(conn, "pg_temp._panna_actions", [r for r in rows if (r[9], r[1]) in known])
    same = set()
    names = [", ".join(f"{t}.{c}" for c in _ACTION_COLS) for t in ("t", "s")]
    for sid in sorted({sid for sid, _mid in known}):
        same.update((sid, mid) for mid, in conn.execute(
            f"""SELECT s.match_id FROM pg_temp._panna_actions s
                LEFT JOIN core.match_actions t ON t.season_id = %(sid)s AND t.match_id = s.match_id AND t.ordinal = s.ordinal
                WHERE s.season_id = %(sid)s
                GROUP BY s.match_id HAVING bool_and(({names[0]}) IS NOT DISTINCT FROM ({names[1]}))""", {"sid": sid}).fetchall())
    return same


def load_match_actions(
    conn,
    path: Path,
    *,
    recent_days: int | None = None,
    sync_started_at=None,
    halves=None,
    selected=None,
) -> tuple[int, int]:
    """`halves`, a defaultdict of RawHalves, receives the periods of the matches loaded (halves.settle_opta_halves).

    A match whose stored actions are the file's is left as it is: rewriting it would empty its pass links (the triggers of
    core.match_actions) and its caches. A match may be cut between two batches: from the first batch that differs, its
    stored actions are replaced; those after the file's last one go at the end."""
    match_map = _opta_effective_match_map(conn)
    if selected is not None:
        match_map = {k: match_map[k] for k in selected if k in match_map}
    candidate_settled = _settled_historical_matches(conn, recent_days, sync_started_at=sync_started_at)
    checked_present: dict[int, bool] = {}
    team_map = _opta_team_map(conn)
    from .action_publications import allowed_players
    player_map = allowed_players(conn) if selected is not None else _opta_player_map(conn)
    pf = pq.ParquetFile(path)
    total_rows = 0
    written = 0
    ordinals: dict[int, int] = defaultdict(int)
    cleared_matches: set[tuple[int, int]] = set()
    kept_matches: set[tuple[int, int]] = set()  # every batch so far is what the base holds
    appended_matches: set[tuple[int, int]] = set()  # another match's rows were added to them

    def _null_action_sig(team_id, player_id, type_code, period_code, minute, second, outcome_code, x, y):
        return (
            team_id,
            player_id,
            type_code,
            period_code,
            minute,
            second,
            outcome_code,
            round(float(x), 4) if x is not None else None,
            round(float(y), 4) if y is not None else None,
        )

    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        n = batch.num_rows
        total_rows += n
        if candidate_settled:
            raw_mids = _match_keys(batch)
            _probe_batch_settled_presence(conn, "match_actions", raw_mids, match_map, candidate_settled, checked_present)
            if not any((omid := safe_str(m)) and omid in match_map and not checked_present.get(match_map[omid][0]) for m in raw_mids):
                continue
        batch = _only_matches(batch, lambda key: key in match_map and not checked_present.get(match_map[key][0]))
        cols, n = batch.to_pydict(), batch.num_rows
        rows = []
        starts: dict[tuple[int, int], int] = {}
        batch_matches: set[tuple[int, int]] = set()
        for i in range(n):
            omid = safe_str(cols["match_id"][i])
            vmid, sid = match_map[omid]
            ord_no = ordinals[vmid]
            ordinals[vmid] = ord_no + 1
            starts.setdefault((sid, vmid), ord_no)
            batch_matches.add((sid, vmid))

            otid = safe_str(cols["team_id"][i]) if "team_id" in cols else None
            opid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
            vtid = team_map.get(otid) if otid else None
            vpid = player_map.get(opid) if opid else None

            # PN-22: strict exact integer coercion (handles double-encoded ints in EPL/Scottish)
            ev_id = safe_bigint(cols["event_id"][i], strict_exact=True) if "event_id" in cols else None
            type_code = safe_smallint(cols["type_id"][i], strict_exact=True) if "type_id" in cols else None
            period_code = safe_smallint(cols["period_id"][i], strict_exact=True) if "period_id" in cols else None
            minute = safe_smallint(cols["minute"][i], strict_exact=True) if "minute" in cols else None
            second = safe_smallint(cols["second"][i], strict_exact=True) if "second" in cols else None
            outcome_code = safe_smallint(cols["outcome"][i], strict_exact=True) if "outcome" in cols else None

            rows.append((
                ev_id, vmid, ord_no, vtid, vpid,
                safe_real(cols["x"][i]) if "x" in cols else None,
                safe_real(cols["y"][i]) if "y" in cols else None,
                safe_real(cols["end_x"][i]) if "end_x" in cols else None,
                safe_real(cols["end_y"][i]) if "end_y" in cols else None,
                sid, type_code, period_code, minute, second, outcome_code,
                safe_str(cols["qualifier_json"][i]) if "qualifier_json" in cols else None,
                None if vtid else otid,
                None if vpid else opid,
            ))

        if not rows:
            continue

        def _write_actions_batch(rows=rows, to_clear=batch_matches - cleared_matches, numbers=ordinals,
                                 kept=kept_matches, cleared=cleared_matches, mixed=appended_matches):
            """Works on copies: a batch played again after a deadlock starts from the state before it."""
            ordinals, kept_matches, cleared_matches, appended_matches = defaultdict(int, numbers), set(kept), set(cleared), set(mixed)
            # Lock target matches FOR NO KEY UPDATE in ascending ID order, as the other loaders: concurrent match merges
            # serialize cleanly, and a changed match is published in this transaction.
            batch_mids = sorted({m for _s, m in batch_matches})
            live_mids = {
                r[0]
                for r in conn.execute(
                    "SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE",
                    (batch_mids,),
                ).fetchall()
            }
            missing_mids = [m for m in batch_mids if m not in live_mids]
            remap: dict[int, int] = {}
            if missing_mids:
                has_redirects = conn.execute("SELECT to_regclass('core.match_redirects') IS NOT NULL").fetchone()[0]
                if has_redirects:
                    redir = dict(
                        conn.execute(
                            "SELECT old_match_id, match_id FROM core.match_redirects WHERE old_match_id = ANY(%s)",
                            (missing_mids,),
                        ).fetchall()
                    )
                    if redir:
                        canon_targets = sorted(set(redir.values()))
                        live_targets = {
                            r[0]
                            for r in conn.execute(
                                "SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE",
                                (canon_targets,),
                            ).fetchall()
                        }
                        for old_m, new_m in redir.items():
                            if new_m in live_targets:
                                remap[old_m] = new_m

            # A match receiving redirected rows MUST append distinct actions rather than wiping existing history!
            append_targets = {(r[9], remap[r[1]]) for r in rows if r[1] in remap}

            if missing_mids:
                # NEVER clear an append target (preserves existing canonical actions like event_id 90001!)
                eff_clear = {(s, m) for s, m in to_clear if m in live_mids and (s, m) not in append_targets}
                # Two keys in one match: its numbers no longer follow the base's. What it holds from here on goes, as if the
                # match had been rewritten from its first batch.
                for sid_t, mid_t in kept_matches & append_targets:
                    conn.execute("DELETE FROM core.match_actions WHERE season_id = %s AND match_id = %s AND ordinal >= %s",
                                 (sid_t, mid_t, starts.get((sid_t, mid_t), ordinals[mid_t])))
                    kept_matches.discard((sid_t, mid_t))
                    cleared_matches.add((sid_t, mid_t))
                append_ord: dict[tuple[int, int], int] = {}
                append_evids: dict[tuple[int, int], set[int]] = {}
                append_null_sigs: dict[tuple[int, int], set[tuple]] = {}
                for sid_t, mid_t in sorted(append_targets):
                    max_o = conn.execute(
                        "SELECT coalesce(max(ordinal), -1) FROM core.match_actions WHERE season_id = %s AND match_id = %s",
                        (sid_t, mid_t),
                    ).fetchone()[0]
                    append_ord[(sid_t, mid_t)] = max(ordinals[mid_t], max_o + 1)
                    append_evids[(sid_t, mid_t)] = {
                        ev[0]
                        for ev in conn.execute(
                            "SELECT event_id FROM core.match_actions WHERE season_id = %s AND match_id = %s AND event_id IS NOT NULL",
                            (sid_t, mid_t),
                        ).fetchall()
                    }
                    append_null_sigs[(sid_t, mid_t)] = {
                        _null_action_sig(*sig)
                        for sig in conn.execute(
                            """SELECT team_id, player_id, type_code, period_code, minute, second, outcome_code, x, y
                               FROM core.match_actions
                               WHERE season_id = %s AND match_id = %s AND event_id IS NULL""",
                            (sid_t, mid_t),
                        ).fetchall()
                    }
                eff_rows = []
                for r in rows:
                    m = r[1]
                    if m not in remap and m not in live_mids:
                        continue
                    nm = remap.get(m, m)
                    key_t = (r[9], nm)
                    if key_t not in append_targets:
                        eff_rows.append(r)
                        continue
                    if r[0] is not None:
                        if r[0] in append_evids[key_t]:
                            continue
                        append_evids[key_t].add(r[0])
                    else:
                        sig = _null_action_sig(r[3], r[4], r[10], r[11], r[12], r[13], r[14], r[5], r[6])
                        if sig in append_null_sigs[key_t]:
                            continue
                        append_null_sigs[key_t].add(sig)
                    ord_no = append_ord[key_t]
                    append_ord[key_t] = ord_no + 1
                    ordinals[nm] = append_ord[key_t]
                    eff_rows.append((r[0], nm, ord_no, *r[3:]))
                rows = eff_rows
                to_clear = eff_clear
                appended_matches |= append_targets

            # A match an earlier batch added to under another key is not cut, it is mixed: it is replaced whole.
            same = _same_actions(conn, rows, to_clear - appended_matches) if rows and to_clear else set()
            kept_matches |= same
            rewritten = to_clear - same if rows else set()
            for sid_t, mid_t in sorted(rewritten):
                conn.execute("DELETE FROM core.match_actions WHERE season_id = %s AND match_id = %s AND ordinal >= %s",
                             (sid_t, mid_t, 0 if (sid_t, mid_t) in appended_matches else starts[(sid_t, mid_t)]))
            kept_matches -= rewritten
            cleared_matches |= rewritten
            new_rows = [r for r in rows if (r[9], r[1]) not in same]
            if new_rows:
                _copy_actions(conn, "core.match_actions", new_rows)
            _publish_matches_tx(conn, rewritten | {(r[9], r[1]) for r in new_rows})
            return rows, len(new_rows), ordinals, kept_matches, cleared_matches, appended_matches

        rows, count, ordinals, kept_matches, cleared_matches, appended_matches = _run_tx_with_retry(
            conn, _write_actions_batch, label=f"load_match_actions:{total_rows}")
        written += count
        if halves is not None:
            for r in rows:
                if r[10] in ACTIONS:
                    halves[(r[9], r[1])].add(r[10], r[0], r[3], r[4], r[12], r[11], r[13], r[5], r[6],
                                             source_player=r[17], source_team=r[16])

    for sid, mids in _by_season(kept_matches).items():
        def _drop_tails(sid=sid, mids=mids):
            conn.execute("SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE", (mids,))
            _publish_matches_tx(conn, {(sid, mid) for mid, in conn.execute(
                """DELETE FROM core.match_actions a USING unnest(%s::integer[], %s::integer[]) AS n(mid, rows)
                   WHERE a.season_id = %s AND a.match_id = n.mid AND a.ordinal >= n.rows RETURNING a.match_id""",
                (mids, [ordinals[mid] for mid in mids], sid)).fetchall()})

        _run_tx_with_retry(conn, _drop_tails, label=f"load_match_actions:tails:{sid}")
    if halves is not None:
        # A pass may reuse the last shot's key. Check stored keys even on replay,
        # without treating an action file of passes as evidence against extra time.
        for pair in (kept_matches | cleared_matches) - halves.keys():
            halves[pair] = RawHalves(whole=False)
    return total_rows, written


# ---------------------------------------------------------------------------
# BLOC D: Frozen Historical Sources (FBref & Understat, 2021 -> April 2026)
# ---------------------------------------------------------------------------

_EXTERNAL_LEAGUE_ALIASES: dict[str, tuple[str | None, str | None, int | None, tuple[str, ...]]] = {
    # normalized code -> (expected_country, expected_kind, expected_tier, canonical_name_tokens)
    "eng": ("ENG", "league", 1, ("premierleague",)),
    "epl": ("ENG", "league", 1, ("premierleague",)),
    "premierleague": ("ENG", "league", 1, ("premierleague",)),
    "eng2": ("ENG", "league", 2, ("championship",)),
    "championship": ("ENG", "league", 2, ("championship",)),
    "esp": ("ESP", "league", 1, ("laliga",)),
    "laliga": ("ESP", "league", 1, ("laliga",)),
    "esp2": ("ESP", "league", 2, ("laliga2", "segunda")),
    "ger": ("GER", "league", 1, ("bundesliga",)),
    "deu": ("GER", "league", 1, ("bundesliga",)),
    "bundesliga": ("GER", "league", 1, ("bundesliga",)),
    "ger2": ("GER", "league", 2, ("2bundesliga",)),
    "ita": ("ITA", "league", 1, ("seriea",)),
    "seriea": ("ITA", "league", 1, ("seriea",)),
    "ita2": ("ITA", "league", 2, ("serieb",)),
    "fra": ("FRA", "league", 1, ("ligue1",)),
    "ligue1": ("FRA", "league", 1, ("ligue1",)),
    "fra2": ("FRA", "league", 2, ("ligue2",)),
    "ned": ("NED", "league", 1, ("eredivisie",)),
    "nld": ("NED", "league", 1, ("eredivisie",)),
    "eredivisie": ("NED", "league", 1, ("eredivisie",)),
    "por": ("POR", "league", 1, ("primeiraliga", "ligaportugal")),
    "prt": ("POR", "league", 1, ("primeiraliga", "ligaportugal")),
    "primeiraliga": ("POR", "league", 1, ("primeiraliga", "ligaportugal")),
    "bel": ("BEL", "league", 1, ("firstdivisiona", "proleague", "jupiler")),
    "sco": ("SCO", "league", 1, ("scottishpremiership", "premiership")),
    "usa": ("USA", "league", 1, ("mls", "majorleaguesoccer")),
    "mls": ("USA", "league", 1, ("mls", "majorleaguesoccer")),
    "bra": ("BRA", "league", 1, ("seriea", "brasileir")),
    "arg": ("ARG", "league", 1, ("ligaprofesional", "primeradivision")),
    "mex": ("MEX", "league", 1, ("ligamx",)),
    "rfpl": ("RUS", "league", 1, ("russianpremierleague", "premierliga")),
    "ucl": (None, "cup", 1, ("championsleague",)),
    "championsleague": (None, "cup", 1, ("championsleague",)),
    "uefachampionsleague": (None, "cup", 1, ("championsleague",)),
    "uel": (None, "cup", 2, ("europaleague",)),
    "europaleague": (None, "cup", 2, ("europaleague",)),
    "uefaeuropaleague": (None, "cup", 2, ("europaleague",)),
    "uecl": (None, "cup", 3, ("conferenceleague",)),
    "conferenceleague": (None, "cup", 3, ("conferenceleague",)),
    "uefaconferenceleague": (None, "cup", 3, ("conferenceleague",)),
    "facup": ("ENG", "cup", 1, ("facup",)),
    "eflcup": ("ENG", "cup", 1, ("eflcup", "carabaocup", "leaguecup")),
    "carabaocup": ("ENG", "cup", 1, ("eflcup", "carabaocup", "leaguecup")),
    "leaguecup": ("ENG", "cup", 1, ("eflcup", "carabaocup", "leaguecup")),
    "wc": (None, "international", 1, ("worldcup",)),
    "worldcup": (None, "international", 1, ("worldcup",)),
    "fifaworldcup": (None, "international", 1, ("worldcup",)),
    "euro": (None, "international", 1, ("euro", "europeanchampionship")),
    "uefaeuro": (None, "international", 1, ("euro", "europeanchampionship")),
    "uefaeuros": (None, "international", 1, ("euro", "europeanchampionship")),
    "europeanchampionship": (None, "international", 1, ("euro", "europeanchampionship")),
}
_EXT_LEAGUE_PREFIX_RE = re.compile(r"^([A-Za-z]{2,3})-(.+)$")
_EXT_CUP_KW_RE = re.compile(r"\b(?:cup|copa|coppa|coupe|pokal|ta[cç]a|beker|trophy|shield|supercup|supercopa|supercoppa)\b", re.IGNORECASE)
_EXT_LEAGUE_KW_RE = re.compile(r"\b(?:league|liga|bundesliga|serie\s+[ab]|ligue\s+[12]|eredivisie|premiership|championship|division)\b", re.IGNORECASE)
_EXT_TIER2_OR_YOUTH_RE = re.compile(r"(?:\b(?:u1[5-9]|u2[0-3]|under[\s-]?\d{2}|youth|reserves?|pl2|b)\b|\b2\b|2\.)", re.IGNORECASE)


def _external_league_compatible(
    ext_league: str | None,
    comp_name: str | None,
    comp_country: str | None,
    comp_kind: str | None,
    comp_tier: int | None,
) -> bool:
    """Verify FBref/Understat league label is compatible with the Agonetic match's competition (P1-3 / R2-P0-1 / R3-P1-2)."""
    if not ext_league:
        return True
    from .catalog import COMPETITIONS, FBREF_LEAGUE_TO_OPTA, UNDERSTAT_LEAGUE_TO_OPTA
    from .reep import countries_compatible, is_known_country_code, is_womens_text

    # Women's competition parity: men's external labels like 'ENG'/'ENG-Premier League' NEVER match WSL!
    if comp_name and is_womens_text(ext_league) != is_womens_text(comp_name):
        return False

    raw = ext_league.strip()
    key = normalize(raw)
    prefix_cc: str | None = None
    rest_raw = raw

    # Check exact normalized aliases and known Opta/FBref/Understat codes FIRST before prefix stripping!
    spec = _EXTERNAL_LEAGUE_ALIASES.get(key)
    if spec is None:
        opta_code = (
            raw if raw in COMPETITIONS
            else FBREF_LEAGUE_TO_OPTA.get(raw) or UNDERSTAT_LEAGUE_TO_OPTA.get(raw)
        )
        if opta_code and opta_code in COMPETITIONS:
            cname, cc, ck, ctier, _a, _b, aliases = COMPETITIONS[opta_code]
            exp_names = tuple(dict.fromkeys([normalize(cname), *(normalize(a) for a in (aliases or ()))]))
            spec = (cc, ck, ctier, exp_names)
    if spec is None:
        m_pref = _EXT_LEAGUE_PREFIX_RE.match(raw)
        if m_pref:
            cand_cc = m_pref.group(1).upper()
            if cand_cc == "INT":
                rest_raw = m_pref.group(2).strip()
            elif is_known_country_code(cand_cc):
                prefix_cc = cand_cc
                rest_raw = m_pref.group(2).strip()
        rest_key = normalize(rest_raw)
        if rest_key != key:
            spec = _EXTERNAL_LEAGUE_ALIASES.get(rest_key)
    else:
        rest_key = key

    if spec is not None:
        exp_cc, exp_kind, exp_tier, exp_names = spec
        # Prefer explicit country prefix (e.g. 'BRA-Serie A' vs 'ITA-Serie A') when present
        eff_cc = prefix_cc or exp_cc
        if exp_kind and comp_kind and comp_kind != exp_kind:
            return False
        if eff_cc and comp_country and not countries_compatible(eff_cc, comp_country):
            return False
        if exp_kind == "league":
            if exp_tier is not None and comp_tier is not None and comp_tier != exp_tier:
                return False
            if comp_name:
                # Reject youth/tier-2 competitions (e.g. 'Premier League 2') against tier-1 senior leagues!
                if exp_tier == 1 and _EXT_TIER2_OR_YOUTH_RE.search(comp_name) and not _EXT_TIER2_OR_YOUTH_RE.search(raw):
                    return False
                if comp_tier is None:
                    cn = normalize(comp_name)
                    if not any(en in cn or cn in en for en in exp_names):
                        return False
        if exp_kind in ("cup", "international") and comp_name:
            cn = normalize(comp_name)
            if not any(en in cn or cn in en for en in exp_names):
                return False
        return True

    # Unknown league label: check explicit country prefix, cup-vs-league kind mismatch, and name overlap (never fail open!)
    if prefix_cc and comp_country and not countries_compatible(prefix_cc, comp_country):
        return False
    is_cup_lbl = bool(_EXT_CUP_KW_RE.search(rest_raw))
    is_league_lbl = bool(_EXT_LEAGUE_KW_RE.search(rest_raw)) and not is_cup_lbl
    if is_cup_lbl and comp_kind == "league":
        return False
    if is_league_lbl and comp_kind == "cup":
        return False
    if comp_name:
        cn = normalize(comp_name)
        if rest_key and cn and (rest_key in cn or cn in rest_key or key in cn or cn in key):
            return True
        if is_cup_lbl or is_league_lbl or prefix_cc:
            return False
    return True


def _external_veto(conn, provider, kind):
    """A disputed owner is held across sources. An ignored alias is local to one provider."""
    from .native_identity import _identity_holds

    holds = _identity_holds(conn, kind)
    return lambda key, owner: owner in holds.blocked_entities or (provider, key) in holds.provider_keys


def _consistent_reports(rows):
    """Keep one copy of identical reports. A contradictory key has no winning row."""
    first, conflicts = {}, set()
    for row in rows:
        key = row["ext_id"]
        if first.setdefault(key, row) != row:
            conflicts.add(key)
    for key in conflicts:
        del first[key]
    return first


def _match_external_fixtures(conn, provider: str, rows: list[dict], *, reep_index=None, consistent=None) -> int:
    """Match FBref/Understat metadata rows to existing Agonetic matches (season_id >= 2021) via Stage 0 Reep + date ± 1d + teams (PN-55/PN-59).

    Enforces exact PN-55 archive/cup/open_matchday boundary, competition/edition compatibility, played-vs-unplayed status check,
    two-way uniqueness, non-circular Reep anchors, post-claim team bindings, and atomic claim-with-RETURNING under Phase 2 lock order.
    """
    from .reep import (
        _OMD_PROTECTED_IDS,
        claim_reep_link,
        external_fixture_evidence,
        is_team_pn55_protected_live,
        load_pn55_protected_matches_and_teams,
        load_quarantined_reep_keys,
        load_reep_created_keys,
    )

    # Conflicting rows still compete with other keys for the same fixture.
    if consistent is None:
        consistent = _consistent_reports(rows)
    pn55_mids, pn55_teams = load_pn55_protected_matches_and_teams(conn)

    existing_links: set[str] = set()
    used_vega_mids: set[int] = set()
    for pkey, mid, is_cur in conn.execute(
        "SELECT provider_key, entity_id, is_current FROM core.provider_ids WHERE entity_type='match' AND provider=%s",
        (provider,),
    ):
        existing_links.add(pkey)
        if is_cur:
            used_vega_mids.add(mid)

    # Read the fixtures before the name index so a newly added club counts
    # towards ambiguity alongside the other candidates for the same day.
    vega_match_info = external_fixture_evidence(conn)
    for mid in pn55_mids:
        vega_match_info.pop(mid, None)
    by_day: dict = defaultdict(list)
    for mid, (sid, ed_id, mday, htid, atid, hs, as_, st, comp_meta) in vega_match_info.items():
        by_day[mday].append((mid, sid, ed_id, htid, atid, hs, as_, st, comp_meta))

    team_keys: dict[int, set[str]] = defaultdict(set)
    team_cores: dict[int, list[tuple[str, frozenset[str]]]] = defaultdict(list)

    def _index_team(tid: int, name: str):
        keys, core, forms = _name_keys(name)
        team_keys[tid].update(keys)
        if core:
            team_cores[tid].append((core, forms))

    for tid, name in conn.execute("SELECT id, name FROM core.teams WHERE merged_into IS NULL"):
        if name:
            _index_team(tid, name)
    for tid, name in conn.execute("SELECT entity_id, name FROM core.entity_names WHERE entity_type='team'"):
        if name:
            _index_team(tid, name)

    ext_key_cache: dict[str, tuple[set[str], str, frozenset[str]]] = {}

    def _team_matches(ext_name: str | None, tid: int) -> bool:
        if not ext_name or tid not in team_keys:
            return False
        parsed = ext_key_cache.get(ext_name)
        if parsed is None:
            parsed = _name_keys(ext_name)
            ext_key_cache[ext_name] = parsed
        ekeys, ecore, eforms = parsed
        if ekeys and (ekeys & team_keys[tid]):
            return True
        if ecore:
            for tcore, tforms in team_cores.get(tid, ()):
                if ecore == tcore and (not eforms or not tforms or eforms <= tforms or tforms <= eforms):
                    return True
        return False

    def _score_status_ok(r: dict, v_hs: int | None, v_as: int | None, v_st: str) -> bool:
        if v_st == "canceled":
            return False
        ehs, eas = r.get("home_score"), r.get("away_score")
        # P1-3: Played external result MUST NOT attach onto postponed/suspended/not_started/scheduled match!
        if ehs is not None and eas is not None and v_st in ("postponed", "suspended", "not_started", "scheduled"):
            return False
        if ehs is not None and v_hs is not None and ehs != v_hs:
            return False
        if eas is not None and v_as is not None and eas != v_as:
            return False
        return True

    linked_cnt = 0
    team_claims: dict[str, set[int]] = defaultdict(set)
    vega_team_claims: dict[int, set[str]] = defaultdict(set)
    stage0_team_reep_meta: dict[str, tuple[str, str]] = {}  # ext_tid -> (reep_id, opta_tid)

    # --- Stage 0 Reep Match & Team Resolution (PN-55/PN-57/PN-59) ---
    if reep_index is not None:
        reep_created_matches = load_reep_created_keys(conn, "match")
        reep_created_teams = load_reep_created_keys(conn, "team")
        opta_m_map = {
            k: v[0]
            for k, v in _opta_effective_match_map(conn).items()
            if v[0] in vega_match_info and ("opta", k) not in reep_created_matches
        }
        q_opta_teams = load_quarantined_reep_keys(conn, "team", "opta")
        opta_t_map = {
            k: v
            for k, v in _opta_team_map(conn).items()
            if k not in q_opta_teams and v not in pn55_teams and ("opta", k) not in reep_created_teams
        }

        # Map ext_id -> list of (vmid, htid, atid, reep_id, anchor_prov, anchor_key, row)
        s0_by_ext: dict[str, list[tuple]] = defaultdict(list)
        for r in rows:
            ext_id = r["ext_id"]
            if ext_id in existing_links:
                continue
            mday = r["match_date"]
            if not mday:
                continue
            r_sid = r.get("season_id")
            r_league = r.get("league")
            hname, aname = r.get("home_team"), r.get("away_team")

            # Direct match bridge: ext_id -> reep(fbref|understat) -> opta:match -> active Agonetic match
            direct = reep_index.resolve_1to1("match", provider, ext_id, "opta")
            if direct is not None:
                m_rid, opta_mid = direct
                vmid = opta_m_map.get(opta_mid)
                if vmid is not None and vmid not in used_vega_mids and vmid in vega_match_info:
                    v_sid, _ed, v_day, v_htid, v_atid, v_hs, v_as, v_st, comp_meta = vega_match_info[vmid]
                    if (
                        abs((mday - v_day).days) <= 1
                        and (r_sid is None or v_sid == r_sid)
                        and _external_league_compatible(r_league, *comp_meta)
                        and _score_status_ok(r, v_hs, v_as, v_st)
                    ):
                        h_ok = _team_matches(hname, v_htid)
                        a_ok = _team_matches(aname, v_atid)
                        if provider == "understat":
                            if not h_ok and r.get("home_team_id"):
                                hr = reep_index.resolve_1to1("team", "understat", r["home_team_id"], "opta")
                                if hr and opta_t_map.get(hr[1]) == v_htid:
                                    h_ok = True
                            if not a_ok and r.get("away_team_id"):
                                ar = reep_index.resolve_1to1("team", "understat", r["away_team_id"], "opta")
                                if ar and opta_t_map.get(ar[1]) == v_atid:
                                    a_ok = True
                        if h_ok and a_ok:
                            s0_by_ext[ext_id].append((vmid, v_htid, v_atid, m_rid, "opta", opta_mid, r))
                            continue

            # Understat Path 2: understat:{home,away}_team_id -> reep -> opta:team -> exact (htid, atid, ±1d)
            if provider == "understat" and r.get("home_team_id") and r.get("away_team_id"):
                hr = reep_index.resolve_1to1("team", "understat", r["home_team_id"], "opta")
                ar = reep_index.resolve_1to1("team", "understat", r["away_team_id"], "opta")
                if hr and ar:
                    v_h = opta_t_map.get(hr[1])
                    v_a = opta_t_map.get(ar[1])
                    if v_h and v_a and v_h != v_a:
                        hits = []
                        for delta in (0, -1, 1):
                            for mid, v_sid, _ed, htid, atid, v_hs, v_as, v_st, comp_meta in by_day.get(mday + timedelta(days=delta), ()):
                                if mid in used_vega_mids:
                                    continue
                                if (
                                    htid == v_h
                                    and atid == v_a
                                    and (r_sid is None or v_sid == r_sid)
                                    and _external_league_compatible(r_league, *comp_meta)
                                    and _score_status_ok(r, v_hs, v_as, v_st)
                                ):
                                    hits.append((mid, htid, atid, f"{hr[0]}:{ar[0]}", "opta", f"{hr[1]}:{ar[1]}", r))
                        if len(hits) == 1:
                            s0_by_ext[ext_id].append(hits[0])

        # Enforce two-way uniqueness (1:1 external match <-> Agonetic match)
        s0_by_vmid: dict[int, list[str]] = defaultdict(list)
        unique_s0: dict[str, tuple] = {}
        for ext_id, cands in s0_by_ext.items():
            uniq_mids = {c[0] for c in cands}
            if len(uniq_mids) == 1:
                unique_s0[ext_id] = cands[0]
                s0_by_vmid[cands[0][0]].append(ext_id)

        held = _external_veto(conn, provider, "match")
        for ext_id, cand in sorted(unique_s0.items()):
            vmid, htid, atid, m_rid, aprob, akey, r = cand
            if (ext_id not in consistent or len(s0_by_vmid[vmid]) != 1
                    or vmid in used_vega_mids or held(ext_id, vmid)):
                continue
            claim = claim_reep_link(
                conn,
                entity_type="match",
                target_provider=provider,
                target_key=ext_id,
                entity_id=vmid,
                reep_id=m_rid,
                release_stamp=reep_index.stamp,
                release_sha256=reep_index.release_sha256,
                direction="forward",
                anchor_tier="tier0a",
                anchor_provider=aprob,
                anchor_key=akey,
                entity_name=f"{r.get('home_team')} vs {r.get('away_team')}",
                check_pn55_match=True,
                expected_match=vega_match_info[vmid],
                record_discrepancy_review=False,
            )
            if claim.claimed:
                existing_links.add(ext_id)
                used_vega_mids.add(vmid)
                linked_cnt += 1
                if r.get("home_team_id"):
                    team_claims[r["home_team_id"]].add(htid)
                    vega_team_claims[htid].add(r["home_team_id"])
                    if provider == "understat":
                        hr = reep_index.resolve_1to1("team", "understat", r["home_team_id"], "opta")
                        if hr and opta_t_map.get(hr[1]) == htid:
                            stage0_team_reep_meta[r["home_team_id"]] = hr
                if r.get("away_team_id"):
                    team_claims[r["away_team_id"]].add(atid)
                    vega_team_claims[atid].add(r["away_team_id"])
                    if provider == "understat":
                        ar = reep_index.resolve_1to1("team", "understat", r["away_team_id"], "opta")
                        if ar and opta_t_map.get(ar[1]) == atid:
                            stage0_team_reep_meta[r["away_team_id"]] = ar

    # --- Fallback Heuristic Matcher (PN-55 filtered, league/score-checked, two-way unique!) ---
    fb_by_ext: dict[str, tuple[int, int, int, dict]] = {}
    fb_by_vmid: dict[int, set[str]] = defaultdict(set)
    for r in rows:
        ext_id = r["ext_id"]
        if ext_id in existing_links:
            continue
        mday = r["match_date"]
        hname, aname = r["home_team"], r["away_team"]
        if not mday or not hname or not aname:
            continue
        r_sid = r.get("season_id")
        r_league = r.get("league")
        hits = []
        for delta in (0, -1, 1):
            for mid, sid, _ed, htid, atid, v_hs, v_as, v_st, comp_meta in by_day.get(mday + timedelta(days=delta), ()):
                if mid in used_vega_mids:
                    continue
                if r_sid is not None and sid != r_sid:
                    continue
                if not _external_league_compatible(r_league, *comp_meta):
                    continue
                if _team_matches(hname, htid) and _team_matches(aname, atid) and _score_status_ok(r, v_hs, v_as, v_st):
                    hits.append((mid, htid, atid))
        if len(hits) == 1:
            mid, htid, atid = hits[0]
            fb_by_ext[ext_id] = (mid, htid, atid, r)
            fb_by_vmid[mid].add(ext_id)

    match_links: list[tuple[str, int]] = []
    fb_meta_by_ext: dict[str, tuple[int, int, dict]] = {}
    for ext_id, (mid, htid, atid, r) in sorted(fb_by_ext.items()):
        if ext_id not in consistent or len(fb_by_vmid[mid]) != 1 or mid in used_vega_mids:
            continue
        match_links.append((ext_id, mid))
        fb_meta_by_ext[ext_id] = (htid, atid, r)

    # P1-3: Commit fallback match_links FIRST under Phase 2 lock order (fixture_ed -> competition_seasons FOR SHARE -> matches FOR UPDATE),
    # and populate fallback team_claims STRICTLY from confirmed RETURNING match claims!
    omd_ids = list(_OMD_PROTECTED_IDS)
    if match_links:
        with conn.transaction():
            fb_eds = sorted({vega_match_info[mid][1] for _k, mid in match_links})
            for ed_id in fb_eds:
                conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"fixture_ed:{ed_id}",))
            conn.execute("SELECT id FROM core.competition_seasons WHERE id = ANY(%s) ORDER BY id FOR SHARE", (fb_eds,))
            fb_mids = sorted({mid for _k, mid in match_links})
            conn.execute("SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR UPDATE", (fb_mids,))
            current = external_fixture_evidence(conn, fb_mids)
            # A disputed fixture still competes for the same key. Veto only
            # after checking both directions and waiting for the fixture locks.
            held = _external_veto(conn, provider, "match")
            match_links = [(key, mid) for key, mid in match_links
                           if current.get(mid) == vega_match_info[mid] and not held(key, mid)]
            res = conn.execute(
                """INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current)
                   SELECT 'match'::core.entity_type, %s::core.provider, t.k, m.id, true
                   FROM unnest(%s::text[], %s::integer[]) AS t(k, i)
                   JOIN core.matches m ON m.id = t.i
                   JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
                   WHERE m.archive_key IS NULL
                     AND cs.archive_key IS NULL
                     AND cs.cup_key IS NULL
                     AND m.source <> 'open_matchday'::core.provider
                     AND NOT (m.id = ANY(%s))
                     AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
                     AND NOT EXISTS (SELECT 1 FROM core.team_side_corrections tc WHERE tc.match_id = m.id)
                   ON CONFLICT DO NOTHING
                   RETURNING provider_key""",
                (provider, [p[0] for p in match_links], [p[1] for p in match_links], omd_ids),
            ).fetchall()
            confirmed_fb_keys = {r_k[0] for r_k in res}
            linked_cnt += len(confirmed_fb_keys)
            for ext_id in sorted(confirmed_fb_keys):
                htid, atid, r = fb_meta_by_ext[ext_id]
                if r.get("home_team_id"):
                    team_claims[r["home_team_id"]].add(htid)
                    vega_team_claims[htid].add(r["home_team_id"])
                if r.get("away_team_id"):
                    team_claims[r["away_team_id"]].add(atid)
                    vega_team_claims[atid].add(r["away_team_id"])

    # Filter team_claims strictly to unambiguous 1:1 non-PN-55 bindings (NEVER silently overwrite team_links!)
    reep_team_links: list[tuple[str, int, str, str]] = []
    plain_team_links: list[tuple[str, int]] = []
    for ext_tid, vtids in sorted(team_claims.items()):
        if len(vtids) != 1:
            continue
        vtid = next(iter(vtids))
        if len(vega_team_claims.get(vtid, ())) != 1 or vtid in pn55_teams:
            continue
        if reep_index is not None and ext_tid in stage0_team_reep_meta:
            t_rid, opta_tid = stage0_team_reep_meta[ext_tid]
            reep_team_links.append((ext_tid, vtid, t_rid, opta_tid))
        else:
            plain_team_links.append((ext_tid, vtid))

    if plain_team_links:
        with conn.transaction():
            safe_plain: list[tuple[str, int]] = []
            for ext_tid, vtid in sorted(plain_team_links, key=lambda x: x[1]):
                trow = conn.execute("SELECT merged_into FROM core.teams WHERE id = %s FOR UPDATE", (vtid,)).fetchone()
                if trow and trow[0] is None and not is_team_pn55_protected_live(conn, vtid):
                    safe_plain.append((ext_tid, vtid))
            held = _external_veto(conn, provider, "team")
            safe_plain = [(key, tid) for key, tid in safe_plain if not held(key, tid)]
            if safe_plain:
                conn.execute(
                    """INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current)
                       SELECT 'team'::core.entity_type, %s::core.provider, t.k, t.i, true
                       FROM unnest(%s::text[], %s::integer[]) AS t(k, i)
                       ON CONFLICT DO NOTHING""",
                    (provider, [p[0] for p in safe_plain], [p[1] for p in safe_plain]),
                )

    if reep_index is not None and reep_team_links:
        held = _external_veto(conn, provider, "team")
        for ext_tid, vtid, t_rid, opta_tid in reep_team_links:
            if held(ext_tid, vtid):
                continue
            claim_reep_link(
                conn,
                entity_type="team",
                target_provider=provider,
                target_key=ext_tid,
                entity_id=vtid,
                reep_id=t_rid,
                release_stamp=reep_index.stamp,
                release_sha256=reep_index.release_sha256,
                direction="forward",
                anchor_tier="tier0a",
                anchor_provider="opta",
                anchor_key=opta_tid,
                check_pn55_team=True,
                record_discrepancy_review=False,
            )
    return linked_cnt


def _match_player_index(conn, match_ids: list[int]) -> dict[tuple[int, int], list[tuple[int, str, int | None]]]:
    idx: dict[tuple[int, int], list[tuple[int, str, int | None]]] = defaultdict(list)
    if not match_ids:
        return idx
    for mid, tid, pid, pname, shirt in conn.execute(
        """SELECT lp.match_id,
                  coalesce(t.merged_into, lp.team_id),
                  coalesce(p.merged_into, lp.player_id),
                  coalesce(pm.name, p.name),
                  lp.shirt_number
           FROM core.lineup_players lp
           JOIN core.players p ON p.id = lp.player_id
           LEFT JOIN core.players pm ON pm.id = p.merged_into
           LEFT JOIN core.teams t ON t.id = lp.team_id
           WHERE lp.match_id = ANY(%s)""",
        (match_ids,),
    ):
        if tid and pname:
            idx[(mid, tid)].append((pid, pname, shirt))
    return idx


def _resolve_match_player(
    idx,
    vmid: int,
    vtid: int | None,
    pname: str | None,
    shirt: int | None = None,
    *,
    exclude_pids: set[int] | None = None,
) -> int | None:
    if not vtid or not pname:
        return None
    cands = []
    for pid, vname, vshirt in idx.get((vmid, vtid), ()):
        if exclude_pids and pid in exclude_pids:
            continue
        same_shirt = shirt is not None and vshirt is not None and shirt == vshirt
        if _player_names_compatible(pname, vname, same_shirt=same_shirt):
            cands.append((2 if same_shirt else 1, pid))
    if not cands:
        return None
    cands.sort(reverse=True)
    if len(cands) == 1 or cands[0][0] > cands[1][0]:
        return cands[0][1]
    return None


def _external_match_map(conn, provider: str) -> dict[str, tuple[int, int, int | None, int | None]]:
    held = _external_veto(conn, provider, "match")
    return {
        pkey: (mid, sid, htid, atid)
        for pkey, mid, sid, htid, atid in conn.execute(
            """SELECT p.provider_key, m.id, m.season_id,
                      coalesce(th.merged_into, m.home_team_id),
                      coalesce(ta.merged_into, m.away_team_id)
               FROM core.provider_ids p
               JOIN core.matches m ON m.id = p.entity_id
               LEFT JOIN core.teams th ON th.id = m.home_team_id
               LEFT JOIN core.teams ta ON ta.id = m.away_team_id
               WHERE p.entity_type='match' AND p.provider=%s AND p.is_current""",
            (provider,),
        )
        if not held(pkey, mid)
    }


def _write_external_shots(conn, provider, mmap, by_match, details):
    """Replace the current feed's shots without erasing a retired match key's rows."""
    table = provider + "_shots"
    columns = ["season_id", "match_id", "shot_no", "team_id", "player_id", *details]
    keys = {(sid, mid): key for key, (mid, sid, _, _) in mmap.items()}
    items = sorted(by_match.items())
    written = 0
    for start in range(0, len(items), 1000):
        chunk = items[start:start + 1000]
        with conn.transaction():
            # A merge may commit while we wait for the fixture. Read its
            # redirect and key ownership in a fresh snapshot after locking.
            mids = [mid for (_, mid), _ in chunk]
            locked = set(conn.execute(
                "SELECT season_id, id FROM core.matches WHERE id=ANY(%s) ORDER BY id FOR NO KEY UPDATE", (mids,)))
            held = _external_veto(conn, provider, "match")
            live = {mid: (key, mixed) for mid, key, mixed in conn.execute(
                """SELECT p.entity_id, p.provider_key,
                          EXISTS (SELECT 1 FROM core.match_redirects r WHERE r.match_id=p.entity_id)
                          AND EXISTS (SELECT 1 FROM core.provider_ids q
                                      WHERE q.entity_type='match' AND q.provider=p.provider
                                        AND q.entity_id=p.entity_id AND NOT q.is_current)
                   FROM core.provider_ids p WHERE p.entity_type='match' AND p.provider=%s
                     AND p.entity_id=ANY(%s) AND p.is_current""",
                (provider, mids),
            )}
            whole, rows = [], []
            for pair, shots in chunk:
                sid, mid = pair
                key, mixed = live.get(mid, (None, False))
                if pair not in locked or key != keys[pair] or held(key, mid):
                    continue
                reserved, old_numbers = set(), {}
                if not mixed:
                    whole.append(pair)
                elif provider == "fbref":
                    conn.execute(
                        "DELETE FROM core.fbref_shots WHERE season_id=%s AND match_id=%s AND fbref_match_key=%s",
                        (sid, mid, key),
                    )
                    reserved = {n for n, in conn.execute(
                        "SELECT shot_no FROM core.fbref_shots WHERE season_id=%s AND match_id=%s", pair)}
                else:
                    # Understat stores each shot's ID, not its parent file key.
                    # Without distinct IDs we cannot tell which shots to replace.
                    old = conn.execute(
                        "SELECT shot_no, understat_shot_id FROM core.understat_shots WHERE season_id=%s AND match_id=%s",
                        pair,
                    ).fetchall()
                    old_numbers = {k: n for n, k in old if k}
                    incoming = {s[2] for s in shots if s[2]}
                    if old and (len(old_numbers) != len(old) or len(incoming) != len(shots)):
                        conn.execute(
                            """INSERT INTO ops.match_observations(match_id, provider, family, provider_key, checked_at, outcome)
                               VALUES (%s, 'understat', 'shots', %s, now(), 'conflict')
                               ON CONFLICT(match_id, provider, family) DO UPDATE SET
                                 provider_key=excluded.provider_key, checked_at=excluded.checked_at, outcome=excluded.outcome""",
                            (mid, key),
                        )
                        continue
                    conn.execute(
                        """UPDATE ops.match_observations SET checked_at=now(), good_at=now(), outcome='ok'
                           WHERE match_id=%s AND provider='understat' AND family='shots'
                             AND provider_key=%s AND outcome='conflict'""",
                        (mid, key),
                    )
                    reserved = set(old_numbers.values())
                available = (n for n in range(1, 32768) if n not in reserved)
                for shot in shots:
                    number = old_numbers.get(shot[2])
                    if number is None:
                        number = next(available, None)
                    if number is None:
                        break
                    rows.append((sid, mid, number, *shot))
            _bulk_delete_by_season_match(conn, table, whole)
            written += _copy_upsert(conn, table, columns, rows, columns[:3])
    return written


def load_fbref_asset(conn, asset_name: str, path: Path, *, reep_index=None) -> tuple[int, int]:
    pf = pq.ParquetFile(path)
    total_rows = 0
    written = 0

    if asset_name == "metadata.parquet":
        rows = []
        for batch in pf.iter_batches(batch_size=BATCH_SIZE):
            cols = batch.to_pydict()
            n = batch.num_rows
            total_rows += n
            has_hs = "home_score" in cols or "home_goals" in cols
            hs_col = "home_score" if "home_score" in cols else ("home_goals" if "home_goals" in cols else None)
            as_col = "away_score" if "away_score" in cols else ("away_goals" if "away_goals" in cols else None)
            for i in range(n):
                ext_id = safe_str(cols["fbref_id"][i])
                mday = parse_date(cols["match_date"][i]) if "match_date" in cols else None
                lg = safe_str(cols["league"][i]) if "league" in cols else None
                sid = resolve_season_id(lg, safe_str(cols["season"][i]) if "season" in cols else None, mday)
                if not ext_id or sid is None:
                    continue
                rows.append({
                    "ext_id": ext_id,
                    "league": lg,
                    "season_id": sid,
                    "match_date": mday,
                    "home_team": safe_str(cols["home_team"][i]),
                    "away_team": safe_str(cols["away_team"][i]),
                    "home_team_id": safe_str(cols["home_team_id"][i]) if "home_team_id" in cols else None,
                    "away_team_id": safe_str(cols["away_team_id"][i]) if "away_team_id" in cols else None,
                    "home_score": safe_smallint(cols[hs_col][i]) if (has_hs and hs_col) else None,
                    "away_score": safe_smallint(cols[as_col][i]) if as_col else None,
                })
                for side in ("home", "away"):
                    field = side + "_captain_id"
                    if field in cols:
                        rows[-1][field] = safe_str(cols[field][i])
        consistent = _consistent_reports(rows)
        written = _match_external_fixtures(conn, "fbref", rows, reep_index=reep_index, consistent=consistent)
        captain_obs = [(key, side, captain) for key, row in consistent.items() for side in ("home", "away")
                       if (captain := row.get(side + "_captain_id"))]

        # Side-strict Stage 0 FBref captain linking (PN-57 non-circularity + PN-61 captain/side ONLY + PN-55 protected!)
        if reep_index is not None and captain_obs:
            from .reep import claim_reep_link, load_pn55_protected_matches_and_teams, load_reep_created_keys

            pn55_mids, _ = load_pn55_protected_matches_and_teams(conn)
            reep_created_players = load_reep_created_keys(conn, "player")
            mmap_fb = _external_match_map(conn, "fbref")
            opta_pmap = _opta_player_map(conn)
            matched_mids = sorted({mmap_fb[fbid][0] for fbid, _s, _c in captain_obs if fbid in mmap_fb and mmap_fb[fbid][0] not in pn55_mids})
            if matched_mids:
                # R2-P0-2: Gate on independent PitchAPI lineup coverage (ops.family_state='ok' or non-opta provenance),
                # NOT excluding ops.family_provenance='opta' which load_lineups writes on PitchAPI matches during run_sync!
                # Reep-created Opta player keys are separately blocked below via reep_created_players (PN-57 non-circularity).
                captains = {
                    (r[0], r[1], r[2])
                    for r in conn.execute(
                        """SELECT lp.match_id,
                                  coalesce(t.merged_into, lp.team_id),
                                  coalesce(p.merged_into, lp.player_id)
                           FROM core.lineup_players lp
                           LEFT JOIN core.teams t ON t.id = lp.team_id
                           LEFT JOIN core.players p ON p.id = lp.player_id
                           WHERE lp.match_id = ANY(%s) AND lp.is_captain = true
                             AND (
                               EXISTS (
                                 SELECT 1 FROM ops.family_state fs
                                 WHERE fs.match_id = lp.match_id AND fs.family = 'lineups' AND fs.status = 'ok'
                               )
                               OR EXISTS (
                                 SELECT 1 FROM ops.family_provenance fp
                                 WHERE fp.match_id = lp.match_id AND fp.family = 'lineups' AND fp.provider <> 'opta'
                               )
                             )""",
                        (matched_mids,),
                    )
                }
                seen_caps: set[str] = set()
                for fbid, side, cap_id in captain_obs:
                    if cap_id in seen_caps or fbid not in mmap_fb:
                        continue
                    vmid, _sid, htid, atid = mmap_fb[fbid]
                    if vmid in pn55_mids:
                        continue
                    expected_tid = htid if side == "home" else atid
                    if not expected_tid:
                        continue
                    resolved = reep_index.resolve_1to1("player", "fbref", cap_id, "opta")
                    if not resolved:
                        continue
                    p_rid, opta_pid = resolved
                    # P0-3 / PN-57: Never allow a Reep-created Opta key to act as an anchor for another Reep jump!
                    if ("opta", opta_pid) in reep_created_players:
                        continue
                    vpid = opta_pmap.get(opta_pid)
                    if not vpid or (vmid, expected_tid, vpid) not in captains:
                        continue
                    seen_caps.add(cap_id)
                    claim_reep_link(
                        conn,
                        entity_type="player",
                        target_provider="fbref",
                        target_key=cap_id,
                        entity_id=vpid,
                        reep_id=p_rid,
                        release_stamp=reep_index.stamp,
                        release_sha256=reep_index.release_sha256,
                        direction="forward",
                        anchor_tier="tier0a",
                        anchor_provider="opta",
                        anchor_key=opta_pid,
                        record_discrepancy_review=False,
                    )
        return total_rows, written

    mmap = _external_match_map(conn, "fbref")
    if not mmap:
        return pf.metadata.num_rows, 0
    pidx = _match_player_index(conn, [v[0] for v in mmap.values()])

    if asset_name == "shots.parquet":
        team_names_by_id: dict[int, set[str]] = defaultdict(set)
        all_tids = sorted({t for _m, _s, h, a in mmap.values() for t in (h, a) if t})
        if all_tids:
            for tid, nm in conn.execute("SELECT id, name FROM core.teams WHERE id = ANY(%s)", (all_tids,)):
                if nm:
                    team_names_by_id[tid].add(nm)
            for tid, nm in conn.execute(
                "SELECT entity_id, name FROM core.entity_names WHERE entity_type='team' AND entity_id = ANY(%s)",
                (all_tids,),
            ):
                if nm:
                    team_names_by_id[tid].add(nm)

        by_match: dict[tuple[int, int], list[tuple]] = defaultdict(list)
        for batch in pf.iter_batches(batch_size=BATCH_SIZE):
            cols = batch.to_pydict()
            n = batch.num_rows
            total_rows += n
            team_col = "squad" if "squad" in cols else ("team" if "team" in cols else None)
            for i in range(n):
                fbid = safe_str(cols["fbref_id"][i])
                if not fbid or fbid not in mmap:
                    continue
                vmid, sid, htid, atid = mmap[fbid]
                pname = safe_str(cols["player"][i])
                # PN-61 / P2-1: When squad/team hint unambiguously names one side, resolve STRICTLY on that side!
                t_hint = safe_str(cols[team_col][i]) if team_col else None
                h_hint = bool(t_hint and htid and any(_names_compatible(t_hint, n_) for n_ in team_names_by_id.get(htid, ())))
                a_hint = bool(t_hint and atid and any(_names_compatible(t_hint, n_) for n_ in team_names_by_id.get(atid, ())))
                if h_hint and not a_hint:
                    vtid = htid
                    vpid = _resolve_match_player(pidx, vmid, htid, pname)
                elif a_hint and not h_hint:
                    vtid = atid
                    vpid = _resolve_match_player(pidx, vmid, atid, pname)
                else:
                    # Several namesakes on one side must not look like zero
                    # candidates when the other side has just one.
                    candidates = {
                        (tid, pid)
                        for tid in (htid, atid)
                        for pid, name, _ in pidx.get((vmid, tid), ())
                        if pname and _player_names_compatible(pname, name, same_shirt=False)
                    }
                    vtid, vpid = candidates.pop() if len(candidates) == 1 else (None, None)
                by_match[(sid, vmid)].append((
                    vtid, vpid, fbid,
                    safe_str(cols["minute"][i]) if "minute" in cols else None,
                    safe_real(cols["x_g"][i]) if "x_g" in cols else None,
                    safe_real(cols["p_sx_g"][i]) if "p_sx_g" in cols else None,
                    safe_str(cols["outcome"][i]) if "outcome" in cols else None,
                    safe_smallint(cols["distance"][i]) if "distance" in cols else None,
                    safe_str(cols["body_part"][i]) if "body_part" in cols else None,
                    safe_str(cols["notes"][i]) if "notes" in cols else None,
                    safe_str(cols["player_2"][i]) if "player_2" in cols else None,
                    safe_str(cols["event"][i]) if "event" in cols else None,
                    safe_str(cols["player_3"][i]) if "player_3" in cols else None,
                    safe_str(cols["event_2"][i]) if "event_2" in cols else None,
                ))
        written = _write_external_shots(
            conn, "fbref", mmap, by_match,
            ["fbref_match_key", "minute", "xg", "psxg", "outcome", "distance", "body_part", "notes",
             "sca1_player_name", "sca1_event", "sca2_player_name", "sca2_event"],
        )
        return total_rows, written

    # FBref player-match tables merged into core.fbref_player_match_stats
    fb_maps = {
        "summary.parquet": [
            ("pos", "pos", safe_str), ("min", "minutes", safe_smallint), ("gls", "goals", safe_smallint),
            ("ast", "assists", safe_smallint), ("sh", "shots", safe_smallint), ("so_t", "shots_on_target", safe_smallint),
            ("touches", "touches", safe_smallint), ("x_g", "xg", safe_real), ("npx_g", "npxg", safe_real),
            ("x_ag", "xag", safe_real), ("sca", "sca", safe_smallint), ("gca", "gca", safe_smallint),
            ("cmp", "passes_cmp", safe_smallint), ("att", "passes_att", safe_smallint),
            ("prg_p", "prg_p", safe_smallint), ("carries", "carries", safe_smallint), ("prg_c", "prg_c", safe_smallint),
        ],
        "passing.parquet": [
            ("tot_dist", "tot_pass_dist", safe_int), ("prg_dist", "prg_pass_dist", safe_int),
            ("cmp_2", "short_cmp", safe_smallint), ("att_2", "short_att", safe_smallint),
            ("cmp_3", "medium_cmp", safe_smallint), ("att_3", "medium_att", safe_smallint),
            ("cmp_4", "long_cmp", safe_smallint), ("att_4", "long_att", safe_smallint),
            ("x_a", "xa", safe_real), ("kp", "key_passes", safe_smallint),
            ("x1_3", "passes_into_final_third", safe_smallint), ("ppa", "passes_into_penalty_area", safe_smallint),
            ("crs_pa", "crosses_into_penalty_area", safe_smallint), ("prg_p", "prg_p", safe_smallint),
        ],
        "defense.parquet": [
            ("tkl", "tackles", safe_smallint), ("tkl_w", "tackles_won", safe_smallint),
            ("def_3rd", "tackles_def_3rd", safe_smallint), ("mid_3rd", "tackles_mid_3rd", safe_smallint),
            ("att_3rd", "tackles_att_3rd", safe_smallint), ("blocks", "blocks", safe_smallint),
            ("sh", "blocked_shots", safe_smallint), ("pass", "blocked_passes", safe_smallint),
            ("int", "interceptions", safe_smallint), ("clr", "clearances", safe_smallint), ("err", "errors", safe_smallint),
        ],
        "possession.parquet": [
            ("touches", "touches", safe_smallint), ("att", "take_ons_att", safe_smallint),
            ("succ", "take_ons_succ", safe_smallint), ("carries", "carries", safe_smallint),
            ("tot_dist", "tot_carry_dist", safe_int), ("prg_dist", "prg_carry_dist", safe_int),
            ("prg_c", "prg_c", safe_smallint), ("x1_3", "carries_into_final_third", safe_smallint),
            ("cpa", "carries_into_penalty_area", safe_smallint), ("mis", "miscontrols", safe_smallint),
            ("dis", "dispossessed", safe_smallint), ("rec", "passes_received", safe_smallint), ("prg_r", "prg_r", safe_smallint),
        ],
        "misc.parquet": [
            ("recov", "ball_recoveries", safe_smallint), ("won", "aerials_won", safe_smallint), ("lost", "aerials_lost", safe_smallint),
        ],
        "keeper.parquet": [
            ("so_ta", "gk_sota", safe_smallint), ("ga", "gk_ga", safe_smallint), ("saves", "gk_saves", safe_smallint),
            ("p_sx_g", "gk_psxg", safe_real), ("opp", "gk_crosses_faced", safe_smallint),
            ("stp", "gk_crosses_stopped", safe_smallint), ("number_opa", "gk_opa", safe_smallint),
            ("avg_dist", "gk_avg_dist", safe_real),
        ],
    }
    col_map = fb_maps.get(asset_name)
    if not col_map:
        return pf.metadata.num_rows, 0

    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        cols = batch.to_pydict()
        n = batch.num_rows
        total_rows += n
        rows = []
        for i in range(n):
            fbid = safe_str(cols["fbref_id"][i])
            if not fbid or fbid not in mmap:
                continue
            vmid, sid, htid, atid = mmap[fbid]
            is_home = bool(cols["is_home"][i]) if "is_home" in cols and cols["is_home"][i] is not None else True
            vtid = htid if is_home else atid
            shirt = safe_smallint(cols["number"][i]) if "number" in cols else None
            vpid = _resolve_match_player(pidx, vmid, vtid, safe_str(cols["player"][i]), shirt)
            if not vpid:
                continue
            vals = [fn(cols[sc][i]) if sc in cols else None for sc, _, fn in col_map]
            rows.append((sid, vmid, vtid, vpid, fbid, *vals))
        if rows:
            with conn.transaction():
                written += _copy_upsert(
                    conn, "fbref_player_match_stats",
                    ["season_id", "match_id", "team_id", "player_id", "fbref_match_key", *(tc for _, tc, _ in col_map)],
                    rows,
                    ["season_id", "match_id", "player_id"],
                    coalesce_update=True,
                )
    return total_rows, written


def _understat_rosters(pf, match_map):
    """Keep the entire match together for name resolution, even with aliases or interleaved rows."""
    last = {}
    seen = 0
    for batch in pf.iter_batches(batch_size=BATCH_SIZE, columns=["understat_id"]):
        seen += batch.num_rows
        for key in pc.unique(batch.column("understat_id")).to_pylist():
            if match := match_map.get(safe_str(key)):
                last[match[0]] = seen

    pending = defaultdict(list)
    seen = 0
    for batch in pf.iter_batches(batch_size=BATCH_SIZE):
        seen += batch.num_rows
        keys = batch.column("understat_id")
        if pa.types.is_dictionary(keys.type):
            keys = keys.dictionary_decode()
        groups = defaultdict(list)
        for key in pc.unique(keys).to_pylist():
            if match := match_map.get(safe_str(key)):
                groups[last[match[0]]].append(key)
        for end, values in groups.items():
            pending[end].append(batch.filter(pc.is_in(keys, value_set=pa.array(values, type=keys.type))))
        ready = sorted(end for end in pending if end <= seen)
        if ready:
            yield pa.Table.from_batches([part for end in ready for part in pending.pop(end)])


def load_understat_asset(conn, asset_name: str, path: Path, *, reep_index=None) -> tuple[int, int]:
    pf = pq.ParquetFile(path)
    total_rows = 0
    written = 0

    if asset_name == "understat_metadata.parquet":
        meta_rows = []
        for batch in pf.iter_batches(batch_size=BATCH_SIZE):
            cols = batch.to_pydict()
            n = batch.num_rows
            total_rows += n
            hs_col = "home_score" if "home_score" in cols else ("home_goals" if "home_goals" in cols else None)
            as_col = "away_score" if "away_score" in cols else ("away_goals" if "away_goals" in cols else None)
            for i in range(n):
                usid = safe_str(cols["understat_id"][i])
                mday = parse_date(cols["match_date"][i]) if "match_date" in cols else None
                lg = safe_str(cols["league"][i]) if "league" in cols else None
                sid = resolve_season_id(lg, safe_str(cols["season"][i]) if "season" in cols else None, mday)
                if not usid or sid is None:
                    continue
                meta_rows.append({
                    "ext_id": usid,
                    "league": lg,
                    "season_id": sid,
                    "match_date": mday,
                    "home_team": safe_str(cols["home_team"][i]),
                    "away_team": safe_str(cols["away_team"][i]),
                    "home_team_id": safe_str(cols["home_team_id"][i]) if "home_team_id" in cols else None,
                    "away_team_id": safe_str(cols["away_team_id"][i]) if "away_team_id" in cols else None,
                    "home_score": safe_smallint(cols[hs_col][i]) if hs_col else None,
                    "away_score": safe_smallint(cols[as_col][i]) if as_col else None,
                })
                meta_rows[-1]["statistics"] = (
                    safe_real(cols["home_xg"][i]) if "home_xg" in cols else None,
                    safe_real(cols["away_xg"][i]) if "away_xg" in cols else None,
                    safe_smallint(cols["home_shots"][i]) if "home_shots" in cols else None,
                    safe_smallint(cols["away_shots"][i]) if "away_shots" in cols else None,
                    safe_smallint(cols["home_shots_on_target"][i]) if "home_shots_on_target" in cols else None,
                    safe_smallint(cols["away_shots_on_target"][i]) if "away_shots_on_target" in cols else None,
                    safe_smallint(cols["home_deep"][i]) if "home_deep" in cols else None,
                    safe_smallint(cols["away_deep"][i]) if "away_deep" in cols else None,
                    safe_real(cols["home_ppda"][i]) if "home_ppda" in cols else None,
                    safe_real(cols["away_ppda"][i]) if "away_ppda" in cols else None,
                )
        consistent = _consistent_reports(meta_rows)
        _match_external_fixtures(conn, "understat", meta_rows, reep_index=reep_index, consistent=consistent)
        mmap = _external_match_map(conn, "understat")
        rows = [(sid, vmid, usid, *report["statistics"]) for usid, report in consistent.items()
                if usid in mmap for vmid, sid, _, _ in [mmap[usid]]]
        with conn.transaction():
            written = _copy_upsert(
                conn, "understat_match_stats",
                ["season_id", "match_id", "understat_match_key", "home_xg", "away_xg", "home_shots", "away_shots",
                 "home_shots_on_target", "away_shots_on_target", "home_deep", "away_deep", "home_ppda", "away_ppda"],
                rows,
                ["season_id", "match_id"],
            )
        return total_rows, written

    mmap = _external_match_map(conn, "understat")
    if not mmap:
        return pf.metadata.num_rows, 0
    matched_mids = [v[0] for v in mmap.values()]
    pidx = _match_player_index(conn, matched_mids)

    if asset_name == "understat_roster.parquet":
        from .reep import claim_reep_link, load_quarantined_reep_keys, load_reep_created_keys

        opta_pmap = _opta_player_map(conn) if reep_index is not None else {}
        reep_created_players = load_reep_created_keys(conn, "player") if reep_index is not None else set()
        q_us_players = load_quarantined_reep_keys(conn, "player", "understat")
        existing_us_pmap = {
            r[0]: r[1]
            for r in conn.execute(
                """SELECT pi.provider_key, coalesce(p.merged_into, pi.entity_id)
                   FROM core.provider_ids pi
                   LEFT JOIN core.players p ON p.id = pi.entity_id
                   WHERE pi.entity_type = 'player' AND pi.provider = 'understat' AND pi.is_current"""
            )
            if r[0] not in q_us_players
        }
        # Verified lineup presence per (vmid, vtid):
        # R2-P0-2: Gate pitch_lineup_pids_by_mt on independent PitchAPI lineup coverage (family_state='ok' or non-opta provenance),
        # NOT excluding ops.family_provenance='opta' written by load_lineups during standard run_sync!
        pitch_lineup_pids_by_mt: dict[tuple[int, int], set[int]] = defaultdict(set)
        lineup_pids_by_mt: dict[tuple[int, int], set[int]] = defaultdict(set)
        for mid, tid, pid in conn.execute(
            """SELECT lp.match_id,
                      coalesce(t.merged_into, lp.team_id),
                      coalesce(p.merged_into, lp.player_id)
               FROM core.lineup_players lp
               LEFT JOIN core.teams t ON t.id = lp.team_id
               LEFT JOIN core.players p ON p.id = lp.player_id
               WHERE lp.match_id = ANY(%s)
                 AND (
                   EXISTS (
                     SELECT 1 FROM ops.family_state fs
                     WHERE fs.match_id = lp.match_id AND fs.family = 'lineups' AND fs.status = 'ok'
                   )
                   OR EXISTS (
                     SELECT 1 FROM ops.family_provenance fp
                     WHERE fp.match_id = lp.match_id AND fp.family = 'lineups' AND fp.provider <> 'opta'
                   )
                 )""",
            (matched_mids,),
        ):
            if tid:
                pitch_lineup_pids_by_mt[(mid, tid)].add(pid)
                lineup_pids_by_mt[(mid, tid)].add(pid)
        for (vmid, vtid), entries in pidx.items():
            for pid, _nm, _sh in entries:
                lineup_pids_by_mt[(vmid, vtid)].add(pid)
        for mid, tid, pid in conn.execute(
            """SELECT o.match_id,
                      coalesce(t.merged_into, o.team_id),
                      coalesce(p.merged_into, o.player_id)
               FROM core.opta_lineup_details o
               LEFT JOIN core.teams t ON t.id = o.team_id
               LEFT JOIN core.players p ON p.id = o.player_id
               WHERE o.match_id = ANY(%s)""",
            (matched_mids,),
        ):
            if tid:
                lineup_pids_by_mt[(mid, tid)].add(pid)

        claimed_us_player_keys: set[str] = set(existing_us_pmap.keys())

        total_rows = pf.metadata.num_rows
        for batch in _understat_rosters(pf, mmap):
            cols = batch.to_pydict()
            n = batch.num_rows

            # Group batch rows by (sid, vmid, vtid) for two-phase resolution:
            # Phase 1: Stage 0 Reep / existing understat player_id (lineup-verified!)
            # Phase 2: Non-greedy name fallback with bridged vega_pids REMOVED from the per-(vmid, vtid) pool (PN-61 / Fable P1 #6)!
            grouped: dict[tuple[int, int, int], list[tuple[int, str, str | None, str | None]]] = defaultdict(list)
            for i in range(n):
                usid = safe_str(cols["understat_id"][i])
                vmid, sid, htid, atid = mmap[usid]
                is_home = bool(cols["is_home"][i]) if "is_home" in cols and cols["is_home"][i] is not None else (safe_str(cols["h_a"][i]) == "h")
                vtid = htid if is_home else atid
                if not vtid:
                    continue
                us_pid = safe_str(cols["player_id"][i]) if "player_id" in cols else None
                pname = safe_str(cols["player"][i]) if "player" in cols else None
                grouped[(sid, vmid, vtid)].append((i, usid, us_pid, pname))

            rows = []
            reep_player_claims: list[tuple[str, int, str, str, str | None]] = []

            for (sid, vmid, vtid), items_mt in grouped.items():
                valid_lineup = lineup_pids_by_mt.get((vmid, vtid), set())
                pitch_lineup = pitch_lineup_pids_by_mt.get((vmid, vtid), set())
                bridged_by_idx: dict[int, int] = {}
                bridged_vpid_counts: Counter = Counter()
                bridged_meta: dict[int, tuple[str, int, str, str, str | None]] = {}

                # Phase 1: Deterministic existing understat key OR Reep Stage 0 bridge (lineup-verified, non-circular!)
                for idx_row, _usid, us_pid, pname in items_mt:
                    if not us_pid:
                        continue
                    vpid = existing_us_pmap.get(us_pid)
                    if vpid is not None and vpid in valid_lineup:
                        bridged_by_idx[idx_row] = vpid
                        bridged_vpid_counts[vpid] += 1
                        continue
                    if reep_index is not None and us_pid not in q_us_players:
                        resolved = reep_index.resolve_1to1("player", "understat", us_pid, "opta")
                        if resolved is not None:
                            p_rid, opta_pid = resolved
                            # P0-3 / PN-57: NEVER allow a Reep-created Opta key to act as an anchor for another Reep jump!
                            if ("opta", opta_pid) in reep_created_players:
                                continue
                            vpid = opta_pmap.get(opta_pid)
                            if vpid is not None and vpid in pitch_lineup:
                                bridged_by_idx[idx_row] = vpid
                                bridged_vpid_counts[vpid] += 1
                                bridged_meta[idx_row] = (us_pid, vpid, p_rid, opta_pid, pname)

                # Exclude ALL Phase-1 touched vega_pids (including 2-to-1 conflicted ones, P2-2!) from Phase 2 name fallback!
                excluded_pool: set[int] = set(bridged_vpid_counts.keys())
                resolved_by_idx: dict[int, int] = {}
                for idx_row, vpid in bridged_by_idx.items():
                    if bridged_vpid_counts[vpid] == 1:
                        resolved_by_idx[idx_row] = vpid
                        meta = bridged_meta.get(idx_row)
                        if meta is not None and meta[0] not in claimed_us_player_keys:
                            reep_player_claims.append(meta)
                            claimed_us_player_keys.add(meta[0])

                # Phase 2: Non-greedy name fallback on unbridged rows with bridged vega_pids REMOVED from pool!
                fb_resolved: dict[int, int] = {}
                fb_counts: Counter = Counter()
                for idx_row, _usid, _us_pid, pname in items_mt:
                    if idx_row in resolved_by_idx:
                        continue
                    vpid = _resolve_match_player(pidx, vmid, vtid, pname, exclude_pids=excluded_pool)
                    if vpid is not None:
                        fb_resolved[idx_row] = vpid
                        fb_counts[vpid] += 1
                for idx_row, vpid in fb_resolved.items():
                    if fb_counts[vpid] == 1:
                        resolved_by_idx[idx_row] = vpid

                for idx_row, usid, us_pid, _pname in items_mt:
                    vpid = resolved_by_idx.get(idx_row)
                    if not vpid:
                        continue
                    rows.append((
                        sid, vmid, vtid, vpid, usid,
                        us_pid,
                        safe_str(cols["position"][idx_row]) if "position" in cols else None,
                        safe_smallint(cols["time"][idx_row]) if "time" in cols else None,
                        safe_smallint(cols["goals"][idx_row]) if "goals" in cols else None,
                        safe_smallint(cols["own_goals"][idx_row]) if "own_goals" in cols else None,
                        safe_smallint(cols["assists"][idx_row]) if "assists" in cols else None,
                        safe_smallint(cols["shots"][idx_row]) if "shots" in cols else None,
                        safe_smallint(cols["key_passes"][idx_row]) if "key_passes" in cols else None,
                        safe_real(cols["x_g"][idx_row]) if "x_g" in cols else None,
                        safe_real(cols["x_a"][idx_row]) if "x_a" in cols else None,
                        safe_real(cols["x_g_chain"][idx_row]) if "x_g_chain" in cols else None,
                        safe_real(cols["x_g_buildup"][idx_row]) if "x_g_buildup" in cols else None,
                        safe_smallint(cols["yellow_card"][idx_row]) if "yellow_card" in cols else None,
                        safe_smallint(cols["red_card"][idx_row]) if "red_card" in cols else None,
                    ))

            if reep_index is not None and reep_player_claims:
                for us_pid, vpid, p_rid, opta_pid, pname in reep_player_claims:
                    claim = claim_reep_link(
                        conn,
                        entity_type="player",
                        target_provider="understat",
                        target_key=us_pid,
                        entity_id=vpid,
                        reep_id=p_rid,
                        release_stamp=reep_index.stamp,
                        release_sha256=reep_index.release_sha256,
                        direction="forward",
                        anchor_tier="tier0a",
                        anchor_provider="opta",
                        anchor_key=opta_pid,
                        entity_name=pname,
                        record_discrepancy_review=False,
                    )
                    if claim.claimed:
                        existing_us_pmap[us_pid] = vpid

            if rows:
                with conn.transaction():
                    written += _copy_upsert(
                        conn, "understat_player_match_stats",
                        ["season_id", "match_id", "team_id", "player_id", "understat_match_key", "understat_player_id",
                         "position", "minutes", "goals", "own_goals", "assists", "shots", "key_passes",
                         "xg", "xa", "xg_chain", "xg_buildup", "yellow_card", "red_card"],
                        rows,
                        ["season_id", "match_id", "player_id"],
                    )
        return total_rows, written

    if asset_name == "understat_shots.parquet":
        # PN-61: Consume verified roster mapping from core.understat_player_match_stats FIRST!
        roster_by_uspid: dict[tuple[int, int, str], int] = {}
        roster_pids_with_uspid: dict[tuple[int, int], set[int]] = defaultdict(set)
        roster_idx: dict[tuple[int, int], list[tuple[int, str, int | None]]] = defaultdict(list)
        for mid, tid, pid, us_pid, pname in conn.execute(
            """SELECT u.match_id,
                      coalesce(t.merged_into, u.team_id),
                      coalesce(p.merged_into, u.player_id),
                      u.understat_player_id,
                      coalesce(pm.name, p.name)
               FROM core.understat_player_match_stats u
               JOIN core.players p ON p.id = u.player_id
               LEFT JOIN core.players pm ON pm.id = p.merged_into
               LEFT JOIN core.teams t ON t.id = u.team_id
               WHERE u.match_id = ANY(%s)""",
            (matched_mids,),
        ):
            if tid:
                if us_pid:
                    roster_by_uspid[(mid, tid, us_pid)] = pid
                    roster_pids_with_uspid[(mid, tid)].add(pid)
                if pname:
                    roster_idx[(mid, tid)].append((pid, pname, None))

        by_match: dict[tuple[int, int], list[tuple]] = defaultdict(list)
        for batch in pf.iter_batches(batch_size=BATCH_SIZE):
            cols = batch.to_pydict()
            n = batch.num_rows
            total_rows += n
            has_pid = "player_id" in cols
            for i in range(n):
                usid = safe_str(cols["understat_id"][i])
                if not usid or usid not in mmap:
                    continue
                vmid, sid, htid, atid = mmap[usid]
                is_home = bool(cols["is_home"][i]) if "is_home" in cols and cols["is_home"][i] is not None else (safe_str(cols["h_a"][i]) == "h")
                vtid = htid if is_home else atid
                us_pid = safe_str(cols["player_id"][i]) if has_pid else None
                pname = safe_str(cols["player"][i]) if "player" in cols else None
                vpid = None
                if vtid and us_pid:
                    vpid = roster_by_uspid.get((vmid, vtid, us_pid))
                excl_claimed = roster_pids_with_uspid.get((vmid, vtid)) if (us_pid and vtid) else None
                if vpid is None and vtid and (vmid, vtid) in roster_idx:
                    vpid = _resolve_match_player(roster_idx, vmid, vtid, pname, exclude_pids=excl_claimed)
                if vpid is None:
                    vpid = _resolve_match_player(pidx, vmid, vtid, pname, exclude_pids=excl_claimed)
                by_match[(sid, vmid)].append((
                    vtid, vpid,
                    safe_str(cols["id"][i]) if "id" in cols else None,
                    safe_smallint(cols["minute"][i]) if "minute" in cols else None,
                    safe_real(cols["x"][i]) if "x" in cols else None,
                    safe_real(cols["y"][i]) if "y" in cols else None,
                    safe_real(cols["x_g"][i]) if "x_g" in cols else None,
                    safe_str(cols["result"][i]) if "result" in cols else None,
                    safe_str(cols["situation"][i]) if "situation" in cols else None,
                    safe_str(cols["shot_type"][i]) if "shot_type" in cols else None,
                    safe_str(cols["last_action"][i]) if "last_action" in cols else None,
                    safe_str(cols["player_assisted"][i]) if "player_assisted" in cols else None,
                ))
        written = _write_external_shots(
            conn, "understat", mmap, by_match,
            ["understat_shot_id", "minute", "x", "y", "xg", "result", "situation", "shot_type",
             "last_action", "assist_player_name"],
        )
        return total_rows, written

    return 0, 0


def repair_opta_events(
    conn,
    opta_events_path: Path | None = None,
    *,
    scratch_dir: Path | None = None,
    dry_run: bool = False,
) -> dict:
    """Idempotent, chunked, locked backfill for Opta-owned core.match_events (PN-94).

    Repairs legacy rows affected by:
      1. Inverted substitutions (player_id=player_off_id, related_player_id=player_on_id);
      2. Goal assist_player_id leaked into related_player_id (must be NULL on non-substitutions);
      3. Opta "second_yellow" misclassified as "yellow_card" (must be "second_yellow");
      4. Broken period mapping (NULL minute -> NULL; ET >90' on ET matches -> "extra_time"). A half settled from
         the raw file is kept (PN-126); repair_opta_halves settles the others.

    Strictly skips any match whose 'events' family is owned by a non-Opta provider (e.g. PitchAPI).
    Only rewrites and bumps core.matches.revision + ops.resource_versions on matches whose
    canonical event tuples actually differ (100% idempotent on repeat runs).
    """
    import shutil

    from .catalog import classify_asset, discover_github_assets
    from .sync import _materialize_ephemeral

    summary: dict = {
        "status": "ok",
        "dry_run": bool(dry_run),
        "matches_scanned": 0,
        "matches_needing_repair": 0,
        "matches_repaired": 0,
        "rows_written": 0,
        "skipped_non_opta": 0,
    }
    got_lock = False
    ephemeral_scratch: Path | None = None
    temp_cleanup: list[Path] = []
    try:
        if not dry_run:
            got_lock = bool(
                conn.execute("SELECT pg_try_advisory_lock(hashtextextended('vega_v2_panna_sync', 0))").fetchone()[0]
            )
            if not got_lock:
                summary["status"] = "skipped_locked"
                return summary

        if opta_events_path is None:
            sc_dir = Path(scratch_dir) if scratch_dir else None
            if sc_dir is None:
                ephemeral_scratch = Path(tempfile.mkdtemp(prefix="vega_opta_ev_"))
                sc_dir = ephemeral_scratch
            cand = sc_dir / "opta_events.parquet"
            if cand.exists():
                ev_path = cand
            else:
                token = os.environ.get("GITHUB_TOKEN")
                assets = discover_github_assets(token=token, releases=("opta-latest",))
                target = next((a for a in assets if classify_asset(a["release_tag"], a["name"]) == "opta_events"), None)
                if target is None:
                    summary["status"] = "missing_asset"
                    return summary
                mat = _materialize_ephemeral(target, sc_dir, token=token)
                ev_path, is_temp = mat[0], mat[1]
                if is_temp and ephemeral_scratch is None:
                    temp_cleanup.append(ev_path)
        else:
            ev_path = Path(opta_events_path)
            if not ev_path.exists():
                summary["status"] = "missing_asset"
                return summary

        # Load Opta-owned current match mappings + ET flag + edition id.
        # Strict ownership guard:
        #   - Never touch matches where events family provenance belongs to a non-Opta provider;
        #   - Never touch attested archive matches (core.archive_match_attestations);
        #   - Without explicit ops.family_provenance(family='events', provider='opta'), require
        #     m.source = 'opta' AND ZERO PitchAPI provider_ids (current OR retired — PN-87 R2-P1-8b).
        total_opta_current = int(
            conn.execute(
                """SELECT count(*) FROM core.provider_ids pi
                   WHERE pi.entity_type = 'match' AND pi.provider = 'opta' AND pi.is_current"""
            ).fetchone()[0]
        )
        opta_matches: dict[str, tuple[int, int, int | None]] = {}
        for omid, vmid, sid, ed_id in conn.execute(
            """SELECT pi.provider_key, m.id, m.season_id, m.competition_season_id
               FROM core.provider_ids pi
               JOIN core.matches m ON m.id = pi.entity_id
               WHERE pi.entity_type = 'match' AND pi.provider = 'opta' AND pi.is_current
                 AND NOT EXISTS (
                   SELECT 1 FROM ops.family_provenance fp
                   WHERE fp.match_id = m.id AND fp.family = 'events' AND fp.provider <> 'opta'
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM core.archive_match_attestations ama
                   WHERE ama.match_id = m.id
                 )
                 AND (
                   EXISTS (
                     SELECT 1 FROM ops.family_provenance fp
                     WHERE fp.match_id = m.id AND fp.family = 'events' AND fp.provider = 'opta'
                   )
                   OR (
                     m.source = 'opta'
                     AND NOT EXISTS (
                       SELECT 1 FROM core.provider_ids pa
                       WHERE pa.entity_type = 'match' AND pa.provider = 'pitchapi'
                         AND pa.entity_id = m.id
                     )
                   )
                 )"""
        ).fetchall():
            opta_matches[str(omid)] = (int(vmid), int(sid), int(ed_id) if ed_id is not None else None)

        summary["skipped_non_opta"] += max(0, total_opta_current - len(opta_matches))
        if not opta_matches:
            return summary

        team_map = _opta_team_map(conn)
        player_map = _opta_player_map(conn)

        pf = pq.ParquetFile(ev_path)
        schema_names = set(pf.schema_arrow.names)
        req_cols = {"match_id", "event_type", "minute", "second", "team_id", "player_id", "player_off_id", "player_on_id"}
        missing_cols = sorted(req_cols - schema_names)
        if missing_cols:
            raise ValueError(f"MISSING_REQUIRED_COLUMNS: opta_events missing {missing_cols}")
        has_ev_id = "event_id" in schema_names
        want_cols = [
            "match_id", "event_type", "minute", "second", "team_id",
            "player_id", "player_off_id", "player_on_id",
        ] + (["event_id"] if has_ev_id else []) + [c for c in (
            "competition", "season", "player_name", "related_player_id", "assist_player_id",
            "player_off_name", "player_on_name") if c in schema_names]

        # Bound peak RAM on 4 GiB Fargate by partitioning large backfills into waves of <= 30,000 matches
        # ordered by (season_id, match_id) so each 500-match chunk also prunes core.match_events partitions!
        ordered_omids = sorted(opta_matches.keys(), key=lambda k: (opta_matches[k][1], opta_matches[k][0], k))
        wave_size = 30_000
        for wave_start in range(0, len(ordered_omids), wave_size):
            wave_omids = ordered_omids[wave_start:wave_start + wave_size]
            wave_map = {k: opta_matches[k] for k in wave_omids}

            by_match: dict[tuple[int, int, str, int | None], list[tuple]] = defaultdict(list)
            observed_goals = defaultdict(list)
            replays = reviewed_replays.Replays()
            for batch in pf.iter_batches(batch_size=BATCH_SIZE, columns=want_cols):
                cols = batch.to_pydict()
                n = batch.num_rows
                for i in range(n):
                    omid = safe_str(cols["match_id"][i])
                    if not omid or omid not in wave_map:
                        continue
                    vmid, sid, ed_id = wave_map[omid]
                    event = _opta_event(cols, i, team_map, player_map)
                    if event is not None:
                        if omid in replays.clocks.keys:
                            replays.clocks.observe(omid, event[3], cols, i)
                        if event[3] == "goal":
                            reviewed_own_goals.observe(observed_goals, omid, cols, i)
                            replays.goal(omid, cols, i, event[6])
                        by_match[(sid, vmid, omid, ed_id)].append(event)

            wave_keys = sorted(by_match.keys(), key=lambda k: (k[0], k[1], k[2]))
            summary["matches_scanned"] += len(wave_keys)

            for chunk_start in range(0, len(wave_keys), 500):
                chunk_keys = wave_keys[chunk_start:chunk_start + 500]
                chunk_sids = sorted({k[0] for k in chunk_keys})
                chunk_mids = sorted({k[1] for k in chunk_keys})
                existing_by_sm: dict[tuple[int, int], list[tuple]] = defaultdict(list)
                for r in conn.execute(
                    """SELECT season_id, match_id, seq, team_id, event_type::text, minute, period::text,
                              player_id, related_player_id, coalesce(is_own_goal, false), coalesce(is_penalty, false)
                       FROM core.match_events
                       WHERE season_id = ANY(%s) AND match_id = ANY(%s)
                       ORDER BY season_id, match_id, seq""",
                    (chunk_sids, chunk_mids),
                ).fetchall():
                    existing_by_sm[(int(r[0]), int(r[1]))].append(
                        (r[3], r[4], r[5], r[6], r[7], r[8], bool(r[9]), bool(r[10]))
                    )

                kept = KeptHalves(conn, [(k[0], k[1]) for k in chunk_keys], "match_events", incoming_goals=observed_goals)
                sheets = replays.sheets(conn, chunk_keys, kept.own_reviews, lock=False)
                kept.fixed_duration = {m for m, sheet in sheets.items() if sheet and sheet.result}
                proposed = {}
                for key in chunk_keys:
                    sid, vmid, omid, ed_id = key
                    raw_evs = by_match.pop(key)
                    if not replays.clocks.permits(omid):
                        continue
                    evs_sorted = _with_kept_halves(raw_evs, kept, vmid, sheets.get(vmid))
                    if evs_sorted is None or not reviewed_replays.permits(sheets, vmid, evs_sorted, kept.facts.get(vmid)):
                        continue
                    proposed[key] = _event_rows(sid, vmid, evs_sorted)
                # Compare the same periods as a normal reload. Retain the original
                # proposals so _replace_matches rechecks the evidence under lock.
                _, preview = joined_details.supplement(
                    conn, "match_events", _EVENT_FIELDS,
                    [row for rows in proposed.values() for row in rows], lock=False,
                )
                wanted = defaultdict(list)
                for row in preview:
                    wanted[row[:2]].append(row[3:11])
                diff_entries = [(*key, rows) for key, rows in proposed.items()
                                if wanted[key[:2]] != existing_by_sm[key[:2]]]

                if not diff_entries:
                    continue
                summary["matches_needing_repair"] += len(diff_entries)
                if dry_run:
                    continue

                def _apply_chunk(_diff=diff_entries):
                    lock_mids = sorted({entry[1] for entry in _diff})
                    rows_to_ins = []
                    repaired_sm: list[tuple[int, int]] = []
                    event_players: set[int] = set()
                    current = facts_of(conn, lock_mids, lock=True)
                    if any(current.get(mid) != kept.facts.get(mid) for mid in lock_mids):
                        raise ValueError("Match facts changed during event repair. Recompute the repair from current scores.")
                    # The preview predates the row locks. A different owner or a
                    # new dispute cannot authorise the planned event replacement.
                    reviewed = kept.own_reviews.keys() & set(lock_mids)
                    confirmed = reviewed_own_goals.load(conn, reviewed, current, incoming=observed_goals)
                    locked_sheets = replays.sheets(conn, _diff, kept.own_reviews, lock=True)
                    live_ok = {
                        (str(r[0]), int(r[1]))
                        for r in conn.execute(
                            """SELECT pi.provider_key, pi.entity_id
                               FROM core.provider_ids pi
                               JOIN core.matches m ON m.id = pi.entity_id
                               WHERE pi.entity_type = 'match' AND pi.provider = 'opta'
                                 AND pi.is_current AND pi.entity_id = ANY(%s)
                                 AND NOT EXISTS (
                                   SELECT 1 FROM ops.family_provenance fp
                                   WHERE fp.match_id = pi.entity_id AND fp.family = 'events' AND fp.provider <> 'opta'
                                 )
                                 AND NOT EXISTS (
                                   SELECT 1 FROM core.archive_match_attestations ama
                                   WHERE ama.match_id = pi.entity_id
                                 )
                                 AND (
                                   EXISTS (
                                     SELECT 1 FROM ops.family_provenance fp
                                     WHERE fp.match_id = pi.entity_id AND fp.family = 'events' AND fp.provider = 'opta'
                                   )
                                   OR (
                                     m.source = 'opta'
                                     AND NOT EXISTS (
                                       SELECT 1 FROM core.provider_ids pa
                                       WHERE pa.entity_type = 'match' AND pa.provider = 'pitchapi'
                                         AND pa.entity_id = pi.entity_id
                                     )
                                   )
                                 )""",
                            (lock_mids,),
                        ).fetchall()
                    }
                    skipped_live = 0
                    for sid, vmid, omid, _, rows in _diff:
                        if ((omid, vmid) not in live_ok
                                or locked_sheets.get(vmid, ()) != sheets.get(vmid, ())
                                or vmid in reviewed and confirmed.get(vmid) != kept.own_reviews[vmid]):
                            skipped_live += 1
                            continue
                        repaired_sm.append((sid, vmid))
                        rows_to_ins.extend(rows)
                    if repaired_sm:
                        marked = _mark_family_opta(conn, {(vmid, sid) for sid, vmid in repaired_sm}, ("events",))
                        w_cnt, changed = _replace_matches(
                            conn, "match_events", _EVENT_FIELDS, rows_to_ins, event_players=event_players,
                        )
                        settle_extra_time(conn, {(s, m) for s, m in changed if m not in kept.own_reviews},
                                          changed_out=changed)
                        _publish_matches_tx(conn, changed | marked, event_players=event_players)
                        return len(changed), w_cnt, skipped_live
                    return 0, 0, skipped_live

                m_cnt, r_cnt, sk_cnt = _run_tx_with_retry(conn, _apply_chunk, label=f"repair_opta_events:{wave_start}:{chunk_start}")
                summary["matches_repaired"] += int(m_cnt)
                summary["rows_written"] += int(r_cnt)
                summary["skipped_non_opta"] += int(sk_cnt)
            by_match.clear()
        return summary
    finally:
        try:
            for p in temp_cleanup:
                p.unlink(missing_ok=True)
            if ephemeral_scratch is not None:
                shutil.rmtree(ephemeral_scratch, ignore_errors=True)
        finally:
            if got_lock and not getattr(conn, "closed", False):
                try:
                    conn.execute("SELECT pg_advisory_unlock(hashtextextended('vega_v2_panna_sync', 0))")
                except Exception:
                    pass


def pin_opta_calendar(conn, fixtures, *, asset_sha256, published, competitions=None):
    """Pin raw post-freeze F9 fixture identities independently of reconciliation.
    Asset time bounds calendar coverage only. It is never XI publication time.
    """
    from datetime import date, timezone
    from psycopg.types.json import Jsonb
    from ..ml_observations import _ensure_utc_dt
    from ..ml_registry import parse_sha256, compute_manifest_sha256
    from .reconcile import _is_recognized_unplayed_raw, _map_status

    stamp = _ensure_utc_dt(published, field_name="asset_updated_at")
    codes = sorted(competitions if competitions is not None else {f["competition"] for f in fixtures})
    if stamp is None or not codes:
        return
    first = date(2026, 12, 8)
    # Include the observed prefix of the publication day. Its full source
    # list (including unfinished fixtures) is distinct from a closed-day pin.
    # The exporter checks published_at before using an asset for either.
    last = min(stamp.astimezone(timezone.utc).date(), date(2027, 6, 30))
    if first > last:
        return
    days = {(first+timedelta(days=i)).isoformat(): [] for i in range((last-first).days+1)}
    for f in fixtures:
        day = f["match_date"]
        if day is not None and first <= day <= last:
            status = _map_status(f["match_status"])
            # Reconciliation's default must not hide an unknown result on an open day.
            if status == "not_started" and not _is_recognized_unplayed_raw(f["match_status"]):
                status = "unknown"
            days[day.isoformat()].append([f["competition"], f["match_id"], f["home_team_id"],
                                          f["away_team_id"], status])
    for values in days.values():
        values.sort(key=lambda item: str(item[1]))
    conn.execute("""INSERT INTO ops.opta_source_calendars
        (asset_sha256,published_at,through_day,days,calendar_sha256,competitions)
        VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (parse_sha256(asset_sha256), stamp, last, Jsonb(days), compute_manifest_sha256([codes, days]), codes))
