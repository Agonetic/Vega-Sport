import { advancedMetric, median, roleAssessments } from "./scouting.js";
import { percentile } from "./player-profile.js";

export function alignedGames(profile, rows) {
  if (
    !rows?.length ||
    rows.length !== profile.matches ||
    !rows.every(
      (r) =>
        r.playerId === profile.id &&
        r.matchId &&
        Number.isFinite(r.minutes) &&
        r.minutes > 0,
    ) ||
    new Set(rows.map((r) => r.matchId)).size !== rows.length ||
    rows.reduce((sum, r) => sum + r.minutes, 0) !== profile.minutes
  )
    return [];
  return rows;
}

// Action frequency is a description of a player's role, not a grade.
// Keep it separate from outcomes and never compare a keeper to a forward.
const DIMENSIONS = {
  O: [
    "npxg",
    "xa",
    "dribbles",
    "recoveries",
    "passAccuracy",
    "duelRate",
    "dispossessed",
  ],
  M: [
    "xa",
    "passesFinalThird",
    "dribbles",
    "passAccuracy",
    "recoveries",
    "interceptions",
    "duelRate",
    "dispossessed",
  ],
  D: [
    "duelRate",
    "interceptions",
    "recoveries",
    "passAccuracy",
    "passesFinalThird",
    "fouls",
  ],
  G: ["goalsPrevented", "passAccuracy"],
};
function complete(p, key) {
  const stat = p.stats[key];
  return stat?.count === p.matches &&
    stat.minutes === p.minutes &&
    Number.isFinite(stat.sum)
    ? stat.sum
    : null;
}

function shotRate(p) {
  const n = complete(p, "shots"),
    k = complete(p, "shotsOnTarget");
  return n >= 10 && k != null && k >= 0 && k <= n ? (100 * k) / n : null;
}
function styleProfile(profile, cohorts) {
  const best = roleAssessments(profile, cohorts)[0];
  if (!best || best.value < 65) return null;
  const per90 = (key) => best.parts.find((p) => p.key === key)?.value;
  const per100 = (key, base = "touches") => {
    const value = complete(profile, key),
      total = complete(profile, base);
    return value != null && total > 0 ? (value * 100) / total : null;
  };
  const pairs = {
    finishing: () => [per100("shots"), per100("chancesCreated")],
    dribbling: () => [per100("dribbles"), per100("chancesCreated")],
    creation: () => [
      per100("passesFinalThird", "passesAttempted"),
      per100("chancesCreated", "passesAttempted"),
    ],
    recovery: () => [per90("recoveries"), per90("interceptions")],
    defending: () => [per90("clearances"), per90("blocks")],
    build: () => [per90("passesAccurate"), per90("passAccuracy")],
    shotstopper: () => [per90("saves"), per90("goalsPrevented")],
  };
  const values = pairs[best.id]?.();
  return values?.every(Number.isFinite) ? { id: best.id, values } : null;
}

export function duelProfile(profile, cohorts) {
  const group = profile.role?.group;
  const peers = cohorts.groups.get(group)?.profiles;
  if (
    !peers ||
    peers.length < cohorts.minPeers ||
    !profile.matches ||
    profile.minutes < cohorts.minMinutes
  )
    return { style: null, strong: null, watch: null, measured: false };
  const traits = (DIMENSIONS[group] ?? DIMENSIONS.O).flatMap((key) => {
    const m = advancedMetric(profile, key, cohorts);
    return m
      ? [
          {
            key,
            value: m.value,
            median: m.dist[2],
            percentile: m.percentile,
            unit: m.unit,
            peers: m.peers,
          },
        ]
      : [];
  });
  const accuracy = shotRate(profile);
  if (accuracy != null && ["O", "M", "F"].includes(group)) {
    const values = peers
      .map(shotRate)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (values.length >= cohorts.minPeers)
      traits.push({
        key: "shotRate",
        value: accuracy,
        median: median(values),
        percentile: percentile(values, accuracy),
        unit: "%",
        peers: values.length,
      });
  }
  // With many ties a centile can be far from 50 at the median itself.
  const signals = traits
    .filter(
      (m) =>
        m.value.toFixed(m.unit ? 1 : 2) !== m.median.toFixed(m.unit ? 1 : 2),
    )
    .sort((a, b) => b.percentile - a.percentile);
  return {
    measured: traits.length > 0,
    style: styleProfile(profile, cohorts),
    strong: signals.find((m) => m.percentile >= 80) ?? null,
    watch: signals.at(-1)?.percentile <= 30 ? signals.at(-1) : null,
  };
}
