import { publicApiFetch } from "./public-api-fetch.js";
import { apiUrl } from "../data-url.js";
import { projectionGroups } from "../../../shared/honour-display.js";
export { projectionGroups };
export const MESSI_ID = "p_1mZO3B";

/** The honours' read: its key and loader, shared by the hook and the page's first reads (player-prefetch.js). */
export const playerHonoursResource = (id) => [
  `player-honours:${id}`,
  ({ signal } = {}) => loadPlayerHonours(id, fetch, { signal }),
];

/** The honours' read; `signal` ends its request with its last holder (GH129-j). */
export async function loadPlayerHonours(id, fetcher = fetch, { signal } = {}) {
  if (!/^p_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(id || "")) return { groups: [] };
  const response = await publicApiFetch(
    apiUrl("/api/player-honours?id=" + encodeURIComponent(id)),
    { signal },
    fetcher,
  );
  if (response.status === 404) return { groups: [] };
  if (!response.ok) throw new Error("Palmarès momentanément indisponible.");
  const projection = await response.json();
  return {
    groups:
      projection.displayGroups ??
      (projection.available ? projectionGroups(projection.honours) : []),
  };
}
