// Failure modes: counting a reverse edge as a second pair, hiding a single pass
// under the default cap, fabricating a position, or pointing at the wrong end
// of the line after a player or the ordering of a pair changes.
import test from "node:test";
import assert from "node:assert/strict";
import {
  passGraph,
  linksFor,
  directionsFor,
  arrowFor,
} from "../dashboard/frontend/src/services/match-pass-network.js";
const edge = (from, to, passes) => ({
  from: { id: from },
  to: { id: to },
  passes,
});
const network = {
  nodes: ["a", "b", "c", "d"].map((id, i) => ({
    player: { id },
    avg_x: i === 3 ? null : i * 20,
    avg_y: 12,
  })),
  edges: [
    edge("b", "a", 2),
    edge("a", "b", 6),
    edge("b", "a", 1),
    edge("b", "c", 1),
    edge("a", "c", 4),
    edge("a", "d", 2),
    edge("b", "b", 8),
    edge("a", "c", null),
    edge("x", "b", NaN),
    edge("a", "b", -1),
    edge("a", "c", 0.5),
  ],
};
test("Each pass has one origin and recipient. Missing positions stay in the totals and off the pitch", () => {
  const g = passGraph(network);
  assert.equal(g.total, 16);
  assert.equal(g.pairs.length, 4);
  assert.equal(g.placed.length, 3);
  assert.deepEqual(g.totals.get("a"), { sent: 12, received: 3 });
  assert.equal(g.pairs[0].passes, 9);
  assert.equal(g.pairs.filter((p) => p.drawable).length, 3);
  assert.equal(linksFor(g, 1, []).length, 1);
  assert.equal(linksFor(g, "all", []).length, 3);
  assert.equal(linksFor(g, 1, ["b"]).length, 2);
  assert.equal(linksFor(g, 1, ["b", "c"])[0].passes, 1);
  assert.equal(linksFor(g, 1, ["a", "d"]).length, 0);
  assert.deepEqual(linksFor(passGraph({}), "all", []), []);
});
test("A pinned player reverses the outgoing perspective, never the counts. One-way links have one arrow", () => {
  const g = passGraph(network);
  const ab = g.pairs[0];
  assert.deepEqual(directionsFor(ab, "a"), [
    { from: "a", to: "b", count: 6, outgoing: true },
    { from: "b", to: "a", count: 3, outgoing: false },
  ]);
  assert.equal(directionsFor(ab, "b")[0].count, 3);
  assert.deepEqual(directionsFor(g.pairs.at(-1), "c"), [
    { from: "b", to: "c", count: 1, outgoing: false },
  ]);
});
test("Reversed lanes have opposite offsets and stop outside the discs, including on a crowded pitch", () => {
  const a = { x: 20, y: 10, r: 11 },
    b = { x: 120, y: 10, r: 18 };
  const ab = arrowFor(a, b, true, 0.7),
    ba = arrowFor(b, a, true, 0.3);
  assert(ab.x1 > 31 && ab.x2 < 102 && ab.x1 < ab.x2);
  assert(ba.x2 > 31 && ba.x1 < 102 && ba.x1 > ba.x2);
  assert(ab.y1 > 10 && ba.y1 < 10);
  assert(ab.width > ba.width);
  assert.equal(arrowFor(a, b, false, 1).y1, 10);
  assert.equal(arrowFor(a, a, false, 1), null);
  assert.equal(arrowFor(a, { x: 21, y: 11, r: 14 }, true, 1), null);
});
