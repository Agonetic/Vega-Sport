/**
 * What follows a club's changes (/api/teams/{id}/substitutions): the points the score at
 * its first substitution of each match would have given, the points it took, and its most
 * decisive substitutes.
 */
import { useSeasonRead } from "./season-read.js";

/** A club's changes of a season: services/season-read.js. */
export const useClubSubstitutions = (season, id) =>
  useSeasonRead("teams", "substitutions", season, id);
