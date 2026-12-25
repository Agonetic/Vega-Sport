// « S'il signe là »: what the page works out from the API's answer (backend/api/src/routes/signing.mjs), at the price chosen.

/** The chance, in %, at a price in millions of euros (0: free or on loan): backend/api/src/signing.mjs, `price` and `percent`. */
export function chanceAt([base, ln, hinge], z, millions) {
  const l = Math.log1p(millions),
    logit = z + base + ln * l + hinge * Math.max(l - Math.log(16), 0);
  return Math.max(3, Math.min(92, Math.round(100 / (1 + Math.exp(-logit)))));
}

/** Where each of the hundred seasons stands: [column, height in its column], on `bins` columns. More than half of the
 * minutes is on the right of the middle, always. */
export function stack(shares, bins) {
  const heights = Array(bins).fill(0),
    half = bins / 2;
  return shares.map((share) => {
    let bin = Math.min(bins - 1, Math.floor((share / 100) * bins));
    bin = share > 50 ? Math.max(half, bin) : Math.min(half - 1, bin);
    return [bin, heights[bin]++];
  });
}

const TURNS = 180,
  PULLED = 90;
/** Marks { x, y, r } pushed apart so that none covers another, each near its own place and inside the frame; `held` stays.
 * The last turns only push: the pull back to their place would leave a crowd on top of itself. */
export function spread(marks, [left, top, right, bottom]) {
  const out = marks.map((m) => ({ ...m, atX: m.x, atY: m.y }));
  for (let turn = 0, crowded = true; crowded && turn < TURNS; turn++) {
    crowded = turn < PULLED;
    out.forEach((a, i) => {
      for (const b of out.slice(i + 1)) {
        const dx = b.x - a.x || 0.01,
          dy = b.y - a.y || 0.01,
          far = Math.hypot(dx, dy),
          push = (a.r + b.r + 1 - far) / far / 2;
        if (push <= 0) continue;
        crowded = true;
        const moves = a.held ? [0, 2] : b.held ? [2, 0] : [1, 1];
        a.x -= dx * push * moves[0];
        a.y -= dy * push * moves[0];
        b.x += dx * push * moves[1];
        b.y += dy * push * moves[1];
      }
    });
    for (const m of out) {
      if (!m.held && turn < PULLED) {
        m.x += (m.atX - m.x) * 0.03;
        m.y += (m.atY - m.y) * 0.03;
      }
      m.x = Math.max(left + m.r, Math.min(right - m.r, m.x));
      m.y = Math.max(top + m.r, Math.min(bottom - m.r, m.y));
    }
  }
  return out;
}
