/**
 * A club's most used passing triangle and its most linked pair
 * (/api/teams/{id}/passing), from the season's pass networks. The source's network covers
 * a match up to its first substitution.
 */
import { useSeasonRead } from "./season-read.js";

const names = (group) =>
  (group?.players || []).map((player) => player.name).filter(Boolean);

/** The card's two figures, or null without a pair. */
export function passingFacts(answer) {
  const facts = [
    answer?.triangle &&
      names(answer.triangle).length === 3 && {
        label: "Triangle le plus utilisé",
        passes: answer.triangle.passes,
        players: names(answer.triangle).join(" · "),
      },
    answer?.pair &&
      names(answer.pair).length === 2 && {
        label: "Duo le plus lié",
        passes: answer.pair.passes,
        players: names(answer.pair).join(" · "),
      },
  ].filter(Boolean);
  return facts.length ? facts : null;
}

/** A club's passing circuits of a season: services/season-read.js. */
export const useClubPassing = (season, id) =>
  useSeasonRead("teams", "passing", season, id);
