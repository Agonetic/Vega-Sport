/**
 * "What if he played in his place": what a club's league results would become if a
 * compared player played in the place of the page's player (/api/forecasts/swap). An
 * estimate from how starting line-ups relate to results; it knows nothing of how a player
 * adapts to another club, league or system.
 */
import { again } from "./again.js";
import { useResource, json } from "./resources.js";

/** The API's answers for the page's player and each compared one, with what became of the read. */
export function usePlayerSwapRead(season, out, others) {
  const player = /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/;
  const ids = (others || []).filter(
    (id) => player.test(id || "") && id !== out,
  );
  const enabled = Boolean(
    /^\d{4}\/\d{4}$/.test(season || "") && player.test(out || "") && ids.length,
  );
  const read = useResource(
    `player-swaps:${season || "none"}:${out || "none"}:${ids.join(",")}`,
    () =>
      Promise.all(
        ids.map((id) =>
          again(() =>
            json(
              "/api/forecasts/swap?" +
                new URLSearchParams({ season, out, in: id }),
            ),
          ).catch((error) =>
            /\bHTTP 404\b/.test(error?.message || "")
              ? null
              : Promise.reject(error),
          ),
        ),
      ),
    enabled,
  );
  return enabled && !read.error ? read : { ...read, value: null };
}
