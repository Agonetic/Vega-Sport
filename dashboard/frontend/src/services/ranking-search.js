import { normalizeLevelBody } from "./award-rows.js";
import { again } from "./again.js";
import { searchIdentities } from "./global-search-client.js";
import { nullOn404Message } from "./resource-cache.js";
import { json, useResource } from "./resources.js";

/**
 * The ranked players a name finds, best rank first. The ranking lists its players a page at a time and has no search of
 * its own: the site's search names the players, each one's read says his rank, and the list gives the row at that rank.
 */
export async function readRankingSearch(season, query, signal) {
  const { players } = await searchIdentities(query, season, { signal });
  const rows = await Promise.all(
    players.map(async ({ id }) => {
      const one = new URLSearchParams({ season, player: id });
      const { player } =
        (await again(() =>
          json("/api/rankings/level/player?" + one, { signal }),
        ).catch(nullOn404Message)) || {};
      if (!player?.rank || player.universe !== "men") return null;
      const at = new URLSearchParams({
        season,
        universe: "men",
        limit: "1",
        page: String(player.rank),
      });
      const list = normalizeLevelBody(
        await again(() => json("/api/rankings/level?" + at, { signal })),
      );
      return list.rows.find((row) => row.playerId === id);
    }),
  );
  return rows.filter(Boolean).sort((a, b) => a.rank - b.rank);
}

/** readRankingSearch of the words typed, from two letters on. */
export function useRankingSearch(season, query) {
  return useResource(
    `power-ranking:search:${season || "none"}:${query}`,
    ({ signal } = {}) => readRankingSearch(season, query, signal),
    Boolean(season) && query.length > 1,
  );
}
