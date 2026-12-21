const finalWeight = (x) => (x > 10 ? 3 : x === 10 ? 1 : 0);

/** Compact presence is already attack-relative: x grows toward goal, y=0
 * is the player's right. Keep the API coordinates and order for rendering. */
export function duelZones(data) {
  if (data?.length !== 16 || data.width !== 12) return null;
  const { actions, covered, requested, cells: raw } = data;
  if (
    ![actions, covered, requested].every(Number.isSafeInteger) ||
    covered < 1 ||
    covered > requested ||
    requested > 200 ||
    actions < covered ||
    !Array.isArray(raw) ||
    raw.length > 16 * 12
  )
    return null;

  const seen = new Set();
  const cells = [];
  const sides = [0, 0, 0];
  const share = (n) => (100 * n) / actions;
  let total = 0,
    own = 0,
    final = 0;
  for (const cell of raw) {
    if (!Array.isArray(cell) || cell.length !== 3) return null;
    const [x, y, count] = cell;
    if (
      !Number.isInteger(x) ||
      x < 0 ||
      x >= 16 ||
      !Number.isInteger(y) ||
      y < 0 ||
      y >= 12 ||
      !Number.isSafeInteger(count) ||
      count <= 0
    )
      return null;
    const index = y * 16 + x;
    if (seen.has(index)) return null;
    seen.add(index);
    total += count;
    sides[Math.floor(y / 4)] += count;
    // As in api.player_zones, the outer thirds cover five whole columns
    // and one third of the next. Count in thirds to retain sub-cell shares.
    own += count * (x < 5 ? 3 : x === 5 ? 1 : 0);
    final += count * finalWeight(x);
    cells.push({ x, y, count, share: share(count) });
  }
  if (total !== actions) return null;
  return {
    actions,
    covered,
    requested,
    cells: cells.sort((a, b) => a.x - b.x || a.y - b.y),
    sides: sides.map(share),
    thirds: [own, 3 * actions - own - final, final].map((n) => share(n / 3)),
  };
}

// Keep the same denominator for the selected lane and its last-third bar.
export function duelLane(map, lane) {
  if (lane === null) return { count: map.actions, finalThird: map.thirds[2] };
  let count = 0,
    weighted = 0;
  for (const cell of map.cells) {
    if (Math.floor(cell.y / 4) !== lane) continue;
    count += cell.count;
    weighted += cell.count * finalWeight(cell.x);
  }
  return {
    count,
    finalThird: count > 0 ? (100 * weighted) / (3 * count) : null,
  };
}
