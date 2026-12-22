import { useFootballData } from "./FootballContext.jsx";
import { useResource } from "../services/resources.js";
import { loadMatchNav } from "../services/match-nav.js";

/** A league's whole season, played and to come, with each match's forecast: the same read as
 * the match page's previous and next links. Null while it loads or without one. */
export default function useLeagueSeason(league, season, enabled = true) {
  const f = useFootballData();
  const version = f.manifest?.publicationVersion || "";
  const on = Boolean(enabled && league && season && f.statusKnown);
  const resource = useResource(
    `match-nav:${league}:${season}:${version}`,
    ({ signal }) => loadMatchNav(f, { league, season }, { signal }),
    on,
  );
  return {
    matches: on ? (resource.value?.matches ?? null) : null,
    loading: on && !resource.value && !resource.error,
  };
}
