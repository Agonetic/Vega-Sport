import { readRates } from "../services/lineup-swaps.js";
import { json, useResource } from "../services/resources.js";

/** The rates of both squads, starters and substitutes: { value, error, retry }; undefined while they load, null without any. */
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
        ).catch((error) =>
          error.status === 404 ? null : Promise.reject(error),
        );
      const [home, away] = await Promise.all(
        squads.map((ids) => readRates(ids, ask)),
      );
      return home || away
        ? {
            model: (home || away).model,
            players: new Map([
              ...(home?.players || []),
              ...(away?.players || []),
            ]),
          }
        : null;
    },
    enabled,
  );
  return enabled ? resource : { value: null };
}
