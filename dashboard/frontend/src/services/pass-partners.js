/**
 * A player's passing partners of a season (/api/players/{id}/partners): the team-mates he
 * exchanged the most passes with in the pass networks. The source's network covers each
 * match up to its first substitution.
 */
import { useSeasonRead } from "./season-read.js";

export const PARTNERS_SHOWN = 3;

/** The partners to show: the most exchanged first, with the total of passes exchanged. */
export function partnerRows(partners, count = PARTNERS_SHOWN) {
  return (partners || [])
    .filter((partner) => partner?.id && partner.given + partner.received > 0)
    .map((partner) => ({
      ...partner,
      passes: partner.given + partner.received,
    }))
    .sort(
      (a, b) =>
        b.passes - a.passes || String(a.name).localeCompare(String(b.name)),
    )
    .slice(0, count);
}

/** The partners of a player's season: services/season-read.js. */
export const usePassPartners = (season, id) =>
  useSeasonRead("players", "partners", season, id);
