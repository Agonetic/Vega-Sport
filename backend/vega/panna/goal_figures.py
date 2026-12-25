"""The goals and own goals of the Opta statistics file (FAILURE_MODES.md, PN-158), kept in ops.opta_goal_figures."""

from pathlib import Path

from .catalog import safe_smallint, safe_str

_COPY = """COPY _figures(season_id, match_id, player_id, team_id, goals, own_goals) FROM STDIN"""
# One row per player of a match, whatever the file repeats.
_NEW = """(SELECT season_id, match_id, player_id, max(team_id) AS team_id, max(goals) AS goals, max(own_goals) AS own_goals
           FROM _figures GROUP BY 1, 2, 3)"""
_CHANGED = f"""FROM {_NEW} n LEFT JOIN ops.opta_goal_figures f USING (season_id, match_id, player_id)
   WHERE (f.team_id, f.goals, f.own_goals) IS DISTINCT FROM (n.team_id, n.goals, n.own_goals)"""
# In the matches the file still has: those it no longer has say nothing.
_GONE = """FROM ops.opta_goal_figures f JOIN _file_matches m USING (season_id, match_id)
   WHERE NOT EXISTS (SELECT 1 FROM _figures n WHERE (n.season_id, n.match_id, n.player_id) = (f.season_id, f.match_id, f.player_id))"""


def _read(path: Path, match_map: dict, teams: dict, players: dict) -> tuple[list[tuple], set[tuple[int, int]]]:
    """The figures above zero of the whole file, and every match it has."""
    import pyarrow.compute as pc
    import pyarrow.dataset as ds

    data = ds.dataset(path, format="parquet")
    names = [name for name in ("match_id", "player_id", "team_id", "goals", "ownGoals") if name in data.schema.names]
    rows, matches = [], set()
    for batch in data.to_batches(columns=names):
        matches.update(match_map[key] for key in pc.unique(batch.column("match_id")).to_pylist() if key in match_map)
        scored = None
        for name in ("goals", "ownGoals"):
            if name in names:
                some = pc.fill_null(pc.greater(batch.column(name), 0), False)
                scored = some if scored is None else pc.or_(scored, some)
        if scored is None:
            continue
        for row in batch.filter(scored).to_pylist():
            pair, player = match_map.get(safe_str(row["match_id"])), players.get(safe_str(row["player_id"]) or "")
            if pair and player:
                rows.append((pair[1], pair[0], player, teams.get(safe_str(row.get("team_id")) or ""),
                             safe_smallint(row.get("goals")) or 0, safe_smallint(row.get("ownGoals")) or 0))
    return rows, {(sid, mid) for mid, sid in matches}


def load_goal_figures(conn, path: Path, *, dry_run: bool = False) -> tuple[dict[str, int], set[tuple[int, int]]]:
    """Make ops.opta_goal_figures say what the whole file says; returns the counts and the matches that changed."""
    from .ingest import _opta_match_map_with_status, _opta_player_map, _opta_team_map

    match_map, retired = _opta_match_map_with_status(conn)
    rows, matches = _read(Path(path), {key: pair for key, pair in match_map.items() if key not in retired}, _opta_team_map(conn), _opta_player_map(conn))
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("CREATE TEMP TABLE _figures (LIKE ops.opta_goal_figures) ON COMMIT DROP")
        cur.execute("CREATE TEMP TABLE _file_matches (season_id smallint, match_id integer, PRIMARY KEY (season_id, match_id)) ON COMMIT DROP")
        with cur.copy(_COPY) as copy:
            for row in rows:
                copy.write_row(row)
        with cur.copy("COPY _file_matches FROM STDIN") as copy:
            for row in matches:
                copy.write_row(row)
        cur.execute("CREATE INDEX ON _figures (season_id, match_id, player_id)")
        cur.execute("ANALYZE _figures")
        cur.execute("ANALYZE _file_matches")
        gone = cur.execute(f"SELECT f.season_id, f.match_id, f.player_id {_GONE}").fetchall()
        changed = cur.execute(f"SELECT season_id, match_id, player_id {_CHANGED}").fetchall()
        if not dry_run:
            cur.execute(f"""DELETE FROM ops.opta_goal_figures d USING (SELECT f.season_id, f.match_id, f.player_id {_GONE}) g
                            WHERE (d.season_id, d.match_id, d.player_id) = (g.season_id, g.match_id, g.player_id)""")
            cur.execute(f"""INSERT INTO ops.opta_goal_figures AS o (season_id, match_id, player_id, team_id, goals, own_goals)
                            SELECT season_id, match_id, player_id, n.team_id, n.goals, n.own_goals {_CHANGED}
                            ON CONFLICT (season_id, match_id, player_id) DO UPDATE
                            SET team_id = EXCLUDED.team_id, goals = EXCLUDED.goals, own_goals = EXCLUDED.own_goals
                            WHERE (o.team_id, o.goals, o.own_goals) IS DISTINCT FROM (EXCLUDED.team_id, EXCLUDED.goals, EXCLUDED.own_goals)""")
    counts = {"file_matches": len(matches), "file_figures": len(rows), "written": len(changed), "removed": len(gone)}
    return counts, {(sid, mid) for sid, mid, _player in (*gone, *changed)}


def refresh_goal_figures(conn, path=None, *, scratch_dir=None, dry_run: bool = False) -> dict:
    """The command `--mode load-opta-goal-figures`: the figures alone, before a repair of old matches. Settles no score."""
    from tempfile import TemporaryDirectory

    from .catalog import classify_asset, discover_github_assets
    from .sync import _materialize_ephemeral

    if scratch_dir is not None:
        Path(scratch_dir).mkdir(parents=True, exist_ok=True)
    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    try:
        with TemporaryDirectory(prefix="vega_goal_figures_", dir=scratch_dir) as folder:
            if path is None:
                asset = next((a for a in discover_github_assets(releases=("opta-latest",))
                              if classify_asset(a["release_tag"], a["name"]) == "opta_player_stats"), None)
                if asset is None:
                    raise RuntimeError("MISSING_PANNADATA_ASSET: opta_player_stats")
                path = _materialize_ephemeral(asset, Path(folder))[0]
            counts, _changed = load_goal_figures(conn, Path(path), dry_run=dry_run)
        return {"status": "ok", "dry_run": dry_run, **counts}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
