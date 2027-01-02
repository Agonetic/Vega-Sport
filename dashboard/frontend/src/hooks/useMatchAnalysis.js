import { useEffect, useMemo, useReducer } from "react";
import { passAnalysis } from "../services/match-lens.js";
import { useAccess } from "./useAccess.js";
import useMatchSection from "./useMatchSection.js";
import useMatchTeams from "./useMatchTeams.js";
import {
  replayShots,
  sharedActivity,
  shotTotals,
} from "../services/match-summary.js";
import { paywallMode } from "../services/plan-access.js";
import {
  figuresAwaited,
  figuresDueUntil,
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
/** The whole tab goes with the plan: the others are worked out in the page from the match's public figures. */
export const TOPIC_ART = {
  ...RESERVED,
  turns: "bars",
  bench: "bars",
  chances: "orbit",
  zones: "network",
  models: "bars",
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
  const completeXg = useMemo(
    () => Boolean(shotTotals(review, counts)),
    [review, counts],
  );
  const replay = useMemo(
    () =>
      completeXg && !teamStatsFlagged(match)
        ? replayShots(review, counts)
        : null,
    [completeXg, match, review, counts],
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
  const wantPasses = open && match?.status === "finished";
  const actions = useMatchSection(match, "advanced/actions", wantPasses);
  const measured = useMemo(
    () => passAnalysis(wantPasses ? actions.data : null, match),
    [wantPasses, actions.data, match],
  );
  const starters = network.data?.networks ?? [];
  // The players at the first substitution and those over the whole match
  // have different time windows. Never compare the two as opposing teams.
  const networks = starters.length ? starters : measured.networks;
  const anyPass = !!(networks.length || measured.traces.length);
  const hasMetric = (group, keys) =>
    ["home", "away"].some((side) => {
      const metrics = teams?.find((team) => team.team?.id === match[side].id)?.[
        group
      ];
      return keys.some((key) => Number.isFinite(metrics?.[key]));
    });
  const available = {
    chances: !!replay,
    passes: anyPass,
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
    passes:
      access === "pending" ||
      (!anyPass &&
        ((open && network.loading) || (wantPasses && actions.loading))),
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
        (key === "passes" && match?.coverage?.passes === true) ||
        (!!teams?.length && advanced.data.topics?.[key] !== false);
      pending[key] = advanced.loading;
    }
  const selling = open && Boolean(paywallMode());
  // The match was asked for its teams' figures and has none.
  const without =
    access !== "pending" &&
    !teams?.length &&
    !advanced.loading &&
    !advanced.read.error;
  // Re-evaluate the message on an open page, even with no later interactions.
  const [, refresh] = useReducer((version) => version + 1, 0);
  const waiting = without && figuresAwaited(match);
  const until = waiting ? figuresDueUntil(match) : null;
  useEffect(() => {
    if (until == null) return;
    const timer = setTimeout(refresh, Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  const awaited = selling && waiting;
  // Nobody asks for them any more: the match says that it lacks them, with or without a plan.
  const lacking = without && match.status === "finished" && !waiting;
  return {
    locked,
    awaited,
    lacking,
    // A plan that opens them keeps the topics its lock announced: one without figures says so, or that its read failed.
    sold: selling && (awaited || !!(teams?.length || advanced.read.error)),
    reads: {
      passes: anyPass ? [] : [network.read, actions.read],
      impact: [advanced.read, values.read],
      pressing: [advanced.read],
      sequences: [advanced.read],
    },
    replay,
    completeXg,
    teams,
    top,
    contributors: values.data?.players,
    groups,
    networks,
    measured,
    heat: heat.data,
    activity,
    available,
    pending,
  };
}
