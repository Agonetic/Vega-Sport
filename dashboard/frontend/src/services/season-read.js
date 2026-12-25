/**
 * One block of a player's or a club's season (/api/players/{id}/{block}, /api/teams/{id}/{block}):
 * { value, error, retry }. `value`: undefined while it loads, null when there is none; `error`: the read failed.
 */
import { json, useResource } from "./resources.js";

const IDS = {
  players: /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/,
  teams: /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/,
};
const NONE = { value: null };

export function useSeasonRead(entity, block, season, id) {
  const enabled =
    /^\d{4}\/\d{4}$/.test(season || "") && IDS[entity].test(id || "");
  const read = useResource(
    `${entity}-${block}:${season || "none"}:${id || "none"}`,
    () =>
      json(
        `/api/${entity}/${encodeURIComponent(id)}/${block}?` +
          new URLSearchParams({ season }),
      )
        .then((body) => body.data || null)
        .catch((error) =>
          /\bHTTP 404\b/.test(error?.message || "")
            ? null
            : Promise.reject(error),
        ),
    enabled,
  );
  return enabled ? read : NONE;
}
