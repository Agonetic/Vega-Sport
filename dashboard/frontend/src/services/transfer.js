// « S'il signe là »: what the page works out from the API's answer (backend/api/src/routes/signing.mjs), at the price chosen.
import { calendarDayText } from "./calendar-format.js";
import { clubLabel } from "./club-names.js";

/** Where the site's own example is read, and one club's part of it: open to all, whoever asks. */
export const exampleAddress = (club) =>
  `signing-example${club && `?club=${club}`}`;
/** The name of a read, in the browser and in the page's HTML (server/transfer-example.js). */
export const signingKey = (address) => `transfer:${address}`;

/** The last day of a time that ends at `until` (in seconds), midnight in Paris: « 1er février ». */
export const lastDay = (until, lang) => {
  const day = calendarDayText(new Date((until - 1) * 1000), lang);
  return lang === "fr" ? day.replace(/^1 /, "1er ") : day;
};

/** The clubs of an answer, named as the site names them. */
export function named(body) {
  const { player, clubs = [], near = [], past = [] } = body;
  for (const team of [
    ...(player ? [player.team] : []),
    ...clubs,
    ...[...near, ...past].flatMap((p) => [p.from, p.to]),
  ])
    team.name = clubLabel(team.name);
  return body;
}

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
  for (let turn = 0, crowded = true; crowded && turn < 2 * TURNS; turn++) {
    crowded = turn < PULLED;
    out.forEach((a, i) => {
      for (let next = i + 1; next < out.length; next++) {
        const b = out[next],
          dx = b.x - a.x || 0.01,
          dy = b.y - a.y || 0.01,
          reach = a.r + b.r + 1;
        // Most pairs are far apart: told so without their distance, the map is placed five times faster.
        if (Math.abs(dx) >= reach || Math.abs(dy) >= reach) continue;
        const far = Math.hypot(dx, dy),
          push = (reach - far) / far / 2;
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
    // Clamping a dense corner can undo the final push. Allow one more bounded pass
    // only for actual overlaps, never just for the one-pixel gap between crests.
    if (turn + 1 === TURNS && crowded) {
      crowded = out.some((a, i) =>
        out.some(
          (b, j) => j > i && Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r,
        ),
      );
    }
  }
  return out;
}
