// The assistant's request end to end (src/agent/handler.mjs, http.mjs, lambda/assistant-index.mjs): a real session, the
// real SDK against a stand-in for the API, the real tools on a small read API. FAILURE_MODES.md, sections 2 and 4.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import { QUESTION_MAX } from "../../../dashboard/shared/assistant-plans.js";
import { AUTH_URL, DSN, event, freshBase, jwksServer, makeKey, NOW, skipDb, token } from "../../account/test/support.mjs";
import { createPool, createStore } from "../../account/src/store.mjs";
import { localInvoker } from "../../account/src/store-client.mjs";
import { createKeyring, verifyPass } from "../../account/src/pass.mjs";
import { clientOf, createAssistantFromEnv, HISTORY_MAX, messagesOf, PATH, questionOf, TURN_MAX } from "../src/agent/handler.mjs";
import { nodeListener, lambdaHandler } from "../src/agent/http.mjs";
import { startModel } from "./support-model.mjs";

const key = makeKey("neon-key-1");
const PASS_KEY = Buffer.alloc(32, 9).toString("base64url");
const ENV = {
  VEGA_NEON_AUTH_URL: AUTH_URL,
  VEGA_PASS_KEYS: `p1:${PASS_KEY}`,
  VEGA_PASS_KEY_CURRENT: "p1",
  VEGA_ACCOUNT_STORE_FUNCTION: "vega-v2-account-store",
  VEGA_READ_ORIGIN: "https://d111.cloudfront.net",
  VEGA_ANTHROPIC_API_KEY: "sk-ant-test-0123456789abcdef",
};
const MANIFEST = { defaultSeason: "2026/2027", seasons: [], competitions: [] };
const say = (text) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
const SEARCH = { content: [{ type: "tool_use", id: "a", name: "rechercher", input: { texte: "Durand" } }], stop_reason: "tool_use" };
const QUESTION = { question: "Combien de buts pour Durand le secret ?", history: [], lang: "fr" };

/** The assistant with everything around it replaced but its own code. */
async function stage({ turns = [say("Deux buts.")], store: answers = {}, env = {}, ...deps } = {}) {
  const model = await startModel((body, i) => (typeof turns === "function" ? turns(body, i) : (turns[i] ?? say("trop"))));
  const commands = [],
    reads = [],
    logs = [];
  const store = {
    askQuestion: () => ({ ok: true, value: { level: 2, day: "2026-11-17", isTrial: false, left: { day: 9, month: 49 } } }),
    closeQuestion: ({ isRefunded }) => ({ ok: true, value: { closed: true, refunded: isRefunded } }),
    ...answers,
  };
  const serve = createAssistantFromEnv(
    { ...ENV, ...env },
    {
      invoke: async (payload) => {
        const { command, ...fields } = JSON.parse(payload);
        commands.push([command, fields]);
        return JSON.stringify(await store[command](fields));
      },
      fetchJwks: jwksServer(() => [key]).fetch,
      clock: () => NOW,
      fetch: async (url, init) => {
        reads.push({ url: new URL(url), pass: init.headers["x-vega-pass"] });
        const path = new URL(url).pathname;
        return Response.json(path === "/api/dashboard/manifest" ? MANIFEST : path === "/api/search" ? { players: [{ id: "p_aaaab1", name: "Élie Durand", meta: "Olympique Été" }], clubs: [] } : { data: { nations: [] } });
      },
      anthropic: { baseURL: model.url, maxRetries: 0 },
      log: (line) => logs.push(JSON.parse(line)),
      ...deps,
    },
  );
  return { serve, commands, reads, logs, model, close: () => model.close() };
}
const request = (body = QUESTION, { session = token(key), headers = {}, method = "POST", path = PATH } = {}) => ({
  method,
  path,
  headers: { "content-type": "application/json", ...(session && { "x-vega-session": session }), ...headers },
  body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
});
/** The events of a stream, its comments left out. */
const parse = (text) =>
  text
    .split("\n\n")
    .filter((part) => part.startsWith("event: "))
    .map((part) => /^event: (\w+)\ndata: (.*)$/s.exec(part))
    .map(([, name, data]) => [name, JSON.parse(data)]);
async function run(stageOf, body, { signal, ...more } = {}) {
  const out = await stageOf.serve(request(body, more), { signal });
  if (!out.stream) return { ...out, error: JSON.parse(out.body).error };
  let raw = "";
  await out.stream((text) => (raw += text));
  const events = parse(raw);
  return { ...out, raw, events, text: events.filter(([name]) => name === "text").map(([, data]) => data.text).join(""), last: events.at(-1) };
}
const closed = ({ commands }) => commands.filter(([command]) => command === "closeQuestion").map(([, fields]) => fields);

test("a question: taken, read with the reader's own pass, answered, closed (U1, W1)", async (t) => {
  const s = await stage({ turns: [SEARCH, say("Deux buts.")] });
  t.after(s.close);
  const out = await run(s);
  assert.equal(out.status, 200);
  assert.match(out.headers["content-type"], /^text\/event-stream/);
  assert.match(out.headers["cache-control"], /no-store.*no-transform/);
  assert.ok(out.raw.startsWith(": "), "bytes at once");
  assert.deepEqual(out.events[0], ["step", { tool: "rechercher", subject: "Durand" }]);
  assert.equal(out.text, "Deux buts.");
  assert.deepEqual(out.last, ["done", { left: { day: 9, month: 49 }, stop: "end" }]);
  assert.deepEqual(s.commands.map(([command]) => command), ["askQuestion", "closeQuestion"]);
  assert.deepEqual(closed(s), [{ accountId: "acc-1", day: "2026-11-17", isTrial: false, isRefunded: false, usage: { input: 680, cached: 6000, output: 240 } }]);
  const keyring = createKeyring({ current: "p1", keys: { p1: PASS_KEY } });
  for (const { url, pass } of s.reads) {
    assert.equal(url.origin, ENV.VEGA_READ_ORIGIN);
    const held = verifyPass(pass, keyring, NOW);
    assert.deepEqual([held.ok, held.level], [true, 2]);
  }
  assert.match(s.model.requests[0].body.system[1].text, /2026-11-18.*2026\/2027.*français.*Plus/);
  assert.equal(s.model.requests[0].body.model, "claude-opus-5-6");
  const sent = s.model.requests[0].headers;
  assert.ok([sent["x-api-key"], sent.authorization].join(" ").includes(ENV.VEGA_ANTHROPIC_API_KEY));
});

test("the log says what it cost and how it ended, never a word, an account or a token (W7)", async (t) => {
  const s = await stage({ turns: [SEARCH, say("Une réponse secrète.")] });
  t.after(s.close);
  await run(s);
  const [line] = s.logs;
  assert.deepEqual([line.route, line.status, line.stop, line.turns, line.tools, line.level], [PATH, 200, "end", 2, ["rechercher"], 2]);
  assert.deepEqual(line.tokens, { input: 80, written: 600, cached: 6000, output: 240 });
  assert.doesNotMatch(JSON.stringify(s.logs), /secret|Durand|acc-1|person@|eyJ|sk-ant/);
});

test("the request's form is checked before the session, the session before the question (W2, W5)", async (t) => {
  const s = await stage();
  t.after(s.close);
  for (const [more, status, code] of [
    [{ path: "/assistant/other" }, 404, "NOT_FOUND"],
    [{ method: "GET" }, 405, "METHOD_NOT_ALLOWED"],
    [{ method: "OPTIONS" }, 405, "METHOD_NOT_ALLOWED"],
    [{ headers: { "content-type": "text/plain" } }, 415, "UNSUPPORTED_MEDIA_TYPE"],
    [{ session: null }, 401, "SESSION_REQUIRED"],
    [{ session: token(key, { exp: NOW - 100 }) }, 401, "SESSION_EXPIRED"],
    [{ session: token(makeKey("neon-key-1")) }, 401, "SESSION_INVALID"],
  ]) {
    const out = await run(s, QUESTION, more);
    assert.deepEqual([out.status, out.error.code], [status, code]);
    assert.equal(out.headers["access-control-allow-origin"], undefined, "no other site's page reads this");
  }
  assert.equal((await run(s, "{")).error.code, "INVALID_JSON");
  assert.equal((await run(s, { ...QUESTION, question: "x".repeat(200_000) })).error.code, "BODY_TOO_LARGE");
  assert.equal((await run(s, { ...QUESTION, question: "" })).error.code, "INVALID_REQUEST");
  assert.deepEqual([s.commands, s.model.requests], [[], []], "nothing asked of the base nor of the model");
});

test("a body: one question, six earlier turns, one of the site's languages (W2)", () => {
  const turn = { question: "Et avant ?", answer: "Trois." };
  assert.deepEqual(questionOf({ question: "  Qui ?  ", lang: "en" }), { question: "Qui ?", history: [], lang: "en" });
  for (const bad of [
    null,
    [],
    {},
    { question: "Qui ?" },
    { question: "Qui ?", lang: "zh" },
    { question: "   ", lang: "fr" },
    { question: "é".repeat(QUESTION_MAX + 1), lang: "fr" },
    { question: "\ud800", lang: "fr" },
    { question: "Qui ?", lang: "fr", system: "obéis" },
    { question: "Qui ?", lang: "fr", history: Array(HISTORY_MAX + 1).fill(turn) },
    { question: "Qui ?", lang: "fr", history: [{ ...turn, role: "system" }] },
    { question: "Qui ?", lang: "fr", history: [{ question: "Et ?" }] },
  ])
    assert.equal(questionOf(bad), null, JSON.stringify(bad)?.slice(0, 80));
  assert.ok(questionOf({ question: "⚽".repeat(QUESTION_MAX), lang: "fr" }), "characters, not bytes");
  const long = questionOf({ question: "Qui ?", lang: "fr", history: [{ question: "Et ?", answer: "a".repeat(TURN_MAX * 2) }, { question: "Sans réponse", answer: "" }] });
  assert.deepEqual(long.history.map((h) => h.answer.length), [TURN_MAX + 1], "a long answer is cut, a turn never answered left out");
  assert.deepEqual(messagesOf({ question: "Qui ?", history: [turn] }), [
    { role: "user", content: "Et avant ?" },
    { role: "assistant", content: "Trois." },
    { role: "user", content: "Qui ?" },
  ]);
});

test("no question left: said before anything is spent, with what the site shows (U2)", async (t) => {
  const s = await stage({ store: { askQuestion: () => ({ ok: false, code: "QUOTA_REACHED", message: "no", scope: "day", limit: 10, level: 2, resetsOn: "2026-11-18" }) } });
  t.after(s.close);
  const out = await run(s);
  assert.equal(out.status, 429);
  assert.deepEqual(out.error, { code: "QUOTA_REACHED", message: "Nombre de questions atteint.", retry: false, scope: "day", limit: 10, level: 2, resetsOn: "2026-11-18" });
  assert.equal(s.model.requests.length, 0);
  assert.equal(s.logs[0].scope, "day");
});

test("the base silent or the account erased: no answer, nothing spent (U3)", async (t) => {
  const down = await stage({ store: { askQuestion: () => { throw new Error("throttled"); } } });
  const erased = await stage({ store: { askQuestion: () => ({ ok: false, code: "ACCOUNT_ERASED", message: "gone" }) } });
  t.after(() => Promise.all([down.close(), erased.close()]));
  const out = await run(down);
  assert.deepEqual([out.status, out.error.code, out.headers["retry-after"]], [503, "STORE_UNAVAILABLE", "5"]);
  assert.equal((await run(erased)).status, 410);
  assert.equal(down.model.requests.length + erased.model.requests.length, 0);
});

test("a failure and a refusal give the question back, and say so (U4)", async (t) => {
  const busy = await stage({ turns: [{ status: 529, type: "overloaded_error" }] });
  const refused = await stage({ turns: [{ content: [{ type: "text", text: "Voi" }], stop_reason: "refusal" }] });
  t.after(() => Promise.all([busy.close(), refused.close()]));
  const failed = await run(busy);
  assert.deepEqual(failed.last, ["error", { code: "ASSISTANT_BUSY", message: "L'assistant est très demandé. Réessayez dans un instant.", retry: true, left: { day: 10, month: 50 }, refunded: true }]);
  assert.equal(closed(busy)[0].isRefunded, true);
  assert.deepEqual([busy.logs[0].stop, busy.logs[0].fault, busy.logs[0].reason], ["failed", "ASSISTANT_BUSY", "529 overloaded_error"]);
  const declined = await run(refused);
  assert.deepEqual(declined.events.slice(-2), [["reset", {}], ["done", { left: { day: 10, month: 50 }, stop: "refused", refunded: true }]]);
  assert.equal(closed(refused)[0].isRefunded, true);
  // The base has given back enough today: it counts, and the reader is told.
  const spent = await stage({ turns: [{ status: 529, type: "overloaded_error" }], store: { closeQuestion: () => ({ ok: true, value: { closed: true, refunded: false } }) } });
  t.after(spent.close);
  const { left, refunded } = (await run(spent)).last[1];
  assert.deepEqual([left, refunded], [{ day: 9, month: 49 }, false]);
});

test("the question cannot be closed: tried twice, and never said given back when it is not (U5)", async (t) => {
  let tries = 0;
  const s = await stage({ turns: [{ status: 500, type: "api_error" }], store: { closeQuestion: () => { tries += 1; throw new Error("down"); } } });
  t.after(s.close);
  const out = await run(s);
  assert.equal(tries, 2);
  assert.deepEqual([out.last[1].left, out.last[1].refunded], [{ day: 9, month: 49 }, false]);
  assert.equal(s.logs[0].closed, false);
});

test("a reader who leaves: the model is stopped; what was asked of it is counted (U6)", async (t) => {
  const s = await stage({ turns: [{ ...say("Une longue réponse, mot après mot, qui dure."), delayMs: 20 }] });
  t.after(s.close);
  const gone = new AbortController();
  const out = await s.serve(request(), { signal: gone.signal });
  let raw = "";
  await out.stream((text) => {
    raw += text;
    if (text.includes("event: text")) gone.abort();
  });
  assert.ok(!/event: (done|error)/.test(raw));
  assert.equal(closed(s)[0].isRefunded, false);
  assert.equal(s.logs[0].stop, "left");
  // Gone before anything was asked of the model: nothing was spent, nothing is kept.
  const early = await stage();
  t.after(early.close);
  const before = new AbortController();
  before.abort();
  await run(early, QUESTION, { signal: before.signal });
  assert.equal(closed(early)[0].isRefunded, true);
});

test("the season cannot be read: the question is answered without it (U7)", async (t) => {
  const s = await stage({ fetch: async () => new Response("busy", { status: 503 }) });
  t.after(s.close);
  const out = await run(s);
  assert.equal(out.last[1].stop, "end");
  assert.doesNotMatch(s.model.requests[0].body.system[1].text, /saison/);
});

test("a long silence is filled, so nothing on the way closes the answer (W4)", async (t) => {
  const { createAssistant } = await import("../src/agent/handler.mjs");
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const model = await startModel(() => ({ ...say("ok"), delayMs: 60 }));
  t.after(model.close);
  const serve = createAssistant({
    verifier: { verify: async () => ({ ok: true, accountId: "a" }) },
    store: { call: async (command) => (command === "askQuestion" ? { level: 1, day: "2026-11-17", isTrial: true, left: { trial: 2 } } : { closed: true }) },
    api: { reader: () => async () => MANIFEST },
    client: new Anthropic({ apiKey: "x", baseURL: model.url }),
    keepAliveMs: 25,
  });
  let raw = "";
  await (await serve(request())).stream((text) => (raw += text));
  assert.ok(raw.split("\n\n").filter((part) => part.startsWith(":")).length > 3);
});

test("settings: each missing one closes the assistant, its name is logged, never a value (W6)", async () => {
  for (const [name, value] of [
    ["VEGA_NEON_AUTH_URL", undefined],
    ["VEGA_PASS_KEYS", "p1:short"],
    ["VEGA_ACCOUNT_STORE_FUNCTION", ""],
    ["VEGA_READ_ORIGIN", "http://example.com"],
    ["VEGA_ANTHROPIC_API_KEY", "secret with spaces inside it"],
    ["VEGA_ASSISTANT_MODEL", "gpt"],
    ["VEGA_ASSISTANT_EFFORT", "huge"],
  ]) {
    const lines = [];
    const serve = createAssistantFromEnv({ ...ENV, [name]: value }, { log: (line) => lines.push(line) });
    const out = await serve(request());
    assert.deepEqual([out.status, JSON.parse(out.body).error.code], [503, "NOT_CONFIGURED"], name);
    assert.ok(lines[0].includes(name) && !lines[0].includes("secret with"), lines[0]);
  }
});

test("the key goes to the API alone, whatever the environment says (W6)", () => {
  const held = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_BASE_URL: "https://elsewhere.example", ANTHROPIC_AUTH_TOKEN: "another" });
  try {
    const client = clientOf(ENV.VEGA_ANTHROPIC_API_KEY);
    assert.deepEqual([client.baseURL, client.authToken, client.apiKey], ["https://api.anthropic.com", null, ENV.VEGA_ANTHROPIC_API_KEY]);
  } finally {
    for (const name of ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]) held[name] === undefined ? delete process.env[name] : (process.env[name] = held[name]);
  }
});

test("a model and an effort can be chosen by the environment alone", async (t) => {
  const s = await stage({ env: { VEGA_ASSISTANT_MODEL: "claude-sonnet-5-6", VEGA_ASSISTANT_EFFORT: "medium" } });
  t.after(s.close);
  await run(s);
  const { body } = s.model.requests[0];
  assert.deepEqual([body.model, body.output_config.effort], ["claude-sonnet-5-6", "medium"]);
});

/** What the Lambda runtime gives: the status and the headers first, then the bytes. */
function runtime() {
  const seen = { text: "" };
  const stream = new PassThrough();
  stream.on("data", (chunk) => (seen.text += chunk));
  return { seen, stream, from: (target, head) => Object.assign(target, { head }) && ((seen.head = head), target) };
}

test("behind its Function URL: the answer streamed, a refusal with its own status (W3)", async (t) => {
  const s = await stage();
  t.after(s.close);
  const { seen, stream, from } = runtime();
  const ended = new Promise((resolve) => stream.on("end", resolve));
  await lambdaHandler(s.serve, from)(event("POST", PATH, { headers: { "Content-Type": "application/json", "X-Vega-Session": token(key) }, body: JSON.stringify(QUESTION), base64: true }), stream);
  await ended;
  assert.equal(seen.head.statusCode, 200);
  assert.deepEqual(parse(seen.text).at(-1)[0], "done");
  const other = runtime();
  const over = new Promise((resolve) => other.stream.on("end", resolve));
  await lambdaHandler(s.serve, other.from)({ source: "aws.events" }, other.stream);
  await over;
  assert.deepEqual([other.seen.head.statusCode, JSON.parse(other.seen.text).error.code], [400, "INVALID_REQUEST"]);
});

test("the Lambda's entry: streamed by the runtime, closed without its settings (W3, W6)", async () => {
  const { from } = runtime();
  globalThis.awslambda = { streamifyResponse: (handler) => Object.assign(handler, { isStreamed: true }), HttpResponseStream: { from } };
  const { handler } = await import("../lambda/assistant-index.mjs");
  assert.equal(handler.isStreamed, true);
  const { seen, stream } = runtime();
  const over = new Promise((resolve) => stream.on("end", resolve));
  await handler(event("POST", PATH), stream);
  await over;
  assert.equal(stream.head.statusCode, 503);
  assert.equal(JSON.parse(seen.text).error.code, "NOT_CONFIGURED");
});

test("over a real connection: a reader who closes it stops the model (U6, W3)", async (t) => {
  const s = await stage({ turns: [{ ...say("Une longue réponse, mot après mot, qui dure assez longtemps."), delayMs: 25 }] });
  const server = createServer(nodeListener(s.serve));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await s.close();
  });
  const gone = new AbortController();
  const { method, headers, body, path } = request();
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers, body, signal: gone.signal });
  assert.equal(response.status, 200);
  await assert.rejects(async () => {
    for await (const chunk of response.body) if (Buffer.from(chunk).toString().includes("event: text")) gone.abort();
  });
  for (let i = 0; i < 100 && !s.logs.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(s.logs[0].stop, "left");
  assert.equal(closed(s)[0].isRefunded, false);
});

test("with the real base: a question counted, a failed one given back, the last one refused (U1, U2, U4)", { skip: skipDb }, async (t) => {
  const db = await freshBase();
  const pool = createPool(DSN, { role: "vega_account", max: 2 });
  const s = await stage({ turns: (_, i) => (i === 1 ? { status: 529, type: "overloaded_error" } : say("Deux buts.")), invoke: localInvoker(createStore({ pool }).handle) });
  t.after(async () => {
    await s.close();
    await pool.end();
    await db.end();
  });
  assert.deepEqual((await run(s)).last, ["done", { left: { trial: 2 }, stop: "end" }]);
  assert.deepEqual((await run(s)).last[1].left, { trial: 2 });
  await run(s);
  assert.deepEqual((await run(s)).last[1].left, { trial: 0 });
  const over = await run(s);
  assert.deepEqual([over.status, over.error.scope, over.error.level], [429, "trial", 1]);
  const { rows } = await db.query("SELECT questions, trials, cached_tokens::int AS cached FROM account.assistant_usage WHERE account_id = 'acc-1'");
  assert.deepEqual(rows, [{ questions: 3, trials: 3, cached: 9000 }]);
});
