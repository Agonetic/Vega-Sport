// E2E — the paywall end to end (docs/COMPTES_SITE.md section 14, W1 to W10), on a site built with VEGA_PAYWALL=on.
//
// Real: the site, the account front and store (account-api-stand-in.mjs) on a local PostgreSQL, the pass they sign, and
// the gate that checks it (backend/account/src/gate.mjs with the shipped rules, which edge-gate.test.mjs holds equal to
// the CloudFront function) in front of the recorded data. Stood in for: Neon Auth (auth-stand-in.mjs) and Stripe, whose
// two pages are two blank ones and whose webhook is the store's own command, account.record_subscription.
//
//   PHASES=paywall VEGA_FX=<replay> tests/e2e/accounts/run.sh <evidence dir>
import http from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startAuthStandIn } from "./auth-stand-in.mjs";
import { startAccountApiStandIn } from "./account-api-stand-in.mjs";
import { ACCESS_RULES } from "../../../backend/account/src/access-rules.mjs";
import { compileRules, decide } from "../../../backend/account/src/gate.mjs";
import { createKeyring } from "../../../backend/account/src/pass.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");
const [OUT, PHASE = "paywall"] = process.argv.slice(2);
const DIR = path.join(OUT, PHASE);
mkdirSync(DIR, { recursive: true });
const SITE = process.env.SITE || "http://127.0.0.1:3100";
const DATA = process.env.VEGA_API || "http://127.0.0.1:8765";
const IMAGES = "https://dngp6kh9jx2bl.cloudfront.net";
const MATCH = process.env.MATCH || "/matchs?id=m_3qap9x&view=analyses"; // Nice – PSG in the recorded data
const EMAIL = "paywall@example.test";

/* The gate: what CloudFront runs before its cache. `seen`: every reserved read that reached it, with its answer. */
const seen = [];
const rules = compileRules(ACCESS_RULES);
const keyring = createKeyring({ current: "p1", keys: { p1: Buffer.alloc(32, 7) } });
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };
const gate = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const verdict = decide(
    { method: req.method, path: url.pathname, params: [...url.searchParams.keys()], headers: req.headers },
    { rules, keyring, now: Math.floor(Date.now() / 1000) },
  );
  const reserved = verdict.minimum > 0 || [401, 403].includes(verdict.status);
  if (reserved && req.method === "GET") seen.push({ path: url.pathname, status: verdict.status ?? 200 });
  if (verdict.action !== "forward") {
    res.writeHead(verdict.status, { ...cors, "content-type": "application/json" });
    return res.end(verdict.body ? (typeof verdict.body === "string" ? verdict.body : JSON.stringify(verdict.body)) : "");
  }
  const answer = await fetch(DATA + req.url);
  res.writeHead(answer.status, Object.fromEntries([...answer.headers].filter(([k]) => !/encoding|length|connection|keep-alive/.test(k))));
  res.end(Buffer.from(await answer.arrayBuffer()));
});
await new Promise((resolve) => gate.listen(8766, "127.0.0.1", resolve));

const orders = [];
const billing = {
  checkout: async (order) => (orders.push(order), { url: "https://checkout.payment.test/session" }),
  portal: async (order) => (orders.push({ ...order, portal: true }), { url: "https://portal.payment.test/session" }),
};
const steps = [];
const record = (id, name, expected, actual, ok) => {
  steps.push({ id, name, expected, actual, ok: Boolean(ok) });
  console.log(`${ok ? "ok " : "NOT OK"} ${id} ${name}${ok ? "" : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
};

const auth = await startAuthStandIn({ port: 4100, siteOrigin: SITE });
const api = await startAccountApiStandIn({ port: 4200, authUrl: "https://auth.stand-in.test/neondb/auth", jwksUrl: auth.jwksUrl, billing });
const browser = await chromium.launch();
const errors = [];
let failure = null;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR" });
  await context.route(`${IMAGES}/**`, (route) => route.abort());
  await context.route("https://*.payment.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>payment</h1>" }));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  const open = (url) => page.goto(SITE + url, { waitUntil: "domcontentloaded" });
  const passes = page.locator('[data-topic="passes"]');
  const lock = page.locator('[data-plan-lock="matchAnalysis"]');
  const skipOnboarding = async () => {
    const skip = page.locator(".onb-skip");
    if (await skip.waitFor({ timeout: 4000 }).then(() => true, () => false)) await skip.click();
  };
  /** The passes topic: « locked », « error » or « open », and the reserved reads the gate saw for it. */
  const look = async () => {
    // The page being left may still send a read: only those of the new one count.
    await page.goto(SITE + MATCH, { waitUntil: "commit" });
    seen.length = 0;
    await passes.click();
    const drawn = page.getByText("Joueur le plus impliqué").first();
    await lock.or(drawn).first().waitFor();
    return { state: (await lock.count()) ? await lock.getAttribute("data-state") : "open", reads: seen.map((r) => r.status) };
  };
  const cta = (plan) => page.locator(`[data-plan="${plan}"] button, [data-plan="${plan}"] a`).first();
  const subscribe = (level, status) =>
    api.db.query("SELECT account.record_subscription('sub_e2e', (SELECT account_id FROM account.accounts WHERE account_id = $1), $2::smallint, $3, now() + interval '30 days', false, clock_timestamp())", [id, level, status]);

  const bare = await fetch(`http://127.0.0.1:8766/api/matches/m_3qap9x/advanced/network`);
  const visitor = await look();
  record("W1", "a visitor: locked, nothing asked, and the read alone is refused", { state: "locked", reads: [], bare: 401 }, { ...visitor, bare: bare.status }, visitor.state === "locked" && !visitor.reads.length && bare.status === 401);
  await page.screenshot({ path: path.join(DIR, "1-visitor.png") });

  await lock.getByText("Se connecter").click();
  await page.locator(".signin-switch button", { hasText: "Créer un compte" }).click();
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill("motdepasse-e2e-1");
  await page.locator(".account-submit").click();
  await page.waitForURL((url) => url.pathname === "/matchs", { timeout: 30000 });
  const back = new URL(page.url());
  record("W2", "signing in from the lock comes back to the same page", MATCH, back.pathname + back.search, back.pathname + back.search === MATCH);
  await skipOnboarding();
  const id = (await auth.pool.query('SELECT id FROM "user" WHERE email = $1', [EMAIL])).rows[0].id;
  const free = await look();
  record("W3", "a free account: still locked, nothing asked", { state: "locked", reads: [] }, free, free.state === "locked" && !free.reads.length);

  await open("/offres?offre=plus");
  await page.locator('[data-plan="free"][data-own]').waitFor();
  await page.locator('[data-interval="year"]').click();
  await cta("plus").click();
  await page.waitForURL("https://checkout.payment.test/**");
  record("W4", "« Passer à Plus » orders Plus by the year for this account", { accountId: id, plan: "plus", interval: "year" }, orders[0], JSON.stringify(orders[0]) === JSON.stringify({ accountId: id, plan: "plus", interval: "year" }));

  // What the provider's checkout and its webhook write once a person has paid.
  await api.db.query("INSERT INTO account.stripe_customers (account_id, customer_id) VALUES ($1, 'cus_e2e')", [id]);
  await subscribe(2, "active");
  const plus = await look();
  record("W5", "once paid: open, every reserved read accepted", { state: "open", reads: "200 only" }, plus, plus.state === "open" && plus.reads.length >= 2 && plus.reads.every((s) => s === 200));
  await page.screenshot({ path: path.join(DIR, "2-plus.png") });
  await open("/joueurs?playersView=replace");
  const pro = await page.locator('[data-plan-lock="replacements"]').waitFor().then(() => true, () => false);
  record("W6", "Plus does not open what Pro opens", true, pro, pro);

  await open("/offres");
  await cta("pro").click();
  await page.waitForURL("https://portal.payment.test/**");
  record("W7", "a subscriber changes plan in the portal, never through a second checkout", { portal: true }, orders.at(-1), orders.at(-1).portal === true && orders.filter((o) => !o.portal).length === 1);

  api.control.down = true;
  const down = await look();
  api.control.down = false;
  await lock.getByRole("button").click();
  await lock.waitFor({ state: "detached" });
  record("W8", "accounts out of reach: said so, nothing sold, and « Réessayer » opens", { state: "error" }, down, down.state === "error");

  await subscribe(2, "canceled");
  const ended = await look();
  record("W9", "the subscription over: locked again", { state: "locked", reads: [] }, ended, ended.state === "locked" && !ended.reads.length);
  record("W10", "no error in the page", [], errors, !errors.length);
} catch (error) {
  failure = error.stack;
  console.error(error);
} finally {
  writeFileSync(path.join(DIR, "paywall.json"), JSON.stringify({ steps, errors, failure }, null, 2));
  await browser.close();
  await api.close();
  await auth.close?.();
  gate.close();
}
const bad = steps.filter((s) => !s.ok).length;
console.log(`${steps.length - bad}/${steps.length} ok`);
process.exit(failure || bad || steps.length < 10 ? 1 : 0);
