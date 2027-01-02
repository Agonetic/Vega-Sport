// The line that says how many blocks of a page are free and how many each plan opens (docs/COMPTES_SITE.md section 16, P19).
import assert from "node:assert/strict";
import test from "node:test";
import * as plans from "../dashboard/frontend/src/services/plan-access.js";
import { compile, React, renderToStaticMarkup } from "./support/render-component.mjs";

globalThis.React = React;
const text = (key, vars) => (vars?.count === undefined ? key : `${vars.count} ${key}`);

async function draw(name, props, { level, match = null, weekly = null, tl = text, markup = false }) {
  const link = { __esModule: true, default: ({ prefetch, ...props }) => React.createElement("a", props) };
  const parts = await compile("components/PlanGate.jsx", {
    "./PlansLink.jsx": await compile("components/PlansLink.jsx", { "next/link": link, "../services/plan-access.js": plans }),
    "../../../shared/plan-access.js": await import("../dashboard/shared/plan-access.js"),
    "../hooks/useAccess.js": {
      MatchOfPage: React.createContext(match),
      useAccess: (feature) => plans.accessTo(feature, level, { match, weekly }),
      useLevel: () => level,
      useWeekly: () => (weekly ? { match: weekly } : null),
    },
    "../i18n/tools.js": { useTools: () => ({ tl }) },
    "../services/account-links.js": { signInHref: () => "/connexion" },
    "../services/account-state.js": { openWeeklyMatch: () => {}, refreshLevel: () => {} },
    "../services/plan-access.js": plans,
    "../services/reserved-analysis.js": { askAnalysis: () => {} },
    "../services/resources.js": { download: () => {} },
    "../services/visitor-offer.js": await import("../dashboard/frontend/src/services/visitor-offer.js"),
    "./UI.jsx": { Missing: () => null, Skeleton: () => null },
  });
  const html = renderToStaticMarkup(React.createElement(parts[name], props));
  return markup ? html : html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}
const count = (features, state) => draw("PlanCount", { features }, state);

test("the plans link offers a locked feature, keeping the full breakdown", async () => {
  const page = [null, "playerStats", "playerDepth", "simulator"];
  const plus = await count(page, { level: 2, markup: true });
  assert.match(plus, /2 [^·]*[Pp]lus · 1 [^<]*[Pp]ro/);
  assert.match(plus, /offre=pro/);
  assert.match(await count(page, { level: 1, markup: true }), /offre=plus/);
});

test("P19 a page says what it gives free and what each plan adds, and stops once all is open", async () => {
  const page = [null, undefined, "playerStats", "playerDepth", "simulator"];
  assert.match(await count(page, { level: 0 }), /^\|2 lock\.free · 2 [^·]*[Pp]lus · 1 [^·]*[Pp]ro\|/);
  // A subscriber of Plus still has Pro to open; Pro has nothing left to be told.
  assert.notEqual(await count(page, { level: 2 }), "");
  assert.equal(await count(page, { level: 3 }), "");
  assert.equal(await count(page, { level: null }), "");
  // The page of the match a free account opened this week has nothing locked.
  assert.equal(await count([null, "matchAnalysis"], { level: 1, match: "m_a", weekly: "m_a" }), "");
  assert.notEqual(await count([null, "matchAnalysis"], { level: 1, match: "m_a", weekly: "m_b" }), "");
});

test("P20 while the locks' sentences are on their way, a page repeats no link and writes no lone separator", async () => {
  const late = { level: 0, match: "m_a", tl: () => "" };
  const lock = await draw("PlanLock", { feature: "matchAnalysis", title: "T", says: "turns" }, late);
  assert.equal(lock.split("Se connecter").length, 2, lock);
  assert.match(await draw("PlanLock", { feature: "matchAnalysis", title: "T", says: "turns" }, { level: 0, match: "m_a" }), /lock\.weeklyJoin/);
  assert.match(await count([null, "matchAnalysis"], late), /^\|1 /);
});

test("the spoken lock gives the minimum tier and only offers a free match for eligible features", async () => {
  const mark = (feature, level = 1, weekly) =>
    draw("LockMark", { feature }, { level, match: "m_a", weekly });
  for (const feature of ["matchAnalysis", "matchStyle"]) {
    assert.match(await mark(feature), /Dès Plus.*un match gratuit par semaine/);
    assert.equal(await mark(feature, 1, "m_a"), "");
    assert.equal(await mark(feature, 3), "");
  }
  assert.equal(await mark("playerStats"), "|Dès Plus|");
  assert.equal(await mark("passMaps", 2), "|Dès Pro|");
});
