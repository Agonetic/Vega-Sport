// Pass volumes here all come from the directed edges in the same time
// window. A node's aggregate can also include passes without a recipient.
export function passGraph(network) {
  const byId = new Map();
  for (const n of network.nodes || []) {
    if (n.player?.id) byId.set(n.player.id, n);
  }
  const visible = (n) => Number.isFinite(n.avg_x) && Number.isFinite(n.avg_y);
  const players = [...byId.values()];
  const placed = players.filter(visible);
  const missing = players.filter((n) => !visible(n));
  const totals = new Map(
    players.map((n) => [n.player.id, { sent: 0, received: 0 }]),
  );
  const grouped = new Map();
  let total = 0;
  for (const edge of network.edges || []) {
    const from = edge.from?.id,
      to = edge.to?.id,
      count = edge.passes;
    if (
      from === to ||
      !byId.has(from) ||
      !byId.has(to) ||
      !Number.isSafeInteger(count) ||
      count <= 0
    )
      continue;
    const key = [from, to].sort().join("|");
    const pair = grouped.get(key) || {
      key,
      a: from,
      b: to,
      ab: 0,
      ba: 0,
      passes: 0,
      drawable: visible(byId.get(from)) && visible(byId.get(to)),
    };
    pair[from === pair.a ? "ab" : "ba"] += count;
    pair.passes += count;
    grouped.set(key, pair);
    totals.get(from).sent += count;
    totals.get(to).received += count;
    total += count;
  }
  const pairs = [...grouped.values()].sort((x, y) => y.passes - x.passes);
  return { players, byId, placed, missing, pairs, totals, total };
}

export const hasPair = (pair, selection) =>
  selection.every((id) => pair.a === id || pair.b === id);

export function linksFor(graph, limit, selection) {
  const links = graph.pairs.filter((p) => p.drawable && hasPair(p, selection));
  return selection.length || limit === "all"
    ? links
    : links.slice(0, Number(limit));
}

export function directionsFor(pair, perspective) {
  const { a, b, ab, ba } = pair;
  const forward = perspective === a;
  return [
    { from: a, to: b, count: ab, outgoing: forward },
    { from: b, to: a, count: ba, outgoing: !forward },
  ]
    .filter((d) => d.count > 0)
    .sort((a, b) => Number(b.outgoing) - Number(a.outgoing));
}

// The normal reverses with the direction. End both shafts outside the discs
// and size the arrowheads independently of stroke width.
export function arrowFor(from, to, double, weight) {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    d = Math.hypot(dx, dy);
  const len = d - from.r - to.r - 5;
  if (!Number.isFinite(d) || len < 4) return null;
  const ux = dx / d,
    uy = dy / d,
    offset = double ? 3.5 : 0;
  const x1 = from.x + ux * (from.r + 2) - uy * offset;
  const y1 = from.y + uy * (from.r + 2) + ux * offset;
  const x2 = x1 + ux * len,
    y2 = y1 + uy * len;
  const width = 1.2 + 4.4 * weight;
  const depth = Math.min(6 + weight * 3, len * 0.52);
  const half = Math.min(2.6 + weight * 1.35, depth * 0.68);
  const baseX = x2 - ux * depth,
    baseY = y2 - uy * depth;
  const head = `${x2},${y2} ${baseX - uy * half},${baseY + ux * half} ${baseX + uy * half},${baseY - ux * half}`;
  return { x1, y1, x2, y2, baseX, baseY, width, head, ux, uy };
}
