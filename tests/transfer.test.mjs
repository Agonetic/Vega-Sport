// « S'il signe là » on the site (docs/FAILURE_MODES_SIGNING.md, S9 and S13): what the page works out from the API's answer,
// and its texts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { percent, price } from "../backend/api/src/signing.mjs";
import { chanceAt, spread, stack } from "../dashboard/frontend/src/services/transfer.js";

const SRC = new URL("../dashboard/frontend/", import.meta.url);
const read = (path) => readFileSync(new URL(path, SRC), "utf8");

test("TR-1 the chance at each price is the API's, to the unit", () => {
  const fee = [-0.0963, -0.0141, 0.1217, 0.4332];
  for (const z of [-4, -0.7, 0.2, 1.4, 5])
    for (let millions = 0; millions <= 80; millions++)
      assert.equal(chanceAt([fee[0], fee[2], fee[3]], z, millions), percent(z + price(fee, millions)), `${z} ${millions}`);
});

test("TR-2 a season above half the minutes is right of the middle, the others left, and none is lost", () => {
  const shares = [0, 3, 49, 50, 50, 51, 51, 74, 100];
  for (const bins of [24, 40]) {
    const places = stack(shares, bins);
    assert.equal(new Set(places.map(String)).size, shares.length, "one place each");
    places.forEach(([column, height], i) => {
      assert.ok(column >= 0 && column < bins && height >= 0);
      assert.equal(column >= bins / 2, shares[i] > 50, `${shares[i]} on ${bins}`);
    });
  }
});

test("TR-3 the crests do not cover each other, stay in the frame, and the chosen one keeps its place", () => {
  const marks = Array.from({ length: 96 }, (_, i) => ({ x: 300 + (i % 12) * 14, y: 200 + (i % 7) * 11, r: i ? 13 : 30, held: !i }));
  const out = spread(marks, [0, 0, 1200, 480]);
  assert.deepEqual([out[0].x, out[0].y], [300, 200]);
  let covered = 0;
  out.forEach((a, i) => {
    assert.ok(a.x >= a.r && a.x <= 1200 - a.r && a.y >= a.r && a.y <= 480 - a.r);
    for (const b of out.slice(i + 1)) covered = Math.max(covered, a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y));
  });
  assert.ok(covered < 6, `${covered} px over each other`);
});

test("TR-4 every text the page asks for exists in every language", () => {
  const code = read("src/components/tools/Transfer.jsx");
  const asked = [...code.matchAll(/\btl\(\s*"([\w.-]+)"/g)].map(([, key]) => key);
  assert.ok(asked.length > 20);
  for (const file of readdirSync(new URL("public/i18n/tools/", SRC))) {
    const texts = JSON.parse(read(`public/i18n/tools/${file}`));
    for (const key of [...asked, "link.transfer", "ask.transfer"]) assert.ok(texts[key], `${file} ${key}`);
    // The keys built from the season's window.
    for (const span of ["winter", "summer"]) for (const key of ["until", "time", "window"]) assert.ok(texts[`transfer.${key}.${span}`], `${file} ${key} ${span}`);
  }
});

test("TR-5 without the plan the page asks for the open example, never for a player's own figures", () => {
  const code = read("src/components/tools/Transfer.jsx");
  assert.match(code, /open && player\s*\? `signing\?player=/);
  assert.equal(code.match(/signing\?player=/g).length, 1);
});
