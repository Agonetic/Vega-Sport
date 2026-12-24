/**
 * The players of his position who play most like a player, worked out by the site's server for the plans that open it
 * (server/similar-profiles.js). Here: the question, and the answer joined to the players on the page.
 */
import { useMemo } from "react";
import { useReservedAnalysis } from "./reserved-analysis.js";
import { ROLE_PROFILES, STYLE_KEYS, rankMetric } from "./scouting.js";

const KEYS = [
  ...new Set([...STYLE_KEYS, ...ROLE_PROFILES.flatMap((role) => role.keys)]),
];

export function similarQuestion(profile, cohorts) {
  const peers = cohorts.groups.get(profile.role?.group)?.profiles || [];
  const row = (player) => [
    player.id,
    ...KEYS.map((key) => {
      const { percentile } = rankMetric(player, key, cohorts);
      return percentile == null ? null : Math.round(percentile * 100) / 100;
    }),
  ];
  return {
    keys: KEYS,
    target: profile.id,
    rows: [profile, ...peers.filter((peer) => peer.id !== profile.id)].map(row),
  };
}

/** The players closest to him for `role` ("" for his whole profile), each with the figures compared, closest first. */
export function similarShown(answer, role, profile, cohorts) {
  const players = new Map(
    (cohorts.groups.get(profile.role?.group)?.profiles || []).map((p) => [
      p.id,
      p,
    ]),
  );
  return ((role ? answer?.roles[role] : answer?.all) || []).flatMap(
    ([id, similarity, parts]) => {
      const peer = players.get(id);
      return peer
        ? [{ profile: peer, similarity, parts: parts.map((i) => KEYS[i]) }]
        : [];
    },
  );
}

export function useSimilarProfiles(profile, cohorts) {
  const question = useMemo(
    () => similarQuestion(profile, cohorts),
    [profile, cohorts],
  );
  return useReservedAnalysis("similar-profiles", question);
}
