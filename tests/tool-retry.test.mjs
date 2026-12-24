// A connection that drops (docs/FAILURE_MODES_TOOLS.md, CN-1 to CN-4), written before the code.
import test from "node:test";
import assert from "node:assert/strict";

const load = () => import("../dashboard/frontend/src/services/again.js");
const cut = () => { throw new TypeError("Failed to fetch"); };
/** Answers in turn; the last one stays. */
const turns = (...answers) => { let i = 0; const run = async (...args) => { run.calls.push(args); return answers[Math.min(i++, answers.length - 1)](...args); }; run.calls = []; return run; };
const pauses = () => { const list = []; return { list, sleep: async (ms) => { list.push(ms); } }; };
const reply = (body, status = 200) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

test("CN-1 what the connection cut is asked again, twice at most", async () => {
  const { again } = await load();
  const once = pauses(), read = turns(cut, () => "here");
  assert.equal(await again(read, once), "here");
  assert.equal(read.calls.length, 2);
  const twice = pauses(), late = turns(cut, cut, () => "late");
  assert.equal(await again(late, twice), "late");
  assert.deepEqual(twice.list, [500, 1500]);
  const never = turns(cut);
  await assert.rejects(again(never, pauses()), /Failed to fetch/);
  assert.equal(never.calls.length, 3);
});

test("CN-2 an answer is final, and so is a read the page gave up", async () => {
  const { again, siteFile } = await load();
  for (const error of [Object.assign(new Error("HTTP 503"), { status: 503 }), new DOMException("gone", "AbortError")]) {
    const read = turns(() => { throw error; });
    await assert.rejects(again(read, pauses()), (e) => e === error);
    assert.equal(read.calls.length, 1);
  }
  const missing = turns(reply("no", 404));
  await assert.rejects(siteFile("/x.json", { fetcher: missing, ...pauses() }), (e) => e.status === 404);
  assert.equal(missing.calls.length, 1);
});

test("CN-2 a file whose end is lost on the way is asked again", async () => {
  const { siteFile } = await load();
  const fetcher = turns(reply('{"a":'), reply({ a: 1 }));
  assert.deepEqual(await siteFile("/x.json", { fetcher, ...pauses() }), { a: 1 });
  assert.equal(fetcher.calls.length, 2);
});

test("CN-3 a file that does not come is asked again; the last try waits as long as it takes", async () => {
  const { siteFile } = await load();
  const stuck = (_url, { signal }) => new Promise((_, fail) => signal.addEventListener("abort", () => fail(signal.reason)));
  const fetcher = turns(stuck, stuck, async (_url, options) => { assert.equal(options?.signal, undefined); await new Promise((done) => setTimeout(done, 40)); return reply({ a: 2 })(); });
  assert.deepEqual(await siteFile("/x.json", { fetcher, limit: 15, ...pauses() }), { a: 2 });
  assert.equal(fetcher.calls.length, 3);
});

test("CN-4 the page's language is asked again; English serves only a language without a file", async () => {
  const { toolTexts } = await load();
  const asked = [];
  const flaky = async (url) => { asked.push(url); if (asked.length < 3) cut(); return reply({ hello: "Bonjour" })(); };
  assert.deepEqual(await toolTexts("fr", { fetcher: flaky, ...pauses() }), { hello: "Bonjour" });
  assert.deepEqual([...new Set(asked)], ["/i18n/tools/fr.json"]);
  const none = async (url) => (url.includes("/xx.") ? reply("no", 404)() : reply({ hello: "Hello" })());
  assert.deepEqual(await toolTexts("xx", { fetcher: none, ...pauses() }), { hello: "Hello" });
  await assert.rejects(toolTexts("fr", { fetcher: async () => cut(), ...pauses() }), /Failed to fetch/);
  await assert.rejects(toolTexts("en", { fetcher: async () => reply("no", 404)(), ...pauses() }), (e) => e.status === 404);
});
