import { ageInSeason } from "../services/level-analysis.js";
import { json, useResource } from "../services/resources.js";
import { playerRecordResource } from "../services/player-prefetch.js";

/** Each player's Score Agonetic by age, a provisional season left out: Map(id → [{age, score, season}]). */
export default function useAgeCurves(ids) {
  const resource = useResource(
    `age-curves:${ids.join(",")}`,
    async ({ signal } = {}) => {
      const curves = await Promise.all(
        ids.map(async (id) => {
          const [record, history] = await Promise.all([
            playerRecordResource(id)[1]({ signal }).catch(() => null),
            json(
              "/api/rankings/level/history?" +
                new URLSearchParams({ player: id }),
              { signal },
            ).catch(() => null),
          ]);
          const born = record?.birth_date ?? record?.birthDate;
          return [
            id,
            (history?.seasons || [])
              .map((s) => ({
                season: s.season,
                score: s.score,
                age: ageInSeason(born, s.season),
                provisional: s.provisional,
              }))
              .filter(
                (s) =>
                  !s.provisional && s.age != null && Number.isFinite(s.score),
              )
              .sort((a, b) => a.age - b.age),
          ];
        }),
      );
      return new Map(curves.filter(([, points]) => points.length));
    },
    ids.length > 0,
  );
  return ids.length && !resource.error ? resource.value : null;
}
