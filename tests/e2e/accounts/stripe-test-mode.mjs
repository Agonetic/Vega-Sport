// The paywall on one machine, with the real Stripe, in test mode or live: a person buys, changes and stops a plan on
// http://127.0.0.1:3100/offres (in Chrome: Safari drops secure cookies on http). Nothing reaches production, which is only
// read, as any visitor reads it. backend/account/DEPLOYMENT.md, section 7.
//
// Real: Stripe, the site built with VEGA_PAYWALL=on, the account front and store on a local PostgreSQL, the gate. Stood in
// for: Neon Auth (auth-stand-in.mjs) and Resend: the e-mails are written in the folder. Stripe cannot reach this machine,
// so its events are read every two seconds and handed to the webhook, signed with a secret made here.
//
//   PG=postgresql://postgres@127.0.0.1:5432 node tests/e2e/accounts/stripe-test-mode.mjs <folder> [--built] [--live]
//
// The key is read from ~/.vega/stripe-test-key (STRIPE_KEY_FILE), never printed; a live one is refused without --live.
// Needs `bun install` in dashboard/ and `npm ci` in backend/account. --built: the site of the last run is used again.
//
// --live: ~/.vega/stripe-live-key, REAL cards and real money. Stripe then only sends people back to https, so
// https://127.0.0.1:3443 (a certificate made here, which Chrome warns about once) sends them on to the site. Every start
// erases the accounts of the one before, never the subscriptions at Stripe: withdraw or cancel before stopping.
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import https from "node:https";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startAccountApiStandIn } from "./account-api-stand-in.mjs";
import { startAuthStandIn } from "./auth-stand-in.mjs";
import { startGate } from "./gate-stand-in.mjs";
import { EVENTS, setUpStripe } from "../../../backend/account/scripts/stripe-setup.mjs";
import { WEBHOOK } from "../../../backend/account/src/front.mjs";
import { createStripeBilling, encodeForm, STRIPE_VERSION } from "../../../backend/account/src/stripe.mjs";
import { API_ORIGIN } from "../../../dashboard/frontend/src/api-origin.js";

const SITE = "http://127.0.0.1:3100";
const HTTPS = "https://127.0.0.1:3443";
const DASHBOARD = fileURLToPath(new URL("../../../dashboard/", import.meta.url));

/** The https address Stripe's live mode sends people back to: it only points at the site. */
async function startHttps(folder) {
  const key = path.join(folder, "https-key.pem"), cert = path.join(folder, "https-cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => res.writeHead(302, { location: SITE + req.url }).end());
  await new Promise((resolve, reject) => server.once("error", reject).listen(Number(new URL(HTTPS).port), "127.0.0.1", resolve));
  return server;
}

/** Reads Stripe's events from now on and hands them to the webhook, oldest first; one it fails is tried again. */
async function forwardEvents({ secretKey, secret, to, fetch, say }) {
  const read = async (params) => {
    const response = await fetch(`https://api.stripe.com/v1/events?${encodeForm({ types: EVENTS, limit: 100, ...params })}`, {
      method: "GET",
      headers: { authorization: `Bearer ${secretKey}`, "stripe-version": STRIPE_VERSION },
    });
    if (!response.ok) throw new Error(`events ${response.status}`);
    return (await response.json()).data;
  };
  let last = (await read({ limit: 1 }))[0]?.id;
  const turn = async () => {
    for (const event of (await read({ ending_before: last })).reverse()) {
      const body = JSON.stringify(event), at = Math.floor(Date.now() / 1000);
      const signature = `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
      const { status } = await globalThis.fetch(to, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signature }, body });
      say(`${event.type} ${event.data.object.status ?? ""} -> ${status}`);
      if (status !== 200) return;
      last = event.id;
    }
  };
  let timer;
  const loop = async () => {
    await turn().catch((error) => say(error.message));
    timer = setTimeout(loop, 2000);
  };
  loop();
  return () => clearTimeout(timer);
}

export async function startStripeTest({ secretKey, folder, pg, isBuilt = false, isLive = false, data = API_ORIGIN, stripeFetch = globalThis.fetch, say = console.log }) {
  const mode = isLive ? "live" : "test";
  if (!new RegExp(`^(sk|rk)_${mode}_\\w+$`).test(secretKey)) throw new Error(`a secret ${mode} key is expected (sk_${mode}_...), not the publishable one (pk_...)`);
  mkdirSync(folder, { recursive: true });
  await setUpStripe({ secretKey, fetch: stripeFetch, say });

  const secret = `whsec_${randomBytes(24).toString("hex")}`;
  let mails = 0;
  const mailer = {
    contact: "hello@site.example",
    async send(to, { subject, html }) {
      const file = path.join(folder, `mail-${++mails}.html`);
      writeFileSync(file, html);
      say(`e-mail « ${subject} » -> ${file}`);
      return true;
    },
  };
  const gate = await startGate({ data });
  const auth = await startAuthStandIn({ dsn: `${pg}/vega_site_auth_e2e` });
  const api = await startAccountApiStandIn({
    dsn: `${pg}/vega_site_account_e2e`,
    authUrl: "https://auth.stand-in.test/neondb/auth",
    jwksUrl: auth.jwksUrl,
    // Only Stripe's own calls go through `stripeFetch`: the terms are read on the site, without its https address.
    billing: (store) =>
      createStripeBilling({
        secretKey,
        webhookSecret: secret,
        store,
        mailer,
        site: isLive ? HTTPS : SITE,
        log: say,
        fetch: (url, options) => (String(url).startsWith("https://api.stripe.com/") ? stripeFetch(url, options) : globalThis.fetch(String(url).replace(HTTPS, SITE), options)),
      }),
  });
  const stopEvents = await forwardEvents({ secretKey, secret, to: api.origin + WEBHOOK, fetch: stripeFetch, say });

  const env = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_API_ORIGIN: gate.origin,
    ACCOUNT_API_ORIGIN: api.origin,
    NEON_AUTH_BASE_URL: auth.url,
    NEON_AUTH_COOKIE_SECRET: randomBytes(32).toString("hex"),
    VEGA_PAYWALL: "on",
  };
  const next = (name, ...args) => {
    const log = openSync(path.join(folder, `${name}.log`), "w");
    return spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args], { cwd: DASHBOARD, env, stdio: ["ignore", log, log] });
  };
  let site, back;
  const stop = async () => {
    stopEvents();
    back?.close();
    site?.kill();
    gate.close();
    await api.close();
    await auth.close();
  };
  try {
    if (isLive) back = await startHttps(folder);
    if (!isBuilt) {
      say("building the site");
      const code = await new Promise((resolve) => next("build", "build", "frontend").on("exit", resolve));
      if (code !== 0) throw new Error(`the build failed: ${path.join(folder, "build.log")}`);
    }
    site = next("site", "start", "frontend", "--hostname", "127.0.0.1", "--port", "3100");
    for (let tries = 0; !(await fetch(SITE).then(() => true, () => false)); tries++) {
      if (tries > 60 || site.exitCode !== null) throw new Error(`the site does not start: ${path.join(folder, "site.log")}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch (error) {
    await stop();
    throw error;
  }
  say(`ready: ${isLive ? HTTPS : SITE}/offres`);
  return { stop };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [folder, ...flags] = process.argv.slice(2);
  try {
    if (!folder) throw new Error("usage: stripe-test-mode.mjs <folder> [--built] [--live]");
    const isLive = flags.includes("--live");
    const secretKey = readFileSync(process.env.STRIPE_KEY_FILE || path.join(homedir(), ".vega", `stripe-${isLive ? "live" : "test"}-key`), "utf8").trim();
    const { stop } = await startStripeTest({ secretKey, folder: path.resolve(folder), pg: process.env.PG || "postgresql://postgres@127.0.0.1:5432", isBuilt: flags.includes("--built"), isLive });
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop().finally(() => process.exit(0)));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
