// A tool opened by a link of the site (docs/FAILURE_MODES_TOOLS.md, LK-1 and LK-2), on a real React root. Next draws
// the new page first and writes its address in an insertion effect of the same commit: the tool's first render still
// reads the address of the page just left. Found on 24 December 2026: a second club's style map showed the default
// club, then took the club's name out of the address.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import path from "node:path";
import { compile, React, root } from "./support/render-component.mjs";
import * as toolState from "../dashboard/frontend/src/services/tool-state.js";

const local = createRequire(path.join(root, "dashboard/package.json"));
const h = React.createElement;
const SHAPE = { equipe: "", minute: [60, 0, 90] };

/** A page that renders nothing, on a real root: only the document APIs React asks for an empty output. */
function open(t, address) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const quiet = { addEventListener() {}, removeEventListener() {} };
  const document = { ...quiet, nodeType: 9, activeElement: null };
  const element = (name) => ({ ...quiet, nodeType: 1, nodeName: name, tagName: name, ownerDocument: document, namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, textContent: "", setAttribute() {}, removeAttribute() {}, getRootNode: () => document });
  document.createElement = element;
  document.documentElement = element("HTML");
  document.body = element("BODY");
  const go = (to) => {
    const { pathname, search, hash } = new URL(to, "https://site.example");
    window.location = { pathname, search, hash };
  };
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  globalThis.window = { ...quiet, document, HTMLIFrameElement: class {}, HTMLElement: class {}, history: { replaceState: (_state, _title, to) => go(to) } };
  document.defaultView = globalThis.window;
  globalThis.document = document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  go(address);
  const close = () => Object.assign(globalThis, { window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act });
  return { go, close, here: () => window.location.pathname + window.location.search, container: element("DIV") };
}

async function site(t, address) {
  const page = open(t, address);
  const { default: useToolState } = await compile("hooks/useToolState.js", { "../services/tool-state.js": toolState });
  const { createRoot } = local("react-dom/client");
  const renderer = createRoot(page.container);
  let tool;
  const Tool = () => ((tool = useToolState(SHAPE)), null);
  // As next/dist/client/components/app-router.js, HistoryUpdater.
  const Router = ({ to, children }) => {
    React.useInsertionEffect(() => page.go(to), [to]);
    return children;
  };
  const visit = (to) => React.act(() => renderer.render(h(Router, { to }, to.startsWith("/analyses") ? h(Tool) : null)));
  t.after(async () => {
    await React.act(() => renderer.unmount());
    page.close();
  });
  return { ...page, visit, state: () => tool[0], patch: (change) => React.act(() => tool[1](change)), wait: () => React.act(() => t.mock.timers.tick(400)) };
}

test("LK-1 LK-2 opened from a second club, the map is that club's and its address keeps it", async (t) => {
  const { visit, state, here, wait } = await site(t, "/clubs/fiorentina");
  await visit("/clubs/fiorentina");
  await visit("/analyses?outil=carte&equipe=t_fiorentina");
  assert.equal(state().equipe, "t_fiorentina");
  await visit("/clubs/milan");
  await visit("/analyses?outil=carte&equipe=t_milan");
  assert.equal(state().equipe, "t_milan");
  await wait();
  assert.equal(here(), "/analyses?outil=carte&equipe=t_milan");
});

test("LK-1 the settings of the page just left are not taken for the tool's", async (t) => {
  const { visit, state, here, wait } = await site(t, "/clubs/milan?minute=75");
  await visit("/clubs/milan?minute=75");
  await visit("/analyses?outil=banc");
  assert.deepEqual(state(), { equipe: "", minute: 60 });
  await wait();
  assert.equal(here(), "/analyses?outil=banc");
});

test("LK-2 a choice made on the tool is still written once the hand has stopped", async (t) => {
  const { visit, state, here, wait, patch } = await site(t, "/");
  await visit("/analyses?outil=carte&equipe=t_milan");
  await patch({ equipe: "t_inter", minute: 30 });
  assert.equal(here(), "/analyses?outil=carte&equipe=t_milan");
  await wait();
  assert.equal(here(), "/analyses?outil=carte&equipe=t_inter&minute=30");
  assert.deepEqual(state(), { equipe: "t_inter", minute: 30 });
});
