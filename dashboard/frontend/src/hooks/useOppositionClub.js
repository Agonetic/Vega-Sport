"use client";
import { useMemo } from "react";
import { useFootballData } from "./FootballContext.jsx";
import useActorRead from "./useActorRead.js";
import { actorReadParams } from "../services/actor-reads.js";
import { clubSummary } from "../services/club-analysis.js";
import { supportsCompactRead } from "../services/compact-reads.js";
import { seasonLabel } from "../services/format.js";

// Reuse the pre-match read when available. It includes appearances for
// the main threat without a second request or a reload on each live tick.
export default function useOppositionClub(id, before = null) {
  const f = useFootballData();
  const season = seasonLabel(before?.season || f.season);
  const compact = supportsCompactRead(f.manifest, "club");
  const preview = f.manifest?.capabilities?.clubPreview === true;
  const resource = useActorRead(
    f.manifest,
    "club",
    actorReadParams(f.manifest, "club", {
      id,
      season,
      preview,
      include: preview ? "appearances" : "",
    }),
    {
      enabled: Boolean(id && season && compact),
      refreshManifest: f.refreshManifest,
    },
  );
  const data = compact ? resource.value : f.data;
  const club = useMemo(
    () => (id && data ? clubSummary(data, id, { before }) : null),
    [data, id, before],
  );
  return {
    ...resource,
    club,
    appearances: data?.appearances,
    loading: Boolean(id && compact && resource.loading),
  };
}
