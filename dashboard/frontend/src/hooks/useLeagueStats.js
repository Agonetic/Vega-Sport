"use client";
import { useMemo } from "react";
import { useFootballData } from "./FootballContext.jsx";
import {
  compactGeneration,
  readCompactPages,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { addAxes } from "../services/league-axes.js";
import { useResource } from "../services/resources.js";

// Per-match values compared across the league. `lower`: conceding less is
// better, so its rank and its axis run the other way.
export const LEAGUE_STATS = {
  xg: { label: "club.metric.xg", digits: 2 },
  xga: { label: "club.metric.xga", digits: 2, lower: true },
  shotsIn: { label: "club.metric.boxShots", digits: 1 },
  shotsInAgainst: { label: "league.boxShotsAgainst", digits: 1, lower: true },
  bigChances: { label: "club.metric.bigChances", digits: 1 },
  bigChancesAgainst: {
    label: "club.metric.bigChancesAgainst",
    digits: 1,
    lower: true,
  },
  touchesBox: { label: "club.metric.touchesBox", digits: 1 },
  touchesBoxAgainst: {
    label: "club.metric.touchesBoxAgainst",
    digits: 1,
    lower: true,
  },
  set: { label: "club.metric.xgSet", digits: 2 },
  setAgainst: { label: "club.metric.xgSetAgainst", digits: 2, lower: true },
  open: { label: "club.metric.xgOpen", digits: 2 },
  openAgainst: { label: "club.metric.xgOpenAgainst", digits: 2, lower: true },
  possession: { label: "club.metric.possession", digits: 0, unit: "%" },
  ppg: { label: "club.metric.ppm", digits: 2 },
  xppg: { label: "club.metric.xpts", digits: 2 },
  gf: { label: "club.metric.goalsFor", digits: 2 },
  ga: { label: "club.metric.goalsAgainst", digits: 2, lower: true },
  totalShots: { label: "club.metric.shots", digits: 1 },
  totalShotsAgainst: {
    label: "club.metric.shotsAgainst",
    digits: 1,
    lower: true,
  },
  sot: { label: "club.metric.shotsOnTarget", digits: 1 },
  sotAgainst: {
    label: "club.metric.shotsOnTargetAgainst",
    digits: 1,
    lower: true,
  },
  xgot: { label: "club.metric.xgot", digits: 2 },
  passes: { label: "club.metric.passes", digits: 0 },
  corners: { label: "club.metric.corners", digits: 1 },
  cornersAgainst: {
    label: "club.metric.cornersAgainst",
    digits: 1,
    lower: true,
  },
};
export const PROFILE_STATS = [
  "xg",
  "xga",
  "shotsIn",
  "shotsInAgainst",
  "bigChances",
  "bigChancesAgainst",
  "touchesBox",
  "set",
  "possession",
];

/**
 * The detailed statistics take a larger read than the table. Ask for them only
 * once a chart needs them. Points and xG are ready before it answers.
 */
export default function useLeagueStats(rows, competition, season, enabled) {
  const { manifest } = useFootballData();
  const generation = compactGeneration(manifest);
  const supported = supportsCompactRead(manifest, "league");
  const resource = useResource(
    "league-axes:" + competition.id + ":" + season + ":" + generation,
    async ({ signal }) => {
      const result = await readCompactPages(
        "league",
        {
          league: competition.id,
          season,
          detail: "summary",
          limit: 100,
          ...(manifest.capabilities.playedLeague ? { played: 1 } : {}),
          ...(manifest.capabilities.versionedReads?.league
            ? {}
            : { generation }),
        },
        { signal, parallelPages: true },
      );
      return result.pages.flatMap((page) => page.matches || []);
    },
    Boolean(enabled && supported),
  );
  const teams = useMemo(
    () =>
      addAxes(rows, resource.value).map((r) => ({
        ...r,
        xppg: r.xpts != null && r.played ? r.xpts / r.played : null,
      })),
    [rows, resource.value],
  );
  return {
    teams,
    loading: Boolean(
      enabled && supported && resource.loading && !resource.value,
    ),
    error: resource.error,
    retry: resource.retry,
  };
}
