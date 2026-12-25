// The same-origin relay of the assistant: app/api/assistant/route.js through src/server/assistant-proxy.js. The
// contract upstream is backend/assistant/README.md. Failure modes:
//  R1 the assistant off (no ASSISTANT_API_ORIGIN) → 404, nothing asked, no session read.
//  R2 only POST (405 with Allow), no query string, from the site's own pages with a JSON body, all before the session.
//  R3 a body over the limit → 413, declared or not.
//  R4 no session → 401; Neon unreachable → 503. The JWT goes in X-Vega-Session, never back; no cookie is forwarded.
//  R5 the answer is passed on as it is written: the first event arrives while the assistant is still writing.
//  R6 the reader leaves → the assistant's request is aborted, before and during the answer.
//  R7 a refusal in JSON (quota) keeps its status and its body.
//  R8 down, too slow to accept, or an answer of another kind → 502 ASSISTANT_UNREACHABLE.
//  R9 a long answer is not cut by the time given to accept it.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BODY, handleAssistantRequest } from "../dashboard/frontend/src/server/assistant-proxy.js";

const SITE = "https://app.agonetic.com";
const UPSTREAM = "https://abc.lambda-url.us-east-2.on.aws";
const JWT = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJhIn0.c2ln";
const OWN = { "sec-fetch-site": "same-origin", origin: SITE, "content-type": "application/json", cookie: "secret=1" };
const BODY = JSON.stringify({ question: "Qui ?", history: [], lang: "fr" });
const text = new TextEncoder();
const sse = (body, init) => new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" }, ...init });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ token = { token: JWT }, answer = () => sse("event: done\ndata: {}\n\n") } = {}) {
  const calls = [];
  const seen = { tokens: 0 };
  const deps = {
    features: { assistant: true },
    upstream: UPSTREAM,
    acceptMs: 40,
    getToken: async () => {
      seen.tokens++;
      if (token instanceof Error) throw token;
      return token;
    },
    fetch: async (url, init) => {
      calls.push({ url, ...init, headers: Object.fromEntries(new Headers(init.headers)) });
      return answer(init);
    },
  };
  return { deps, calls, seen };
}
const post = ({ headers = OWN, body = BODY, path = "/api/assistant", signal } = {}) =>
  new Request(`${SITE}${path}`, { method: "POST", headers, body, signal, duplex: "half" });
const codeOf = async (response) => (await response.json()).error.code;
/** An upstream that never answers until it is aborted. */
const never = ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

test("R1 off, the address does not exist", async () => {
  for (const off of [{ features: { assistant: false } }, { features: undefined }, { upstream: null }]) {
    const { deps, calls, seen } = setup();
    const response = await handleAssistantRequest(post(), { ...deps, ...off });
    assert.equal(response.status, 404);
    assert.equal(calls.length + seen.tokens, 0);
  }
});

test("R2 the method, the query, the origin and the type are checked before the session", async () => {
  const { deps, calls, seen } = setup();
  const get = await handleAssistantRequest(new Request(`${SITE}/api/assistant`), deps);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST");
  assert.equal((await handleAssistantRequest(post({ path: "/api/assistant?x=1" }), deps)).status, 400);
  for (const headers of [
    { ...OWN, "sec-fetch-site": "cross-site" },
    { ...OWN, "sec-fetch-site": "same-site" },
    { ...OWN, origin: "https://evil.example" },
    { "content-type": "application/json", origin: "https://evil.example" },
    { "content-type": "application/json" },
  ])
    assert.equal((await handleAssistantRequest(post({ headers }), deps)).status, 403, JSON.stringify(headers));
  assert.equal((await handleAssistantRequest(post({ headers: { ...OWN, "content-type": "text/plain" } }), deps)).status, 415);
  assert.equal(calls.length + seen.tokens, 0);
});

test("R3 a body over the limit is refused, whatever it declares", async () => {
  const { deps, calls } = setup();
  assert.equal((await handleAssistantRequest(post({ body: "x".repeat(MAX_BODY + 1) }), deps)).status, 413);
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 3; i++) controller.enqueue(text.encode("x".repeat(MAX_BODY / 2)));
      controller.close();
    },
  });
  assert.equal((await handleAssistantRequest(post({ body: stream }), deps)).status, 413);
  assert.equal(calls.length, 0);
});

test("R4 the session: none, unreachable, and the JWT that only goes up", async () => {
  assert.equal((await handleAssistantRequest(post(), setup({ token: { error: "missing" } }).deps)).status, 401);
  for (const token of [{ error: "unreachable" }, null, new Error("down")])
    assert.equal((await handleAssistantRequest(post(), setup({ token }).deps)).status, 503);
  const { deps, calls } = setup();
  const response = await handleAssistantRequest(post(), deps);
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, `${UPSTREAM}/assistant/ask`);
  assert.equal(calls[0].headers["x-vega-session"], JWT);
  assert.equal(calls[0].body, BODY);
  assert.equal(calls[0].redirect, "error");
  for (const name of ["cookie", "origin", "authorization"]) assert.equal(calls[0].headers[name], undefined, name);
  assert.match(response.headers.get("cache-control"), /no-store.*no-transform/);
  assert.ok(![...response.headers].some(([, value]) => value.includes(JWT)));
  assert.ok(!(await response.text()).includes(JWT));
});

test("R5 R9 the events pass one by one, and an answer outlasts the time to accept it", async () => {
  let writer;
  const { deps } = setup({ answer: () => sse(new ReadableStream({ start: (controller) => (writer = controller) })) });
  const response = await handleAssistantRequest(post(), deps);
  const reader = response.body.getReader();
  writer.enqueue(text.encode('event: text\ndata: {"text":"Un"}\n\n'));
  assert.match(new TextDecoder().decode((await reader.read()).value), /"Un"/);
  await wait(80);
  writer.enqueue(text.encode("event: done\ndata: {}\n\n"));
  assert.match(new TextDecoder().decode((await reader.read()).value), /done/);
  writer.close();
  assert.equal((await reader.read()).done, true);
});

test("R6 a reader who leaves closes the assistant's request", async () => {
  const before = new AbortController();
  const waiting = setup({ answer: never });
  waiting.deps.acceptMs = 5000;
  const asked = handleAssistantRequest(post({ signal: before.signal }), waiting.deps);
  await wait(10);
  before.abort();
  await asked;
  assert.equal(waiting.calls[0].signal.aborted, true);

  const during = new AbortController();
  const writing = setup({ answer: () => sse(new ReadableStream({})) });
  await handleAssistantRequest(post({ signal: during.signal }), writing.deps);
  assert.equal(writing.calls[0].signal.aborted, false);
  during.abort();
  assert.equal(writing.calls[0].signal.aborted, true);
});

test("R7 a refusal keeps its status and its details", async () => {
  const error = { code: "QUOTA_REACHED", scope: "day", limit: 10, level: 2, resetsOn: "2026-12-26" };
  const { deps } = setup({ answer: () => Response.json({ ok: false, error }, { status: 429 }) });
  const response = await handleAssistantRequest(post(), deps);
  assert.equal(response.status, 429);
  assert.deepEqual((await response.json()).error, error);
});

test("R8 what is not the assistant's answer is a failure that may be tried again", async () => {
  for (const answer of [
    never,
    () => Promise.reject(new TypeError("down")),
    () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    () => new Response("busy", { status: 502, headers: { "content-type": "text/plain" } }),
    () => Response.json({ ok: true }),
  ]) {
    const response = await handleAssistantRequest(post(), setup({ answer }).deps);
    assert.equal(response.status, 502);
    assert.equal(await codeOf(response), "ASSISTANT_UNREACHABLE");
  }
});
