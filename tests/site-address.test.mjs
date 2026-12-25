// The address the site gives as its own: canonical links, share cards, site map, robots, reports.
//
// Failure modes (written before the change of 22 December 2026, when vegasport.vercel.app stopped
// answering and search engines and share previews were still sent there):
//  A1 no setting                       → the address that answers, and its host.
//  A2 NEXT_PUBLIC_SITE_URL is set      → that origin, without its path.
//  A3 the setting is empty or unusable → the default, never an exception at build time.
//  A4 one surface keeps an address of its own → every one of them follows SITE_URL.
//  A5 a retired address, or another than the site's (vegasport.app), comes back in the site's code → refused.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SITE_HOST, SITE_URL, resolveSiteUrl } from "../dashboard/frontend/src/brand-config.js";
import robots from "../dashboard/frontend/app/robots.js";
import {
  buildSitemapEntries,
  entityJsonLd,
  entityMetadata,
  websiteJsonLd,
} from "../dashboard/frontend/src/server/seo.js";
import { localizeReportThread, translateDetail } from "../dashboard/frontend/src/i18n/details-client.js";

const ADDRESS = "https://app.agonetic.com";
const env = (value) => ({ NEXT_PUBLIC_SITE_URL: value });

test("A1-A3 the site's address and what may replace it", () => {
  assert.equal(resolveSiteUrl({}), ADDRESS);
  assert.equal(resolveSiteUrl(undefined), SITE_URL);
  assert.equal(resolveSiteUrl(env("https://staging.example/path?x=1")), "https://staging.example");
  assert.equal(resolveSiteUrl(env(" http://localhost:3000/ ")), "http://localhost:3000");
  for (const bad of ["", "  ", "app.agonetic.com", "ftp://app.agonetic.com", "https://", 3, null])
    assert.equal(resolveSiteUrl(env(bad)), ADDRESS, String(bad));
});

test("A4 every surface gives that address", { skip: process.env.NEXT_PUBLIC_SITE_URL ? "address set by the environment" : false }, () => {
  assert.equal(SITE_URL, ADDRESS);
  assert.equal(SITE_HOST, "app.agonetic.com");
  assert.equal(robots().sitemap, `${ADDRESS}/sitemap.xml`);
  const entries = buildSitemapEntries({ clubs: [{ id: "t_0tnX1I" }], players: [{ id: "p_2e0FPo" }], now: new Date("2026-12-23") });
  assert.ok(entries.length > 5);
  for (const { url } of entries) assert.equal(new URL(url).origin, ADDRESS, url);

  const ready = { seo: { name: "Arsenal", season: "2026/2027" } };
  const meta = entityMetadata("club", "t_0tnX1I", ready);
  // Next resolves these against metadataBase, which is SITE_URL.
  for (const link of [meta.alternates.canonical, meta.openGraph.url, meta.openGraph.images[0].url, meta.twitter.images[0]])
    assert.equal(new URL(link, SITE_URL).origin, ADDRESS, link);
  assert.equal(new URL(entityJsonLd("club", "t_0tnX1I", ready).url).origin, ADDRESS);
  assert.equal(websiteJsonLd().url, ADDRESS);
  const side = { name: "Arsenal", score: 1 };
  const french = (key, vars) => translateDetail({}, key, vars);
  assert.match(localizeReportThread({ kind: "match", match: { home: side, away: side } }, french), /\napp\.agonetic\.com$/);
});

test("A5 the site's code names no retired address", () => {
  const root = path.resolve("dashboard/frontend");
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(jsx?|mjs|json|css|txt|xml|webmanifest)$/.test(entry.name) && /vegasport\.(?:vercel\.)?app\b/.test(fs.readFileSync(file, "utf8")))
        found.push(path.relative(root, file));
    }
  };
  for (const dir of ["app", "src", "public"]) walk(path.join(root, dir));
  assert.deepEqual(found, []);
});
