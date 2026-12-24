/**
 * The Power Ranking page's reads (/api/rankings/level for players, /api/rankings/power for clubs):
 * every ranked player of a season, a page at a time (by universe and position), and the clubs' ranking by Elo.
 */
import { again } from "./again.js";
import { useMemo } from "react";
import { cachedResource, useResource, json } from "./resources.js";
import { useResourceBootstrap } from "./resource-bootstrap.js";
import { resolveBootstrapResource } from "./bootstrap-manifest.js";
import { clubPowerKey } from "./club-resources.js";

export { clubPowerKey };

export const PLAYERS_PER_PAGE = 50;

/** The nine positions of the ranking, as the API names and labels them. */
export const RANKING_ROLES = [
  ["", "Tous les postes"],
  ["goalkeeper", "Gardiens"],
  ["centre_back", "Défenseurs centraux"],
  ["full_back", "Latéraux"],
  ["defensive_midfielder", "Milieux défensifs"],
  ["central_midfielder", "Milieux centraux"],
  ["wide_midfielder", "Milieux excentrés"],
  ["attacking_midfielder", "Milieux offensifs"],
  ["winger", "Ailiers"],
  ["centre_forward", "Avant-centres"],
];

/** One player's position (api.player_levels.position), as the ranking's table names it (rankings.mjs POSITION_LABEL). */
export const ROLE_LABEL = {
  goalkeeper: "Gardien",
  centre_back: "Défenseur central",
  full_back: "Latéral / piston",
  defensive_midfielder: "Milieu défensif",
  central_midfielder: "Milieu central",
  wide_midfielder: "Milieu excentré",
  attacking_midfielder: "Milieu offensif",
  winger: "Ailier",
  centre_forward: "Avant-centre",
};

/** Why a rank is provisional, in a few words for a table cell (the API's provisionalReason). */
export const PROVISIONAL_SHORT = {
  minutes: "Peu de minutes",
  league: "Championnat mesuré à peu près",
  no_league: "Club sans championnat suivi",
  national: "Connu en sélection seulement",
  keeper_data: "Données gardien partielles",
};

const missing = (error) =>
  /\bHTTP 404\b/.test(error?.message || "") ? null : Promise.reject(error);

const normalizeLevelBody = (body) =>
  body
    ? {
        ...body,
        role: body.position ?? body.role ?? null,
        rows: (body.rows || []).map((r) => ({
          ...r,
          role: r.positionKey ?? r.role ?? null,
          roleRank: r.positionRank ?? r.roleRank ?? null,
        })),
      }
    : null;

/** { total, rows: [{ rank, roleRank, playerId, name, team, position, score, provisionalReason… }] }, null without a ranking. */
export function useWholeRanking(
  season,
  { page = 1, role = "", universe = "men" } = {},
) {
  const query = {
    season,
    universe,
    limit: String(PLAYERS_PER_PAGE),
    page: String(page),
    ...(role ? { position: role } : {}),
  };
  return useResource(
    `power-ranking:all:${season || "none"}:${universe}:${role || "all"}:${page}`,
    () =>
      again(() => json("/api/rankings/level?" + new URLSearchParams(query)))
        .then(normalizeLevelBody)
        .catch(missing),
    Boolean(season),
  );
}

/** The clubs' ranking by Elo: [{ rank, teamId, name, imageUrl, country, score (out of 100), elo, eloChange, matches }], null without one. */
export function useClubRanking(season) {
  return useResource(
    `power-ranking:clubs:${season || "none"}`,
    () =>
      again(() =>
        json(
          "/api/rankings/power?" +
            new URLSearchParams({ kind: "clubs", season, limit: "200" }),
        ),
      )
        .then((body) => body.rows || null)
        .catch(missing),
    Boolean(season),
  );
}

/**
 * One club's power-ranking row (`{ teamId, score, elo, rank }`): uses the compact single-club
 * SSR bootstrap seed when available (avoiding a 78 kB /api/rankings/power client fetch on
 * `/clubs?id=...`), and otherwise falls back to the shared `useClubRanking(season)` cache.
 */
export function useClubPowerRow(season, clubId) {
  const bootstrap = useResourceBootstrap();
  const key = clubPowerKey(season, clubId);
  const seededFromBootstrap =
    season && clubId ? resolveBootstrapResource(bootstrap, key) : undefined;
  const seededFromCache =
    typeof window !== "undefined" &&
    seededFromBootstrap === undefined &&
    season &&
    clubId
      ? cachedResource(key)
      : undefined;
  const seeded =
    seededFromBootstrap !== undefined ? seededFromBootstrap : seededFromCache;
  const ranking = useClubRanking(seeded !== undefined ? "" : season);
  return useMemo(() => {
    if (seeded !== undefined) return seeded;
    return (ranking?.value || []).find((row) => row.teamId === clubId) || null;
  }, [seeded, ranking?.value, clubId]);
}
