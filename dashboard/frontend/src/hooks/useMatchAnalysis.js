import { useMemo } from "react";
import { useAccess } from "./useAccess.js";
import useMatchSection from "./useMatchSection.js";
import useMatchTeams from "./useMatchTeams.js";
import { replayShots, sharedActivity } from "../services/match-summary.js";
import { paywallMode } from "../services/plan-access.js";
import {
  styleGroups,
  teamStatsByPeriod,
  teamStatsFlagged,
} from "../services/match-tabs.js";

// A preview and its destination share the same publication, coverage checks
// and player ranking. A missing family must not hide the other analyses.
export const topics = {
  turns: "analysis.turns.tab",
  bench: "match.bench",
  chances: "match.review.chances",
  passes: "match.passNetworksTitle",
  threat: "analysis.threat.tab",
  impact: "match.review.impact",
  zones: "match.zonesTitle",
  pressing: "match.mx.pressing",
  sequences: "match.mx.sequences",
  momentum: "match.vx.momentum",
  models: "match.vx.models",
};

/** The topics read from the reserved families (matchAnalysis in dashboard/shared/plan-access.js), and their drawing. */
export const RESERVED = {
  passes: "network",
  threat: "network",
  impact: "bars",
  pressing: "network",
  sequences: "network",
  momentum: "bars",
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
  const stats = useMatchSection(match, "stats", Boolean(review?.xgModel));
  const advanced = useMatchTeams(match);
  const access = useAccess("matchAnalysis");
  const open = access === "open";
  const values = useMatchSection(match, "advanced/players", open);
  const network = useMatchSection(match, "advanced/network", open);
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
      hasMetric("tempo", [
        "sequence_time",
        "direct_attacks",
        "passes_per_sequence",
        "buildup_attacks",
      ]),
  };
  const pending = {
    chances:
      !!review?.loadingShots || (Boolean(review?.xgModel) && stats.loading),
    passes: access === "pending" || (open && network.loading),
    impact:
      access === "pending" || advanced.loading || (open && values.loading),
    zones: heat.loading,
    pressing: !!review && (access === "pending" || advanced.loading),
    sequences:
      !!review &&
      (access === "pending" || review.loadingShots || advanced.loading),
  };
  // Locked, a reserved topic is announced where the match has something behind it (a preview does not know it).
  const locked = !open && access !== "pending";
  if (locked)
    for (const key of Object.keys(RESERVED)) {
      available[key] =
        paywallMode() === "preview" ||
        (!!teams?.length && advanced.data.topics?.[key] !== false);
      pending[key] = advanced.loading;
    }
  return {
    locked,
    // A plan that opens them keeps the topics its lock announced: one without figures says so, or that its read failed.
    sold:
      open &&
      Boolean(paywallMode()) &&
      !!(teams?.length || advanced.read.error),
    reads: {
      passes: [network.read],
      impact: [advanced.read, values.read],
      pressing: [advanced.read],
      sequences: [advanced.read],
    },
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
