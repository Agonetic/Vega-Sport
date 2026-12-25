import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { buildCohorts, rankMetric } from "./scouting.js";

export const PAGE_SIZE = 12;
export const REPORT_MINUTES = 270;
export const compareStats = [
  "goals",
  "xg",
  "assists",
  "xa",
  "shots",
  "chancesCreated",
  "passesAccurate",
  "duelsWon",
];

export function pairedFinishing(profile, mode) {
  const sample = profile.stats.finishing;
  if (
    !sample?.count ||
    !Number.isFinite(sample.goals) ||
    !Number.isFinite(sample.xg)
  )
    return null;
  const factor =
    mode === "total"
      ? 1
      : mode === "perMatch"
        ? 1 / sample.count
        : sample.minutes > 0
          ? 90 / sample.minutes
          : null;
  if (factor === null) return null;
  return {
    goals: sample.goals * factor,
    xg: sample.xg * factor,
    gap: (sample.goals - sample.xg) * factor,
    count: sample.count,
  };
}

const domestic = new Set(
  EUROPE_FOCUS.filter((c) => c.country !== "UEFA").map((c) => c.id),
);
export function reportLeague(ids) {
  return ids.find((id) => domestic.has(id)) || ids[0] || null;
}

// Use the player's own competition sample, not the combined directory totals.
// Keep the usual Agonetic completeness and minimum cohort size rules.
export function positionReport(pool, id) {
  const player = pool.find((p) => p.id === id);
  if (!player) return null;
  const group = player.role?.group;
  const metrics = {
    G: [
      "saves",
      "goalsPrevented",
      "passesAccurate",
      "passAccuracy",
      "touches",
      "clearances",
      "recoveries",
    ],
    D: [
      "tackles",
      "interceptions",
      "clearances",
      "duelsWon",
      "recoveries",
      "passesAccurate",
      "passesFinalThird",
    ],
    M: [
      "xa",
      "chancesCreated",
      "passesFinalThird",
      "passesAccurate",
      "dribbles",
      "recoveries",
      "duelsWon",
    ],
  }[group] || [
    "goals",
    "xg",
    "xa",
    "shots",
    "chancesCreated",
    "touchesBox",
    "duelsWon",
  ];
  const cohorts = buildCohorts(pool, REPORT_MINUTES);
  return {
    count: cohorts.groups.get(group)?.profiles.length || 0,
    minutes: player.minutes,
    metrics: metrics.map((key) => ({
      key,
      ...rankMetric(player, key, cohorts),
    })),
  };
}
