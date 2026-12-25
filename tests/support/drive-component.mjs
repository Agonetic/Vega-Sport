// Runs one component on a real React root and keeps what it returns instead of drawing it: its state, effects and
// handlers are the real ones. A test finds an element in what the component returned and calls its handler.
import { createRequire } from "node:module";
import path from "node:path";
import { React, renderToStaticMarkup, root } from "./render-component.mjs";

const local = createRequire(path.join(root, "dashboard/package.json"));

function events() {
  const listeners = new Map();
  return {
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
    },
    removeEventListener: (name, listener) => listeners.get(name)?.delete(listener),
    emit: (name, event) => [...(listeners.get(name) || [])].forEach((listener) => listener(event)),
  };
}

/** Only what React asks of the page for an output that is empty. */
function host() {
  const document = { ...events(), nodeType: 9, activeElement: null, visibilityState: "visible" };
  const element = (name) => ({
    ...events(), nodeType: 1, nodeName: name, tagName: name, ownerDocument: document,
    namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, textContent: "",
    setAttribute() {}, removeAttribute() {}, getRootNode: () => document,
  });
  Object.assign(document, { createElement: element, documentElement: element("HTML"), body: element("BODY") });
  const window = {
    ...events(), document, HTMLIFrameElement: class {}, HTMLElement: class {},
    setTimeout: (...args) => setTimeout(...args), clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 0, clearInterval() {},
    location: new URL("https://site.example/"), history: { replaceState() {} },
  };
  document.defaultView = window;
  return { document, window, container: () => element("DIV") };
}

const walk = function* (node) {
  if (Array.isArray(node)) for (const child of node) yield* walk(child);
  else if (React.isValidElement(node)) {
    yield node;
    yield* walk(node.props.children);
  }
};

/** The elements that draw `text`. */
export const says = (text) => (element) => renderToStaticMarkup(element).includes(text);

/**
 * Opens a page for the test `t`. `mount(Component, props)` puts a component on it. `place()` gives a render function for
 * an element that draws nothing: React keeps its state or starts again from its key, as anywhere.
 */
export function openPage(t) {
  const page = host(), names = ["window", "document", "IS_REACT_ACT_ENVIRONMENT", "React"];
  const before = names.map((name) => globalThis[name]);
  Object.assign(globalThis, { window: page.window, document: page.document, IS_REACT_ACT_ENVIRONMENT: true, React });
  const { createRoot } = local("react-dom/client");
  const roots = [];
  t.after(async () => {
    for (const one of roots) await React.act(() => one.unmount());
    names.forEach((name, i) => (globalThis[name] = before[i]));
  });
  const place = () => {
    const renderer = createRoot(page.container());
    roots.push(renderer);
    return (element) => React.act(() => renderer.render(element));
  };
  return {
    window: page.window,
    place,
    async mount(Component, props = {}) {
      const render = place();
      let drawn = null;
      const Probe = (given) => ((drawn = Component(given)), null);
      await render(React.createElement(Probe, props));
      const all = (test) => [...walk(drawn)].filter(test);
      return {
        all,
        find: (test) => all(test)[0] ?? null,
        /** For an assertion: an element that it prints when it fails takes all the memory. */
        has: (test) => all(test).length > 0,
        html: () => renderToStaticMarkup(drawn),
        /** Calls a handler of the first element that passes the test. */
        fire: (test, handler = "onClick", event = { stopPropagation() {}, preventDefault() {} }) =>
          React.act(() => {
            all(test)[0].props[handler](event);
          }),
        render: (next) => render(React.createElement(Probe, next)),
      };
    },
  };
}

/** A read whose answers the test gives when it wants, in the order it wants. */
export function lateReads() {
  const asked = [];
  return {
    asked,
    read: (params) => new Promise((resolve) => asked.push({ params, resolve })),
    answer: (n, body) => React.act(async () => asked[n].resolve(body)),
  };
}
