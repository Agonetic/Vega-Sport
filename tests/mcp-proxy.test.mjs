// The site's relay of the MCP server, dashboard/frontend/src/server/mcp-proxy.js (docs/COMPTES_SITE.md, section 16).
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_BODY, handleMcpRequest } from "../dashboard/frontend/src/server/mcp-proxy.js";

const UPSTREAM = "https://abc.lambda-url.us-east-2.on.aws";
const SITE = "https://app.agonetic.com";
const CALL = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

async function send(path, { method = "POST", headers = {}, body = method === "GET" ? undefined : CALL, answer = () => Response.json({ ok: true }), features = { mcp: true }, upstream = UPSTREAM, ...rest } = {}) {
  const calls = [];
  const response = await handleMcpRequest(new Request(`${SITE}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body }), {
    features,
    upstream,
    fetch: async (url, init) => {
      calls.push({ url, ...init, headers: Object.fromEntries(init.headers) });
      return answer(init);
    },
    ...rest,
  });
  return { response, calls };
}

test("M2 the client's bearer and protocol go up; the site's cookies and addresses do not", async () => {
  const { response, calls } = await send("/mcp", {
    headers: { authorization: "Bearer agonetic_x", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list", origin: SITE, cookie: "session=secret", "x-forwarded-for": "203.0.113.9", "user-agent": "client" },
  });
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, `${UPSTREAM}/mcp`);
  assert.equal(calls[0].body, CALL);
  assert.deepEqual(Object.keys(calls[0].headers).sort(), ["accept", "authorization", "content-type", "mcp-method", "mcp-protocol-version", "origin"]);
});

test("M3 the refusal keeps its WWW-Authenticate, whatever name the Function URL gave it", async () => {
  const challenge = `Bearer realm="Agonetic Sport", resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`;
  for (const name of ["x-amzn-Remapped-WWW-Authenticate", "www-authenticate"]) {
    const { response } = await send("/mcp", { answer: () => Response.json({}, { status: 401, headers: { [name]: challenge, "x-amzn-requestid": "1", "set-cookie": "a=b" } }) });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), challenge);
    assert.deepEqual([...response.headers.keys()].filter((key) => /amzn|cookie/.test(key)), []);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("M4 off, or on another address: 404, and nobody is asked", async () => {
  for (const [path, more] of [["/mcp", { features: { mcp: false } }], ["/mcp", { upstream: null }], ["/.well-known/oauth-protected-resource/autre", { method: "GET" }]]) {
    const { response, calls } = await send(path, more);
    assert.deepEqual([response.status, calls.length], [404, 0], path);
  }
  const { calls } = await send("/.well-known/oauth-protected-resource/mcp", { method: "GET" });
  assert.equal(calls[0].url, `${UPSTREAM}/.well-known/oauth-protected-resource/mcp`);
});

test("M5 a huge body is refused; a server that is down or too long is said so", async () => {
  const huge = await send("/mcp", { body: "x".repeat(MAX_BODY + 1) });
  assert.deepEqual([huge.response.status, huge.calls.length], [413, 0]);
  const down = await send("/mcp", { answer: () => Promise.reject(new TypeError("fetch failed")) });
  assert.equal(down.response.status, 502);
  const slow = await send("/mcp", { timeoutMs: 20, answer: ({ signal }) => new Promise((_, fail) => {
    // The time limit's own timer does not keep this process alive.
    const alive = setInterval(() => {}, 1000);
    signal.addEventListener("abort", () => (clearInterval(alive), fail(signal.reason)));
  }) });
  assert.equal(slow.response.status, 502);
});

test("M6 an answer without a body stays one (a notification's 202)", async () => {
  const { response } = await send("/mcp", { answer: () => new Response(null, { status: 202 }) });
  assert.deepEqual([response.status, await response.text()], [202, ""]);
});
