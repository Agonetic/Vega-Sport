import { readRates } from "../services/lineup-swaps.js";
import { json, useResource } from "../services/resources.js";

/** The rates of both squads: starters and substitutes. undefined while they load. */
export default function useLineupRates(season, squads) {
  const key = squads.map((ids) => ids.join()).join(";");
  const enabled = Boolean(season && squads.some((ids) => ids.length > 1));
  const resource = useResource(
    `lineup-rates:${season}:${key}`,
    async ({ signal } = {}) => {
      const ask = (out, into) =>
        json(
          "/api/forecasts/swap?" +
            new URLSearchParams({ season, out, in: into }),
          { signal },
        );
      const [home, away] = await Promise.all(
        squads.map((ids) => readRates(ids, ask)),
      );
      return {
        model: home?.model ?? away?.model ?? null,
        players: new Map([...(home?.players || []), ...(away?.players || [])]),
      };
    },
    enabled,
  );
  return enabled && !resource.error ? resource.value : null;
}
