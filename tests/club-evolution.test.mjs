// « Évolution » (docs/FAILURE_MODES_CLUB_EVOLUTION.md, EV-1 to EV-15), written before the code.
import test from "node:test";
import assert from "node:assert/strict";
import {
  clubEvolution,
  coachSpells,
  gapParts,
  leagueLevels,
  MIN_SIDE,
  moved,
  newCoach,
  onPublished,
  presence,
  sides,
  splitTest,
} from "../dashboard/frontend/src/services/club-evolution.js";
import { outlook } from "../dashboard/frontend/src/services/analysis-models.js";

const near = (a, b, by = 1e-9, what = "") => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
function dice(seed) {
  let s = seed;
  const next = () => (s = (s * 48271) % 2147483647) / 2147483647;
  return { next, normal: () => Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next()) };
}
/** A league of `n` clubs, everyone twice, as the club page's cohort holds it. `gap(club, round)`: a club's own level. */
function league({ n = 10, seed = 7, noise = 0.6, gap = () => 0, edit = (m) => m } = {}) {
  const { normal } = dice(seed), names = Array.from({ length: n }, (_, i) => `t_${i}`), clubs = names.map((id) => ({ id, name: id, rows: [] }));
  let day = 0;
  for (let round = 0; round < 2 * (n - 1); round++)
    for (let k = 0; k < n / 2; k++) {
      const r = round % (n - 1), a = k === 0 ? n - 1 : (r + k) % (n - 1), b = (r + n - 1 - k) % (n - 1), flip = (round + k) % 2, [h, w] = flip ? [a, b] : [b, a];
      const d = 0.3 + (w - h) * 0.12 + gap(h, round) - gap(w, round) + noise * normal(), xg = [Math.max(0.1, 1.5 + d / 2), Math.max(0.1, 1.5 - d / 2)];
      const side = (i, x) => ({ id: names[i], name: names[i], coach: `Coach ${i}`, score: Math.round(x) });
      const m = edit({ id: `m_${day++}`, date: `2026-${String(8 + Math.floor(round / 5)).padStart(2, "0")}-${String(1 + (round % 5) * 6).padStart(2, "0")}`, home: side(h, xg[0]), away: side(w, xg[1]), xg, round });
      const stats = (x) => (x == null ? { xg: null } : { xg: x, npxg: x * 0.9, xgSet: x * 0.2, shots: 10 + x });
      for (const [me, other, s, o, i] of [[m.home, m.away, 0, 1, h], [m.away, m.home, 1, 0, w]])
        clubs[i].rows.push({ match: m, side: s ? "away" : "home", opponent: other, gf: me.score, ga: other.score, points: me.score > other.score ? 3 : me.score === other.score ? 1 : 0, own: stats(m.xg[s]), opp: stats(m.xg[o]) });
    }
  return clubs;
}

test("EV-1 the parts of a gap add up to it, at every split", () => {
  const { rows } = clubEvolution(league(), "t_3");
  for (let k = MIN_SIDE; k <= rows.length - MIN_SIDE; k++) {
    const { before, after } = sides(rows, k), parts = gapParts(rows, k);
    near(before + Object.values(parts).reduce((a, b) => a + b, 0), after, 1e-9, `split ${k}`);
  }
});

test("EV-2 the same xG is worth more against a stronger club, and away", () => {
  const clubs = league({ noise: 0.2 }), { level, home } = leagueLevels(clubs);
  assert.ok(home > 0.1 && home < 0.5, `home ${home}`);
  assert.ok(level.get("t_0") > level.get("t_5") && level.get("t_5") > level.get("t_9"));
  near(mean([...level.values()]), 0, 1e-9);
  const { rows } = clubEvolution(clubs, "t_4");
  for (const m of rows) near(m.level, m.xgf - m.xga + (m.home ? -home : home) + level.get(m.opponent.id), 1e-9);
});

test("EV-3 without any change, about one series in twenty falls under 5 %", () => {
  const { normal } = dice(11);
  let under = 0;
  for (let i = 0; i < 400; i++) {
    const t = splitTest(Array.from({ length: 16 }, normal), { runs: 400 });
    if (t.chance(t.best) < 0.05) under++;
  }
  assert.ok(under / 400 > 0.02 && under / 400 < 0.085, `${under} of 400`);
});

test("EV-4 a large lasting change is found at its date", () => {
  const clubs = league({ gap: (i, round) => (i === 6 && round >= 9 ? 2.2 : 0) }), e = clubEvolution(clubs, "t_6");
  assert.ok(Math.abs(e.test.best - 9) <= 1, `split at ${e.test.best}`);
  assert.ok(e.test.chance(e.test.best) < 0.01);
  const { before, after } = sides(e.rows, e.test.best);
  assert.ok(after - before > 1.4, `${before} → ${after}`);
});

test("EV-5 a split keeps four matches on each side, and ten matches are needed", () => {
  const { rows, test: t } = clubEvolution(league(), "t_2");
  assert.ok(t.best >= MIN_SIDE && t.best <= rows.length - MIN_SIDE);
  assert.equal(t.clamp(0), MIN_SIDE);
  assert.equal(t.clamp(99), rows.length - MIN_SIDE);
  const short = league().map((c) => ({ ...c, rows: c.rows.slice(0, 9) }));
  assert.equal(clubEvolution(short, "t_2"), null);
});

test("EV-6 the same matches give the same figures", () => {
  const clubs = league(), a = clubEvolution(clubs, "t_1"), b = clubEvolution(clubs, "t_1");
  assert.equal(a.test.best, b.test.best);
  for (let k = MIN_SIDE; k <= a.rows.length - MIN_SIDE; k++) assert.equal(a.test.chance(k), b.test.chance(k));
  // The split on screen can only be as rare as the sharpest one, or less.
  for (let k = MIN_SIDE; k <= a.rows.length - MIN_SIDE; k++) assert.ok(a.test.chance(k) >= a.test.chance(a.test.best));
});

test("EV-7 one coach written two ways is one spell; a coach back from a ban is not new", () => {
  const spells = (...names) => coachSpells(names.map((coach) => ({ coach })));
  assert.deepEqual(spells("Niko Kovac", "Niko Kovač", "", "Niko Kovač").map((s) => [s.name, s.from, s.to]), [["Niko Kovač", 0, 3]]);
  assert.equal(newCoach(spells("A", "A", "B", "A")), null);
  assert.deepEqual(newCoach(spells("A", "A", "B", "C", "C")), { name: "C", from: 3, to: 4 });
  assert.equal(newCoach(spells("A", "A")), null);
  assert.equal(newCoach([]), null);
});

test("EV-8 the arrival of a coach is usable from four matches on", () => {
  const arrival = (round) => clubEvolution(league({ edit: (m) => { for (const s of [m.home, m.away]) if (s.id === "t_5" && m.round >= round) s.coach = "New Man"; return m; } }), "t_5");
  assert.equal(arrival(8).coach.from, 8);
  assert.equal(arrival(8).coach.usable, true);
  assert.equal(arrival(15).coach.usable, false);
});

test("EV-9 a match without xG is left out; a club read without its league is not judged", () => {
  const clubs = league({ edit: (m) => (m.round === 4 ? { ...m, xg: [null, null] } : m) }), e = clubEvolution(clubs, "t_7");
  assert.equal(e.rows.length, 17);
  assert.ok(e.rows.every((m) => m.xgf > 0 && m.xga > 0));
  assert.equal(clubEvolution([clubs[7]], "t_7"), null);
  assert.equal(clubEvolution(clubs, "t_absent"), null);
  assert.equal(clubEvolution(undefined, "t_7"), null);
});

test("EV-19 the gap needed to rule chance out is the one that reaches 5 %, and falls with more matches", () => {
  const { normal } = dice(31), series = (n) => Array.from({ length: n }, normal);
  const short = series(14), t = splitTest(short), k = 7, gap = mean(short.slice(k)) - mean(short.slice(0, k));
  near(t.needs(k) / Math.abs(gap), t.draws[Math.floor(t.draws.length * 0.95)] / t.at(k), 1e-9);
  assert.equal(Math.abs(gap) >= t.needs(k), t.chance(k) <= 0.0501);
  assert.ok(mean([1, 2, 3].map(() => splitTest(series(36), { runs: 500 }).needs(18))) < mean([1, 2, 3].map(() => splitTest(series(14), { runs: 500 }).needs(7))));
});

const metric = (value, better = 1) => ({ better, get: (rows) => { const v = rows.map(value).filter(Number.isFinite); return v.length ? mean(v) : null; } });

test("EV-10 a measure the feed gives too rarely is left out", () => {
  const { rows } = clubEvolution(league(), "t_3");
  const { list } = moved(rows, 8, { shots: metric((r) => r.own.shots), rare: metric((r) => (rows.indexOf(r) % 3 ? null : 5)), holes: metric((r) => (rows.indexOf(r) === 2 ? null : r.own.shots)) });
  assert.deepEqual(list.map((m) => m.key).sort(), ["holes", "shots"]);
  for (const m of list) assert.ok(Number.isFinite(m.before) && Number.isFinite(m.after) && Number.isFinite(m.z));
});

test("EV-11 with sixteen measures of pure noise, one season in twenty shows a clear one", () => {
  const { normal } = dice(23), rows = Array.from({ length: 16 }, (_, i) => ({ i }));
  let seasons = 0;
  for (let s = 0; s < 120; s++) {
    const noise = Array.from({ length: 16 }, () => rows.map(normal));
    const { list } = moved(rows, 8, Object.fromEntries(noise.map((v, k) => [`k${k}`, metric((r) => v[r.i])])), { runs: 300 });
    if (list.some((m) => m.clear)) seasons++;
  }
  assert.ok(seasons / 120 < 0.12, `${seasons} of 120`);
  const step = moved(rows, 8, { a: metric((r) => (r.i < 8 ? 1 : 5) + 0.1 * (r.i % 3)), b: metric((r) => r.i % 2) });
  assert.deepEqual(step.list.map((m) => [m.key, m.clear]), [["a", true], ["b", false]]);
});

test("EV-12 a player's share of the minutes, over the league matches shown", () => {
  const rows = ["m1", "m2", "m3", "m4"].map((id) => ({ id }));
  const at = (playerId, matchId, minutes) => ({ playerId, matchId, minutes, name: playerId, teamId: "t" });
  const list = presence(rows, 2, [at("p1", "m1", 90), at("p1", "m2", 90), at("p1", "cup", 90), at("p2", "m3", 45), at("p2", "m4", 97), at("p3", "m1", null)], "t");
  assert.deepEqual(list.map((p) => [p.id, +p.before.toFixed(3), +p.after.toFixed(3)]), [["p2", 0, 0.75], ["p1", 1, 0]]);
  assert.deepEqual(presence(rows, 2, undefined, "t"), []);
});

function season(n = 8, playedRounds = 5) {
  const out = [];
  let id = 0;
  for (let round = 0; round < 2 * (n - 1); round++)
    for (let k = 0; k < n / 2; k++) {
      const r = round % (n - 1), a = k === 0 ? n - 1 : (r + k) % (n - 1), b = (r + n - 1 - k) % (n - 1), [h, w] = round < n - 1 ? [a, b] : [b, a], done = round < playedRounds;
      out.push({ id: `m${id++}`, date: "2026-09-01", status: done ? "finished" : "not_started", home: { id: `t${h}`, score: done ? 1 : null }, away: { id: `t${w}`, score: done ? (w < h ? 1 : 0) : null }, rates: { home: 1.5, away: 1.2 } });
    }
  return out;
}

test("EV-13 nothing kept: the published places, exactly; a scenario is still a set of chances", () => {
  const base = outlook(season(), { club: "t2" }), shifted = outlook(season(), { club: "t2", shift: 1 });
  near(base.places.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.equal(base.places.length, 8);
  const published = [0.4, 0.3, 0.1, 0.1, 0.05, 0.05, 0, 0];
  onPublished(base.places, base.places, published).forEach((p, i) => near(p, published[i], 1e-9));
  const moved = onPublished(shifted.places, base.places, published);
  near(moved.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.ok(moved.every((p) => p >= 0));
  assert.ok(moved[0] > published[0]);
});

test("EV-14 more level never means fewer points", () => {
  let last = -Infinity;
  for (const shift of [-2, -1, -0.5, 0, 0.5, 1, 2]) {
    const { points } = outlook(season(), { club: "t4", shift, runs: 1500 });
    assert.ok(points > last, `${shift}: ${points} after ${last}`);
    last = points;
  }
});

test("EV-15 a finished season, or one without forecasts, has no outlook", () => {
  assert.equal(outlook(season(8, 14), { club: "t1" }), null);
  assert.equal(outlook(season().map(({ rates, ...m }) => m), { club: "t1" }), null);
  assert.equal(outlook(season(), { club: "absent" }), null);
  assert.equal(outlook(null, { club: "t1" }), null);
});
