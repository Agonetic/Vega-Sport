/**
 * The MCP server: the twelve reading tools for a subscriber's own Claude or other client, without any model on our
 * side. Streamable HTTP without sessions: each request stands alone, whatever copy of the function takes it. The SDK
 * speaks the protocol, the revision of 2026-07-28 and those of 2025; this file holds what the SDK leaves to its host:
 * who asks (a personal key, or an OAuth token when an issuer is set), what the plan opens, what is counted.
 * Failure modes: FAILURE_MODES.md, section 5.
 */
import { createMcpHandler, getOAuthProtectedResourceMetadataUrl, isJsonContentType, McpServer, readRequestBody } from "@modelcontextprotocol/server";
import { readKey } from "../../../account/src/keys.mjs";
import { keyringOf } from "../../../account/src/front.mjs";
import { createStoreClient, lambdaInvoker, StoreRefusal, StoreUnavailable } from "../../../account/src/store-client.mjs";
import { createApi } from "../tools/api.mjs";
import { runTool, TOOLS } from "../tools/index.mjs";
import { createCatalogue } from "../tools/scope.mjs";
import { createTokenVerifier, isToken } from "./tokens.mjs";

/** A call is a few hundred bytes; no client has more to say. */
export const MAX_BODY = 64 * 1024;
/** A client of the first 2025 revision may send several messages at once: each call in it counts. */
export const MAX_BATCH = 10;
const METADATA = "/.well-known/oauth-protected-resource";
const LOCAL = new Set(["localhost", "127.0.0.1"]);
const BEARER = /^Bearer +(\S+)$/i;
/** What a log line may name of a request: the rest is the caller's own text. */
const METHODS = new Set(["initialize", "notifications/initialized", "notifications/cancelled", "ping", "server/discover", "tools/list", "tools/call"]);

const INSTRUCTIONS = [
  "Données de football d'Agonetic Sport : joueurs, clubs, sélections, matchs, classements et prévisions statistiques.",
  "Les fiches demandent un identifiant : appeler d'abord rechercher, ou calendrier pour un match.",
  "Chaque résultat donne l'adresse de sa page sur Agonetic Sport (page) : la citer avec la réponse.",
  "Les prévisions sont des estimations d'un modèle. Ne jamais en tirer un conseil de pari.",
  "Quand un outil ne trouve pas une donnée, le dire au lieu de la compléter de mémoire.",
].join("\n");

const number = new Intl.NumberFormat("fr-FR");
const spent = ({ scope, limit }) =>
  scope === "hour" ? `Limite de ${number.format(limit)} appels par heure atteinte. Réessayer à l'heure suivante.` : `Limite de ${number.format(limit)} appels par mois atteinte. Elle repart le premier du mois.`;
const parisDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", dateStyle: "short" });

/** The value with the site's address in front of every page it names. */
export function withAddress(value, siteOrigin) {
  if (Array.isArray(value)) return value.map((item) => withAddress(item, siteOrigin));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "page" && typeof item === "string" && item.startsWith("/") ? siteOrigin + item : withAddress(item, siteOrigin)]));
}

function refuse(status, code, message, headers = {}) {
  return Response.json({ jsonrpc: "2.0", error: { code: -32000, message, data: { code } }, id: null }, { status, headers });
}

/**
 * The server: a web `Request` in, a `Response` out. `store`: the account store's client; `api`: createApi()'s;
 * `siteOrigin`: in front of the pages; `address`: the public address of this server, exactly as a client types it;
 * `tokens`: a verifier of access tokens, or null for personal keys alone. `clock` (whole seconds), `log`: for tests.
 */
export function createMcp({ store, api, siteOrigin, address, tokens = null, clock = () => Math.floor(Date.now() / 1000), log = () => {} }) {
  const served = new URL(address).pathname;
  const metadataUrl = tokens && getOAuthProtectedResourceMetadataUrl(new URL(address));
  const metadataPaths = tokens ? [METADATA, new URL(metadataUrl).pathname] : [];
  const catalogue = createCatalogue({ now: () => clock() * 1000 });

  /** One request's server. `extra` is what `open` below learnt of the caller. */
  function serverFor({ authInfo: { clientId: accountId, extra: { level, refusal, note } } }) {
    const server = new McpServer({ name: "agonetic-sport", title: "Agonetic Sport", version: "1.0.0", websiteUrl: siteOrigin }, { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } });
    const context = { read: api.reader({ accountId, level }), catalogue, today: parisDay.format(clock() * 1000), redistributes: true };
    for (const [name, tool] of Object.entries(TOOLS)) {
      server.registerTool(name, { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: true, openWorldHint: false } }, async (input) => {
        const say = (value, isError) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError && { isError }) });
        if (refusal) return say({ erreur: spent(refusal) }, true);
        try {
          const { ok, value } = await runTool(name, input, context);
          return say(withAddress(value, siteOrigin), !ok);
        } catch (error) {
          // A fault of ours: the SDK would hand its message to the client.
          note.reason = "exception";
          log(JSON.stringify({ service: "mcp", tool: name, fault: `${error?.name}: ${error?.message}`.slice(0, 200) }));
          return say({ erreur: "Agonetic n'a pas pu répondre. Réessayer dans un instant." }, true);
        }
      });
    }
    return server;
  }
  // `subscriptions/listen` holds a connection open for changes that never come here: refused.
  const { fetch: speak } = createMcpHandler(serverFor, { responseMode: "json", keepAliveMs: 0, maxSubscriptions: 0, logger: {} });

  const challenge = (error) => `Bearer ${[...(error ? [`error="${error}"`] : ['realm="Agonetic Sport"']), ...(metadataUrl ? [`resource_metadata="${metadataUrl}"`] : [])].join(", ")}`;
  const unknown = (error) =>
    refuse(401, error ? "KEY_INVALID" : "KEY_REQUIRED", `${error ? "Clé refusée" : "Clé attendue"} : une clé personnelle se crée dans « Mon compte » et s'envoie dans l'en-tête Authorization, jamais dans l'adresse.`, { "www-authenticate": challenge(error) });

  /** The caller behind the bearer, with `calls` tool calls counted; or the answer that refuses them. */
  async function open(bearer, calls, note) {
    const key = readKey(bearer);
    const used = { command: key ? "useMcpKey" : "useMcp", fields: { ...key, calls } };
    if (!key) {
      const found = tokens && isToken(bearer) ? await tokens.verify(bearer) : { reason: "token" };
      note.reason = found.reason;
      if (found.reason === "unavailable") return refuse(503, "AUTH_UNAVAILABLE", "Connexion momentanément indisponible.", { "retry-after": "30" });
      if (found.reason) return unknown("invalid_token");
      used.fields.accountId = found.accountId;
    }
    try {
      const { accountId, level } = await store.call(used.command, used.fields);
      return { accountId, level, refusal: null };
    } catch (error) {
      if (error instanceof StoreUnavailable) {
        note.reason = "store";
        return refuse(503, "STORE_UNAVAILABLE", "Service momentanément indisponible.", { "retry-after": "5" });
      }
      if (!(error instanceof StoreRefusal)) throw error;
      note.reason = error.code;
      if (error.code === "KEY_INVALID" || error.code === "ACCOUNT_ERASED") return unknown("invalid_token");
      if (error.code === "LEVEL_REQUIRED") return refuse(403, "LEVEL_REQUIRED", `Le serveur MCP d'Agonetic Sport demande l'offre Pro : ${siteOrigin}/offres`);
      // The key is good and the plan opens the server: the model is told, in the call's own answer.
      if (error.code === "QUOTA_REACHED") return { refusal: error.details };
      throw error;
    }
  }

  async function answer(request, note) {
    const path = new URL(request.url).pathname;
    if (metadataPaths.includes(path)) {
      note.route = METADATA;
      if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "METHOD_NOT_ALLOWED", "Méthode non permise.", { allow: "GET, HEAD" });
      const metadata = { resource: address, authorization_servers: [tokens.issuer], bearer_methods_supported: ["header"], resource_name: "Agonetic Sport", resource_documentation: `${siteOrigin}/offres` };
      return Response.json(metadata, { headers: { "access-control-allow-origin": "*" } });
    }
    if (path !== served) return refuse(404, "NOT_FOUND", "Adresse inconnue.");
    note.route = served;
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== siteOrigin) return refuse(403, "ORIGIN_REFUSED", "Origine non autorisée.");
    const bearer = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!bearer) return unknown();
    if (request.method !== "POST") return refuse(405, "METHOD_NOT_ALLOWED", "Méthode non permise.", { allow: "POST" });
    if (!isJsonContentType(request.headers.get("content-type"))) return refuse(415, "UNSUPPORTED_MEDIA_TYPE", "Corps JSON attendu.");
    const { tooLarge, text } = await readRequestBody(request, MAX_BODY);
    if (tooLarge) return refuse(413, "BODY_TOO_LARGE", "Corps trop volumineux.");
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }, { status: 400 });
    }
    const messages = Array.isArray(body) ? body : [body];
    if (messages.length > MAX_BATCH) return refuse(400, "BATCH_TOO_LARGE", `${MAX_BATCH} messages au plus par envoi.`);
    const calls = messages.filter((message) => message?.method === "tools/call");
    note.rpc = messages.length > 1 ? "batch" : METHODS.has(body?.method) ? body.method : "other";
    if (calls.length) note.tools = calls.map((call) => (Object.hasOwn(TOOLS, call.params?.name ?? "") ? call.params.name : "?"));

    const caller = await open(bearer, calls.length, note);
    if (caller instanceof Response) return caller;
    // The bearer stops here: nothing past this line holds it.
    const authInfo = { token: "", clientId: caller.accountId ?? "", scopes: [], extra: { level: caller.level, refusal: caller.refusal, note } };
    return speak(new Request(request.url, { method: "POST", headers: withoutBearer(request.headers), body: text }), { parsedBody: body, authInfo });
  }

  return async function serve(request) {
    const started = Date.now();
    const note = { route: "unmatched" };
    let out;
    try {
      out = await answer(request, note);
    } catch {
      note.reason = "exception";
      out = refuse(500, "INTERNAL", "Erreur interne.");
    }
    const headers = new Headers(out.headers);
    // The SDK answers a 2025 client as an event stream, complete here: the connection is the function's business.
    headers.delete("connection");
    headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    // Never the key, the token, the account or what was asked (M13).
    log(JSON.stringify({ service: "mcp", method: request.method.slice(0, 10), ...note, status: out.status, ms: Date.now() - started }));
    return new Response(request.method === "HEAD" ? null : out.body, { status: out.status, headers });
  };
}

function withoutBearer(headers) {
  const kept = new Headers(headers);
  for (const name of ["authorization", "cookie", "content-length"]) kept.delete(name);
  return kept;
}

/** An address of ours: https (http on this machine only), nothing after its path. */
function addressOf(text, { isOrigin = false } = {}) {
  const url = new URL(text);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && LOCAL.has(url.hostname)))) throw new Error("not an https address");
  if (text !== (isOrigin ? url.origin : url.origin + url.pathname) || (!isOrigin && text.endsWith("/"))) throw new Error("not an exact address");
  return text;
}

/**
 * The server from its environment (README.md, « The settings »). A missing or invalid one makes every request answer
 * 503 NOT_CONFIGURED, and the cold start logs its name, never its value. `deps`: { invoke, fetch, fetchJwks, clock, log }
 * for tests.
 */
export function createMcpFromEnv(env, deps = {}) {
  const log = deps.log ?? (() => {});
  const problems = [];
  const attempt = (name, make) => {
    try {
      return make();
    } catch {
      problems.push(name);
      return null;
    }
  };
  const clock = deps.clock && { clock: deps.clock };
  const keyring = attempt("VEGA_PASS_KEYS", () => keyringOf(env));
  const invoke = attempt("VEGA_ACCOUNT_STORE_FUNCTION", () => {
    const invoker = lambdaInvoker({ functionName: env.VEGA_ACCOUNT_STORE_FUNCTION });
    return deps.invoke ?? invoker;
  });
  const readOrigin = attempt("VEGA_READ_ORIGIN", () => addressOf(env.VEGA_READ_ORIGIN, { isOrigin: true }));
  const siteOrigin = attempt("VEGA_SITE_ORIGIN", () => addressOf(env.VEGA_SITE_ORIGIN, { isOrigin: true }));
  const address = attempt("VEGA_MCP_ADDRESS", () => addressOf(env.VEGA_MCP_ADDRESS));
  const issuer = env.VEGA_MCP_ISSUER ? attempt("VEGA_MCP_ISSUER", () => addressOf(env.VEGA_MCP_ISSUER.replace(/\/$/, "")) && env.VEGA_MCP_ISSUER) : null;
  if (problems.length) {
    log(JSON.stringify({ service: "mcp", configuration: "incomplete", problems }));
    return async () => refuse(503, "NOT_CONFIGURED", "Service non configuré.");
  }
  return createMcp({
    store: createStoreClient(invoke),
    api: createApi({ origin: readOrigin, keyring, ...(deps.fetch && { fetch: deps.fetch }), ...clock }),
    siteOrigin,
    address,
    tokens: issuer && createTokenVerifier({ issuer, address, fetch: deps.fetchJwks, ...clock }),
    ...clock,
    log,
  });
}
