// When to attack: what each way of playing is worth at every minute and score, with the site's live
// model. Failure modes: docs/FAILURE_MODES_TOOLS.md § 2.
import {
  CTMC_MAX_DIFF,
  CTMC_SUBSTEPS,
  MAX_RED,
  minuteShare,
  STOPPAGE_MIX,
} from "../../../shared/inplay.js";

export const PLANS = ["close", "usual", "open"];
/** What a win, a draw and a loss are worth. A tie still level goes to extra time: half. */
export const WORTH = { league: [3, 1, 0], cup: [1, 0.5, 0] };
const LAST = 90 + Math.max(...STOPPAGE_MIX.map(([minutes]) => minutes)),
  SIZE = 2 * CTMC_MAX_DIFF + 1,
  WIDTH = 3 * SIZE;
const SAME = 1e-9;
/** The plan worth most: the usual one unless another is really better, closing before opening. */
const choose = (values) => {
  let pick = 1;
  for (const p of [0, 2]) if (values[p] > values[pick] + SAME) pick = p;
  return pick;
};

/** The chance that the referee blows at this minute, the match having lasted until it. */
const whistle = (minute) => {
  const left = STOPPAGE_MIX.filter(([m]) => 90 + m >= minute),
    here = left.find(([m]) => 90 + m === minute);
  return here ? here[1] / left.reduce((t, [, w]) => t + w, 0) : 0;
};

const STOP = Array.from({ length: LAST }, (_, m) => whistle(m));
// Won, drawn, lost at the final whistle, for each goal difference.
const END = Float64Array.from({ length: WIDTH }, (_, i) =>
  Number(i % 3 === 1 - Math.sign(Math.floor(i / 3) - CTMC_MAX_DIFF)),
);
const scoreIndex = (diff) =>
  3 * (Math.max(-CTMC_MAX_DIFF, Math.min(CTMC_MAX_DIFF, diff)) + CTMC_MAX_DIFF);
const minuteIndex = (minute) => Math.max(0, Math.min(LAST, minute));

/**
 * { best, hold, advice }, each read at (minute, goal difference). `best`: the best plan minute by minute, found
 * backwards from the final whistle. `hold`: one plan kept until the score changes, the best one after. `advice`: the
 * plan worth most when held. `rates`: goals per match of the side on the bench, then of the other; `tempo`: what the
 * two other plans multiply them by; `reds`: the dismissals of both.
 */
export function bench({
  rates,
  model,
  tempo,
  worth = "league",
  reds = [0, 0],
}) {
  const [win, draw, loss] = WORTH[worth],
    [mine, theirs] = reds.map((n) => Math.min(n || 0, MAX_RED)),
    own = rates[0] * model.down ** mine * model.up ** theirs,
    other = rates[1] * model.down ** theirs * model.up ** mine,
    factors = { ...tempo, usual: [1, 1] },
    sides = PLANS.map((plan) => ({
      own: own * factors[plan][0],
      other: other * factors[plan][1],
    }));
  const value = (c, i = 0) => win * c[i] + draw * c[i + 1] + loss * c[i + 2];
  const shares = Array.from(
      { length: LAST },
      (_, m) => minuteShare(model.profile, m) / CTMC_SUBSTEPS,
    ),
    step = new Float64Array(WIDTH);

  // [win, draw, loss] side by side for each score. A temporary row alternates with the
  // destination so the last substep always lands there.
  function minuteOf(side, minute, after, before) {
    const up = Math.min(0.45, side.own * shares[minute]),
      down = Math.min(0.45, side.other * shares[minute]),
      stay = 1 - up - down;
    for (let s = CTMC_SUBSTEPS; s > 0; s--) {
      const next = s % 2 ? before : step;
      for (let i = 0; i < WIDTH; i += 3) {
        const goal = Math.min(WIDTH - 3, i + 3),
          against = Math.max(0, i - 3);
        for (let k = 0; k < 3; k++)
          next[i + k] =
            up * after[goal + k] +
            down * after[against + k] +
            stay * after[i + k];
      }
      after = next;
    }
  }
  function stop(row, over) {
    if (over)
      for (let i = 0; i < WIDTH; i++)
        row[i] = over * END[i] + (1 - over) * row[i];
  }

  const best = [],
    tried = PLANS.map(() => new Float64Array(WIDTH));
  best[LAST] = END;
  for (let minute = LAST - 1; minute >= 0; minute--) {
    PLANS.forEach((_, p) =>
      minuteOf(sides[p], minute, best[minute + 1], tried[p]),
    );
    const winner = new Float64Array(WIDTH);
    for (let i = 0; i < WIDTH; i += 3) {
      const pick = tried[choose(tried.map((row) => value(row, i)))];
      for (let k = 0; k < 3; k++) winner[i + k] = pick[i + k];
    }
    stop(winner, STOP[minute]);
    best[minute] = winner;
  }

  // A plan held at one score: the same minute, where only the cell of that score goes on with the plan.
  const columns = new Map();
  function column(at) {
    if (!columns.has(at))
      columns.set(
        at,
        sides.map((side) => {
          const cells = [END.slice(at, at + 3)],
            after = new Float64Array(WIDTH),
            before = new Float64Array(WIDTH);
          for (let minute = LAST - 1; minute >= 0; minute--) {
            after.set(best[minute + 1]);
            after.set(cells[0], at);
            minuteOf(side, minute, after, before);
            stop(before, STOP[minute]);
            cells.unshift(before.slice(at, at + 3));
          }
          return cells;
        }),
      );
    return columns.get(at);
  }
  const read = (cell) => ({ chances: [...cell], value: value(cell) });
  const hold = (plan, minute, diff) =>
    read(column(scoreIndex(diff))[PLANS.indexOf(plan)][minuteIndex(minute)]);
  return {
    last: LAST - 1,
    best(minute, diff) {
      const at = scoreIndex(diff);
      return read(best[minuteIndex(minute)].subarray(at, at + 3));
    },
    hold,
    advice: (minute, diff) =>
      PLANS[choose(PLANS.map((plan) => hold(plan, minute, diff).value))],
  };
}

/** The same advice over the minutes of a score: [{ plan, from, to }]. */
export function spells(advice, diff, until = 90) {
  const list = [];
  for (let m = 0; m < until; m++) {
    const plan = advice(m, diff);
    if (list.at(-1)?.plan === plan) list.at(-1).to = m + 1;
    else list.push({ plan, from: m, to: m + 1 });
  }
  return list;
}

/** The next minute of the ninety where the advice at this score is another one: { minute, plan }, or null. */
export function nextPlan(advice, minute, diff) {
  const now = advice(minute, diff);
  for (let m = minute + 1; m < 90; m++) {
    const plan = advice(m, diff);
    if (plan !== now) return { minute: m, plan };
  }
  return null;
}

/** The model's minute of an event: first-half stoppage time stays at 45, 90+4 is 94. */
const minuteIn = (e) =>
  e.minute >= 90 ? 90 + (e.added || e.minute - 90) : e.minute;

/** The real score of a finished match as steps { from, to, gap }, seen from `side`; `events`: the live model's. */
export function scorePath(events, side) {
  const goals = (events || [])
      .filter((e) => e.kind === "goal")
      .map((e) => ({ at: minuteIn(e), by: e.side === side ? 1 : -1 }))
      .sort((a, b) => a.at - b.at),
    steps = [{ from: 0, gap: 0 }];
  for (const { at, by } of goals) {
    const now = steps.at(-1);
    if (now.from === at) now.gap += by;
    else steps.push({ from: at, gap: now.gap + by });
  }
  const end = Math.max(95, steps.at(-1).from + 1);
  return steps.map(({ from, gap }, i) => ({
    from,
    to: steps[i + 1]?.from ?? end,
    gap,
  }));
}

/** The minutes of a match's dismissals, either side. */
export const dismissals = (events) =>
  (events || []).filter((e) => e.kind === "red").map(minuteIn);

/** The dismissals so far at a minute: this side's, then the other's. */
export const redsAt = (events, side, minute) => {
  const sent = (events || []).filter(
      (e) => e.kind === "red" && minuteIn(e) <= minute,
    ),
    mine = sent.filter((e) => e.side === side).length;
  return [mine, sent.length - mine];
};

/** The minutes of the ninety where, at the real score, the advice was to attack. */
export const toAttack = (advice, steps) =>
  steps.reduce((total, { from, to, gap }) => {
    for (let m = from; m < Math.min(90, to); m++)
      total += advice(m, gap) === "open";
    return total;
  }, 0);
