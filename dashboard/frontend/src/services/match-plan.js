/**
 * The match plan as the page reads it: the plan itself is worked out by the site's server for the plans that open it
 * (server/reserved-analyses.js); here, the question, the live figures of a match in play, and the first threat still
 * on the pitch.
 */
import { useMemo } from "react";
import { isNumber } from "./format.js";
import { useReservedAnalysis } from "./reserved-analysis.js";

const other = (side) => (side === "home" ? "away" : "home");
const valid = (value) => isNumber(value) && value >= 0;
const WINDOW = 10;

/** What the server needs of a club's last matches: their figures, by side. */
const formsOf = (club) =>
  club.forms.slice(0, WINDOW).map(({ side, match }) => ({
    side,
    match: {
      id: match.id,
      ...(match.coverage?.teamStatsReliable === false && { flagged: true }),
      stats: (match.stats || []).flatMap(({ key, home, away }) =>
        isNumber(home) || isNumber(away) ? [[key, home, away]] : [],
      ),
    },
  }));
const rowsOf = (club, rows) => {
  const matches = new Set(club.forms.slice(0, WINDOW).map((f) => f.match.id));
  return (rows || []).flatMap((r) =>
    r.teamId === club.id &&
    matches.has(r.matchId) &&
    r.playerId &&
    r.statsReliable !== false
      ? [[r.playerId, r.matchId, r.minutes, r.xg, r.xa, r.goals]]
      : [],
  );
};
export function planQuestion({ home, away }, appearances) {
  return {
    clubs: {
      home: { id: home.id, forms: formsOf(home) },
      away: { id: away.id, forms: formsOf(away) },
    },
    appearances: {
      home: rowsOf(home, appearances?.home),
      away: rowsOf(away, appearances?.away),
    },
  };
}

export function useMatchPlan({ home, away }, appearances, enabled) {
  const ready = Boolean(
    enabled &&
    home?.forms?.length &&
    away?.forms?.length &&
    home.id !== away.id,
  );
  const rows = Array.isArray(appearances)
    ? [appearances, appearances]
    : [appearances?.home, appearances?.away];
  const question = useMemo(
    () =>
      ready
        ? planQuestion({ home, away }, { home: rows[0], away: rows[1] })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, home, away, ...rows],
  );
  return useReservedAnalysis("match-plan", question);
}

const liveValue = (live, key, side) =>
  live?.stats?.find((r) => r.key === key)?.[side];
export function currentValue(live, key, side) {
  if (key === "quality") {
    const xg = liveValue(live, "expected_goals", side),
      shots = liveValue(live, "totalShots", side);
    return valid(xg) && valid(shots) && shots > 0 ? xg / shots : null;
  }
  const value =
    key === "box" ? liveValue(live, "shots_inside_box", side) : null;
  return valid(value) ? value : null;
}

/** The plan with the matches behind each figure and, in play, the figure so far. */
export function planShown(answer, clubs, { side, live }) {
  const us = clubs[side],
    them = clubs[other(side)];
  const played = (club) => {
    const games = new Map(club.forms.map((f) => [f.match.id, f]));
    return (sample) => ({
      ...sample,
      series: sample.series.flatMap(({ match, value }) => {
        const game = games.get(match);
        return game
          ? [
              {
                match: game.match,
                opponent: game.match[other(game.side)],
                value,
              },
            ]
          : [];
      }),
    });
  };
  const phase = (entries, attacking) =>
    entries.map((entry) => ({
      ...entry,
      subject: played(them)(entry.subject),
      baseline: played(entry.pressure != null ? them : us)(entry.baseline),
      current: currentValue(live, entry.key, attacking ? side : other(side)),
    }));
  return {
    attack: phase(answer?.plan.attack || [], true),
    defence: phase(answer?.plan.defence || [], false),
  };
}

/** A live chance quality outside the usual range (`range`, from the server), once four shots are in. */
export function liveAdjustment(range, { side = "home", live } = {}) {
  const shots = liveValue(live, "totalShots", side);
  const current = currentValue(live, "quality", side);
  if (
    !range ||
    !live ||
    shots < 4 ||
    current === null ||
    live.status?.tone === "stale"
  )
    return null;
  const { low, high } = range;
  if (current >= low && current <= high) return null;
  return { current, shots, low, high, higher: current > high };
}

function onPitch(live, team) {
  if (!live.lineup?.confirmed) return new Set();
  const players = new Set(live.lineup.starters?.map((p) => p.player_id));
  const removed = new Set();
  for (const event of live.events || []) {
    if (event.teamId !== team || event.cancelled) continue;
    if (event.type === "substitution") {
      removed.add(event.relatedPlayer);
      players.add(event.player);
    }
    if (event.type === "red_card") removed.add(event.player);
  }
  // A substitute can later be sent off or replaced. Feed order can vary.
  for (const id of removed) players.delete(id);
  return players;
}

/** The first of the club's threats who can play: not absent and, in play, on the pitch. */
export function firstThreat(threats, { club, appearances, eligible, live }) {
  const active = live && onPitch(live, club.id);
  const player = threats?.find(
    ({ id }) => (!eligible || eligible.has(id)) && (!active || active.has(id)),
  );
  if (!player) return null;
  const { name, imageUrl } =
    appearances?.find((r) => r.playerId === player.id) || {};
  return { ...player, name, imageUrl };
}
