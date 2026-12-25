// The squad tab's « Absents » card when no read date is known (asOf null: no player's suspensions read yet).
// Written before the fix: in production, absenceScale(rows, null) threw RangeError and the tab fell to its error
// boundary. The reference day is today (UTC): the answer's own is its oldest read, up to weeks back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolveI18nStub } from "./support/render-component.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireLocal = createRequire(path.join(root, "dashboard/package.json"));
const React = requireLocal("react"),
  { renderToStaticMarkup } = requireLocal("react-dom/server");
const babel = requireLocal("next/dist/compiled/babel/core"),
  preset = requireLocal("next/dist/compiled/babel/preset-react"),
  commonjs = requireLocal("next/dist/compiled/babel/plugin-transform-modules-commonjs");
const e = React.createElement;
// A CSS module: every class name is its key (Babel's interop reads `default`, not `__esModule`).
const css = new Proxy({}, { get: (_, key) => (key === "__esModule" ? false : key === "default" ? css : String(key)) });

async function load(file, stubs) {
  const filename = path.join(root, "dashboard/frontend/src/components", file);
  const code = babel.transformSync(await fs.readFile(filename, "utf8"), {
    presets: [[preset, { runtime: "classic" }]],
    plugins: [commonjs],
    babelrc: false,
    configFile: false,
    filename,
  }).code;
  const mod = { exports: {} };
  vm.runInThisContext("(function(require,module,exports){" + code + "\n})", { filename })(
    (name) => {
      if (name.endsWith(".css")) return css;
      if (name in stubs) return stubs[name];
      const i18n = resolveI18nStub(name);
      if (i18n) return i18n;
      throw Error(`unexpected import ${name} in ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const html = (element) => renderToStaticMarkup(element);

const absences = await import("../dashboard/frontend/src/services/team-absences.js");
const reasons = await import("../dashboard/frontend/src/services/absence-reasons.js");
const board = await load("Absences.jsx", {
  react: React,
  "next/link": { __esModule: true, default: ({ href, children, prefetch, ...props }) => e("a", { href, ...props }, children) },
  "../hooks/FootballContext.jsx": {
    useFootballData: () => ({ href: (url, params) => `${url}?${new URLSearchParams(params)}` }),
  },
  "./UI.jsx": { Card: ({ children }) => children, ClubCrest: () => null, PlayerAvatar: () => null, Skeleton: () => null },
  "./PlayerScoutCharts.jsx": { chartTokens: "" },
  "../services/team-absences.js": absences,
  "../services/absence-reasons.js": reasons,
});
const player = (id, name) => ({ id, name, imageUrl: null, role: "winger" });
const injury = (id, name, start, expectedReturn, extra = {}) => ({
  player: player(id, name), kind: "injury", label: "Cruciate ligament tear", start, expectedReturn,
  matchesMissed: 0, matchesRemaining: null, competition: null, readAt: "2026-11-23", ...extra,
});
// PSG's answer in production (2026-11-23).
const psg = {
  id: "t_41iFW3", asOf: null, squad: { players: 25, read: 0 },
  absences: [
    injury("p_4bGFWS", "Désiré Doué", "2026-11-22", null),
    injury("p_2ZwqC5", "Khvicha Kvaratskhelia", "2026-10-21", "2027-05-31", { matchesMissed: 5 }),
  ],
};
const finite = (scale) => scale.ticks.length > 0 && scale.ticks.every((t) => Number.isFinite(t.at) && t.at > 0 && t.at < 1 && t.label);

test("absents: no read date, the card holds (PSG in production)", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-23T10:00:00Z") });
  const view = absences.absenceView(psg);
  assert.equal(view.asOf, "2026-11-23");
  const scale = absences.absenceScale(view.rows, view.asOf);
  assert.ok(finite(scale));
  const markup = html(e(board.AbsenceBoard, { view }));
  assert.match(markup, /Désiré Doué[\s\S]*Khvicha Kvaratskhelia|Khvicha Kvaratskhelia[\s\S]*Désiré Doué/);
  assert.match(markup, /dans 27 sem\./);
  assert.doesNotMatch(markup, /NaN|Invalid/);
});

test("absents: no read date and no dated return, the card holds", () => {
  const view = absences.absenceView({ ...psg, absences: [psg.absences[0]] });
  assert.ok(finite(absences.absenceScale(view.rows, view.asOf)));
  const markup = html(e(board.AbsenceBoard, { view }));
  assert.match(markup, /Désiré Doué[\s\S]*Inconnu/);
  assert.doesNotMatch(markup, /NaN|Invalid/);
});

test("absents: no read date and no absence, no card", () => {
  const view = absences.absenceView({ ...psg, absences: [] });
  assert.equal(html(e(board.AbsenceBoard, { view })), "");
});

test("absents: no read date nor read day, the reference is today (UTC)", () => {
  const view = absences.absenceView({ ...psg, absences: psg.absences.map((a) => ({ ...a, readAt: null })) });
  assert.equal(view.asOf, new Date().toISOString().slice(0, 10));
});

test("absents: the returns are counted from today, not from the oldest read of the squad", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T10:00:00Z") });
  const view = absences.absenceView({ ...psg, asOf: "2026-12-03" });
  assert.equal(view.asOf, "2026-12-25");
  assert.match(html(e(board.AbsenceBoard, { view })), /31 mai 2027[\s\S]*dans 22 sem\./);
  // The absences of a match already played keep its day.
  assert.equal(absences.absenceView({ ...psg, asOf: "2026-12-03" }, { past: true }).asOf, "2026-12-03");
});

test("absents: the scale runs from the day of the view", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-23T10:00:00Z") });
  const view = absences.absenceView({ ...psg, asOf: "2026-11-23" });
  assert.equal(view.asOf, "2026-11-23");
  const scale = absences.absenceScale(view.rows, view.asOf);
  assert.deepEqual(scale.ticks.map((t) => t.label), ["déc.", "janv.", "févr.", "mars", "avr.", "mai"]);
  const span = Date.UTC(2027, 5, 1) - Date.UTC(2026, 10, 23);
  assert.equal(scale.ticks[0].at, (Date.UTC(2026, 11, 1) - Date.UTC(2026, 10, 23)) / span);
  assert.equal(scale.at("2027-05-31"), (Date.UTC(2027, 4, 31) - Date.UTC(2026, 10, 23)) / span);
});

test("absents: an empty or invalid day never throws nor reads NaN", () => {
  for (const asOf of [null, undefined, "", "n/a"]) {
    const scale = absences.absenceScale(psg.absences, asOf);
    assert.ok(finite(scale), String(asOf));
    assert.ok(Number.isFinite(scale.at("2027-05-31")));
    assert.equal(absences.returnDistance("2027-05-31", asOf), null, String(asOf));
    assert.doesNotMatch(reasons.absenceTitle(psg.absences[1], asOf), /NaN|Invalid/);
    assert.doesNotMatch(absences.absenceDate("2026-10-21", asOf), /NaN|Invalid/);
    assert.doesNotMatch(html(e(board.AbsenceMark, { absence: psg.absences[1], asOf })), /NaN|Invalid/);
  }
  // An invalid read date in the answer of a match played: today, as without one.
  assert.equal(absences.absenceView({ ...psg, asOf: "n/a" }, { past: true }).asOf, new Date().toISOString().slice(0, 10));
});
