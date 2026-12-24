// What each shot of a finished match was worth, from the site's own live model.
// Failure modes MT-1 to MT-13: docs/FAILURE_MODES_MATCH_TURNS.md.
import { ctmcOutcome } from "../../../shared/inplay.js";
import { byClock, halfOf, minuteOf, placeOf } from "./match-clock.js";

const finite = Number.isFinite;
const sum = (list, value) => list.reduce((t, e) => t + value(e), 0);
const sideOf = (name) => (name === "home" ? 0 : 1);
const LEAST = 94; // The axis always shows some stoppage time.
const LAST_ADDED = 7; // The model has no time left at 90+8.

/** The model's minute: the first half stops at 45, 90+4 is 94. */
function modelMinute({ minute, minuteAdded, ...e }) {
  if (halfOf({ minute, minuteAdded, ...e }) === "first")
    return Math.min(45, minute);
  return minute >= 90 ? 90 + (minuteAdded || minute - 90) : minute;
}

/** What orders the 45th minute of the model: the first half's added time, then the second half's first minute. */
const lateAt45 = (e) =>
  placeOf(e) !== "first"
    ? Infinity
    : e.minuteAdded || Math.max(0, e.minute - 45);

/** The model at a minute and a state [home goals, away goals, home reds, away reds]. */
function reader({ rates, inplay, model }) {
  const settings = { ...inplay, version: model.version },
    known = new Map();
  const at = (minute, state, added) =>
    ctmcOutcome(
      rates.home,
      rates.away,
      Math.min(90, minute),
      ...state,
      settings,
      added,
    );
  return (minute, state) => {
    const [h, a, redH, redA] = state,
      key = `${minute}|${h - a}|${redH}|${redA}`;
    let odds = known.get(key);
    if (!odds) {
      const added = Math.min(LAST_ADDED, Math.max(0, minute - 90)),
        odd = added % 2;
      odds = at(minute, state, added - odd);
      // The model ends stoppage time on even minutes: between two, their middle.
      if (odd) {
        const later = at(minute, state, added + 1);
        odds = odds.map((p, i) => (p + later[i]) / 2);
      }
      known.set(key, odds);
    }
    return odds;
  };
}

/**
 * A match the reader can take apart, or null when its shots and the model do not tell the same
 * story. `seconds`: Map of a shot's id to its second, when the events give it.
 */
export function matchTurns(review, past, seconds) {
  const rows = review?.rows;
  if (
    !rows?.length ||
    !review.xgModel ||
    rows[0].score == null ||
    rows.some((r) => String(r.period ?? "").startsWith("Extra")) ||
    past?.model?.version !== "inplay-v3" ||
    past.extraTime ||
    !past.inplay?.profile ||
    !finite(past.rates?.home) ||
    !finite(past.rates?.away)
  )
    return null;
  const timed = seconds && rows.every((r) => finite(seconds.get(r.id)));
  const shots = rows
    .map((row) => {
      const own = !!row.ownGoal,
        framed = own
          ? null
          : (review.sources?.get(row.id)?.agoneticXgot ?? row.xgot ?? null);
      return {
        id: row.id,
        row,
        own,
        k: own ? 1 - sideOf(row.side) : sideOf(row.side),
        minute: modelMinute(row),
        late: lateAt45(row),
        goal: !!row.goal,
        xg: own ? null : row.shotXg,
        xgot: own ? null : row.onTarget ? framed : 0,
      };
    })
    .sort(
      (a, b) =>
        a.minute - b.minute ||
        byClock(a.row, b.row) ||
        (timed ? seconds.get(a.id) - seconds.get(b.id) : 0),
    );
  const events = past.events || [];
  const goals = (list, k) => list.filter((e) => e === k).length;
  const mine = shots.filter((s) => s.goal).map((s) => s.k),
    model = events.filter((e) => e.kind === "goal").map((e) => sideOf(e.side));
  if ([0, 1].some((k) => goals(mine, k) !== goals(model, k))) return null;
  return {
    odds: reader(past),
    shots,
    reds: events
      .filter((e) => e.kind === "red")
      .map((e) => ({
        k: sideOf(e.side),
        minute: e.minute >= 90 ? 90 + (e.added || e.minute - 90) : e.minute,
        late: lateAt45({ minute: e.minute, minuteAdded: e.added }),
        at: minuteOf({ minute: e.minute, minuteAdded: e.added }),
      })),
    score: [goals(mine, 0), goals(mine, 1)],
    length: Math.max(LEAST, ...shots.map((s) => s.minute + 1)),
  };
}

const START = [0, 0, 0, 0];
const plus = (state, i) => state.map((n, j) => (j === i ? n + 1 : n));

/**
 * The match event by event, for one side's chance of winning (0 home, 1 away). `flips`: the ids
 * of the shots turned around; `red`: a dismissal added, {k, minute}.
 */
export function play(game, side, { flips, red } = {}) {
  const win = (minute, state) => game.odds(minute, state)[side ? 2 : 0];
  const reds = [...game.reds, ...(red ? [{ ...red, added: true }] : [])];
  const list = [
    ...reds.map((e) => ({ ...e, kind: "red", goal: false })),
    ...game.shots.map((s) => {
      const turned = !s.own && flips?.has(s.id);
      return {
        ...s,
        kind: "shot",
        goal: turned ? !s.goal : s.goal,
        // A wide shot that goes in was not wide: where it ended is unknown.
        xgot: turned && s.xgot === 0 ? null : s.xgot,
      };
    }),
  ].sort(
    (a, b) =>
      a.minute - b.minute ||
      (a.minute === 45 && Math.sign((a.late ?? 0) - (b.late ?? 0))) ||
      0,
  );
  const causes = Object.fromEntries(
    ["chances", "strikes", "keepers", "reds", "own"].map((c) => [c, [0, 0]]),
  );
  let state = START;
  const rows = list.map((e) => {
    const isRed = e.kind === "red",
      after = plus(state, (isRed ? 2 : 0) + e.k),
      base = win(e.minute, state),
      stake = win(e.minute, after) - base;
    const row = { ...e, before: state, after, base, stake };
    if (isRed) causes.reds[e.k] += stake;
    else if (e.own) causes.own[e.k] += stake;
    else {
      const placed = e.xgot ?? e.xg;
      row.chance = stake * e.xg;
      row.strike = stake * (placed - e.xg);
      row.keeper = stake * ((e.goal ? 1 : 0) - placed);
      causes.chances[e.k] += row.chance;
      causes.strikes[e.k] += row.strike;
      causes.keepers[e.k] += row.keeper;
    }
    if (isRed || e.goal) state = after;
    return row;
  });
  const lead = (state[0] - state[1]) * (side ? -1 : 1),
    start = win(0, START),
    end = lead > 0 ? 1 : 0;
  return {
    rows,
    causes,
    start,
    end,
    score: state.slice(0, 2),
    clock: end - start - sum(Object.values(causes), ([h, a]) => h + a),
  };
}

const changes = (e) => e.kind === "red" || e.goal;
/** The state once a minute's events are played. */
export const stateAt = ({ rows }, minute) =>
  rows.findLast((e) => e.minute <= minute && changes(e))?.after ?? START;

/** [[minute, value]…] of `value(minute, state)`, with one more point after each event. */
function follow({ rows }, last, value) {
  const steps = rows.filter(changes),
    line = [];
  let state = START,
    i = 0;
  for (let minute = 0; minute < last; minute++) {
    line.push([minute, value(minute, state)]);
    while (steps[i]?.minute <= minute) {
      state = steps[i++].after;
      line.push([minute, value(minute, state)]);
    }
  }
  return line;
}
export const curve = (game, played, side) => [
  ...follow(played, game.length, (m, s) => game.odds(m, s)[side ? 2 : 0]),
  [game.length, played.end],
];
/** What a goal of side `k` would have changed, minute by minute, for `side`'s chance. */
export const worth = (game, played, side, k) =>
  follow(
    played,
    game.length,
    (m, s) =>
      game.odds(m, plus(s, k))[side ? 2 : 0] - game.odds(m, s)[side ? 2 : 0],
  );

/** The other outcome of these shots against their real one: 9 is « nine times likelier ». */
export const likelier = (shots) =>
  shots.reduce((ratio, { goal, xg }) => {
    const p = Math.min(0.999, Math.max(0.001, xg));
    return ratio * (goal ? (1 - p) / p : p / (1 - p));
  }, 1);

/** The likeliest shots to turn around for another result: 1 home win, 0 draw, -1 away win. */
export function closest({ shots, score }, target) {
  const lead = score[0] - score[1];
  if (Math.sign(lead) === target) return null;
  const need = target - lead,
    raises = (s) => s.goal !== (s.k === 0);
  const chosen = shots
    .filter((s) => !s.own && raises(s) === need > 0)
    .map((s) => [likelier([s]), s])
    .sort(([a], [b]) => b - a)
    .slice(0, Math.abs(need))
    .map(([, s]) => s);
  if (chosen.length < Math.abs(need)) return null;
  const other = [...score];
  for (const s of chosen) other[s.k] += s.goal ? -1 : 1;
  return {
    target,
    score: other,
    ratio: likelier(chosen),
    shots: shots.filter((s) => chosen.includes(s)),
  };
}

/**
 * Who weighed: shooters against their xG, goalkeepers against the xGOT they faced, in points of
 * their own side's result. `faced[k]` is what the goalkeeper of side k had to stop.
 */
export function weights({ rows }, side) {
  const own = (k, value) => (k === side ? value : -value);
  const shots = rows.filter((e) => e.kind === "shot" && !e.own);
  const people = new Map();
  for (const e of shots) {
    const id = e.row.playerId ?? e.row.player;
    if (!id) continue;
    const p = people.get(id) ?? {
      id,
      name: e.row.player,
      k: e.k,
      value: 0,
      shots: 0,
      goals: 0,
      xg: 0,
    };
    p.value += own(e.k, (e.goal ? e.stake : 0) - e.chance);
    p.shots++;
    p.goals += Number(e.goal);
    p.xg += e.xg;
    people.set(id, p);
  }
  return {
    shooters: [...people.values()],
    faced: [0, 1].map((k) => {
      const against = shots.filter((e) => e.k !== k && e.xgot !== 0);
      return {
        k,
        value: own(
          k,
          sum(against, (e) => e.keeper),
        ),
        shots: against.length,
        goals: against.filter((e) => e.goal).length,
        xgot: sum(against, (e) => e.xgot ?? e.xg),
      };
    }),
  };
}
