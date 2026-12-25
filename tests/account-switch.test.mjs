// The accounts' feature switch and the safe ?next= of /connexion (VI-38, site side). Written before
// dashboard/frontend/src/services/account-switch.js and account-links.js, from docs/COMPTES_SITE.md sections 1 and 6:
//  W1 no (or an invalid) Neon setting: auth off; the pages are not routes; the bundle's flags are off.
//  W2 Neon set, no account API: auth on, sync off.
//  W3 ACCOUNT_API_ORIGIN with a path, query, credentials, http on a public host, garbage: sync off; a trailing slash
//     is fine.
//  W4 the assistant and the MCP server: each on with the accounts and its own valid origin; off, the MCP server's
//     addresses are not relayed and no page of the assistant is announced.
//  O4 ?next= keeps a same-origin path only.
//  P13 (section 14) a production build without VEGA_PAYWALL, with a mistyped one, or without the accounts it needs, stops.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  MCP_PATHS,
  accountFeatures,
  accountsOn,
  accountSyncOn,
  buildFlags,
  paywallProblem,
} from "../dashboard/frontend/src/services/account-switch.js";
import { safeNext, signInHref } from "../dashboard/frontend/src/services/account-links.js";
import { routeExists, routeNeedsSeason } from "../dashboard/frontend/src/services/route-data.js";

const NEON = "https://ep-steep-boat-bekuqo4w.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth";
const SECRET = "s".repeat(32);
const FRONT = "https://abcdefgh.lambda-url.us-east-2.on.aws";
const ASSISTANT = "https://ijkl.lambda-url.us-east-2.on.aws";
const MCP = "https://mnop.lambda-url.us-east-2.on.aws";
const NONE = { assistant: false, mcp: false };
const NO_FLAG = { NEXT_PUBLIC_VEGA_ASSISTANT: "", NEXT_PUBLIC_VEGA_MCP: "" };
const env = (values) => ({ NODE_ENV: "production", ...values });

test("W1 without valid Neon settings, accounts are off", () => {
  const off = { auth: false, sync: false, ...NONE };
  assert.deepEqual(accountFeatures(env({})), off);
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON })), off);
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: FRONT })), off);
  for (const bad of ["", "  ", "not a url", "http://ep.neon.tech/neondb/auth", `${NEON}?x=1`, `${NEON}#a`, "https://user:pw@ep.neon.tech/auth", "ftp://ep.neon.tech"])
    assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: bad, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: FRONT })), off, bad);
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: "s".repeat(31), ACCOUNT_API_ORIGIN: FRONT })), off);
  // A local stand-in on http is accepted on localhost only.
  assert.equal(accountFeatures(env({ NEON_AUTH_BASE_URL: "http://127.0.0.1:4100/neondb/auth", NEON_AUTH_COOKIE_SECRET: SECRET })).auth, true);
  assert.equal(accountFeatures(env({ NEON_AUTH_BASE_URL: "http://localhost:4100/neondb/auth", NEON_AUTH_COOKIE_SECRET: SECRET })).auth, true);
});

test("W2 Neon set, no account API: sign-in on, sync off", () => {
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET })), { auth: true, sync: false, ...NONE });
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: FRONT })), { auth: true, sync: true, ...NONE });
  assert.deepEqual(accountFeatures(env({ NEON_AUTH_BASE_URL: ` ${NEON} `, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: `${FRONT}/` })), { auth: true, sync: true, ...NONE });
});

test("W3 an account origin that is not an origin turns sync off", () => {
  for (const bad of [`${FRONT}/account`, `${FRONT}?a=1`, "https://u:p@abc.lambda-url.us-east-2.on.aws", "http://abc.lambda-url.us-east-2.on.aws", "garbage", "", `${FRONT}#x`])
    assert.equal(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: bad })).sync, false, bad);
  assert.equal(accountFeatures(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: "http://127.0.0.1:4200" })).sync, true);
});

test("W1 W2 the build flags and the routes follow the switch", () => {
  const saved = { a: process.env.NEXT_PUBLIC_VEGA_ACCOUNTS, s: process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC };
  try {
    assert.deepEqual(buildFlags(env({})), { NEXT_PUBLIC_VEGA_ACCOUNTS: "", NEXT_PUBLIC_VEGA_ACCOUNT_SYNC: "", NEXT_PUBLIC_VEGA_PAYWALL: "", ...NO_FLAG });
    assert.deepEqual(buildFlags(env({ NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET })), { NEXT_PUBLIC_VEGA_ACCOUNTS: "1", NEXT_PUBLIC_VEGA_ACCOUNT_SYNC: "", NEXT_PUBLIC_VEGA_PAYWALL: "", ...NO_FLAG });
    delete process.env.NEXT_PUBLIC_VEGA_ACCOUNTS;
    delete process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC;
    assert.equal(accountsOn(), false);
    assert.equal(accountSyncOn(), false);
    for (const path of ["/connexion", "/connexion/", "/compte", "/compte/"]) assert.equal(routeExists(path), false, path);
    process.env.NEXT_PUBLIC_VEGA_ACCOUNTS = "1";
    assert.equal(accountsOn(), true);
    assert.equal(accountSyncOn(), false);
    for (const path of ["/connexion", "/connexion/", "/compte", "/compte/"]) assert.equal(routeExists(path), true, path);
    process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC = "1";
    assert.equal(accountSyncOn(), true);
    // The account pages read no season.
    assert.equal(routeNeedsSeason("/connexion", new URLSearchParams()), false);
    assert.equal(routeNeedsSeason("/compte/", new URLSearchParams()), false);
  } finally {
    for (const [key, value] of [["NEXT_PUBLIC_VEGA_ACCOUNTS", saved.a], ["NEXT_PUBLIC_VEGA_ACCOUNT_SYNC", saved.s]])
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
});

test("P13 a production build never opens the plans by a mistyped or missing setting", () => {
  const ready = {
    VERCEL_ENV: "production",
    VEGA_PAYWALL: "on",
    NEON_AUTH_BASE_URL: "https://auth.example/neondb/auth",
    NEON_AUTH_COOKIE_SECRET: "s".repeat(32),
    ACCOUNT_API_ORIGIN: "https://accounts.example",
  };
  for (const env of [ready, { ...ready, VEGA_PAYWALL: " on " }, { ...ready, VEGA_PAYWALL: "off" }, { VERCEL_ENV: "production", VEGA_PAYWALL: "off" }])
    assert.equal(paywallProblem(env), "", JSON.stringify(env));
  for (const [name, value] of [["VEGA_PAYWALL", ""], ["VEGA_PAYWALL", undefined], ["VEGA_PAYWALL", "ON"], ["VEGA_PAYWALL", "true"], ["VEGA_PAYWALL", "preview"], ["NEON_AUTH_BASE_URL", ""], ["NEON_AUTH_COOKIE_SECRET", "too-short"], ["ACCOUNT_API_ORIGIN", ""], ["ACCOUNT_API_ORIGIN", "https://accounts.example/path"]]) {
    const problem = paywallProblem({ ...ready, [name]: value });
    assert.match(problem, new RegExp(name), `${name}=${value}`);
    if (value?.length > 4) assert.ok(!problem.includes(value), "the setting is named, its value is not");
    // Elsewhere (a computer, a preview) nothing is refused.
    assert.equal(paywallProblem({ ...ready, [name]: value, VERCEL_ENV: "preview" }), "");
    assert.equal(paywallProblem({ ...ready, [name]: value, VERCEL_ENV: undefined }), "");
  }
});

test("P13 next.config stops the build there", () => {
  const load = (env) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(new URL("../dashboard/frontend/next.config.mjs", import.meta.url).href)})`], {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });
  assert.equal(load({ VERCEL_ENV: "production", VEGA_PAYWALL: "off" }).status, 0);
  assert.match(load({ VERCEL_ENV: "production" }).stderr, /VEGA_PAYWALL must be « on » or « off » in production/);
  const refused = load({ VERCEL_ENV: "production", VEGA_PAYWALL: "on" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /VEGA_PAYWALL is on, but the accounts it needs are not ready/);
});

test("W1 next.config freezes the flags, never a secret", async () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: FRONT });
    delete process.env.RESEND_API_KEY;
    const config = (await import(`../dashboard/frontend/next.config.mjs?flags=${Date.now()}`)).default;
    assert.deepEqual(config.env, { NEXT_PUBLIC_VEGA_ACCOUNTS: "1", NEXT_PUBLIC_VEGA_ACCOUNT_SYNC: "1", NEXT_PUBLIC_VEGA_PAYWALL: "", NEXT_PUBLIC_VEGA_FEEDBACK: "", ...NO_FLAG });
    assert.ok(!JSON.stringify(config.env).includes(SECRET));
    assert.ok(!JSON.stringify(config.env).includes("neonauth"));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("W4 the assistant and the MCP server each need the accounts and their own origin", () => {
  const accounts = { NEON_AUTH_BASE_URL: NEON, NEON_AUTH_COOKIE_SECRET: SECRET, ACCOUNT_API_ORIGIN: FRONT };
  const on = (values) => {
    const { assistant, mcp } = accountFeatures(env(values));
    return { assistant, mcp };
  };
  assert.deepEqual(on({ ASSISTANT_API_ORIGIN: ASSISTANT, VEGA_MCP_ORIGIN: MCP }), NONE);
  assert.deepEqual(on({ ...accounts, ACCOUNT_API_ORIGIN: "", ASSISTANT_API_ORIGIN: ASSISTANT, VEGA_MCP_ORIGIN: MCP }), NONE);
  assert.deepEqual(on({ ...accounts, ASSISTANT_API_ORIGIN: ASSISTANT }), { assistant: true, mcp: false });
  assert.deepEqual(on({ ...accounts, VEGA_MCP_ORIGIN: `${MCP}/` }), { assistant: false, mcp: true });
  for (const bad of ["", "garbage", `${MCP}/mcp`, `${MCP}?a=1`, MCP.replace("https", "http")])
    assert.deepEqual(on({ ...accounts, ASSISTANT_API_ORIGIN: bad, VEGA_MCP_ORIGIN: bad }), NONE, bad);
  const flags = buildFlags(env({ ...accounts, ASSISTANT_API_ORIGIN: ASSISTANT, VEGA_MCP_ORIGIN: MCP }));
  assert.equal(flags.NEXT_PUBLIC_VEGA_ASSISTANT, "1");
  assert.equal(flags.NEXT_PUBLIC_VEGA_MCP, "1");
  assert.ok(!JSON.stringify(flags).includes("lambda-url"));
  assert.ok(MCP_PATHS.includes("/mcp"));
});

test("O4 ?next= keeps a same-origin path only", () => {
  assert.equal(safeNext("/clubs/?id=t_1"), "/clubs/?id=t_1");
  assert.equal(safeNext("/compte"), "/compte");
  assert.equal(safeNext("/joueurs/#x"), "/joueurs/#x");
  for (const bad of [
    null,
    undefined,
    "",
    "clubs",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "https://evil.example/",
    "javascript:alert(1)",
    "/%2F%2Fevil.example",
    // Dot segments: the address they name is the path //evil.example.
    "/.//evil.example",
    "/x/..//evil.example/y",
    "/%2e//evil.example",
    "/x/%2E%2e///evil.example",
    "/\nx",
    "/\tx",
    " /clubs",
    "/connexion",
    "/connexion/?next=/x",
    "/" + "a".repeat(600),
    ["/clubs"],
    42,
  ])
    assert.equal(safeNext(bad), "/", JSON.stringify(bad));
  assert.equal(signInHref("/clubs/?id=t_1"), "/connexion?next=%2Fclubs%2F%3Fid%3Dt_1");
  assert.equal(signInHref("/"), "/connexion");
  assert.equal(signInHref("/connexion"), "/connexion");
  assert.equal(signInHref("//evil.example"), "/connexion");
});
