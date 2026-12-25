/**
 * The assistant's request: POST /assistant/ask (README.md, The assistant's request). The session is verified, the
 * question is taken from the account's quota before anything is spent, the answer is streamed, and the question is
 * closed whatever happened, given back when nothing was answered. No question, no answer and no account in any log.
 * Failure modes: FAILURE_MODES.md, sections 2 and 4.
 */
import Anthropic from "@anthropic-ai/sdk";
import { QUESTION_MAX } from "../../../../dashboard/shared/assistant-plans.js";
import { keyringOf } from "../../../account/src/front.mjs";
import { createSessionVerifier } from "../../../account/src/session.mjs";
import { createStoreClient, lambdaInvoker, StoreRefusal, StoreUnavailable } from "../../../account/src/store-client.mjs";
import { createApi } from "../tools/api.mjs";
import { runTool } from "../tools/index.mjs";
import { createCatalogue } from "../tools/scope.mjs";
import { answerQuestion } from "./loop.mjs";
import { LANGS, systemOf } from "./prompt.mjs";

export const PATH = "/assistant/ask";
/** Chosen on the fifty questions of eval/: as right as Opus 5.6 there, for half its price (README.md). */
export const DEFAULT_MODEL = "claude-sonnet-5-6";
export const DEFAULT_EFFORT = "low";
/** The earlier turns a question may carry, and the characters read of each of their texts. */
export const HISTORY_MAX = 6;
export const TURN_MAX = 4000;
const MAX_BODY = 128 * 1024;
const KEEP_ALIVE_MS = 10_000;
const JSON_TYPE = /^application\/json\s*(;.*)?$/i;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** status, retry, message, by code. */
const CODES = {
  INVALID_REQUEST: [400, false, "Requête invalide."],
  NOT_FOUND: [404, false, "Route inconnue."],
  METHOD_NOT_ALLOWED: [405, false, "Méthode non permise."],
  UNSUPPORTED_MEDIA_TYPE: [415, false, "Corps JSON attendu."],
  BODY_TOO_LARGE: [413, false, "Corps trop volumineux."],
  INVALID_JSON: [400, false, "JSON invalide."],
  SESSION_REQUIRED: [401, false, "Session requise."],
  SESSION_EXPIRED: [401, true, "Session expirée."],
  SESSION_INVALID: [401, false, "Session invalide."],
  AUTH_UNAVAILABLE: [503, true, "Connexion momentanément indisponible."],
  QUOTA_REACHED: [429, false, "Nombre de questions atteint."],
  ACCOUNT_ERASED: [410, false, "Ce compte a été supprimé."],
  STORE_UNAVAILABLE: [503, true, "Comptes momentanément indisponibles."],
  NOT_CONFIGURED: [503, false, "Assistant non configuré."],
  INTERNAL: [500, false, "Erreur interne."],
  // In the stream, once the answer has begun.
  ASSISTANT_BUSY: [503, true, "L'assistant est très demandé. Réessayez dans un instant."],
  ASSISTANT_UNAVAILABLE: [503, false, "L'assistant est momentanément fermé."],
  ASSISTANT_TIMEOUT: [504, true, "La réponse a pris trop de temps. Réessayez."],
  ASSISTANT_NO_ANSWER: [502, true, "L'assistant n'a pas pu répondre. Réessayez."],
};
const SESSION_CODES = { missing: "SESSION_REQUIRED", expired: "SESSION_EXPIRED", unavailable: "AUTH_UNAVAILABLE" };
const BASE_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const STREAM_HEADERS = { ...BASE_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" };

const faultOf = (code, details = {}) => ({ code, message: CODES[code][2], retry: CODES[code][1], ...details });
const failure = (code, { headers = {}, details } = {}) => ({
  status: CODES[code][0],
  headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8", ...headers },
  body: JSON.stringify({ ok: false, error: faultOf(code, details) }),
});

const isText = (value) => typeof value === "string" && value.isWellFormed();
const isRecord = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
const cut = (text) => (text.length > TURN_MAX ? `${text.slice(0, TURN_MAX).toWellFormed()}…` : text);

/** The body's question, or null: { question, history, lang }. */
export function questionOf(body) {
  if (!isRecord(body, ["question", "history", "lang"])) return null;
  const { question, history = [], lang } = body;
  if (!isText(question) || !question.trim() || [...question.trim()].length > QUESTION_MAX || !LANGS.includes(lang)) return null;
  if (!Array.isArray(history) || history.length > HISTORY_MAX) return null;
  if (!history.every((turn) => isRecord(turn, ["question", "answer"]) && isText(turn.question) && isText(turn.answer))) return null;
  // A turn that was never answered says nothing, and the API refuses an empty text.
  const answered = history.map((turn) => ({ question: cut(turn.question.trim()), answer: cut(turn.answer.trim()) })).filter((turn) => turn.question && turn.answer);
  return { question: question.trim(), history: answered, lang };
}

/** The conversation as the API takes it. The earlier answers are the browser's word: they can only mislead their own reader. */
export const messagesOf = ({ question, history }) => [
  ...history.flatMap((turn) => [
    { role: "user", content: turn.question },
    { role: "assistant", content: turn.answer },
  ]),
  { role: "user", content: question },
];

/**
 * `verifier`: createSessionVerifier; `store`: createStoreClient; `api`: createApi; `client`: the Anthropic client;
 * `clock`: whole seconds; `limits`: the loop's, for tests. Gives `serve({ method, path, headers, body }, { signal })`,
 * with lower-case header names and the body's bytes: { status, headers, body } or { status, headers, stream(write) }.
 */
export function createAssistant({ verifier, store, api, client, model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, catalogue = createCatalogue(), clock = () => Math.floor(Date.now() / 1000), log = () => {}, limits, keepAliveMs = KEEP_ALIVE_MS }) {
  /** The question closed: { closed, refunded } as the base says it. Sent twice at most, since a lost one keeps a question that was to be given back. */
  async function close(accountId, asked, { isRefunded, usage }) {
    const counted = { input: usage.input + usage.written, cached: usage.cached, output: usage.output };
    for (let i = 0; i < 2; i += 1) {
      try {
        return await store.call("closeQuestion", { accountId, day: asked.day, isTrial: asked.isTrial, isRefunded, usage: counted });
      } catch (error) {
        if (!(error instanceof StoreUnavailable)) break;
      }
    }
    return { closed: false, refunded: false };
  }

  async function respond({ accountId, asked, question, signal, note, started }, write) {
    const send = (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // First bytes at once: what stands between the function and the reader sends nothing on before them.
    write(": vega\n\n");
    const beat = setInterval(() => write(": …\n\n"), keepAliveMs);
    let outcome;
    try {
      const read = api.reader({ accountId, level: asked.level, signal });
      const today = new Date(clock() * 1000).toISOString().slice(0, 10);
      // The current season helps, and its absence stops nothing.
      const season = (await catalogue(read).catch(() => null))?.defaultSeason ?? null;
      const context = { read, catalogue, today, redistributes: false };
      outcome = await answerQuestion({
        client,
        model,
        effort,
        system: systemOf({ today, season, lang: question.lang, level: asked.level }),
        messages: messagesOf(question),
        run: (name, input) => runTool(name, input, context),
        emit: send,
        signal,
        ...(limits && { limits }),
      });
    } catch (error) {
      outcome = { stop: "failed", fault: "INTERNAL", reason: error?.name ?? "Error", hasText: true, usage: { input: 0, written: 0, cached: 0, output: 0 }, tools: [], turns: 0, models: [] };
    }
    const { stop, fault, reason, usage, tools, turns, models, faults, cutLinks } = outcome;
    // A reader who leaves pays for what was already asked of the model: otherwise asking and leaving would be free, for ever.
    const isFree = stop === "left" && !turns && !usage.output && !usage.input;
    const isRefunded = stop === "failed" || stop === "refused" || isFree;
    // The base has the last word: it gives back so many a day of those that cost something.
    const { closed: isClosed, refunded } = await close(accountId, asked, { isRefunded, usage });
    clearInterval(beat);
    const left = refunded ? Object.fromEntries(Object.entries(asked.left).map(([limit, n]) => [limit, n + 1])) : asked.left;
    if (stop === "failed") {
      if (fault === "INTERNAL") send("reset", {});
      send("error", faultOf(fault, { left, refunded }));
    } else if (stop !== "left") send("done", { left, stop, ...(stop === "refused" && { refunded }) });
    log(JSON.stringify({ ...note, status: 200, ms: Date.now() - started, stop, ...(fault && { fault }), ...(reason && { reason }), ...(faults && { faults }), ...(cutLinks && { cutLinks }), ...(!isClosed && { closed: false }), level: asked.level, turns, tools, tokens: usage, models }));
  }

  async function decide({ method, path, headers, body }, signal, note, started) {
    if (typeof method !== "string" || typeof path !== "string") return failure("INVALID_REQUEST");
    if (path !== PATH) return failure("NOT_FOUND");
    note.route = PATH;
    if (method !== "POST") return failure("METHOD_NOT_ALLOWED", { headers: { allow: "POST" } });
    if (!JSON_TYPE.test(headers["content-type"] ?? "")) return failure("UNSUPPORTED_MEDIA_TYPE");
    if (body.length > MAX_BODY) return failure("BODY_TOO_LARGE");

    const session = await verifier.verify(headers["x-vega-session"]);
    if (!session.ok) {
      note.reason = session.reason;
      return failure(SESSION_CODES[session.reason] ?? "SESSION_INVALID");
    }
    const { accountId } = session;
    let value;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return failure("INVALID_JSON");
    }
    const question = questionOf(value);
    if (!question) return failure("INVALID_REQUEST");

    let asked;
    try {
      asked = await store.call("askQuestion", { accountId });
    } catch (error) {
      if (!(error instanceof StoreRefusal)) {
        if (error instanceof StoreUnavailable) return failure("STORE_UNAVAILABLE", { headers: { "retry-after": "5" } });
        throw error;
      }
      note.reason = error.code;
      if (error.code === "ACCOUNT_ERASED") return failure("ACCOUNT_ERASED");
      if (error.code !== "QUOTA_REACHED") return failure("INTERNAL");
      const { scope, limit, level, resetsOn } = error.details;
      note.scope = scope;
      return failure("QUOTA_REACHED", { details: { scope, ...(limit !== undefined && { limit }), level, ...(resetsOn && { resetsOn }) } });
    }
    return { status: 200, headers: STREAM_HEADERS, stream: (write) => respond({ accountId, asked, question, signal, note, started }, write) };
  }

  return async function serve(request, { signal = null } = {}) {
    const started = Date.now();
    const note = { route: "unmatched" };
    let out;
    try {
      out = await decide(request, signal, note, started);
    } catch (error) {
      note.reason = error?.name ?? "Error";
      out = failure("INTERNAL");
    }
    if (!out.stream) log(JSON.stringify({ ...note, status: out.status, ms: Date.now() - started }));
    return out;
  };
}

/**
 * The client of the API, on this key and this address alone: the SDK would otherwise also read the environment's own
 * ANTHROPIC_ variables, and could send the key elsewhere. The key's value is never said. `more`: for tests.
 */
export function clientOf(apiKey, more = {}) {
  if (typeof apiKey !== "string" || !/^\S{20,}$/.test(apiKey)) throw new Error("a key is expected");
  return new Anthropic({ apiKey, authToken: null, baseURL: "https://api.anthropic.com", ...more });
}
const oneOf = (value, isValid, what) => {
  if (!isValid(value)) throw new Error(what);
  return value;
};

/**
 * The assistant from its environment (README.md, The settings). A missing or invalid setting makes every request
 * answer 503 NOT_CONFIGURED, and the cold start logs its name. `deps`: { invoke, fetchJwks, fetch, anthropic, clock, log, limits } for tests.
 */
export function createAssistantFromEnv(env, deps = {}) {
  const log = deps.log ?? (() => {});
  const problems = [];
  const attempt = (name, make) => {
    try {
      return make();
    } catch (error) {
      problems.push(`${name}: ${error.message}`);
      return null;
    }
  };
  const timed = deps.clock && { clock: deps.clock };
  const verifier = attempt("VEGA_NEON_AUTH_URL", () => createSessionVerifier({ authUrl: env.VEGA_NEON_AUTH_URL, ...(deps.fetchJwks && { fetchJwks: deps.fetchJwks }), ...timed }));
  const keyring = attempt("VEGA_PASS_KEYS", () => keyringOf(env));
  const api = attempt("VEGA_READ_ORIGIN", () => createApi({ origin: env.VEGA_READ_ORIGIN, keyring, ...(deps.fetch && { fetch: deps.fetch }), ...timed }));
  const invoke = attempt("VEGA_ACCOUNT_STORE_FUNCTION", () => {
    const invoker = lambdaInvoker({ functionName: env.VEGA_ACCOUNT_STORE_FUNCTION });
    return deps.invoke ?? invoker;
  });
  const client = attempt("VEGA_ANTHROPIC_API_KEY", () => clientOf(env.VEGA_ANTHROPIC_API_KEY, deps.anthropic));
  const model = attempt("VEGA_ASSISTANT_MODEL", () => oneOf(env.VEGA_ASSISTANT_MODEL || DEFAULT_MODEL, (id) => /^claude-[a-z0-9-]+$/.test(id), "a model's identifier is expected"));
  const effort = attempt("VEGA_ASSISTANT_EFFORT", () => oneOf(env.VEGA_ASSISTANT_EFFORT || DEFAULT_EFFORT, (level) => EFFORTS.includes(level), `one of ${EFFORTS.join(", ")}`));
  if (problems.length) {
    log(JSON.stringify({ configuration: "incomplete", problems }));
    return async () => failure("NOT_CONFIGURED");
  }
  return createAssistant({ verifier, store: createStoreClient(invoke), api, client, model, effort, ...timed, log, ...(deps.limits && { limits: deps.limits }) });
}
