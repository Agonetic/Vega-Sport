// Agon where its model is not served. hugo, 31 December 2026: Agon is never open in Russia, also once it is live
// elsewhere. Anthropic lists the countries it serves, by where the person is, and Russia is not one of them.
//
// Failure modes and expected outcomes:
//  AC-1 The page is the same file for every country. Expected: from Russia, /agon and a past conversation give a page that
//       says so, on a soft navigation too; its internal address is never public; elsewhere nothing moves.
//  AC-2 The page is closed and the server still answers. Expected: refused there before the session is read or anything is
//       asked of the assistant, whatever the case of the header; no country, or another one, goes on.
//  AC-3 A button that leads to a closed page. Expected: hidden before the first drawing, from the cookie the proxy sets.
//       So a closed country must be one that the proxy tells: it needs its own line in OFFERS too.
//  AC-4 The offers still sell it. Expected: no line of Agon nor of the plugins on /offres seen from Russia, whose
//       applications are closed there too; both lines elsewhere.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { compile, React, renderToStaticMarkup } from "./support/render-component.mjs";
import * as i18nConfig from "../dashboard/frontend/src/i18n/config.js";
import * as accountSwitch from "../dashboard/frontend/src/services/account-switch.js";
import * as assistantCountry from "../dashboard/frontend/src/services/assistant-country.js";
import * as assistantPath from "../dashboard/frontend/src/services/assistant-path.js";
import * as homePrefs from "../dashboard/frontend/src/services/home-bootstrap-preferences.js";
import * as playerMatchesPage from "../dashboard/frontend/src/services/player-matches-page.js";
import { publicPathname } from "../dashboard/frontend/src/services/route-data.js";
import * as viewPages from "../dashboard/frontend/src/services/view-pages.js";
import * as visitorOffer from "../dashboard/frontend/src/services/visitor-offer.js";
import * as assistantServer from "../dashboard/frontend/src/i18n/assistant-server.js";
import * as plansServer from "../dashboard/frontend/src/i18n/plans-server.js";
import * as engine from "../dashboard/frontend/src/i18n/engine.js";
import * as assistantPlans from "../dashboard/shared/assistant-plans.js";
import * as grid from "../dashboard/shared/plan-access.js";
import { handleAssistantRequest } from "../dashboard/frontend/src/server/assistant-proxy.js";

globalThis.React = React; // Some components leave it to the build.
const { ASSISTANT_CLOSED } = assistantPlans;
const CONVERSATION = "0b9f3c1e-5a77-4d1c-9f39-2a1f0c6f1e55";

test("AC-1 the page says that Agon is closed, there alone", async () => {
  const { proxy } = await compile("../proxy.js", {
    "next/server": {
      NextResponse: {
        rewrite: (url) => ({ to: new URL(url).pathname, cookies: { set() {} } }),
        redirect: (url) => ({ redirect: new URL(url).pathname }),
      },
    },
    "./src/i18n/config.js": i18nConfig,
    "./src/services/home-bootstrap-preferences.js": homePrefs,
    "./src/services/account-switch.js": accountSwitch,
    "./src/services/relay.js": await import("../dashboard/frontend/src/services/relay.js"),
    "./src/services/assistant-country.js": assistantCountry,
    "./src/services/assistant-path.js": assistantPath,
    "./src/services/player-matches-page.js": playerMatchesPage,
    "./src/services/relay.js": await import("../dashboard/frontend/src/services/relay.js"),
    "./src/services/view-pages.js": viewPages,
    "./src/services/visitor-offer.js": visitorOffer,
  });
  const visit = (path, country, rsc) => {
    const url = new URL(path, "https://app.agonetic.com");
    const headers = new Headers({ "accept-language": "fr", ...(country && { "x-vercel-ip-country": country }), ...(rsc && { rsc: "1" }) });
    return proxy({ url: url.href, nextUrl: url, headers, cookies: { get: () => undefined } });
  };
  for (const rsc of [false, true]) {
    for (const path of ["/agon", "/agon/", "/agon?player=X", `/agon/${CONVERSATION}`]) assert.equal(visit(path, "RU", rsc).to, "/loc/fr/agon/closed", path);
    for (const country of ["FR", "US", undefined]) {
      assert.equal(visit("/agon", country, rsc).to, "/loc/fr/agon");
      assert.equal(visit(`/agon/${CONVERSATION}`, country, rsc).to, "/loc/fr/agon/e");
    }
  }
  assert.equal(visit("/connexion", "RU").to, "/loc/fr/connexion");
  assert.equal(visit("/agon/closed", "RU").to, "/loc/fr/not-found-page");
  assert.equal(visit("/loc/ru/agon/closed", "FR").redirect, "/agon");
  assert.equal(publicPathname("/loc/ru/agon/closed"), "/agon", "the site's own reading of it, on the server");
});

test("AC-2 the server refuses the question before the session and the assistant", async () => {
  const ask = async (country) => {
    const seen = { tokens: 0, asked: 0 };
    const response = await handleAssistantRequest(
      new Request("https://app.agonetic.com/api/assistant", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", origin: "https://app.agonetic.com", "content-type": "application/json", ...(country && { "x-vercel-ip-country": country }) },
        body: "{}",
      }),
      {
        features: { assistant: true },
        upstream: "https://abc.lambda-url.us-east-2.on.aws",
        getToken: async () => (seen.tokens++, { token: "a.b.c" }),
        fetch: async () => (seen.asked++, new Response("event: done\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } })),
      },
    );
    return { response, seen };
  };
  for (const country of ["RU", "ru"]) {
    const { response, seen } = await ask(country);
    assert.equal(response.status, 451);
    const { error } = await response.json();
    assert.deepEqual([error.code, error.retry], ["COUNTRY_CLOSED", false]);
    assert.deepEqual(seen, { tokens: 0, asked: 0 });
  }
  for (const country of ["FR", undefined]) {
    const { response, seen } = await ask(country);
    assert.equal(response.status, 200);
    assert.deepEqual(seen, { tokens: 1, asked: 1 });
  }
});

test("AC-3 the buttons go before the page is drawn", () => {
  const marked = (cookie) => {
    const document = { cookie, documentElement: { dataset: {} } };
    vm.runInNewContext(assistantCountry.assistantClosedScript, { document });
    return document.documentElement.dataset.agon;
  };
  for (const cookie of ["vega.country=RU", "vega.lang=fr; vega.country=RU", "vega.country=RU; vega.lang=fr"]) assert.equal(marked(cookie), "closed", cookie);
  for (const cookie of ["", "vega.country=FR", "vega.country=RUX", "xvega.country=RU", "vegaXcountry=RU"]) assert.equal(marked(cookie), undefined, cookie);
  for (const country of ASSISTANT_CLOSED) assert.ok(visitorOffer.hasOwnOffer(country), `${country}: the proxy sets no cookie for it`);
  const css = fs.readFileSync(new URL("../dashboard/frontend/src/navigation.css", import.meta.url), "utf8");
  assert.match(css, /\[data-agon="closed"\] a\[href\^="\/agon"\]\s*\{\s*display: none !important;/);
});

test("AC-4 the offers of a closed country sell no AI", async (t) => {
  const { default: PlansPage } = await compile("views/PlansPage.jsx", {
    "../components/LegalShell.jsx": { __esModule: true, default: ({ children }) => children },
    "../components/PlanChoice.jsx": { __esModule: true, default: () => null },
    "../components/PlanDrawing.jsx": { __esModule: true, default: () => null },
    "../../../shared/assistant-plans.js": assistantPlans,
    "../../../shared/plan-access.js": grid,
    "../brand-config.js": {},
    "../i18n/config.js": i18nConfig,
    "../i18n/assistant-server.js": assistantServer,
    "../i18n/engine.js": engine,
    "../i18n/details-server.js": { loadServerDetails: async () => ({}), readTextsJson: async () => null },
    "../i18n/plans-server.js": plansServer,
    "../i18n/subscription-server.js": { orderCopy: () => ({}) },
    "../i18n/server-messages.js": { loadServerCoreMessages: async () => new Proxy({}, { get: (_, key) => String(key) }) },
    "../services/account-switch.js": { assistantOn: () => true, mcpOn: () => true },
    "../services/assistant-country.js": assistantCountry,
    "../services/plan-access.js": { PLANS_PATH: "/offres" },
    "../services/transfer.js": { lastDay: () => "" },
    "../legal.css": {},
    "./PlansPage.module.css": { __esModule: true, default: {} },
  });
  const drawn = async (country) => renderToStaticMarkup(await PlansPage({ lang: "fr", country }));
  const rows = /data-feature="(?:assistant|mcp)"/g;
  assert.equal((await drawn("RU")).match(rows), null);
  assert.doesNotMatch(await drawn("RU"), /Agon\b/);
  assert.equal((await drawn()).match(rows).length, 2);
});
