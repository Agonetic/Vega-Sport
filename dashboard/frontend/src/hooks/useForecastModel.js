import { useMemo } from "react";
import { useFootballData } from "./FootballContext.jsx";
import useLeagueSeason from "./useLeagueSeason.js";
import { fitRates } from "../services/analysis-models.js";
import { useEuropeLevels } from "../services/club-scout.js";
import { FEATURED_LEAGUE_IDS } from "../services/competition-selector.js";

/** The constants are read on the coming fixtures of the first two leagues. */
const LEAGUES = FEATURED_LEAGUE_IDS.slice(0, 2);

/**
 * The forecast's constants, read back from the expected goals it publishes for coming fixtures
 * and both clubs' Elo: they follow the model when it is fitted again. Null out of season.
 * { model, elos, loading }.
 */
export default function useForecastModel(enabled = true) {
  const f = useFootballData();
  const europe = useEuropeLevels(enabled);
  const first = useLeagueSeason(LEAGUES[0], f.season, enabled),
    second = useLeagueSeason(LEAGUES[1], f.season, enabled);
  const pool = europe.status === "ready" ? europe.value : null;
  const elos = useMemo(
    () =>
      pool &&
      new Map([
        ...(pool.levels || []),
        ...[...(pool.strength || [])]
          .filter(([, club]) => Number.isFinite(club?.score))
          .map(([id, club]) => [id, club.score]),
      ]),
    [pool],
  );
  const model = useMemo(
    () =>
      elos && first.matches && second.matches
        ? fitRates([...first.matches, ...second.matches], elos)
        : null,
    [elos, first.matches, second.matches],
  );
  return {
    model,
    elos,
    loading:
      enabled &&
      (first.loading || second.loading || europe.status === "loading"),
  };
}
