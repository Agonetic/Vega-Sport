import { useState } from "react";
import { readCompact } from "../services/compact-reads.js";
import { normalizeText } from "../services/format.js";
import { json, useResource } from "../services/resources.js";
import useDebouncedValue from "./useDebouncedValue.js";

// Keep only identities. The directory's power rating is not a Ballon d'Or score.
async function findPlayers(season, q, page, v, signal) {
  const { data, pagination, meta } = await readCompact(
    "players",
    {
      season,
      q,
      page,
      v,
      leagues: "all",
      minutes: 0,
      basis: "total",
      sort: "minutes",
      direction: "desc",
      limit: 40,
    },
    { signal },
  );
  const crests = new Map(data.teams?.map((t) => [t.id, t.imageUrl]));
  // A surname match like Doué should precede a substring like Ngapandouetnbu.
  const needle = normalizeText(q);
  const priority = ({ name }) => {
    const text = normalizeText(name);
    if (text === needle) return 0;
    if (text.split(" ").includes(needle)) return 1;
    return text.includes(needle) ? 2 : 3;
  };
  return {
    rows: [...data.players]
      .sort((a, b) => priority(a) - priority(b))
      .map(({ playerId, name, imageUrl, team, position, profile }) => ({
        playerId,
        name,
        imageUrl,
        team,
        position,
        crests,
        teamImageUrl: crests.get(
          profile?.identity?.teamId ?? profile?.latest?.teamId,
        ),
      })),
    next: page < pagination.pages ? { page: page + 1, v: meta.version } : null,
  };
}

export function useRivalDirectory(season, q) {
  const [cursor, setCursor] = useState(null);
  const ready = useDebouncedValue(q, 220);
  const { rows = [], page = 1, v } = cursor || {};
  const result = useResource(
    `award-search:${season}:${page}:${v || ""}:${q}`,
    ({ signal }) => findPlayers(season, q, page, v, signal),
    Boolean(q && q === ready),
  );
  const found = rows.concat(result.value?.rows || []);
  return {
    found,
    busy: Boolean(q && result.loading),
    failed: result.error,
    retry: cursor ? () => setCursor(null) : result.retry,
    reset: () => setCursor(null),
    next: () => {
      if (result.value?.next) setCursor({ ...result.value.next, rows: found });
    },
  };
}

export function useRivalScore(season, method, identity) {
  const player = identity?.playerId;
  return useResource(
    `award-player:${season}:${method?.version}:${method?.computedAt}:${player}`,
    async ({ signal }) => {
      const body = await json(
        "/api/rankings/award/player?" + new URLSearchParams({ season, player }),
        { signal },
      ).catch((error) => {
        if (error.status === 404) return null;
        throw error;
      });
      if (!body) return null;
      // The board and the player endpoint can refresh at different times.
      if (
        body.season !== season ||
        body.player?.id !== player ||
        body.method?.version !== method.version ||
        body.method?.computedAt !== method.computedAt
      )
        throw new Error("Incompatible award publication");
      return body.player;
    },
    Boolean(player && method),
  );
}
