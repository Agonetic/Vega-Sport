import { playerPowerResource } from "../services/ballon-dor.js";
import {
  eloSince,
  fullLines,
  LINES,
  nationLines,
} from "../services/level-analysis.js";
import { nationResource, useNations } from "../services/nations.js";
import { pool } from "../services/pool.js";
import { json, primeResource, useResource } from "../services/resources.js";

/** The strongest nations drawn beside the page's one. */
const RIVALS = 12;

/**
 * The page's nation and the strongest ones: their Elo since 2021 and the ranked players of
 * their last squad. { nations: [{id, name, imageUrl, elo, rank, history, players}], all }.
 */
export default function useNationRivals(nation) {
  const { id, season } = nation;
  const list = useNations(season);
  const all = (list.value?.nations || [])
    .filter((n) => Number.isFinite(n.elo))
    .sort((a, b) => b.elo - a.elo);
  const kept = all.filter((n, i) => i < RIVALS || n.id === id);
  const resource = useResource(
    `nation-rivals:${season}:${id}:${kept.map((n) => n.id).join()}`,
    async () => {
      const positions = LINES.flatMap(([, keys]) => keys);
      const [squads, ...lists] = await Promise.all([
        Promise.all(
          kept.map((n) =>
            primeResource(...nationResource(n.id, season)).catch(() => null),
          ),
        ),
        ...positions.map((position) =>
          json(
            "/api/rankings/level?" +
              new URLSearchParams({ season, position, limit: "200" }),
          ).catch(() => null),
        ),
      ]);
      const levels = new Map(
        lists
          .flatMap((body) => body?.rows || [])
          .map((r) => [
            r.playerId,
            { score: r.score, positionKey: r.positionKey },
          ]),
      );
      const ranked = (i) =>
        (squads[i]?.players?.rows || [])
          .filter((p) => levels.has(p.id))
          .map((p) => ({ ...p, ...levels.get(p.id), id: p.id }));
      // Below the lists' end, players are read one by one: the page's own nation's, and
      // those of the nations a line is missing from.
      const wanted = kept.flatMap((n, i) =>
        n.id === id || !fullLines(nationLines(ranked(i))).every(Boolean)
          ? (squads[i]?.players?.rows || [])
              .filter((p) => !levels.has(p.id))
              .slice(0, 40)
          : [],
      );
      await pool(wanted, async (p) => {
        const level = await primeResource(
          ...playerPowerResource(season, p.id),
        ).catch(() => null);
        if (level?.positionKey && Number.isFinite(level.score))
          levels.set(p.id, {
            score: level.score,
            positionKey: level.positionKey,
          });
      });
      return kept.map((n, i) => ({
        id: n.id,
        name: n.name,
        imageUrl: n.imageUrl,
        elo: n.elo,
        rank: n.ranking?.rank ?? null,
        history: eloSince(squads[i]?.elo),
        players: ranked(i),
      }));
    },
    kept.length > 0,
  );
  return {
    nations: resource.value || null,
    all,
    loading: list.loading || resource.loading,
    failed: Boolean(list.error || resource.error),
  };
}
