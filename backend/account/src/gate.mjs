/**
 * The gate: the decision taken on every request at the entry of the CDN, before the
 * shared cache is consulted. A reserved read is let through only with a valid pass of a
 * sufficient level; its answer is then the cached one, shared by every allowed account.
 * Pure. In production a CloudFront function takes the same decision (infra/aws/api.yaml, EdgeGate:
 * its runtime imports nothing of ours); test/edge-gate.test.mjs asks both the same questions. Failure modes: FAILURE_MODES.md, section 2.
 */
import { verifyPass } from "./pass.mjs";

/** The header a pass travels in. Not Authorization: the CDN signs its requests to the
 * origin with it. In no cache key and no origin request policy. */
export const PASS_HEADER = "x-vega-pass";
const TOKEN = /^[A-Za-z0-9_.-]+$/;
// Segments of a rule: a name, or `*` for exactly one segment (an id), never the first nor the last.
const PREFIX = /^\/[a-z0-9][a-z0-9._-]*((\/\*)?\/[a-z0-9][a-z0-9._-]*)*$/;
const PARAM = /^[A-Za-z][A-Za-z0-9_-]*$/;

// The read API's CORS headers (infra/aws/transport.mjs), with the pass among the headers a
// page may send; test/gate.test.mjs keeps the two together.
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "If-None-Match, If-Modified-Since, Content-Type, X-Vega-Pass",
  "access-control-expose-headers": "ETag, Content-Length, Cache-Control, Age, X-Cache, X-Data-Source, Server-Timing, Retry-After, X-Amzn-ErrorType",
};
const respond = (status, error) => ({
  action: "respond",
  status,
  headers: { ...cors, "cache-control": "no-store", ...(error ? { "content-type": "application/json; charset=utf-8" } : { "access-control-max-age": "7200" }) },
  body: error ? JSON.stringify({ ok: false, available: false, error }) : "",
});

/**
 * The path a rule is compared with: lower case, percent-encoded letters decoded, empty
 * segments and a trailing slash dropped. Null when it cannot be read safely: a `.` or `..`
 * segment, an encoded slash, backslash or percent sign, a control character, an invalid
 * escape, a query or a fragment.
 */
export function normalisePath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || /[?#\\]/.test(path) || /%(2f|5c|25)/i.test(path)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  // A space too: the origin's URL parser drops one at the end, and would serve the read next to the one judged here.
  if (/[\u0000-\u0020\u007f\\?#]/.test(decoded)) return null;
  const segments = decoded.toLowerCase().split("/").filter(Boolean);
  // The origin refuses dot segments (infra/aws/transport.mjs); resolving them here would
  // let the gate and the origin disagree on which read is asked.
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  return "/" + segments.join("/");
}

/**
 * The rules checked and ordered. Throws on a rule that could be misread: an unknown level, a prefix
 * named twice under the same condition, a prefix that is not already normal. `query`: the rule
 * applies only when one of these parameters is present, whatever its value and its case. `free`: until
 * which second the rule does not apply, its read being everyone's.
 */
export function compileRules(rules) {
  if (!Array.isArray(rules)) throw new Error("rules: a list required");
  const seen = new Set();
  const compiled = rules.map((rule) => {
    const { prefix, level, query, free } = rule ?? {};
    if (typeof prefix !== "string" || !PREFIX.test(prefix) || normalisePath(prefix) !== prefix) throw new Error(`invalid prefix: ${prefix}`);
    if (level !== 2 && level !== 3) throw new Error(`invalid level for ${prefix}: ${level}`);
    if (query !== undefined && !(Array.isArray(query) && query.length && query.every((name) => typeof name === "string" && PARAM.test(name)))) throw new Error(`invalid query for ${prefix}`);
    if (free !== undefined && !(Number.isInteger(free) && free > 0)) throw new Error(`invalid free time for ${prefix}`);
    const key = `${prefix}${query ? "?" : ""}`;
    if (seen.has(key)) throw new Error(`prefix named twice: ${key}`);
    seen.add(key);
    return { prefix, level, parts: prefix.slice(1).split("/"), query: query ? query.map((name) => name.toLowerCase()) : null, free: free ?? null };
  });
  // Longest first; a rule with a condition before the same path without one.
  return compiled.sort((a, b) => b.parts.length - a.parts.length || Number(!a.query) - Number(!b.query) || (a.prefix < b.prefix ? -1 : 1));
}

/**
 * The minimum level of a normalised path: the most specific rule that matches whole segments.
 * `params`: the names of the request's query parameters. A name that cannot be decoded counts as
 * every condition: a doubt never lowers the level. `now`, in seconds: without it, no rule is lifted.
 */
export function minimumLevel(path, rules, params = [], now = Number.NaN) {
  const parts = path.split("/").slice(1);
  let names;
  for (const { level, parts: wanted, query, free } of rules) {
    if (wanted.length > parts.length || !wanted.every((part, i) => part === "*" || part === parts[i])) continue;
    if (free && Number.isFinite(now) && now < free) continue;
    if (!query) return level;
    names ??= params.map(paramName);
    if (names.some((name) => name === null || query.includes(name))) return level;
  }
  return 0;
}

/** A parameter's name as the origin reads it, lower case; null when it cannot be decoded. */
function paramName(name) {
  try {
    return decodeURIComponent(String(name).replace(/\+/g, " ")).toLowerCase();
  } catch {
    return null;
  }
}

/** A pass that names a match opens what is under it as Plus does. Ids are compared as paths are: lower case. */
const WEEKLY_LEVEL = 2;
const opens = (match, path) => Boolean(match) && path.startsWith(`/api/matches/${match.toLowerCase()}/`);

/** The one token of the pass header, or null. */
function heldToken(headers) {
  const value = headers?.[PASS_HEADER];
  // As sent, spaces included: two spellings of one pass would count as two (P14).
  return typeof value === "string" && TOKEN.test(value) ? value : null;
}

/**
 * `request`: { method, path, params, headers } with lower-case header names; `params`: the names of
 * the query parameters, as sent.
 * `{ action: "forward", level, minimum }`: let through; `level` is the verified level (0
 * without a valid pass). `{ action: "respond", status, headers, body }`: answered here, the
 * origin is not called.
 */
export function decide(request, { rules, keyring, now }) {
  const { method, path, params, headers } = request ?? {};
  const normal = normalisePath(path);
  if (normal === null || typeof method !== "string") return respond(400, { code: "INVALID_PATH", message: "Chemin invalide.", retry: false });
  if (method === "OPTIONS") return respond(204);
  const minimum = minimumLevel(normal, rules, Array.isArray(params) ? params : [], now);
  const token = heldToken(headers);
  const pass = token ? verifyPass(token, keyring, now) : null;
  const level = pass?.ok ? pass.level : 0;
  if (level >= minimum || (minimum === WEEKLY_LEVEL && pass?.ok && opens(pass.match, normal))) return { action: "forward", level, minimum };
  if (pass?.ok) return respond(403, { code: "LEVEL_REQUIRED", message: "Offre insuffisante.", retry: false, minimumLevel: minimum, level });
  const expired = pass?.reason === "expired";
  return respond(401, { code: !token ? "PASS_REQUIRED" : expired ? "PASS_EXPIRED" : "PASS_INVALID", message: "Connexion requise.", retry: expired, minimumLevel: minimum });
}
