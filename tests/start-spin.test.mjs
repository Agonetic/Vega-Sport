// A page whose files are late (docs/audits/2026-12-26/FAILURE_MODES_START_SPIN.md, SP-1 to SP-5): the layout under every
// page, with React's real server and React's real hydration on a page of a few tags.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { compile, React, root } from "./support/render-component.mjs";

const local = createRequire(path.join(root, "dashboard/package.json"));
const { renderToReadableStream } = local("react-dom/server.edge");
const site = (file) => import(path.join(root, "dashboard/frontend/src", file));
const h = React.createElement;
const LANGUAGES = ["fr", "en", "ru"];
const never = () => null;
globalThis.React = React; // Next's own compiler needs no import of it to draw

/** The whole page, its head left out. `parts` stands for the layout's client components, `plans` for the plans' setting. */
async function page(lang, children, { parts = {}, plans = "" } = {}) {
  const from = "../../../../src/";
  const real = ["i18n/config.js", "i18n/engine.js", "brand-config.js", "services/code-retry.js", "services/route-skeleton.js"];
  const component = (name) => ({ __esModule: true, default: parts[name] || never });
  const { default: Layout } = await compile("../app/(locale)/loc/[lang]/layout.jsx", {
    ...Object.fromEntries(await Promise.all(real.map(async (file) => [from + file, await site(file)]))),
    [`${from}data-url.js`]: { apiUrl: () => "" },
    [`${from}i18n/server-messages.js`]: { loadServerCoreMessages: async () => ({}) },
    [`${from}i18n/I18nProvider.jsx`]: { I18nProvider: parts.I18nProvider || (({ children }) => children) },
    [`${from}services/plan-access.js`]: { paywallMode: () => plans },
    [`${from}components/Consent.jsx`]: component("Consent"),
    [`${from}components/ThemeRecovery.jsx`]: component("ThemeRecovery"),
    [`${from}components/PlanPreview.jsx`]: component("PlanPreview"),
    "../../../providers.jsx": { __esModule: true, default: parts.Providers || (({ children }) => children) },
    "../../../shell-fallback.jsx": component("ShellFallback"),
  });
  const { props } = await Layout({ params: Promise.resolve({ lang }), children });
  return h("html", null, ...React.Children.toArray(props.children).filter((part) => part.type !== "head"));
}
async function html(element) {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return new Response(stream).text();
}

test("SP-1: no component of the layout stands outside its boundary", async () => {
  const outside = [];
  const walk = (node) => {
    for (const part of React.Children.toArray(node)) {
      if (!React.isValidElement(part) || part.type === React.Suspense) continue;
      if (typeof part.type !== "string" && part.type !== React.Fragment) outside.push(part.type.name);
      walk(part.props.children);
    }
  };
  for (const plans of ["", "on", "preview"]) for (const lang of LANGUAGES) walk(await page(lang, h("main"), { plans }));
  assert.deepEqual([...new Set(outside)], []);
});

const large = (word) => Array.from({ length: 400 }, (_, i) => h("p", { key: i }, `${word} ${i}, a line long enough to weigh what a real one does`));
const heavy = { ShellFallback: () => h("aside", null, large("skeleton")), Consent: () => h("i") };

test("SP-2: a large page comes with its skeleton once, in sight, and without waiting for a script", async () => {
  for (const lang of LANGUAGES) {
    const sent = await html(await page(lang, h("main", null, large("content")), { parts: heavy }));
    const [seen, ...held] = sent.split('<div hidden id="S:');
    assert.match(seen, /skeleton 0,/, `${lang}: the first screen has nothing on it`);
    assert.equal(sent.split("skeleton 0,").length - 1, 1, `${lang}: the skeleton is sent more than once`);
    assert.match(held.join(""), /content 399,/);
  }
});

test("SP-3: a server whose own code is not there yet sends nothing before the skeleton", async () => {
  const later = (part) => React.lazy(() => new Promise((done) => setTimeout(done, 5, { default: part })));
  const stream = await renderToReadableStream(await page("fr", h("main", null, "content"), { parts: { ...heavy, Consent: later(heavy.Consent) } }));
  const sent = await new Response(stream).text(); // as it comes: not all of it is ready
  assert.match(sent.split('<div hidden id="S:')[0], /<body>.*<i><\/i>.*(skeleton 0,|content)/);
});

/** The tags of a page of ours, as React walks them. */
function dom(source) {
  const deaf = { addEventListener() {}, removeEventListener() {} };
  const document = { ...deaf, nodeType: 9, activeElement: null, childNodes: [] };
  const node = (nodeType, more) => ({
    ...deaf, nodeType, ownerDocument: document, parentNode: null, childNodes: [], attributes: [], style: {}, namespaceURI: "http://www.w3.org/1999/xhtml",
    get firstChild() { return this.childNodes[0] || null; },
    get nextSibling() { const all = this.parentNode?.childNodes || []; return all[all.indexOf(this) + 1] || null; },
    get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
    set textContent(_) { this.childNodes.length = 0; },
    getAttribute: () => null, hasAttribute: () => false, setAttribute() {}, removeAttribute() {}, getRootNode: () => document,
    removeChild(child) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; },
    ...more,
  });
  let at = document;
  const add = (child) => { child.parentNode = at; at.childNodes.push(child); return child; };
  for (const [part, comment, close, open, text] of source.replace("<!DOCTYPE html>", "").matchAll(/<!--(.*?)-->|<\/(\w+)>|<(\w+)[^>]*>|([^<]+)/g)) {
    if (part.startsWith("<!--")) add(node(8, { nodeName: "#comment", data: comment, textContent: comment }));
    else if (close) at = at.parentNode;
    else if (open) at = add(node(1, { nodeName: open.toUpperCase(), tagName: open.toUpperCase() }));
    else add(node(3, { nodeName: "#text", nodeValue: text, data: text, textContent: text }));
  }
  const [root] = document.childNodes, body = root.childNodes.find((child) => child.tagName === "BODY");
  Object.assign(document, { documentElement: root, body, nodeName: "#document", get firstChild() { return root; } });
  const window = { ...deaf, document, event: undefined, HTMLIFrameElement: class {}, location: new URL("https://site.example/") };
  document.defaultView = window;
  return { document, window };
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

for (const late of ["Consent", "ThemeRecovery", "Providers", "PlanPreview", "I18nProvider"])
  test(`SP-4: ${late}'s file is late: the page waits for it, and does not start again and again`, async () => {
    // As Next hands a component of ours to the browser: a promise of its file, that the page's server has kept.
    let starts = 0, live = 0, asked = 0;
    const drawn = { Consent: () => { React.useEffect(() => { asked++; }, []); return h("i"); }, ThemeRecovery: never, PlanPreview: never, Providers: ({ children }) => h("section", null, children), I18nProvider: ({ children }) => children };
    const files = Object.fromEntries(Object.keys(drawn).map((name) => { let come; const file = new Promise((done) => (come = done)); return [name, { file, come: () => come({ default: drawn[name] }) }]; }));
    const parts = Object.fromEntries(Object.keys(drawn).map((name) => [name, React.lazy(() => files[name].file)]));
    const Page = () => { React.useEffect(() => { live++; }, []); return h("main", null, "page"); };
    const Counted = ({ children }) => { starts++; return children; };
    // Next's router above every layout: it gives React a deferred value while it hydrates.
    const Router = ({ children }) => h(Counted, null, React.useDeferredValue(children, children));
    const tree = async (own) => h(Router, null, await page("en", h(Page), { parts: own, plans: "preview" }));
    const { document, window } = dom(await html(await tree(drawn)));
    const before = { window: globalThis.window, document: globalThis.document };
    Object.assign(globalThis, { window, document });
    let drawing;
    try {
      const { hydrateRoot } = local("react-dom/client");
      for (const name of Object.keys(files)) if (name !== late) files[name].come();
      const errors = [];
      starts = 0;
      drawing = hydrateRoot(document, await tree(parts), { onRecoverableError: (error) => errors.push(error.message) });
      await pause(150);
      assert.ok(starts < 12, `the page started ${starts} times in 150 ms`);
      assert.equal(live, 0);
      // SP-5: the banner, and the measurement it lets start, do not wait for the page.
      if (late === "Providers") assert.equal(asked, 1, "the consent bar waits for the page");
      files[late].come();
      for (let i = 0; i < 100 && !live; i++) await pause(10);
      assert.equal(live, 1, "the page is there once its last file has come");
      assert.deepEqual(errors, []);
    } finally {
      files[late].come();
      drawing?.unmount();
      await pause(20);
      Object.assign(globalThis, { window: before.window, document: before.document });
      if (before.window === undefined) delete globalThis.window;
      if (before.document === undefined) delete globalThis.document;
    }
  });
