// S090-21: a language whose texts do not come (server fault, connection cut). The menu said « English » over French texts,
// and choosing English again asked for nothing. The page keeps its language, and the next choice asks again.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { compile, React, root, src } from "./support/render-component.mjs";

const { createRoot } = createRequire(path.join(root, "dashboard/package.json"))("react-dom/client");
const fr = { __esModule: true, default: { "test.word": "mot" } };

/** The language engine and its provider as a browser has them, on a real React root that draws nothing. */
async function site(t, answers) {
  const quiet = { addEventListener() {}, removeEventListener() {} };
  const document = { ...quiet, nodeType: 9, activeElement: null, cookie: "", readyState: "complete" };
  const element = (name) => ({ ...quiet, nodeType: 1, nodeName: name, tagName: name, ownerDocument: document, namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, textContent: "", setAttribute() {}, removeAttribute() {}, getRootNode: () => document });
  document.createElement = element;
  document.documentElement = Object.assign(element("HTML"), { lang: "fr" });
  document.body = element("BODY");
  const asked = [], stored = [];
  const own = {
    window: { ...quiet, document, HTMLIFrameElement: class {}, HTMLElement: class {} },
    document,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url) => (asked.push(url), answers.shift()()),
  };
  document.defaultView = own.window;
  const before = Object.fromEntries(Object.keys(own).map((name) => [name, globalThis[name]]));
  Object.assign(globalThis, own);

  const config = await src("i18n/config.js");
  const extra = { getCachedExtra: () => null, hasExtraConsumer: () => false, loadExtraMessages: async () => ({}), subscribeExtra: () => () => {} };
  const engine = await compile("i18n/engine.js", {
    "./config.js": config,
    "./messages-core/fr.js": fr,
    "./messages-loader.js": await src("i18n/messages-loader.browser.js"),
    "./extra-registry.js": extra,
    "./region-names.js": {},
  });
  const { I18nProvider, useI18n } = await compile("i18n/I18nProvider.jsx", {
    "./config.js": config,
    "./engine.js": engine,
    "./messages-core/fr.js": fr,
    "./extra-registry.js": extra,
    "./details-registry.js": await src("i18n/details-registry.js?switch"), // its own: no page here reads the details
    "../services/local-preferences.js": { applyLanguage: (lang) => stored.push(lang), readStoredLanguage: () => null },
    "../services/user-preferences.js": { preferencesChanged() {} },
  });
  let i18n;
  const Page = () => ((i18n = useI18n()), null);
  const renderer = createRoot(element("DIV"));
  await React.act(() => renderer.render(React.createElement(I18nProvider, { initialMessages: fr.default }, React.createElement(Page))));
  t.after(async () => {
    await React.act(() => renderer.unmount());
    Object.assign(globalThis, before);
  });
  return {
    asked,
    choose: (lang) => React.act(() => i18n.setLanguage(lang)),
    page: () => ({ menu: i18n.lang, html: document.documentElement.lang, word: i18n.t("test.word"), stored: stored.at(-1), loading: i18n.loading }),
  };
}

for (const [fault, answer] of [
  ["a server fault", () => ({ ok: false, status: 503 })],
  ["a connection cut", () => { throw new TypeError("Failed to fetch"); }],
])
  test(`${fault}: the page keeps its language, and the same choice made again works`, async (t) => {
    const { asked, choose, page } = await site(t, [answer, () => ({ ok: true, json: async () => ({ "test.word": "word" }) })]);
    await choose("en");
    assert.deepEqual(page(), { menu: "fr", html: "fr", word: "mot", stored: undefined, loading: false });
    await choose("en");
    assert.deepEqual(page(), { menu: "en", html: "en", word: "word", stored: "en", loading: false });
    assert.deepEqual(asked, ["/i18n/core/en.json", "/i18n/core/en.json"]);
  });
