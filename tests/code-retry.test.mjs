// The page's own files that the connection lost (docs/audits/2026-12-25/FAILURE_MODES_LOST_CONNECTION.md, LC-1 to LC-8).
// The script runs alone in the page's head: here, as the page carries it, in a page of a few tags.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { codeRetryScript, PAUSES, TOLD } = await import("../dashboard/frontend/src/services/code-retry.js").catch(() => ({}));
const { CUT_PAUSES } = await import("../dashboard/frontend/src/services/public-api-fetch.js");
const A = "/_next/static/chunks/a.js", B = "/_next/static/chunks/b.js", C = "/_next/static/chunks/d.js", CSS = "/_next/static/chunks/c.css";
const settled = async () => { for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done)); };

/** A document of script and style tags, a clock that only runs when told, and a site that answers `site(url, n)`. */
function page({ files = [A, B, CSS], site, seen = {}, records = true, before = () => {} }) {
  const listeners = {}, windows = {}, head = [], sent = [], ran = [], timers = [];
  let clock = 0, id = 0;
  // A tag's « load » and « error » pass by the document, not by the window.
  const hear = (list) => (type, act) => (list[type] ||= []).push(act);
  class Tag {
    constructor(name) { this.tagName = name; this.own = {}; this.on = {}; if (name === "LINK") this.sheet = null; }
    get attributes() { return Object.entries(this.own).map(([name, value]) => ({ name, value })); }
    getAttribute(name) { return this.own[name] ?? null; }
    setAttribute(name, value) { this.own[name] = value; }
    get src() { return this.own.src && "https://site" + this.own.src; }
    get href() { return this.own.href && "https://site" + this.own.href; }
    get isConnected() { return head.includes(this); }
    matches() { return (this.own.src || this.own.href || "").startsWith("/_next/static/"); }
    addEventListener(type, act) { (this.on[type] ||= []).push(act); }
    remove() { head.splice(head.indexOf(this), 1); }
    replaceWith(other) { head[head.indexOf(this)] = other; opened(other); }
    // Capture on the document first, and only for a tag that is in it; then the tag's own listeners.
    dispatchEvent(event) {
      let stopped = false;
      const heard = { type: event.type, target: this, stopImmediatePropagation: () => (stopped = true) };
      if (this.isConnected) for (const act of listeners[event.type] || []) act(heard);
      if (!stopped) for (const act of [...(this.on[event.type] || [])]) act(heard);
    }
  }
  const make = (url) => { const tag = new Tag(url.endsWith(".css") ? "LINK" : "SCRIPT"); tag.setAttribute(url.endsWith(".css") ? "href" : "src", url); return tag; };
  /** What the browser does with a tag put in the page: it asks for its file, once for a script. */
  const opened = (tag) => { if (tag.tagName === "SCRIPT" && tag.started) return; tag.started = true; queueMicrotask(() => { const ok = state.loads(tag); if (ok) ran.push(tag.own.src || tag.own.href); tag.dispatchEvent({ type: ok ? "load" : "error" }); }); };
  const state = {
    head, sent, ran, loads: () => true, online: true, hidden: false,
    add(url) { const tag = make(url); tag.started = true; head.push(tag); return tag; },
    lose: (url) => head.find((tag) => (tag.own.src || tag.own.href) === url).dispatchEvent({ type: "error" }),
    tag: (url) => head.filter((tag) => (tag.own.src || tag.own.href) === url),
    async pass(ms) { const until = clock + ms; await settled(); for (;;) { timers.sort((a, b) => a.at - b.at); if (!timers.length || timers[0].at > until) break; const next = timers.shift(); clock = next.at; next.act(); await settled(); } clock = until; },
    async say(type) { for (const act of [...(windows[type] || []), ...(listeners[type] || [])]) act({ type, target: document }); await settled(); },
  };
  const document = { get hidden() { return state.hidden; }, addEventListener: hear(listeners), querySelectorAll: () => [...head], createElement: (name) => new Tag(name) };
  for (const url of files) state.add(url).started = true;
  for (const tag of head) if (tag.tagName === "LINK") tag.sheet = { cssRules: [1] };
  before(state);
  new Function("document", "addEventListener", "navigator", "performance", "fetch", "setTimeout", "clearTimeout", "Event", codeRetryScript)(
    document, hear(windows), { get onLine() { return state.online; } },
    { getEntriesByName: (url) => (seen[url.replace("https://site", "")] ? [seen[url.replace("https://site", "")]] : []), getEntriesByType: () => (records ? [{}] : []) },
    async (url, options) => { sent.push({ url, at: clock }); const answer = site(url, sent.length, options); if (!answer) throw new TypeError("Failed to fetch"); return { ok: answer < 400, status: answer, arrayBuffer: async () => new ArrayBuffer(1) }; },
    (act, ms) => { timers.push({ act, at: clock + ms, id: ++id }); return id; }, (which) => { const at = timers.findIndex((t) => t.id === which); if (at >= 0) timers.splice(at, 1); },
    class { constructor(type) { this.type = type; } },
  );
  return state;
}

test("LC-1 a file that the connection lost comes back, runs once, and its address stays one tag", async () => {
  const p = page({ site: () => 200 });
  let told = 0;
  p.tag(A)[0].addEventListener("error", () => told++);
  p.lose(A);
  p.lose(CSS);
  await p.pass(1000);
  assert.deepEqual(p.ran.sort(), [A, CSS]);
  assert.deepEqual([p.tag(A).length, p.tag(CSS).length, told], [1, 1, 0]);
  await p.pass(600_000);
  assert.equal(p.sent.length, 2, "nothing is asked once the page is whole");
});

test("LC-1 who waits for the lost tag hears that its file came", async () => {
  const p = page({ site: () => 200 });
  let came = 0;
  p.tag(CSS)[0].addEventListener("load", () => came++);
  p.lose(CSS);
  await p.pass(1000);
  assert.equal(came, 1);
});

test("LC-2 a line that is down gets one request at a time for all the files, more and more seldom, then none", async () => {
  const files = Array.from({ length: 70 }, (_, i) => `/_next/static/chunks/${i}.js`), p = page({ files, site: () => 0 });
  for (const url of files) p.lose(url);
  await p.pass(30_000);
  assert.ok(p.sent.length <= 9, `${p.sent.length} requests in 30 s`);
  await p.pass(3_600_000);
  assert.equal(p.sent.length, PAUSES.length + 1);
  // Beside the pauses, one question at the fifth: does the site answer at all?
  const [{ url }] = p.sent.splice(TOLD, 1);
  assert.equal(url, "/robots.txt");
  const waits = p.sent.map(({ at }, i) => at - (p.sent[i - 1]?.at ?? 0));
  waits.forEach((wait, i) => assert.ok(wait >= PAUSES[i] * 0.74 && wait <= PAUSES[i] * 1.26, `${i}: ${wait}`));
});

test("LC-2 a thousand pages cut at the same instant do not come back at the same instant", async () => {
  const first = [];
  for (let i = 0; i < 40; i++) { const p = page({ site: () => 200 }); p.lose(A); await p.pass(400); first.push(p.sent[0].at); }
  assert.ok(new Set(first.map((at) => Math.round(at / 5))).size > 8);
});

test("LC-2 a site that answers one request and refuses the crowd gets fewer and fewer at a time, and the page comes", async () => {
  const files = Array.from({ length: 70 }, (_, i) => `/_next/static/chunks/${i}.js`);
  let last;
  const p = page({ files, site: () => { const { at } = p.sent.at(-1); if (at === last) return 503; last = at; return 200; } });
  for (const url of files) p.lose(url);
  await p.pass(3_600_000);
  assert.equal(p.ran.length, files.length);
  // The whole page asked at each turn made 2,500.
  assert.ok(p.sent.length < 5 * files.length, `${p.sent.length} requests`);
});

test("LC-2 once the line is back, seventy files are asked at once and come together", async () => {
  const files = Array.from({ length: 70 }, (_, i) => `/_next/static/chunks/${i}.js`), p = page({ files, site: () => 200 });
  for (const url of files) p.lose(url);
  await p.pass(250);
  assert.deepEqual([p.sent.length, p.ran.length], [70, 70]);
});

test("LC-3 a file that the site no longer has (another deployment) is told at once and never asked again", async () => {
  const p = page({ site: () => 404 });
  let told = 0;
  p.tag(A)[0].addEventListener("error", () => { told++; p.tag(A)[0].remove(); });
  p.lose(A);
  await p.pass(300);
  assert.equal(told, 1);
  // The bundler asks once more by itself: its second failure passes through.
  p.add(A).addEventListener("error", () => told++);
  p.lose(A);
  assert.equal(told, 2);
  await p.pass(3_600_000);
  assert.equal(p.sent.length, 1);
});

test("LC-3 a 404 that the browser remembers from another day is not believed: the site is asked", async () => {
  const p = page({ site: (url, n, { cache } = {}) => (cache === "no-cache" ? 200 : 404) });
  p.lose(A);
  await p.pass(1000);
  assert.deepEqual(p.ran, [A]);
});

test("LC-4 a site in trouble (5xx) is not asked for seventy files at each turn", async () => {
  const files = Array.from({ length: 70 }, (_, i) => `/_next/static/chunks/${i}.js`), p = page({ files, site: () => 503 });
  for (const url of files) p.lose(url);
  await p.pass(3_600_000);
  assert.equal(p.sent.length, PAUSES.length + 1, "and once whether it answers at all");
});

test("LC-5 a file lost before the script could hear it is found", async () => {
  // Chromium keeps a record of the failed request; Safari does not, and the end of the page's load tells.
  const p = page({ files: [A, B, CSS], site: () => 200, seen: { [A]: { responseEnd: 900, responseStatus: 0 } }, before: (s) => { s.tag(CSS)[0].sheet = null; } });
  await p.pass(1000);
  assert.deepEqual(p.ran.sort(), [A, CSS]);
  await p.say("load");
  await p.pass(1000);
  assert.deepEqual(p.ran.sort(), [A, B, CSS]);
});

test("LC-5 a lost style is found whether the browser gives no sheet, an empty one, or one that refuses to be read", async () => {
  for (const sheet of [null, { cssRules: [] }, { get cssRules() { throw new Error("Cannot access rules"); } }]) {
    const p = page({ files: [CSS], site: () => 200, before: (s) => { s.tag(CSS)[0].sheet = sheet; } });
    await p.pass(1000);
    assert.deepEqual(p.ran, [CSS]);
  }
});

test("LC-5 a file that came, heard or on record, is not asked again", async () => {
  // Safari's record of a file it held already: no status, and no size.
  const p = page({ files: [A, B, CSS, C], site: () => 200, seen: { [B]: { responseEnd: 900, responseStatus: 200 }, [C]: { responseEnd: 900, decodedBodySize: 0 } } });
  p.tag(A)[0].dispatchEvent({ type: "load" });
  await p.say("load");
  await p.pass(60_000);
  assert.deepEqual([p.sent, p.ran], [[], []]);
});

test("LC-5 a browser that keeps no record of the files (Firefox against fingerprinting) does not get them all run twice", async () => {
  const p = page({ records: false, site: () => 200 });
  await p.say("load");
  await p.pass(60_000);
  assert.deepEqual([p.sent, p.ran], [[], []]);
  p.lose(A);
  await p.pass(1000);
  assert.deepEqual(p.ran, [A], "what it hears failing is still asked again");
});

test("LC-6 while the line is down the page is left as it is, for two minutes", async () => {
  const p = page({ site: () => 0 });
  const later = p.add("/_next/static/chunks/later.js");
  let told = 0;
  later.addEventListener("error", () => { told++; later.remove(); });
  p.lose("/_next/static/chunks/later.js");
  await p.pass(90_000);
  assert.equal(told, 0);
  await p.pass(3_600_000);
  assert.equal(told, 1);
});

test("LC-6 a file that does not come although the site answers is told after some seven seconds; the page's own files are still asked", async () => {
  const p = page({ site: (url) => (url === "/robots.txt" ? 200 : 0) });
  const later = p.add("/_next/static/chunks/later.js");
  let told = 0;
  later.addEventListener("error", () => { told++; later.remove(); });
  p.lose(A);
  p.lose("/_next/static/chunks/later.js");
  const wait = PAUSES.slice(0, TOLD).reduce((sum, ms) => sum + ms);
  assert.deepEqual(PAUSES.slice(0, TOLD), CUT_PAUSES, "code and reads wait as long");
  await p.pass(wait * 0.7);
  assert.equal(told, 0);
  await p.pass(wait * 0.6);
  assert.equal(told, 1);
  assert.equal(p.tag(A).length, 1);
  const before = p.sent.length;
  await p.pass(60_000);
  assert.ok(p.sent.length > before && p.sent.slice(before).every(({ url }) => url === A));
});

test("LC-6 a second trouble, minutes later, is told as soon as the first, even after the first used all the pauses", async () => {
  for (let [first, answer] of [["told", 200], ["down for an hour", 0]]) {
    const p = page({ site: (url) => (url === "/robots.txt" ? answer : 0) }), told = [];
    const lost = (url) => { const tag = p.add(url); tag.addEventListener("error", () => { told.push(url); tag.remove(); }); p.lose(url); };
    lost("/_next/static/chunks/one.js");
    await p.pass(3_600_000);
    assert.equal(told.length, 1, first);
    answer = 200;
    lost("/_next/static/chunks/two.js");
    await p.pass(16_000);
    assert.equal(told.length, 2, first);
  }
});

test("LC-7 a file that comes and that the browser still refuses is not put back for ever", async () => {
  const p = page({ site: () => 200 });
  let told = 0;
  p.loads = () => false;
  p.tag(A)[0].addEventListener("error", () => told++);
  p.lose(A);
  await p.pass(3_600_000);
  assert.ok(p.sent.length <= 5, `${p.sent.length} requests`);
  assert.equal(told, 1);
});

test("LC-8 while the browser says it is offline nothing is told and the page stays; its return asks at once, and so does the tab's", async () => {
  const p = page({ site: () => (p.online ? 200 : 0) });
  const later = p.add("/_next/static/chunks/later.js");
  let told = 0;
  later.addEventListener("error", () => told++);
  p.online = false;
  p.lose(A);
  p.lose("/_next/static/chunks/later.js");
  await p.pass(3_600_000);
  assert.deepEqual([told, p.sent.length], [0, PAUSES.length + 1]);
  p.online = true;
  await p.say("online");
  assert.deepEqual(p.ran.sort(), [A, "/_next/static/chunks/later.js"]);

  const asleep = page({ site: () => (asleep.awake ? 200 : 0) });
  asleep.lose(A);
  asleep.lose(B);
  await asleep.pass(3_600_000);
  asleep.awake = true;
  asleep.hidden = true;
  await asleep.say("visibilitychange");
  assert.deepEqual(asleep.ran, []);
  asleep.hidden = false;
  await asleep.say("visibilitychange");
  assert.deepEqual(asleep.ran.sort(), [A, B]);
});

test("the script is the first of the page's head, under the policy that lets the others run", () => {
  const layout = readFileSync(new URL("../dashboard/frontend/app/(locale)/loc/[lang]/layout.jsx", import.meta.url), "utf8");
  const ids = [...layout.matchAll(/<script\s+id="(vega-[a-z-]+)"/g)].map(([, id]) => id);
  assert.equal(ids[0], "vega-code-retry");
  assert.doesNotMatch(codeRetryScript, /<\/|<!--/);
});
