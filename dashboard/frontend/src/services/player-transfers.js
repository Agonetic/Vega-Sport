/**
 * A player's transfers (/api/players/{id}/transfers), read for his market value curve (the
 * rules of what is drawn there: career-moves.js). A player whose transfers were not read
 * (HTTP 404) has none known (null); the clubs of his valuations then stand in.
 */
import { json } from "./resources.js";

export const playerTransfersKey = (id) => `player-transfers:${id}`;

const missing = (error) =>
  /\bHTTP 404\b/.test(error?.message || "") ? null : Promise.reject(error);

export function loadPlayerTransfers(id, { signal } = {}) {
  return json(`/api/players/${encodeURIComponent(id)}/transfers`, { signal })
    .then((body) =>
      Array.isArray(body?.data?.transfers)
        ? body.data.transfers
        : Promise.reject(new Error("Transferts indisponibles.")),
    )
    .catch(missing);
}
