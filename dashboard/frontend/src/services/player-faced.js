/**
 * A goalkeeper's shots on target faced in a season (/api/players/{id}/faced): the goals
 * they were expected to give once struck (xGOT), the goals they gave, and his place among
 * the keepers who faced enough of them.
 */
import { useSeasonRead } from "./season-read.js";

/** A keeper's shots faced of a season: services/season-read.js. */
export const usePlayerFaced = (season, id) =>
  useSeasonRead("players", "faced", season, id);
