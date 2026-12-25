import { useMemo } from "react";
import { eloSince } from "../services/level-analysis.js";
import { useNationLines, useNations } from "../services/nations.js";

/** The strongest nations drawn beside the page's one. */
const RIVALS = 12;

/**
 * The page's nation and the strongest ones: their Elo since 2021 and the ranked players of
 * their last squad. { nations: [{id, name, imageUrl, elo, rank, history, players}], all, loading,
 * error, retry }. When their read fails, `nations` keeps what the list says of them, without
 * history nor players.
 */
export default function useNationRivals(nation) {
  const { id, season } = nation;
  const list = useNations(season);
  const all = (list.value?.nations || [])
    .filter((n) => Number.isFinite(n.elo))
    .sort((a, b) => b.elo - a.elo);
  const kept = all.filter((n, i) => i < RIVALS || n.id === id);
  const lines = useNationLines(
    kept.map((n) => n.id),
    season,
  );
  const { value, error } = lines;
  const nations = useMemo(() => {
    if (!value && !error) return null;
    const read = new Map((value || []).map((n) => [n.id, n]));
    return kept.map((n) => ({
      id: n.id,
      name: n.name,
      imageUrl: n.imageUrl,
      elo: n.elo,
      rank: n.ranking?.rank ?? null,
      history: eloSince(read.get(n.id)?.elo),
      players: read.get(n.id)?.players || [],
    }));
  }, [list.value, id, value, error]);
  const failed = list.error ? list : lines;
  return {
    nations,
    all,
    loading: kept.length ? lines.loading : list.loading,
    error: failed.error,
    retry: failed.retry,
  };
}
