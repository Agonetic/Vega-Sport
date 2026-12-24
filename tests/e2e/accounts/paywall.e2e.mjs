// E2E — the paywall end to end (docs/COMPTES_SITE.md section 14, W1 to W13), on a site built with VEGA_PAYWALL=on.
//
// Real: the site, the account front and store (account-api-stand-in.mjs) on a local PostgreSQL, the pass they sign, and
// the gate that checks it (backend/account/src/gate.mjs with the shipped rules, which edge-gate.test.mjs holds equal to
// the CloudFront function) in front of the recorded data, and the Stripe code (backend/account/src/stripe.mjs). Stood in
// for: Neon Auth (auth-stand-in.mjs) and Stripe itself (backend/account/test/stripe-stand-in.mjs), whose two pages are blank.
//
//   PHASES=paywall VEGA_FX=<replay> tests/e2e/accounts/run.sh <evidence dir>
import http from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startAuthStandIn } from "./auth-stand-in.mjs";
import { startAccountApiStandIn } from "./account-api-stand-in.mjs";
import { ACCESS_RULES } from "../../../backend/account/src/access-rules.mjs";
import { compileRules, decide } from "../../../backend/account/src/gate.mjs";
import { createStripeBilling } from "../../../backend/account/src/stripe.mjs";
import { setUpStripe } from "../../../backend/account/scripts/stripe-setup.mjs";
import { createStripeStandIn, KEY, SECRET } from "../../../backend/account/test/stripe-stand-in.mjs";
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

const stripe = createStripeStandIn({ clock: () => Date.now() / 1000 });
await setUpStripe({ secretKey: KEY, accountApi: "https://account.example/", fetch: stripe.fetch, say() {} });
const billing = (store) =>
  createStripeBilling({ secretKey: KEY, webhookSecret: SECRET, store, mailer: { contact: "hello@site.example", send: async () => true }, site: SITE, fetch: stripe.fetch, log: console.log });
const session = () => [...stripe.kept.sessions.values()].at(-1);
/** Stripe tells the account API what became of a subscription. */
const tell = async (type, sub) => {
  const { body, signature } = stripe.event(type, sub);
  const { status } = await fetch("http://127.0.0.1:4200/account/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signature }, body });
  if (status !== 200) throw new Error(`webhook ${status}`);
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
  await context.route("https://*.stripe.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>payment</h1>" }));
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
  /** The shots by zone, the same for every plan, and their CSV button: a way to the plans, or the file. */
  const zones = async () => {
    await open(MATCH);
    await page.locator('[data-topic="chances"]').click();
    await page.locator('[data-layer="shots"]').click();
    await page.locator(".vx-zone-table tbody tr").first().waitFor();
    return page.locator('[data-export="zones"]');
  };
  /** The file asked straight from the server with this browser's session. */
  const bareFile = () =>
    page.evaluate(async () => {
      const rows = [{ side: "home", zone: "six", shots: 1, goals: 0, mean: null, xg: 0.1 }];
      const answer = await fetch("/api/analyses/shot-zones-file", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows }) });
      return answer.status;
    });
  const cta = (plan) => page.locator(`[data-plan="${plan}"] button, [data-plan="${plan}"] a`).first();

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
  await page.getByText("Commencer l’essai").waitFor();
  const said = await page.locator("dialog[open]").innerText();
  await page.locator("dialog[open] button", { hasText: "Commencer l’essai" }).click();
  await page.waitForURL("https://checkout.stripe.com/**");
  const asked = session().asked;
  const order = { account: stripe.kept.customers.get(asked.customer).metadata.vega_account, price: stripe.kept.prices.get(asked.line_items[0].price).lookup_key, trial: asked.subscription_data.trial_period_days, locale: asked.locale };
  const wanted = { account: id, price: "vega_plus_year", trial: "7", locale: "fr" };
  record("W4", "« Passer à Plus » says the price, the renewal and the way out, then orders Plus by the year for this account", wanted, { ...order, said }, JSON.stringify(order) === JSON.stringify(wanted) && [/69\s€/, /chaque année/, /Renouvellement automatique/, /14 jours/].every((words) => words.test(said)));

  const sub = stripe.pay(session().id);
  await page.goto(asked.success_url);
  await page.getByText("Merci. Votre offre s’ouvre").waitFor();
  await tell("customer.subscription.created", sub);
  await page.getByText("Plus est ouvert sur votre compte").waitFor({ timeout: 15000 });
  record("W11", "back from the payment, the page waits for Stripe's word, says the plan is open and cleans its address", "/offres", new URL(page.url()).search, new URL(page.url()).search === "");
  const plus = await look();
  record("W5", "once paid: open, every reserved read accepted", { state: "open", reads: "200 only" }, plus, plus.state === "open" && plus.reads.length >= 2 && plus.reads.every((s) => s === 200));
  await page.screenshot({ path: path.join(DIR, "2-plus.png") });
  await (await zones()).and(page.locator("a")).waitFor();
  const refused = { link: new URL(await page.locator('[data-export="zones"]').getAttribute("href"), SITE).search, file: await bareFile() };
  await open("/joueurs?playersView=replace");
  const pro = await page.locator('[data-plan-lock="replacements"]').waitFor().then(() => true, () => false);
  record("W6", "Plus does not open what Pro opens", true, pro, pro);

  await open("/offres");
  await cta("pro").click();
  await page.waitForURL("https://billing.stripe.com/**");
  record("W7", "a subscriber changes plan in the portal, never through a second checkout", 1, stripe.kept.sessions.size, stripe.kept.sessions.size === 1);

  const { price } = sub.items.data[0];
  sub.items.data[0].price = [...stripe.kept.prices.values()].find((p) => p.lookup_key === "vega_pro_year");
  await tell("customer.subscription.updated", sub);
  await (await zones()).and(page.locator("button:enabled")).waitFor();
  const saved = page.waitForEvent("download");
  await page.locator('[data-export="zones"]').click();
  const file = readFileSync(await (await saved).path(), "utf8").split("\r\n");
  const exported = { ...refused, pro: await bareFile(), head: file[0], rows: file.length - 1 };
  const due = { link: "?offre=pro", file: 403, pro: 200, head: "side,zone,shots,prior_mean,goals,vega_xg", rows: 12 };
  record("W13", "the CSV of the shots by zone: refused to Plus by the server, saved with Pro, the table open to both", due, exported, JSON.stringify(exported) === JSON.stringify(due));
  sub.items.data[0].price = price;
  await tell("customer.subscription.updated", sub);

  api.control.down = true;
  const down = await look();
  api.control.down = false;
  await lock.getByRole("button").click();
  await lock.waitFor({ state: "detached" });
  record("W8", "accounts out of reach: said so, nothing sold, and « Réessayer » opens", { state: "error" }, down, down.state === "error");

  await open("/retractation");
  await page.locator('input[name="name"]').fill("Jeanne Dupont");
  await page.waitForFunction((email) => document.querySelector('input[name="account"]').value === email, EMAIL);
  await page.getByRole("button", { name: "Confirmer la rétractation" }).click();
  await page.getByText("Votre abonnement est arrêté.").waitFor({ timeout: 30000 });
  const { status: kept } = stripe.kept.subscriptions.get(sub.id);
  record("W12", "the online withdrawal stops the subscription at Stripe at once", "canceled", kept, kept === "canceled");
  await tell("customer.subscription.deleted", stripe.kept.subscriptions.get(sub.id));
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
process.exit(failure || bad || steps.length < 13 ? 1 : 0);
