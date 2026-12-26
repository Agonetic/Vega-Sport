// The first match a visitor opens waited for the match page's code, asked for in stages after the tap.
// NavigationPrefetch reads it ahead for a visitor who scrolls through the matches, asks for it at once when a
// match is opened, and a finger that lands on a link to scroll no longer downloads that link's page.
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
  // What the read ahead was given to ask before each of its steps, and whether it has finished.
  const ahead = { calm: null, finished: true };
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
      readMatchCodeAhead: async (calm) => {
        asked.code.push("ahead");
        ahead.calm = calm;
        return ahead.finished;
      },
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
  return { asked, ahead, fire, page, listeners, undo, wait: (ms) => t.mock.timers.tick(ms) };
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

test("scrolling through the matches reads a match page's code once, when the scroll rests", async (t) => {
  const { asked, fire, wait, page } = await mount(t, { readyState: "interactive" });
  wait(60_000);
  assert.deepEqual(asked.code, [], "a visitor who never scrolls downloads nothing");
  fire("scroll");
  wait(2000);
  assert.deepEqual(asked.code, [], "never before the page has loaded");
  page.readyState = "complete";
  for (let i = 0; i < 10; i++) {
    fire("scroll");
    wait(200);
  }
  assert.deepEqual(asked.code, [], "never while the page is moving");
  fire("pointerdown", link("/joueurs?id=p_Ab12Cd"), { pointerType: "touch" });
  wait(2000);
  assert.deepEqual(asked.code, [], "never in front of the page a finger is opening");
  fire("scroll");
  wait(500);
  assert.deepEqual(asked.code, ["ahead"]);
  await new Promise((resolve) => setImmediate(resolve));
  fire("scroll");
  wait(2000);
  assert.deepEqual(asked.code, ["ahead"]);
});

test("a finger, a key or a new scroll stops the read ahead between its two steps; the next rest goes on with it", async (t) => {
  const { asked, ahead, fire, wait } = await mount(t);
  ahead.finished = false;
  const stops = {
    finger: () => fire("pointerdown", link("/joueurs?id=p_Ab12Cd"), { pointerType: "touch" }),
    // Enter on a link, or a screen reader's double tap: a click without a finger.
    key: () => fire("click", link("/joueurs?id=p_Ab12Cd")),
    scroll: () => fire("scroll"),
  };
  for (const [name, stop] of Object.entries(stops)) {
    fire("scroll");
    wait(300);
    assert.equal(ahead.calm(), true, name);
    stop();
    assert.equal(ahead.calm(), false, name);
    wait(300);
    await new Promise((resolve) => setImmediate(resolve));
  }
  const before = asked.code.length;
  ahead.finished = true;
  fire("scroll");
  wait(300);
  assert.equal(asked.code.length, before + 1);
});

test("the two steps: nothing once a finger is down, and the second only on a network that is not slow", async (t) => {
  const { readMatchCodeAhead } = await src("services/page-code.js");
  let clock = 0,
    idle = Promise.resolve();
  t.mock.method(performance, "now", () => clock);
  globalThis.window = { requestIdleCallback: (run) => void idle.then(run) };
  t.after(() => delete globalThis.window);
  const read = async (took, calm = () => true) => {
    const asked = [];
    const step = (name) => async () => {
      asked.push(name);
      clock += took;
      if (took === 0) throw new Error("cut");
    };
    return [await readMatchCodeAhead(calm, [step("page"), step("detail")]), asked];
  };
  assert.deepEqual(await read(400), [true, ["page", "detail"]]);
  // 3G on a phone whose browser does not say so (Safari, Firefox): 40 KB, not 200, and not asked again.
  assert.deepEqual(await read(1300), [true, ["page"]]);
  assert.deepEqual(await read(0), [true, ["page", "detail"]], "a lost file is the page's own affair");

  // 3G again, and a visitor who scrolls on while the first step arrives: the second rest knows the whole time it took.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  let arrive;
  const page = new Promise((resolve) => (arrive = resolve)),
    more = [];
  const steps3G = [() => page, async () => more.push("detail")];
  const first = readMatchCodeAhead(() => true, steps3G);
  await tick();
  clock += 700;
  const second = readMatchCodeAhead(() => true, steps3G);
  await tick();
  clock += 600;
  arrive();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(await readMatchCodeAhead(() => true, steps3G), true);
  assert.deepEqual(more, []);

  let down = false,
    steps = 0;
  assert.deepEqual(await read(400, () => steps++ === 0), [false, ["page"]]);
  // The phone is busy: the finger comes down before the browser has a moment for the read ahead.
  let free;
  idle = new Promise((resolve) => (free = resolve));
  const reading = read(400, () => !down);
  down = true;
  free();
  assert.deepEqual(await reading, [false, []]);
});

test("nothing is read ahead away from the matches, on a slow network or when data is saved", async (t) => {
  for (const options of [
    { address: "https://vega.example/joueurs" },
    { connection: { saveData: true, effectiveType: "4g" } },
    { connection: { effectiveType: "3g" } },
    { connection: { effectiveType: "slow-2g" } },
  ])
    await t.test(JSON.stringify(options), async (t) => {
      const { asked, fire, wait } = await mount(t, options);
      fire("scroll");
      wait(5000);
      assert.deepEqual(asked.code, []);
    });
});

test("Safari has neither navigator.connection nor requestIdleCallback: the calendar still reads ahead", async (t) => {
  const { asked, fire, wait, listeners, undo } = await mount(t, { address: "https://vega.example/matchs", idle: false });
  fire("scroll");
  wait(251);
  assert.deepEqual(asked.code, ["ahead"]);
  for (const stop of undo.splice(0)) stop?.();
  assert.deepEqual(Object.values(listeners).map((set) => set.size).filter(Boolean), []);
});

test("the match page's code has one loader, so the read ahead and the page share their files", async () => {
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
