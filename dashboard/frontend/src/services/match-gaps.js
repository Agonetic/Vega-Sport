/* What a provider leaves out of a match, and what can be read from the rest of its data without inventing any:
 * the starters' places (from the formation and the position codes), an xG that was never measured (0–0 without a
 * shot), and the story of a match without shots (from its events). Failure modes: tests/match-gaps.test.mjs. */

import { byClock, halfOf, placeOf } from "./match-clock.js";

const finite = (value) => typeof value === "number" && Number.isFinite(value);

/* -------------------------------------------------------------- places */

// Across the pitch, by the number of men in the line, the right side first: where the provider puts them.
const ACROSS = {
  1: [0.5],
  2: [0.7, 0.3],
  3: [0.82, 0.5, 0.18],
  4: [0.88, 0.63, 0.38, 0.13],
  5: [0.89, 0.7, 0.5, 0.31, 0.11],
};
const DEPTH = { 3: [0.36, 0.61, 0.87], 4: [0.29, 0.49, 0.68, 0.87] };
const spread = (count, from, to) =>
  Array.from({ length: count }, (_, i) =>
    count === 1 ? (from + to) / 2 : from + ((to - from) * i) / (count - 1),
  );
// A usual line (0 keeper, 1 defender, 2 midfielder, 3 forward) where a formation slot was expected.
const USUAL = { 0: 11, 1: 35, 2: 75, 3: 105 };

/** The line (tens) and the lateral slot (units) of a position code: 11 keeper, 32 right back, 105 centre forward. */
function slot(positionId) {
  if (positionId == null || !Number.isFinite(Number(positionId))) return null;
  const code = USUAL[positionId] ?? Number(positionId);
  return {
    depth: Math.floor(code / 10),
    across: code % 10,
    // 51 and 59 are a back five's wide men; the forwards' codes run from 9x to 11x.
    line: code === 51 || code === 59 ? 3 : Math.min(Math.floor(code / 10), 10),
  };
}

const isPlaced = (p) => finite(p.x) && finite(p.y) && (p.x !== 0 || p.y !== 0);

/**
 * The starters with a place on the pitch. The provider's places are kept as they are; a side without any (all at
 * (0, 0), or none) stands in its formation's lines, else in the lines of its position codes. `schematic` is true when
 * the places are ours. Without a code for each starter, nobody is placed.
 */
export function placeStarters(starters, formation) {
  if (!starters.length || starters.some(isPlaced))
    return { starters, schematic: false };
  const slots = starters.map((p) => slot(p.positionId));
  if (slots.some((s) => !s))
    return {
      starters: starters.map((p) => ({ ...p, x: null, y: null })),
      schematic: false,
    };
  const keeper = slots.findIndex((s) => s.depth === 1);
  const men = slots
    .map((s, i) => ({ ...s, i }))
    .filter(({ i }) => i !== keeper)
    .sort((a, b) => a.line - b.line || a.depth - b.depth || a.i - b.i);
  const counts = (String(formation ?? "").match(/\d/g) || []).map(Number);
  const counted =
    counts.every((n) => n > 0) &&
    counts.reduce((sum, n) => sum + n, 0) === men.length;
  const lines = [];
  if (counted) {
    let from = 0;
    for (const n of counts) lines.push(men.slice(from, (from += n)));
  } else
    for (const man of men)
      if (lines.at(-1)?.[0].line === man.line) lines.at(-1).push(man);
      else lines.push([man]);
  const depths = DEPTH[lines.length] || spread(lines.length, 0.27, 0.87);
  const at = new Map(keeper < 0 ? [] : [[keeper, [0.1, 0.5]]]);
  lines.forEach((line, row) => {
    const across = ACROSS[line.length] || spread(line.length, 0.92, 0.08);
    [...line]
      .sort((a, b) => a.across - b.across || a.i - b.i)
      .forEach((man, i) => at.set(man.i, [depths[row], across[i]]));
  });
  return {
    starters: starters.map((p, i) => ({
      ...p,
      x: at.get(i)[0],
      y: at.get(i)[1],
    })),
    schematic: true,
  };
}

/* ------------------------------------------------------------------ xG */

/** Both sides' xG of a match, or nulls: 0–0 is what the source sends when it measured no shot. */
export function measuredXg(home, away) {
  if (home === 0 && away === 0) return [null, null];
  return [finite(home) ? home : null, finite(away) ? away : null];
}

const isXg = (item) => String(item?.key || "").startsWith("expected_goals");

/** The team statistics without their xG lines when these are all zero and no shot was counted. */
export function withoutEmptyXg(payload) {
  const items = (payload?.periods || []).flatMap((period) =>
    (period.groups || []).flatMap((group) => group.items || []),
  );
  const xg = items.filter(isXg);
  if (
    !xg.length ||
    items.some((item) => item.key === "total_shots") ||
    xg.some(
      (item) =>
        Number.parseFloat(item.home) !== 0 ||
        Number.parseFloat(item.away) !== 0,
    )
  )
    return payload;
  const periods = payload.periods
    .map((period) => ({
      ...period,
      groups: (period.groups || [])
        .map((group) => ({
          ...group,
          items: (group.items || []).filter((item) => !isXg(item)),
        }))
        .filter((group) => group.items.length),
    }))
    .filter((period) => period.groups.length);
  return { ...payload, periods };
}

/** The same for a flat list of statistics (the match record's own). */
export const measuredStats = (stats) =>
  withoutEmptyXg({ periods: [{ groups: [{ items: stats || [] }] }] }).periods[0]
    ?.groups[0].items || [];

/** Whether the players' xG and xA were measured: a shot, an xG or an xA somewhere in the match. */
export const playersMeasured = (rows) =>
  rows.some((row) => row.xg > 0 || row.xa > 0 || row.shots > 0);

/* -------------------------------------------------------------- events */

const KIND = {
  goal: "goal",
  yellowcard: "yellow",
  secondyellow: "red",
  redcard: "red",
  substitution: "sub",
};
const inShootout = (e) => /penalt/i.test(e.period || "");

/** An own goal: flagged by the source, or a goal event of a player whose only goal is against his side. */
export const isOwnGoalEvent = (event, figures) =>
  event.is_own_goal === true || (figures?.ownGoals > 0 && !(figures.goals > 0));

const homeScored = (goal) => (goal.side === "home") !== goal.own;
const tally = (goals) => {
  const home = goals.filter(homeScored).length;
  return [home, goals.length - home];
};

/**
 * The goals that make up the final score, and how many of them came before extra time (whose goals the published score
 * leaves out). `null` when they contradict it. A goal event of a player without a goal is an own goal or no goal at
 * all: only when a single reading gives the final score. `extraTime`: the match went past the second half, whose
 * stoppage time also has minutes above 90.
 */
function settle(goals, score, extraTime) {
  const reaches = (list) => {
    const [home, away] = tally(list);
    return home === score[0] && away === score[1];
  };
  if (!score.every(Number.isInteger)) return null;
  if (reaches(goals)) return { goals, regular: goals.length };
  for (let n = goals.length - 1; n >= 0; n--)
    if (!extraTime || goals[n].event.minute <= 90) break;
    else if (reaches(goals.slice(0, n))) return { goals, regular: n };
  const doubtful = goals.filter((goal) => goal.doubtful);
  if (!doubtful.length || doubtful.length > 5) return null;
  const found = [];
  for (let n = 0; n < 3 ** doubtful.length; n++) {
    const reading = new Map(
      doubtful.map((goal, i) => [goal, Math.floor(n / 3 ** i) % 3]),
    );
    const list = goals
      .filter((goal) => reading.get(goal) !== 2)
      .map((goal) => (reading.get(goal) === 1 ? { ...goal, own: true } : goal));
    if (reaches(list)) found.push(list);
  }
  return found.length === 1
    ? { goals: found[0], regular: found[0].length }
    : null;
}

/**
 * The match told by its events: goals with the running score, cards and substitutions, in order. `side` is the
 * player's own side, also for an own goal. `players`: the rows of playerRows.
 */
export function matchTimeline(events, match, players = []) {
  const sideOf = (e) =>
    e.team_id && e.team_id === match.home?.id
      ? "home"
      : e.team_id && e.team_id === match.away?.id
        ? "away"
        : null;
  const figures = new Map((players || []).map((row) => [row.id, row]));
  const told = (Array.isArray(events) ? events : [])
    .filter((e) => KIND[e?.event_type] && sideOf(e) && !inShootout(e))
    .sort(byClock);
  if (!told.length) return { rows: [], extraTime: false, halfTime: null };
  const published = told
    .filter((e) => e.event_type === "goal")
    .map((event) => {
      const row = figures.get(event.player?.id),
        own = isOwnGoalEvent(event, row);
      return {
        event,
        side: sideOf(event),
        own,
        doubtful: figures.size > 0 && !own && !(row?.goals > 0),
      };
    });
  // Some sources write extra time as the second half: past 105, it no longer is.
  const settled = settle(
    published,
    [match.home?.score, match.away?.score],
    told.some((e) => placeOf(e) === "extra" || e.minute > 105),
  );
  const goals = settled?.goals || published;
  const byEvent = new Map(
    goals.map((goal, i) => [
      goal.event,
      {
        ownGoal: goal.own,
        score: settled ? tally(goals.slice(0, i + 1)).join("–") : null,
        extra: Boolean(settled) && i >= settled.regular,
      },
    ]),
  );
  const first = goals.filter((goal) => halfOf(goal.event) === "first");
  return {
    extraTime: Boolean(settled) && settled.regular < goals.length,
    halfTime:
      settled && goals.every(({ event }) => halfOf(event) || event.minute > 90)
        ? tally(first).join("–")
        : null,
    rows: told
      .filter((e) => e.event_type !== "goal" || byEvent.has(e))
      .map((e, i) => {
        const swap = e.event_type === "substitution",
          person = swap ? e.sub_in_player : e.player;
        return {
          id: `event-${i}`,
          kind: KIND[e.event_type],
          side: sideOf(e),
          minute: e.minute ?? null,
          minuteAdded: e.minute_added ?? null,
          period: e.period || null,
          player: person?.name || null,
          playerId: person?.id || null,
          other: swap ? e.player?.name || null : null,
          ownGoal: false,
          score: null,
          extra: false,
          ...byEvent.get(e),
        };
      }),
  };
}

/** The events with their goals as matchTimeline reads them: own goals flagged, goals that never counted left out. */
export function settledEvents(events, match, players) {
  if (!Array.isArray(events)) return events;
  const figures = new Map((players || []).map((row) => [row.id, row]));
  const told = matchTimeline(events, match, players).rows.filter(
    (row) => row.kind === "goal",
  );
  return events.flatMap((e) => {
    if (e?.event_type !== "goal" || inShootout(e)) return [e];
    const at = told.findIndex(
      (row) =>
        row.playerId === (e.player?.id || null) &&
        row.minute === (e.minute ?? null),
    );
    if (at < 0)
      return e.team_id === match.home?.id || e.team_id === match.away?.id
        ? []
        : [{ ...e, is_own_goal: isOwnGoalEvent(e, figures.get(e.player?.id)) }];
    const [row] = told.splice(at, 1);
    return [{ ...e, is_own_goal: row.ownGoal }];
  });
}
