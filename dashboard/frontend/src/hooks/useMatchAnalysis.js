import { useMemo } from "react";
import useMatchSection from "./useMatchSection.js";
import { replayShots, sharedActivity } from "../services/match-summary.js";
import {
  styleGroups,
  teamStatsByPeriod,
  teamStatsFlagged,
} from "../services/match-tabs.js";

// A preview and its destination share the same publication, coverage checks
// and player ranking. A missing family must not hide the other analyses.
export const topics = {
  chances: "match.review.chances",
  passes: "match.passNetworksTitle",
  impact: "match.review.impact",
  zones: "match.zonesTitle",
  pressing: "match.mx.pressing",
  sequences: "match.mx.sequences",
  momentum: "match.vx.momentum",
  models: "match.vx.models",
};

// The feed uses an attacking frame, so the high y lane is on the
// attacker's left for both teams. Keep the lanes in that frame here.
export function territory(map, grid) {
  if (
    grid?.frame !== "acting_ltr" ||
    grid.length !== 16 ||
    grid.width !== 12 ||
    !map?.cells?.length
  )
    return null;
  let total = 0,
    high = 0;
  const lanes = [0, 0, 0];
  for (const [x, y, n] of map.cells) {
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= 16 ||
      y >= 12 ||
      !Number.isFinite(n) ||
      n < 0
    )
      return null;
    total += n;
    if (x < 8) continue;
    high += n;
    lanes[2 - Math.floor(y / 4)] += n;
  }
  return total ? { total, high, lanes, share: high / total } : null;
}

export default function useMatchAnalysis(match, review) {
  const stats = useMatchSection(match, "stats", Boolean(review?.hasVega));
  const advanced = useMatchSection(match, "advanced");
  const values = useMatchSection(match, "advanced/players");
  const network = useMatchSection(match, "advanced/network");
  const heat = useMatchSection(match, "heatmaps");
  const counts = useMemo(
    () => teamStatsByPeriod(stats.data).All?.total_shots,
    [stats.data],
  );
  const replay = useMemo(
    () => (teamStatsFlagged(match) ? null : replayShots(review, counts)),
    [match, review, counts],
  );
  const teams = advanced.data?.teams;
  const groups = useMemo(() => styleGroups(teams, match), [teams, match]);
  const top = useMemo(
    () =>
      (values.data?.players || [])
        .filter((p) => Number.isFinite(p.possession_value?.vaep_total))
        .sort(
          (a, b) =>
            b.possession_value.vaep_total - a.possession_value.vaep_total,
        )
        .slice(0, 10),
    [values.data],
  );
  const activity = useMemo(() => sharedActivity(heat.data), [heat.data]);
  const networks = network.data?.networks;
  const hasMetric = (group, keys) =>
    ["home", "away"].some((side) => {
      const metrics = teams?.find((team) => team.team?.id === match[side].id)?.[
        group
      ];
      return keys.some((key) => Number.isFinite(metrics?.[key]));
    });
  const available = {
    chances: !!replay,
    passes: !!networks?.length,
    impact: !!groups?.length || !!top.length,
    zones: !!heat.data?.teams?.length,
    pressing:
      !!review &&
      hasMetric("defending", [
        "ppda",
        "high_turnovers",
        "counterpress_regains_5s",
        "ball_recovery_time",
      ]),
    sequences:
      !!review &&
      ((process.env.NEXT_PUBLIC_MATCH_EVENT_PREVIEW === "1" &&
        !!review.rows?.length) ||
        hasMetric("tempo", [
          "sequence_time",
          "direct_attacks",
          "passes_per_sequence",
          "buildup_attacks",
        ])),
  };
  const pending = {
    chances: !!review?.loadingShots || (review?.hasVega && stats.loading),
    passes: network.loading,
    impact: advanced.loading || values.loading,
    zones: heat.loading,
    pressing: !!review && advanced.loading,
    sequences: !!review && (review.loadingShots || advanced.loading),
  };
  return {
    replay,
    teams,
    top,
    contributors: values.data?.players,
    groups,
    networks,
    heat: heat.data,
    activity,
    available,
    pending,
  };
}
