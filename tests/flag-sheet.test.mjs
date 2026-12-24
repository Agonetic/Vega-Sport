// The site's flag sheet (dashboard/scripts/flag-sheet.mjs): the flag-icons package without its square flags.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { flagSheet, PACKAGE_SHEET, SITE_SHEET } from "../dashboard/scripts/flag-sheet.mjs";

const site = fs.readFileSync(SITE_SHEET, "utf8");

test("the flag sheet follows the package", () => {
  assert.ok(site === flagSheet(fs.readFileSync(PACKAGE_SHEET, "utf8")), "run `node dashboard/scripts/flag-sheet.mjs`");
  assert.throws(() => flagSheet("@media print {.fi {width: 1em}}"), /no longer a plain list/);
});

test("every flag of the package has its rule and its image", () => {
  const drawn = Array.from(site.matchAll(/\.fi-([\w-]+) \{\n  background-image: url\((.+)\);\n\}/g), ([, code, url]) => {
    assert.ok(fs.existsSync(new URL(url, SITE_SHEET)), url);
    assert.ok(url.endsWith(`/4x3/${code}.svg`), url);
    return code;
  });
  const images = fs.readdirSync(new URL("../flags/4x3/", PACKAGE_SHEET)).map((name) => name.replace(".svg", ""));
  assert.deepEqual(drawn.sort(), images.sort());
});

test("no part of the site draws a square flag or loads the package's own sheet", () => {
  const found = [];
  for (const folder of ["frontend/src", "frontend/app", "shared"]) {
    const base = new URL(`../dashboard/${folder}/`, import.meta.url);
    for (const name of fs.readdirSync(base, { recursive: true })) {
      if (!/\.(jsx?|mjs|css)$/.test(name)) continue;
      fs.readFileSync(new URL(name, base), "utf8").split("\n").forEach((line, i) => {
        if (/(?<![\w-])fis(?![\w-])|flags\/1x1|flag-icons\/css/.test(line)) found.push(`${folder}/${name}:${i + 1}`);
      });
    }
  }
  assert.deepEqual(found, [], "the square flags (class fis) are not in the site's sheet: see dashboard/scripts/flag-sheet.mjs");
});
