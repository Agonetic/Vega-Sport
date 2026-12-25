// CI's budgets of the site's build (tests/support/bundle_budget.py), on small builds of the shape Next.js writes.
// Failure modes: docs/audits/2026-12-25/FAILURE_MODES_CI_AND_DEPLOY_STATE.md, E.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const work = mkdtempSync(path.join(tmpdir(), "bundle-budget-"));
after(() => rmSync(work, { recursive: true, force: true }));
const KB = 1024;
const EMPTY = "/loc/[lang]/not-found-page";
let made = 0;

/** A build: `chunks`, name -> KiB once gzipped (random bytes do not shrink); `pages`, route -> its first chunks. */
function build(chunks, pages, polyfills = ["polyfill.js"]) {
  const dir = path.join(work, `${made++}`);
  mkdirSync(path.join(dir, "static/chunks"), { recursive: true });
  mkdirSync(path.join(dir, "diagnostics"));
  for (const [name, size] of Object.entries(chunks))
    writeFileSync(
      path.join(dir, "static/chunks", name),
      randomBytes(size * KB),
    );
  if (polyfills)
    writeFileSync(
      path.join(dir, "build-manifest.json"),
      JSON.stringify({
        polyfillFiles: polyfills.map((name) => `static/chunks/${name}`),
      }),
    );
  if (pages)
    writeFileSync(
      path.join(dir, "diagnostics/route-bundle-stats.json"),
      JSON.stringify(
        Object.entries(pages).map(([route, names]) => ({
          route,
          firstLoadChunkPaths: names.map((n) => `.next/static/chunks/${n}`),
        })),
      ),
    );
  const done = spawnSync("python3", ["tests/support/bundle_budget.py", dir], {
    encoding: "utf8",
  });
  return { code: done.status, out: done.stdout, err: done.stderr };
}

const base = { "polyfill.js": 39, "core.js": 90, "a.css": 20 };
const many = (count, size, prefix = "part") =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`${prefix}${i}.js`, size]),
  );

test("E1: the polyfills are outside the total, whose cap went down by their size", () => {
  // 1,369.5 KiB: 90 of the core, 1,270 of parts; the polyfills would pass the cap.
  const room = build({ ...base, ...many(127, 10) }, { [EMPTY]: ["core.js"] });
  assert.equal(room.code, 0, room.err);
  const over = build({ ...base, ...many(128, 10) }, { [EMPTY]: ["core.js"] });
  assert.equal(over.code, 1);
  assert.match(over.err, /total JS gz, without polyfills: \d+ > 1402419/);
});

test("E2: a build whose files cannot be found does not pass", () => {
  const pages = { [EMPTY]: ["core.js"] };
  assert.equal(build(base, pages).code, 0);
  for (const [why, result] of Object.entries({
    "no polyfill named": build(base, pages, []),
    "a polyfill that is not there": build(base, pages, ["gone.js"]),
    "no manifest": build(base, pages, null),
    "no pages": build(base, null),
    "no page to compare": build(base, { "/lab": ["core.js"] }),
    "a page whose chunk is not there": build(base, { [EMPTY]: ["gone.js"] }),
    "no style sheet": build({ "polyfill.js": 39, "core.js": 9 }, pages),
  })) {
    assert.equal(result.code, 1, why);
    assert.match(result.err, /cannot be measured/, why);
  }
});

test("E3: a page's own weight, and what every page downloads, have their caps", () => {
  const parts = many(6, 80);
  const names = Object.keys(parts);
  const heavy = build(
    { ...base, ...parts },
    { [EMPTY]: ["core.js"], "/loc/[lang]/matchs": ["core.js", ...names] },
  );
  assert.equal(heavy.code, 1);
  assert.match(
    heavy.err,
    /heaviest page gz: \d+ > \d+ \/loc\/\[lang\]\/matchs/,
  );
  assert.doesNotMatch(heavy.err, /shows nothing|total/);
  const everywhere = build(
    { ...base, ...parts },
    { [EMPTY]: ["core.js", ...names.slice(0, 3)] },
  );
  assert.equal(everywhere.code, 1);
  assert.match(everywhere.err, /the page that shows nothing gz/);
  assert.doesNotMatch(everywhere.err, /heaviest page/);
  // A chunk listed twice is downloaded once.
  const twice = build(base, { [EMPTY]: Array(9).fill("core.js") });
  assert.equal(twice.code, 0, twice.err);
});

test("CI runs it on the build it has just made", () => {
  const ci = readFileSync(path.join(".github", "workflows", "ci.yml"), "utf8");
  assert.match(
    ci,
    /run: python3 tests\/support\/bundle_budget\.py dashboard\/frontend\/\.next\n/,
  );
});
