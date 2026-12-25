/**
 * The MCP server on the site's own address (backend/assistant/README.md): app/mcp/route.js and
 * app/.well-known/oauth-protected-resource. A client's request goes to VEGA_MCP_ORIGIN and its answer comes back, whole.
 * Not a rewrite of next.config.mjs, for two reasons: the site's cookies would leave with it, and a Lambda Function URL
 * gives `WWW-Authenticate` another name, by which an OAuth client would never find where to sign in. Nothing is read,
 * kept or logged here. Tests: tests/mcp-proxy.test.mjs.
 */
import { MCP_PATHS } from "../services/account-switch.js";
import { readBounded } from "./feedback.js";

/** The server's own bound (backend/assistant/src/mcp/server.mjs, MAX_BODY). */
export const MAX_BODY = 64 * 1024;
const TIMEOUT_MS = 35_000;
/** What the server reads of a request: its bearer, its origin and the protocol's own headers. Never a cookie. */
const ASKED =
  /^(?:accept|authorization|content-type|last-event-id|origin|mcp-[a-z0-9-]+)$/;
const ANSWERED =
  /^(?:access-control-[a-z-]+|allow|content-type|retry-after|www-authenticate|mcp-[a-z0-9-]+)$/;
const RENAMED = "x-amzn-remapped-www-authenticate";
const BASE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

const refuse = (status, code, message) =>
  Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32000, message, data: { code } },
      id: null,
    },
    { status, headers: BASE },
  );

/** `features`: accountFeatures(); `upstream`: mcpOrigin(). */
export async function handleMcpRequest(
  request,
  { features, upstream, fetch: ask = globalThis.fetch, timeoutMs = TIMEOUT_MS },
) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if (!features?.mcp || !upstream || !MCP_PATHS.includes(path))
    return refuse(404, "NOT_FOUND", "Adresse inconnue.");
  const isBodiless = request.method === "GET" || request.method === "HEAD";
  const body = isBodiless ? undefined : await readBounded(request, MAX_BODY);
  if (body === null)
    return refuse(413, "BODY_TOO_LARGE", "Corps trop volumineux.");
  let response, bytes;
  try {
    response = await ask(`${upstream}${path}`, {
      method: request.method,
      headers: [...request.headers].filter(([name]) => ASKED.test(name)),
      body: body || undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(request.signal ? [request.signal] : []),
      ]),
    });
    bytes = await response.arrayBuffer();
  } catch {
    return refuse(502, "MCP_UNREACHABLE", "Le serveur ne répond pas.");
  }
  const headers = new Headers(BASE);
  for (const [name, value] of response.headers)
    if (ANSWERED.test(name)) headers.set(name, value);
  const renamed = response.headers.get(RENAMED);
  if (renamed && !headers.has("www-authenticate"))
    headers.set("www-authenticate", renamed);
  return new Response(bytes.byteLength ? bytes : null, {
    status: response.status,
    headers,
  });
}
