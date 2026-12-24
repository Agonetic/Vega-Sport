// When to open a game up: the best plan at each minute and score, found backwards from the final
// whistle with the site's live model. Failure modes: docs/FAILURE_MODES_TOOLS.md § 2.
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
  SIZE = 2 * CTMC_MAX_DIFF + 1;
const SAME = 1e-9;

/** The chance that the referee blows at this minute, the match having lasted until it. */
const whistle = (minute) => {
  const left = STOPPAGE_MIX.filter(([m]) => 90 + m >= minute),
    here = left.find(([m]) => 90 + m === minute);
  return here ? here[1] / left.reduce((t, [, w]) => t + w, 0) : 0;
};

/**
 * { best, kept, plan }, each read at (minute, goal difference). `rates`: goals per match of the
 * side on the bench, then of the other; `tempo`: what the two other plans multiply them by;
 * `reds`: the dismissals of both.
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
    factors = { ...tempo, usual: [1, 1] };
  const value = (c) => win * c[0] + draw * c[1] + loss * c[2];
  const end = Array.from({ length: SIZE }, (_, i) =>
    i > CTMC_MAX_DIFF ? [1, 0, 0] : i === CTMC_MAX_DIFF ? [0, 1, 0] : [0, 0, 1],
  );
  /** One minute of a plan, then what follows it. */
  const minuteOf = (plan, minute, after) => {
    const share = minuteShare(model.profile, minute) / CTMC_SUBSTEPS,
      up = Math.min(0.45, own * factors[plan][0] * share),
      down = Math.min(0.45, other * factors[plan][1] * share);
    let next = after;
    for (let s = 0; s < CTMC_SUBSTEPS; s++)
      next = next.map((stay, i) => {
        const goal = next[Math.min(SIZE - 1, i + 1)],
          against = next[Math.max(0, i - 1)];
        return stay.map(
          (p, k) => up * goal[k] + down * against[k] + (1 - up - down) * p,
        );
      });
    return next;
  };
  const kept = Object.fromEntries(PLANS.map((plan) => [plan, []])),
    best = [],
    plans = [];
  for (const plan of PLANS) kept[plan][LAST] = end;
  best[LAST] = end;
  for (let minute = LAST - 1; minute >= 0; minute--) {
    const over = whistle(minute),
      stop = (table) =>
        over
          ? table.map((c, i) =>
              c.map((p, k) => over * end[i][k] + (1 - over) * p),
            )
          : table;
    for (const plan of PLANS)
      kept[plan][minute] = stop(minuteOf(plan, minute, kept[plan][minute + 1]));
    const tried = PLANS.map((plan) => minuteOf(plan, minute, best[minute + 1]));
    plans[minute] = end.map((_, i) => {
      let pick = 1;
      for (const p of [0, 2])
        if (value(tried[p][i]) > value(tried[pick][i]) + SAME) pick = p;
      return pick;
    });
    best[minute] = stop(end.map((_, i) => tried[plans[minute][i]][i]));
  }
  const at = (table) => (minute, diff) => {
    const chances =
      table[Math.max(0, Math.min(LAST, minute))][
        Math.max(-CTMC_MAX_DIFF, Math.min(CTMC_MAX_DIFF, diff)) + CTMC_MAX_DIFF
      ];
    return { chances, value: value(chances) };
  };
  return {
    last: LAST - 1,
    best: at(best),
    kept: (plan, minute, diff) => at(kept[plan])(minute, diff),
    plan: (minute, diff) =>
      PLANS[
        plans[Math.max(0, Math.min(LAST - 1, minute))][
          Math.max(-CTMC_MAX_DIFF, Math.min(CTMC_MAX_DIFF, diff)) +
            CTMC_MAX_DIFF
        ]
      ],
  };
}

/** The minute from which the best plan is to open up, and stays so to the end; null if never. */
export function opening(game, diff, plan = "open") {
  let from = null;
  for (let minute = game.last; minute >= 0; minute--) {
    if (game.plan(minute, diff) !== plan) break;
    from = minute;
  }
  return from;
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

/** The dismissals so far at a minute: this side's, then the other's. */
export const redsAt = (events, side, minute) => {
  const sent = (events || []).filter(
      (e) => e.kind === "red" && minuteIn(e) <= minute,
    ),
    mine = sent.filter((e) => e.side === side).length;
  return [mine, sent.length - mine];
};

/** The minutes of the ninety where, at the real score, the best plan was to open up. */
export const toAttack = (plan, steps) =>
  steps.reduce((total, { from, to, gap }) => {
    for (let m = from; m < Math.min(90, to); m++)
      total += plan(m, gap) === "open";
    return total;
  }, 0);
