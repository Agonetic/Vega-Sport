// « Précision » (docs/FAILURE_MODES_TOOLS.md, FR-1 to FR-6), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import { bolder, boldness, calibration, defiant, doubt, loss, readRecord, share, scores, surprises, track, trackTable } from "../dashboard/frontend/src/services/forecast-record.js";

const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
let s = 7;
const next = () => (s = (s * 48271) % 2147483647) / 2147483647;
/** Matches drawn from their own forecasts; `tilt` > 1 makes the forecaster too sure of himself. */
function season(n, tilt = 1) {
  return Array.from({ length: n }, (_, i) => {
    const home = 0.15 + 0.6 * next(), draw = Math.min(0.3, 1 - home) * (0.7 + 0.3 * next()), real = [home, draw, 1 - home - draw], u = next();
    const said = real.map((p) => p ** tilt), total = said.reduce((a, b) => a + b, 0);
    const result = u < real[0] ? 0 : u < real[0] + real[1] ? 1 : 2;
    return { id: `m${i}`, date: "2026-09-01", league: i % 5, home: `t${i % 20}`, away: `t${(i * 7 + 3) % 20 === i % 20 ? (i + 1) % 20 : (i * 7 + 3) % 20}`, goals: result === 0 ? [1, 0] : result === 1 ? [1, 1] : [0, 1], result, chances: said.map((p) => p / total) };
  });
}

test("FR-1 every outcome of every match falls in one band, with its range", () => {
  const list = season(900), bands = calibration(list);
  assert.equal(bands.reduce((t, b) => t + b.count, 0), 2700);
  for (const b of bands.filter((x) => x.count)) {
    assert.ok(b.low <= b.happened && b.happened <= b.high && b.low >= 0 && b.high <= 1);
    assert.ok(b.said >= b.from - 1e-9 && b.said <= b.to + 1e-9);
  }
});

test("FR-2 a perfect model is not blamed, one too sure of itself is", () => {
  assert.ok(doubt(season(1500), 300) > 0.03);
  assert.ok(doubt(season(1500, 1.6), 300) < 0.02);
});

test("FR-3 the yardstick only knows how often each outcome comes", () => {
  const list = season(1500), r = scores(list);
  assert.ok(r.loss < r.base, `${r.loss} ${r.base}`);
  near(r.gain, 1 - r.loss / r.base);
  assert.ok(r.right > 0.4 && r.right < 0.75);
});

test("FR-4 a certain forecast does not give an infinite loss", () => {
  assert.ok(Number.isFinite(loss([0, 0, 1], 0)));
  assert.ok(loss([0, 0, 1], 0) > loss([0.1, 0.1, 0.8], 0));
  near(loss([0.5, 0.25, 0.25], 0), Math.log(2));
});

test("FR-5 clubs beyond chance, beside how many chance would give", () => {
  const list = season(1600), r = defiant(list, { least: 20 });
  assert.equal(r.clubs.length, 20);
  near(r.expected, 20 * 0.0455, 0.01);
  assert.ok(r.clubs.filter((c) => Math.abs(c.z) > 2).length <= 5);
  for (const c of r.clubs) near(c.gap, c.points - c.due, 1e-9);
});

test("FR-6 three percentages that add up to a hundred", () => {
  assert.deepEqual(share([50, 30, 20], 0, 80), [80, 12, 8]);
  assert.deepEqual(share([100, 0, 0], 0, 40), [40, 30, 30]);
  for (const v of [0, 1, 33, 50, 99, 100]) assert.equal(share([45, 28, 27], 1, v).reduce((a, b) => a + b, 0), 100);
  const list = season(300);
  const worst = surprises(list, 5);
  assert.equal(worst.length, 5);
  for (let i = 1; i < 5; i++) assert.ok(worst[i].chances[worst[i].result] >= worst[i - 1].chances[worst[i - 1].result]);
});

test("the file's compact rows are read back as matches", () => {
  const record = readRecord({ clubs: [["t_a", "A"], ["t_b", "B"]], leagues: ["l_1"], matches: [["m_1", "2026-08-21", 0, 0, 1, 2, 2, 512, 260, 228]] });
  assert.deepEqual(record[0], { id: "m_1", date: "2026-08-21", league: "l_1", home: "t_a", away: "t_b", homeName: "A", awayName: "B", goals: [2, 2], result: 1, chances: [0.512, 0.26, 0.228] });
});

test("FR-7 bolder chances stay chances, in the same order", () => {
  assert.deepEqual(bolder([0.5, 0.3, 0.2], 1), [0.5, 0.3, 0.2]);
  const bold = bolder([0.5, 0.3, 0.2], 1.5),
    shy = bolder([0.5, 0.3, 0.2], 0.5);
  for (const p of [bold, shy]) {
    assert.ok(Math.abs(p[0] + p[1] + p[2] - 1) < 1e-12);
    assert.ok(p[0] > p[1] && p[1] > p[2]);
  }
  assert.ok(bold[0] > 0.5 && shy[0] < 0.5);
  assert.ok(bolder([1, 0, 0], 0.5).every(Number.isFinite));
});

test("FR-8 a gain is only claimed when chance is left out", () => {
  // Said 60 %, came true 60 times in 100: bolder is worse, and with few matches nothing is proven.
  const season = (n) =>
    Array.from({ length: n }, (_, i) => ({
      chances: [0.6, 0.25, 0.15],
      result: i % 20 < 12 ? 0 : i % 20 < 17 ? 1 : 2,
    }));
  assert.equal(boldness(season(4000), 1).verdict, 0);
  assert.equal(boldness(season(4000), 2).verdict, -1);
  assert.equal(boldness(season(20), 1.1).verdict, 0);
  // Said 60 %, came true 80 times in 100: bolder is better.
  const shy = Array.from({ length: 2000 }, (_, i) => ({
    chances: [0.6, 0.25, 0.15],
    result: i % 10 < 8 ? 0 : i % 10 < 9 ? 1 : 2,
  }));
  const better = boldness(shy, 1.6);
  assert.equal(better.verdict, 1);
  assert.ok(better.after < better.before);
});

test("FR-9 a percentage's own record, within five points", () => {
  const list = Array.from({ length: 200 }, (_, i) => ({
    chances: [0.41, 0.3, 0.29],
    result: i % 5 < 2 ? 0 : 1,
  }));
  const table = trackTable(list);
  assert.equal(table.length, 101);
  assert.deepEqual(track(table, 0.41), { count: 200, happened: 0.4 });
  assert.deepEqual(track(table, 0.45), { count: 200, happened: 0.4 });
  assert.equal(track(table, 0.6), null);
  assert.equal(track(trackTable(list.slice(0, 50)), 0.41), null);
  assert.equal(track(null, 0.41), null);
  assert.equal(track(table, undefined), null);
});
