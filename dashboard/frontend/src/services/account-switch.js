/**
 * The accounts' feature switch (VI-38). Doc: docs/COMPTES_SITE.md, section 1.
 *
 * Server side, `accountFeatures(env)` reads the three settings on every call:
 *   NEON_AUTH_BASE_URL       Neon Auth's URL (https; http for a local stand-in on localhost only)
 *   NEON_AUTH_COOKIE_SECRET  32 characters or more (Neon's session cache cookie)
 *   ACCOUNT_API_ORIGIN       the account front's origin (its Function URL, no path)
 *   ASSISTANT_API_ORIGIN     the assistant's (backend/assistant), VEGA_MCP_ORIGIN the MCP server's: each absent, its
 *                            pages, entries and routes do not exist
 * `auth` needs the first two, `sync` all three, `assistant` and `mcp` their own origin too. The browser never sees them: next.config.mjs freezes
 * `buildFlags(env)` into the bundle, read by `accountsOn()` and `accountSyncOn()`.
 */
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

function url(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.username || parsed.password || parsed.search || parsed.hash)
      return null;
    if (parsed.protocol === "https:") return parsed;
    if (parsed.protocol === "http:" && LOCAL.has(parsed.hostname))
      return parsed;
  } catch {}
  return null;
}

/** NEON_AUTH_BASE_URL as given (trimmed, no final slash), or null. */
export function neonAuthUrl(env = process.env) {
  const parsed = url(env.NEON_AUTH_BASE_URL);
  return parsed ? parsed.href.replace(/\/+$/, "") : null;
}

/** A setting as an origin, or null (a path, a query or a public http host is not one). */
function originOf(value) {
  const parsed = url(value);
  if (!parsed || (parsed.pathname !== "/" && parsed.pathname !== ""))
    return null;
  return parsed.origin;
}
export const accountApiOrigin = (env = process.env) =>
  originOf(env.ACCOUNT_API_ORIGIN);
export const assistantApiOrigin = (env = process.env) =>
  originOf(env.ASSISTANT_API_ORIGIN);
export const mcpOrigin = (env = process.env) => originOf(env.VEGA_MCP_ORIGIN);

export function accountFeatures(env = process.env) {
  const secret =
    typeof env.NEON_AUTH_COOKIE_SECRET === "string"
      ? env.NEON_AUTH_COOKIE_SECRET
      : "";
  const auth = Boolean(neonAuthUrl(env)) && secret.length >= 32;
  const sync = auth && Boolean(accountApiOrigin(env));
  return {
    auth,
    sync,
    assistant: sync && Boolean(assistantApiOrigin(env)),
    mcp: sync && Boolean(mcpOrigin(env)),
  };
}

/**
 * VEGA_PAYWALL (services/plan-access.js): "on" needs the accounts, or nobody could open anything. "preview" is refused
 * in production, and is what a Vercel preview gets when nothing is said.
 */
export function paywallSetting(env = process.env) {
  const production = env.VERCEL_ENV === "production";
  const asked =
    env.VEGA_PAYWALL?.trim() ||
    (env.VERCEL_ENV === "preview" ? "preview" : "off");
  if (asked === "on") return accountFeatures(env).sync ? "on" : "";
  return asked === "preview" && !production ? "preview" : "";
}

/**
 * What a production build must put right before its plans can be trusted, or "". No word, a wrong one, or accounts that
 * are not ready read as « off » above and would open every analysis: next.config.mjs stops there, and the site already
 * online stays. Names the setting, never its value.
 */
export function paywallProblem(env = process.env) {
  if (env.VERCEL_ENV !== "production") return "";
  const asked = env.VEGA_PAYWALL?.trim();
  if (asked !== "on" && asked !== "off")
    return "VEGA_PAYWALL must be « on » or « off » in production.";
  return asked === "on" && paywallSetting(env) !== "on"
    ? "VEGA_PAYWALL is on, but the accounts it needs are not ready: check NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET (32 characters or more) and ACCOUNT_API_ORIGIN (https, no path)."
    : "";
}

/** What next.config.mjs puts in the bundle: flags, never a value. */
export function buildFlags(env = process.env) {
  const { auth, sync, assistant, mcp } = accountFeatures(env);
  return {
    NEXT_PUBLIC_VEGA_PAYWALL: paywallSetting(env),
    NEXT_PUBLIC_VEGA_ACCOUNTS: auth ? "1" : "",
    NEXT_PUBLIC_VEGA_ACCOUNT_SYNC: sync ? "1" : "",
    NEXT_PUBLIC_VEGA_ASSISTANT: assistant ? "1" : "",
    NEXT_PUBLIC_VEGA_MCP: mcp ? "1" : "",
  };
}

/** The MCP server's addresses on the site, relayed by src/server/mcp-proxy.js, let through by proxy.js. */
export const MCP_PATHS = [
  "/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
];

// Written out in full so the bundler replaces them (next.config.mjs, `env`).
export const accountsOn = () => process.env.NEXT_PUBLIC_VEGA_ACCOUNTS === "1";
export const accountSyncOn = () =>
  process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC === "1";
export const assistantOn = () => process.env.NEXT_PUBLIC_VEGA_ASSISTANT === "1";
export const mcpOn = () => process.env.NEXT_PUBLIC_VEGA_MCP === "1";
