// Read-only acceptance. No private data in unauthenticated HTML or shared caches.
// Check the real login, responsive layout, coverage, match selection, lock and expiry.
// Supply a private file via TRIAL_KEY_FILE. Never pass the key on the command line.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
function playwright() {
  const require = createRequire(import.meta.url);
  try {
    return require("playwright");
  } catch {}
  const roots = [
    process.env.PLAYWRIGHT_CORE,
    ...(() => {
      const npx = path.join(os.homedir(), ".npm/_npx");
      return existsSync(npx)
        ? readdirSync(npx).map((d) =>
            path.join(npx, d, "node_modules/playwright-core"),
          )
        : [];
    })(),
  ].filter((p) => p && existsSync(path.join(p, "package.json")));
  if (!roots.length)
    throw new Error("playwright not found: set PLAYWRIGHT_CORE");
  return require(roots[0]);
}
const [base, out] = process.argv.slice(2);
assert.ok(
  /^https:\/\/vegasport\.vercel\.app$|^http:\/\/127\.0\.0\.1:[0-9]+$/.test(
    base,
  ),
);
await mkdir(out, { recursive: true });
const key = (await readFile(process.env.TRIAL_KEY_FILE, "utf8")).trim();
const browser = await playwright().chromium.launch({ headless: true });
const checks = [];
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: 930 },
      locale: "en-US",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.name));
    page.on("request", (r) => {
      if (r.url().includes(key)) errors.push("secret in URL");
    });
    const anon = await context.request.get(base + "/api/forecast-trial");
    assert.equal(anon.status(), 401);
    assert.match(anon.headers()["cache-control"], /no-store/);
    const html = await page.goto(base + "/lab");
    assert.equal(html.status(), 200);
    assert.doesNotMatch(await html.text(), /Brentford FC|m_19J23x/);
    const input = page.getByLabel("Access key");
    await input.waitFor();
    // Even before hydration a native form submission must never include a key in its URL.
    assert.equal(await page.locator("form").getAttribute("method"), "post");
    assert.equal(await input.getAttribute("name"), null);
    // Keep report code and styles out of the signed-out initial load.
    const initialJS = await page.evaluate(async () =>
      Promise.all(
        performance
          .getEntriesByType("resource")
          .map((r) => r.name)
          .filter(
            (url) =>
              url.includes("/_next/static/") &&
              new URL(url).pathname.endsWith(".js"),
          )
          .map(async (url) =>
            (await fetch(url))
              .text()
              .then((text) => text.includes("Paired results")),
          ),
      ),
    );
    assert.ok(initialJS.length > 0 && !initialJS.includes(true));
    await input.fill(key);
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/forecast-trial") &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Open trial" }).click();
    const answer = await response;
    assert.equal(answer.status(), 200);
    assert.match(answer.headers()["cache-control"], /no-store/);
    const report = await answer.json();
    assert.ok(report.matches.length > 1);
    const cookie = (await context.cookies()).find(
      (c) => c.name === "vega_trial",
    );
    assert.ok(
      cookie?.httpOnly && cookie.secure && cookie.sameSite === "Strict",
    );
    assert.equal(cookie.path, "/api/forecast-trial");
    await page.locator("[data-fixture]").first().waitFor();
    const layout = async (name) => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
        name + " overflow",
      );
      await page.screenshot({
        path: path.join(out, name + "-" + width + ".png"),
        fullPage: true,
      });
    };
    await page.getByText("MatchNet", { exact: true }).first().waitFor();
    await layout("matches");
    await page.locator("[data-fixture]").nth(1).click();
    await page
      .locator("[data-detail]")
      .getByText(report.matches[1].home, { exact: true })
      .first()
      .waitFor();
    if (width < 740) {
      // The detail panel sits above the list. Bring a new selection back into view.
      await page.waitForFunction(
        () =>
          document.querySelector("[data-detail]").getBoundingClientRect().top >=
          0,
      );
    }
    await page.getByRole("button", { name: "Results", exact: true }).click();
    await page.getByText("Log loss", { exact: true }).first().waitFor();
    await layout("results");
    // Inject only in this browser. No synthetic data goes to the collector.
    const m = report.matches[0];
    // A previous live test must not inherit a settled result from the calendar.
    m.score = null;
    m.excluded = false;
    m.kickoff = new Date(Date.now() - 46 * 60000).toISOString();
    m.live = {
      fresh: new Date().toISOString(),
      phase: "half_time",
      minute: 45,
      score: [1, 0],
      current: [0.63, 0.24, 0.13],
      tacticrl: [0.65, 0.21, 0.14],
      matchnet: [0.62, 0.22, 0.16],
      lem: [0.61, 0.26, 0.13],
    };
    // Delay the cookie deletion deterministically. Never expose the login form
    // while the prior session is still valid, including on an unsuccessful lock.
    let rejectFirst = width === 1440;
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/forecast-trial", async (route) => {
      const method = route.request().method();
      if (method === "GET") return route.fulfill({ json: report });
      if (method === "DELETE") {
        if (rejectFirst) {
          rejectFirst = false;
          return route.fulfill({ status: 403, json: {} });
        }
        await pending;
      }
      return route.continue();
    });
    await page.goto(base + "/lab");
    await page.getByText("TacticRL", { exact: true }).first().waitFor();
    // Pin the fixture. The default selection advances to the next kickoff
    // when the last live match finishes.
    await page.locator("[data-fixture]").first().click();
    await layout("simulated-halftime");
    const detail = page.locator("[data-detail]");
    // Only the intercepted response changes. Exercise the normal visibility refresh
    // including the former 90+8 cutoff and clearing a live row at the whistle.
    async function refresh() {
      const updated = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/forecast-trial") &&
          r.request().method() === "GET",
      );
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await updated;
    }
    m.kickoff = new Date(Date.now() - 115 * 60000).toISOString();
    for (const added of [8, 11]) {
      Object.assign(m.live, {
        phase: "second_half",
        minute: 90,
        added,
        extended: true,
      });
      await refresh();
      await detail
        .getByText("90+" + added + "′", { exact: true })
        .waitFor({ timeout: 5000 });
      assert.equal(
        await detail.locator(".lines").first().locator(".line").count(),
        4,
      );
    }
    await layout("simulated-stoppage");
    m.score = [1, 0];
    m.live = null;
    await refresh();
    await detail
      .getByText("Full time", { exact: true })
      .waitFor({ timeout: 5000 });
    assert.equal(await detail.locator(".lines").count(), 1);
    await page.getByRole("button", { name: "Lock trial" }).click();
    if (width === 1440) {
      await page
        .getByRole("button", { name: "Retry lock" })
        .waitFor({ timeout: 4000 });
      assert.equal(await input.count(), 0);
      assert.equal(await page.locator("[data-detail]").count(), 0);
      await page.getByRole("button", { name: "Retry lock" }).click();
    }
    await page.getByText("Locking trial…").waitFor({ timeout: 4000 });
    assert.equal(await input.count(), 0);
    assert.equal(await page.locator("[data-detail]").count(), 0);
    const logout = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/forecast-trial") &&
        r.request().method() === "DELETE",
    );
    release();
    assert.equal((await logout).status(), 204);
    await input.waitFor();
    assert.ok(!(await context.cookies()).some((c) => c.name === "vega_trial"));
    assert.equal(
      (await context.request.get(base + "/api/forecast-trial")).status(),
      401,
    );
    assert.deepEqual(errors, []);
    checks.push({
      width,
      anonymous: 401,
      logout: 401,
      fixtures: report.matches.length,
      simulatedHalftime: true,
      simulatedStoppageAndFinish: true,
      errors,
    });
    await context.close();
  }
  await writeFile(
    path.join(out, "evidence.json"),
    JSON.stringify(checks, null, 2),
  );
  console.log(checks);
} finally {
  await browser.close();
}
