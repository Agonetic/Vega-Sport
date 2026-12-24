// E2E — the terms of sale by region and the legal pages brought up to date for the paid plans (24 December 2026).
// Written before the pages, run red against main first.
//
// Failure modes and expected outcomes:
//  R1 (addresses) The four versions answer 200 at their bare address: /conditions-generales-de-vente (Europe, French),
//     /conditions-generales-de-vente/royaume-uni, /etats-unis, /international (English); the server's HTML carries
//     the h1 and every section heading (static pages, nothing waits for the API).
//  R2 (switcher) Each version shows a « Version » switcher (nav[data-legal-regions]) with the four versions, in that
//     order, each a link to its address, `aria-current="page"` on the current one only.
//  R3 (withdrawal) Each version describes the online withdrawal function and links to /retractation; the French one
//     names it « Renoncer au contrat ici » and « Confirmer la rétractation », the English ones « Withdraw from
//     contract here » and « Confirm withdrawal »; each gives 14 days.
//  R4 (no stale text) The European version no longer says that no paid subscription is offered today.
//  R5 (language) An English version's text is marked lang="en" (an element [data-legal-text][lang="en"]); seen with
//     the French language it carries the notice « Le texte qui fait foi est en anglais » ([data-legal-language-notice]);
//     the European version seen in English keeps the notice that the binding text is French.
//  R6 (region law) The UK version names the regime of 1 January 2027 and the renewal cooling-off period; the US
//     version names California's notices; the international version keeps the buyer's mandatory local rights.
//  R7 (other pages) The privacy page names Stripe, what the site keeps of a subscription, and the withdrawal
//     declarations; the terms of use no longer say that no paid offer is proposed and link to the terms of sale.
//  R8 (phone) At 390 px no version scrolls sideways (the switcher wraps).
//  X1 No page error and no console error, apart from network failures of resources a local server cannot reach.
//
// Run against a local front (accounts off is fine; the pages are static):
//   node tests/e2e/legal-regions.e2e.mjs <base url> <evidence dir>
// It writes evidence.json (setup, inputs, expected, actual, console) and screenshots; exit code 1 on a failure.
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const [base = "http://127.0.0.1:3000", out = path.join(os.tmpdir(), "legal-regions-e2e")] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright");

const VERSIONS = [
  { path: "/conditions-generales-de-vente", lang: "fr", h1: "Conditions générales de vente" },
  { path: "/conditions-generales-de-vente/royaume-uni", lang: "en", h1: "Terms of Sale — United Kingdom" },
  { path: "/conditions-generales-de-vente/etats-unis", lang: "en", h1: "Terms of Sale — United States" },
  { path: "/conditions-generales-de-vente/international", lang: "en", h1: "Terms of Sale — Other countries" },
];
const WITHDRAWAL = {
  fr: ["Renoncer au contrat ici", "Confirmer la rétractation", "14 jours"],
  en: ["Withdraw from contract here", "Confirm withdrawal", "14 days"],
};
const REGION_LAW = {
  "/conditions-generales-de-vente/royaume-uni": ["1 January 2027", "renewal cooling-off"],
  "/conditions-generales-de-vente/etats-unis": ["California"],
  "/conditions-generales-de-vente/international": ["mandatory"],
};
const flat = (text) => text.replace(/[\u00a0\u202f\s]+/g, " ").replace(/’/g, "'").trim();
const results = [];
const check = (id, expected, actual, ok) => {
  results.push({ id, expected, actual, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"} ${id} — ${expected} — ${typeof actual === "string" ? actual : JSON.stringify(actual).slice(0, 400)}`);
};
const consoleLog = [], network = [];

const browser = await chromium.launch();
async function open(viewport, lang, label) {
  const context = await browser.newContext({ viewport, locale: lang === "fr" ? "fr-FR" : "en-GB", isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
  await context.addCookies([{ name: "vega.lang", value: lang, url: base }]);
  await context.addInitScript(() => {
    try { localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })); } catch {}
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => consoleLog.push(`${label} pageerror: ${String(e).slice(0, 300)}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    if (/^Failed to load resource/.test(text) || /\/_vercel\//.test(text)) network.push(`${label}: ${text.slice(0, 200)}`);
    else consoleLog.push(`${label} console: ${text.slice(0, 300)}`);
  });
  return page;
}

try {
  // R1: raw HTTP.
  for (const v of VERSIONS) {
    const res = await fetch(base + v.path, { redirect: "manual", headers: { cookie: "vega.lang=fr" } });
    const html = res.status === 200 ? await res.text() : "";
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const sections = (html.match(/data-legal-section/g) || []).length;
    check(`R1 ${v.path}`, `200, h1 « ${v.h1} », section headings in the server's HTML`, { status: res.status, h1, sections },
      res.status === 200 && flat(h1) === flat(v.h1) && sections >= 10);
  }

  const fr = await open({ width: 1440, height: 1000 }, "fr", "fr");
  for (const v of VERSIONS) {
    await fr.goto(base + v.path, { waitUntil: "networkidle", timeout: 120000 });
    const facts = await fr.evaluate(() => {
      const nav = document.querySelector("nav[data-legal-regions]");
      const links = nav ? [...nav.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href"), current: a.getAttribute("aria-current") })) : [];
      const text = document.querySelector("[data-legal-text]");
      return {
        links,
        textLang: text?.getAttribute("lang") || null,
        notice: document.querySelector("[data-legal-language-notice]")?.textContent || null,
        body: document.querySelector("main")?.innerText || "",
        retractationLinks: [...document.querySelectorAll("main a[href]")].filter((a) => /^\/retractation\/?$/.test(a.getAttribute("href"))).length,
      };
    });
    const bare = (h) => (h || "").replace(/\/$/, "");
    check(`R2 ${v.path}`, "switcher: the four versions in order, aria-current on this one only", facts.links,
      facts.links.length === 4 && facts.links.every((l, i) => bare(l.href) === VERSIONS[i].path && (VERSIONS[i].path === v.path ? l.current === "page" : l.current === null)));
    const body = flat(facts.body);
    const missing = WITHDRAWAL[v.lang].filter((phrase) => !body.includes(flat(phrase)));
    check(`R3 ${v.path}`, `withdrawal function described (${WITHDRAWAL[v.lang].join(", ")}) and linked to /retractation`, { missing, links: facts.retractationLinks },
      missing.length === 0 && facts.retractationLinks > 0);
    if (v.lang === "en") {
      check(`R5 ${v.path} lang`, "the binding text is marked lang=en", facts.textLang, facts.textLang === "en");
      check(`R5 ${v.path} notice`, "seen in French: « Le texte qui fait foi est en anglais »", facts.notice,
        flat(facts.notice || "").includes("Le texte qui fait foi est en anglais"));
    } else {
      check("R4", "no « Aucun abonnement payant n'est proposé aujourd'hui »", body.includes("Aucun abonnement payant n'est proposé aujourd'hui") ? "still there" : "gone",
        !body.includes("Aucun abonnement payant n'est proposé aujourd'hui"));
    }
    if (REGION_LAW[v.path]) {
      const absent = REGION_LAW[v.path].filter((phrase) => !body.includes(phrase));
      check(`R6 ${v.path}`, `names ${REGION_LAW[v.path].join(", ")}`, absent.length ? { absent } : "all present", absent.length === 0);
    }
    await fr.screenshot({ path: path.join(out, `${v.path.split("/").pop()}-desktop.png`) });
  }

  // R7: the other legal pages.
  await fr.goto(base + "/confidentialite", { waitUntil: "networkidle", timeout: 120000 });
  const privacy = flat(await fr.evaluate(() => document.querySelector("main")?.innerText || ""));
  const privacyWanted = ["Stripe", "identifiant de client Stripe", "déclarations de rétractation"];
  const privacyMissing = privacyWanted.filter((p) => !privacy.includes(p));
  check("R7 privacy", `names ${privacyWanted.join(", ")}`, privacyMissing.length ? { privacyMissing } : "all present", privacyMissing.length === 0);
  await fr.goto(base + "/conditions-utilisation", { waitUntil: "networkidle", timeout: 120000 });
  const terms = await fr.evaluate(() => {
    const box = document.getElementById("offres")?.closest("section");
    return { text: box?.innerText || "", links: [...(box?.querySelectorAll("a[href]") || [])].map((a) => a.getAttribute("href")) };
  });
  check("R7 terms", "« Offres payantes » no longer says no paid offer exists, and links to the terms of sale",
    { text: flat(terms.text).slice(0, 200), links: terms.links },
    !flat(terms.text).includes("Aucune offre payante n'est proposée aujourd'hui") && terms.links.some((h) => /^\/conditions-generales-de-vente\/?$/.test(h)));
  await fr.context().close();

  // R5: the European version seen in English keeps the French reference notice.
  const en = await open({ width: 1440, height: 1000 }, "en", "en");
  await en.goto(base + "/conditions-generales-de-vente", { waitUntil: "networkidle", timeout: 120000 });
  const enNotice = await en.evaluate(() => document.querySelector("[data-legal-language-notice]")?.textContent || null);
  check("R5 eu in English", "the notice says the binding text is in French", enNotice, /French/.test(enNotice || ""));
  await en.context().close();

  // R8: the phone.
  const phone = await open({ width: 390, height: 844 }, "fr", "phone");
  for (const v of VERSIONS) {
    await phone.goto(base + v.path, { waitUntil: "networkidle", timeout: 120000 });
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`R8 ${v.path}`, "390 px: no sideways scroll", overflow, overflow <= 0);
    if (v.lang === "en") await phone.screenshot({ path: path.join(out, `${v.path.split("/").pop()}-phone.png`) });
  }
  await phone.context().close();
  check("X1", "no page error and no console error", consoleLog.length ? consoleLog.slice(0, 5).join(" | ") : "none", consoleLog.length === 0);
} catch (error) {
  check("RUN", "the run completes", `error: ${error.message.split("\n")[0]}`, false);
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  await writeFile(path.join(out, "evidence.json"), JSON.stringify({
    subject: "Terms of sale by region and legal pages for the paid plans",
    observed: new Date().toISOString(),
    base,
    rerun: `node tests/e2e/legal-regions.e2e.mjs ${base} ${out}`,
    setup: "Chromium headless; desktop 1440×1000 and phone 390×844; cookie vega.lang=fr (and en for R5); raw fetch for R1. Local server: from dashboard/, node node_modules/next/dist/bin/next dev frontend --hostname 127.0.0.1 --port 3000 (no NEON_AUTH_*, accounts off).",
    inputs: { versions: VERSIONS, withdrawal: WITHDRAWAL, regionLaw: REGION_LAW },
    results, console: consoleLog, networkFailures: network,
    passed: results.length - failed, failed,
  }, null, 2));
  console.log(`${results.length - failed}/${results.length} passed, ${failed} failed — ${out}`);
  process.exitCode = failed ? 1 : 0;
}
