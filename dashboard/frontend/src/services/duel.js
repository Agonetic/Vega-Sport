// The players an address compares, `?duel=` (docs/FAILURE_MODES_TOOLS.md, PL-3 and PL-4).

/** The ids of `duel`: real ones, each once, four at most. */
export const readDuel = (value) =>
  [
    ...new Set(
      (value || "")
        .split(",")
        .filter((key) => /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(key)),
    ),
  ].slice(0, 4);

/** « Comparer » with these players in place. */
export const duelHref = (f, ...ids) =>
  f.href("/joueurs/", {
    playersView: "compare",
    duel: ids.filter(Boolean).join(","),
  });

/** Another player at this place; the other side's own player changes places with him. */
export function replaceIn(ids, index, id) {
  const next = [...ids],
    elsewhere = next.indexOf(id);
  if (elsewhere >= 0 && elsewhere !== index) next[elsewhere] = next[index];
  next[index] = id;
  return next.filter(Boolean);
}

/** More points apart than this, two players are no close call. */
const CLOSE = 2;
/** Pairs of the same position that follow each other closely in the ranking, each player once. */
export function pairs(rows, count) {
  const waiting = new Map(),
    found = [];
  for (const row of rows || []) {
    if (row.provisional || found.length >= count) continue;
    const role = row.positionKey,
      other = waiting.get(role);
    if (other && other.score - row.score <= CLOSE) {
      found.push([other, row]);
      waiting.delete(role);
    } else waiting.set(role, row);
  }
  return found;
}

/** The players nearest to `id` by score, in the ranking's order. */
export function closest(rows, id, count) {
  const me = rows?.find((row) => row.playerId === id);
  if (!me) return [];
  const gap = (row) => Math.abs(row.score - me.score);
  return rows
    .filter((row) => row !== me && !row.provisional)
    .sort((a, b) => gap(a) - gap(b))
    .slice(0, count)
    .sort((a, b) => b.score - a.score);
}
