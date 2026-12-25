// The first match a visitor opens waited for the match page's code, asked for in stages after the tap: it is asked
// for at once. A finger that lands on a link to scroll no longer downloads that link's page.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { compile, root, src } from "./support/render-component.mjs";

const HOME = "https://vega.example/";
const MATCH = "/matchs?id=m_Ab12Cd&tab=results";
const routes = await src("services/route-data.js");
const navigation = await src("services/navigation-prefetch.js");

const link = (href, attributes = {}) => {
  const element = {
    href: new URL(href, HOME).href,
    target: attributes.target || "",
    hasAttribute: (name) => name in attributes,
    contains: () => false,
  };
  element.closest = () => element;
  return element;
};

/** The component on a page, with its events, timers and what it asked for. */
async function mount(t, { address = HOME, connection, idle = true, readyState = "complete" } = {}) {
  const listeners = {};
  const on = (type, run) => (listeners[type] ??= new Set()).add(run);
  const off = (type, run) => listeners[type]?.delete(run);
  const asked = { routes: [], data: [], code: [] };
  const page = { readyState };
  const saved = Object.fromEntries(
    ["window", "document", "navigator", "location"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("location", new URL(address));
  define("navigator", connection ? { connection } : {});
  define("document", {
    addEventListener: on,
    removeEventListener: off,
    get readyState() {
      return page.readyState;
    },
  });
  define("window", {
    addEventListener: on,
    removeEventListener: off,
    ...(idle ? { requestIdleCallback: (run) => setTimeout(run, 0) } : {}),
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const undo = [];
  const { default: NavigationPrefetch } = await compile("components/NavigationPrefetch.jsx", {
    react: { useRef: (current) => ({ current }), useEffect: (run) => undo.push(run()) },
    "next/navigation": { useRouter: () => ({ prefetch: (target) => asked.routes.push(target) }) },
    "../hooks/FootballContext.jsx": {
      useFootball: () => ({ season: "2026/2027", preferences: {}, manifest: { storage: "aws-relational", publicationVersion: "7" } }),
    },
    "../services/navigation-prefetch.js": {
      ...navigation,
      prefetchNavigationIntent: async (intent) => asked.data.push(intent.id),
    },
    "../services/route-data.js": routes,
    "../services/page-code.js": {
      readMatchCodeAhead: () => asked.code.push("ahead"),
      readOpenedMatchCode: (tab) => asked.code.push(`opened ${tab}`),
    },
  });
  NavigationPrefetch();
  t.after(() => {
    for (const stop of undo) stop?.();
    for (const [name, descriptor] of Object.entries(saved))
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
  });
  const fire = (type, target, event = {}) => {
    for (const run of [...(listeners[type] || [])]) run({ type, target, ...event });
  };
  return { asked, fire, page, listeners, undo, wait: (ms) => t.mock.timers.tick(ms) };
}

test("a finger that lands on a link reads its data, not its page; a mouse still reads both", async (t) => {
  const { asked, fire, wait } = await mount(t);
  const target = link(MATCH);
  fire("pointerover", target, { pointerType: "touch" });
  fire("pointerdown", target, { pointerType: "touch" });
  wait(1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(asked.routes, []);
  assert.deepEqual(asked.data, ["m_Ab12Cd"]);
  // The focus the tap leaves on the link is not a new intent.
  fire("focusin", target);
  assert.deepEqual(asked.routes, []);

  fire("pointerdown", link("/matchs?id=m_Ef34Gh"), { pointerType: "mouse" });
  fire("focusin", link("/matchs?id=m_Ij56Kl"));
  assert.deepEqual(asked.routes, ["/matchs?id=m_Ef34Gh", "/matchs?id=m_Ij56Kl"]);
});

test("an opened match asks for its code right after the router's own request", async (t) => {
  // Also when nothing is read ahead: these files are needed now.
  const { asked, fire, wait } = await mount(t, { connection: { saveData: true, effectiveType: "2g" } });
  fire("click", link(MATCH));
  assert.deepEqual(asked.code, []);
  wait(0);
  assert.deepEqual(asked.code, ["opened results"]);
  fire("click", link("/matchs?id=m_Ab12Cd&tab=upcoming"));
  wait(0);
  assert.deepEqual(asked.code, ["opened results", "opened upcoming"]);
  // Another page, another site, a new tab: no match code.
  fire("click", link("/joueurs?id=p_Ab12Cd"));
  fire("click", link("https://elsewhere.example" + MATCH));
  fire("click", link(MATCH, { target: "_blank" }));
  fire("click", link(MATCH), { ctrlKey: true });
  wait(1000);
  assert.equal(asked.code.length, 2);
});

test("the match page's code has one loader, so a tap and the page share their files", async () => {
  const folder = path.join(root, "dashboard/frontend/src");
  const found = [];
  for (const file of await fs.readdir(folder, { recursive: true })) {
    if (!/\.jsx?$/.test(file)) continue;
    const source = await fs.readFile(path.join(folder, file), "utf8");
    if (/import\("[^"]*\/(MatchesPage|MatchDetail|MatchHighlights|MatchPreviewHeld)\.jsx"\)/.test(source)) found.push(file);
  }
  assert.deepEqual(found, ["services/page-code.js"]);
  assert.match(await fs.readFile(path.join(folder, "shared-modules.js"), "utf8"), /"\.\/services\/page-code\.js"/);
});
