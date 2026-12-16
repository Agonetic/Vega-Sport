// Same clock, restarts and possession boundaries as prepare-match-sequences.py.
// Send each event once. Shot windows and defensive markers share that timeline.
import { createHash } from "node:crypto";
import { reject, send } from "./http.mjs";
import references from "./action-reference.json" with { type: "json" };

const kinds = new Map([
  [1, "pass"], [2, "offside"], [3, "dribble"], [7, "tackle"], [8, "intercept"],
  [10, "save"], [11, "claim"], [12, "clearance"], [49, "recovery"], [50, "loss"],
  [13, "shot"], [14, "shot"], [15, "shot"], [16, "shot"],
]);
const stops = new Set([4, 5, 6, 30, 32, 74]);
const control = new Set([1, 2, 3, 11, 49]);
const coordinate = n => Number.isFinite(n) && n >= 0 && n <= 100;
function flags(raw) {
  if (!raw) return {};
  try { return JSON.parse(raw) ?? {}; } catch { return {}; }
}
function onTarget(row) {
  return row.type_code === 16 || (row.type_code === 15 && !Object.hasOwn(flags(row.flags), "82"));
}
function timeline(rows, f) {
  const ref = references[f.season.slice(0, 4)];
  const actions = [], markers = [];
  let previous, period, last, owner, chain = 0, active = false;
  const ids = new Set();
  for (const r of rows) {
    const { type_code: code, period_code: half, minute, second, x, y, end_x: ex, end_y: ey } = r;
    if (!(half >= 1 && half <= 4)) continue;
    if (stops.has(code) || half !== period) {
      active = false;
      last = null;
      period = half;
    }
    const side = r.team_id == null ? null :
      r.team_id === f.home_internal_id ? "home" : r.team_id === f.away_internal_id ? "away" : null;
    const at = minute * 60 + second;
    const name = r.player_name;
    const timed = side && Number.isInteger(minute) && minute >= 0 && Number.isInteger(second) && second >= 0;
    const q = flags(r.flags);
    if ((code === 17 || code === 19) && timed) {
      const kind = code === 19 ? "sub" : Object.hasOwn(q, "33") || Object.hasOwn(q, "32") ? "red" : "yellow";
      markers.push({ at, period, kind, side, name });
    }
    let kind = kinds.get(code);
    if (!kind) continue;
    if (!timed || !coordinate(x) || !coordinate(y)) {
      if (kind === "shot") return null;
      active = false;
      previous = null;
      continue;
    }
    const continuous = last != null && at >= last && at - last <= 15;
    last = at;
    const ok = !!r.outcome_code;
    const restart = code === 1 && ["5", "6", "107", "124"].some(k => Object.hasOwn(q, k));
    if (restart || !continuous) active = false;
    if (kind === "shot" || control.has(code) || ((code === 7 || code === 8) && ok)) {
      if (owner !== side) active = false;
      owner = side;
    }
    if (code === 1 && Object.hasOwn(q, "6")) kind = "corner";
    if (!active) chain++;
    const step = { kind, at, period, side, name, x, y, chain, ok, restart, seq: actions.length };
    if (code === 1 || code === 2) {
      step.complete = ok;
      if (coordinate(ex) && coordinate(ey)) Object.assign(step, { ex, ey });
    }
    if (kind === "shot") {
      if (!r.shot_id || ids.has(r.shot_id)) return null;
      ids.add(r.shot_id);
      Object.assign(step, { id: r.shot_id, goal: code === 16, onTarget: onTarget(r) });
    }
    const zone = Math.min(5, Math.floor(x * .06)) + 6 * Math.min(3, Math.floor(y * .04));
    const value = code === 16 ? 1 : ref?.values[`${code}:${Number(ok)}`]?.[zone];
    if (value != null && ref) {
      const prior = previous && !restart && continuous ? previous.value * (previous.side === side ? 1 : -1) : 0;
      step.localValue = Number((value - prior).toFixed(6));
    }
    previous = value != null && code !== 16 ? { side, value } : null;
    actions.push(step);
    active = owner != null && code !== 2 && code !== 16 && code !== 50;
  }
  return ids.size ? { actions, markers, surface: ref?.surface ?? null } : null;
}

// Use the same coordinates and shot outcomes as the selected match. Only prior
// match days in this edition, retaining games in which one side had no shots.
async function shotHistory(read, f) {
  const prior = { home: [], away: [] };
  const rows = await read(`WITH picked_matches AS (
    SELECT match_id, home_team_id, away_team_id FROM api.match_analysis_history
    WHERE season_id=$1::smallint AND competition_season_id=$2 AND day<$3::date
      AND (home_team_id=ANY($4::integer[]) OR away_team_id=ANY($4::integer[]))
    ORDER BY day DESC, match_id DESC LIMIT 96
  )
  SELECT p.*, a.* FROM picked_matches p
  CROSS JOIN LATERAL (
    SELECT team_id, type_code, flags, x, y FROM api.match_analysis_actions
    WHERE season_id=$1::smallint AND match_id=p.match_id
      AND period_code BETWEEN 1 AND 4 AND type_code BETWEEN 13 AND 16
      AND x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100
    ORDER BY ordinal LIMIT 128
  ) a`, [f.season_id, f.competition_season_id, f.day, [f.home_internal_id, f.away_internal_id]]);
  for (const side of ["home", "away"]) {
    const id = f[side + "_internal_id"];
    const games = new Map();
    for (const r of rows) {
      if (r.home_team_id !== id && r.away_team_id !== id) continue;
      if (!games.has(r.match_id)) games.set(r.match_id, []);
      if (r.team_id === id) games.get(r.match_id).push([r.x, r.y, r.type_code === 16, onTarget(r)]);
    }
    prior[side] = [...games.values()];
  }
  return prior;
}

export async function serveMatchActions(read, req, id) {
  const [f] = await read(`SELECT match_id, season_id, season, day, status, competition_season_id,
      home_internal_id, away_internal_id FROM api.match_detail_fixtures
    WHERE match_id=api.internal_id('match',$1)`, [id]);
  if (!f) reject(404, "Match introuvable.");
  let data = null;
  if (f.status === "finished" && f.home_internal_id && f.away_internal_id) {
    const rows = await read(`SELECT ordinal, team_id, player_name, shot_id, type_code, period_code,
        minute, second, x, y, end_x, end_y, outcome_code, flags
      FROM api.match_analysis_actions WHERE season_id=$1::smallint AND match_id=$2
      ORDER BY ordinal LIMIT 5001`, [f.season_id, f.match_id]);
    if (rows.length <= 5000) {
      rows.sort((a,b) => a.period_code - b.period_code || a.minute - b.minute || a.second - b.second || a.ordinal - b.ordinal);
      data = timeline(rows, f);
      if (data) data.prior = await shotHistory(read, f);
    }
  }
  // Action ingestion can finish after the fixture's own revision has settled.
  const serialized = JSON.stringify({ data });
  const etag = `W/"actions-${createHash("sha256").update(serialized).digest("hex")}"`;
  return send(req, null, 200, { serialized, etag, ttl: data ? 300 : 15, maxBytes: 2 * 1024 * 1024 });
}
