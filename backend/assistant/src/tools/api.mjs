/**
 * The tools' one way to Agonetic's data: the public read API, through CloudFront, with a pass signed at the
 * reader's own level. The gate before the cache (backend/account/src/gate.mjs) therefore refuses a reserved
 * read here exactly as it does in a browser: no tool can open what the plan does not. Failure modes:
 * FAILURE_MODES.md, section 1.
 */
import { passTimes, signPass } from "../../../account/src/pass.mjs";

/** The largest answer read (a nation's page is 157 KB, a club's season 330 KB). */
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const PATH = /^\/api\/[a-z0-9/_-]+$/i;

/** Why a read gave nothing: `kind` is not_found, reserved, busy or invalid. */
export class ReadRefusal extends Error {
  constructor(kind, { level = null } = {}) {
    super(kind);
    this.kind = kind;
    this.level = level;
  }
}

const KINDS = { 400: "invalid", 401: "reserved", 403: "reserved", 404: "not_found" };

/** The body as text, or null past the limit. */
async function bounded(response, limit) {
  if (Number(response.headers.get("content-length") ?? 0) > limit) {
    await response.body?.cancel();
    return null;
  }
  const parts = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) return null;
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString("utf8");
}

/**
 * `origin`: the read API's address (CloudFront); `keyring`: the pass keys. `reader({ accountId, level })` gives the
 * `read(path, params)` of one person. `fetch`, `clock` (whole seconds): for tests.
 */
export function createApi({ origin, keyring, fetch: ask = fetch, clock = () => Math.floor(Date.now() / 1000), timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES }) {
  const base = new URL(origin);
  if (base.origin !== origin || !(base.protocol === "https:" || ["localhost", "127.0.0.1"].includes(base.hostname))) throw new Error("not an exact https origin");

  async function once(url, pass, signal) {
    const limit = AbortSignal.timeout(timeoutMs);
    let response, text;
    try {
      response = await ask(url, { headers: { accept: "application/json", "x-vega-pass": pass }, redirect: "error", signal: signal ? AbortSignal.any([signal, limit]) : limit });
      text = await bounded(response, maxBytes);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ReadRefusal("busy");
    }
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: an edge page, or an answer past the limit.
    }
    if (response.ok && body) return body;
    const level = Number(body?.error?.minimumLevel);
    throw new ReadRefusal(response.ok ? "busy" : (KINDS[response.status] ?? "busy"), { level: Number.isInteger(level) ? level : null });
  }

  return {
    reader({ accountId, level, signal = null }) {
      return async function read(path, params = {}) {
        if (!PATH.test(path)) throw new ReadRefusal("invalid");
        const url = new URL(path, base);
        for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
        url.searchParams.sort();
        const pass = signPass({ accountId, level, ...passTimes(clock()) }, keyring);
        try {
          return await once(url, pass, signal);
        } catch (error) {
          // A publication that changed under the read (409), or a cold base (503): once more.
          if (!(error instanceof ReadRefusal) || error.kind !== "busy") throw error;
          return once(url, pass, signal);
        }
      };
    },
  };
}
