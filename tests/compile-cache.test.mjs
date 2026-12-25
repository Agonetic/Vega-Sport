// The site's tests compile a component once (tests/support/compile.mjs).
// Failure modes: docs/audits/2026-12-25/FAILURE_MODES_TEST_COMPILE_CACHE.md. Each reading is a process of its own.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELPER = path.join(ROOT, "tests/support/compile.mjs");
const work = mkdtempSync(path.join(tmpdir(), "compile-cache-"));
after(() => rmSync(work, { recursive: true, force: true }));

const SOURCE = `import React from "react";\nexport const Box = ({ a }) => <p className="é">{a}</p>;\n`;
const PROGRAM = `
import { createRequire } from "node:module";
const { compileSource } = await import(${JSON.stringify(`file://${HELPER}`)});
const [source, file, options] = JSON.parse(process.env.INPUT);
let code = null, error = null;
try { code = compileSource(source, file, options ?? undefined); } catch (e) { error = e.message; }
const loaded = Object.keys(createRequire(import.meta.url).cache).some((f) => f.includes("compiled/babel"));
console.log(JSON.stringify({ code, error, loaded }));
`;
let folders = 0;
const folder = () => path.join(work, `cache-${folders++}`);

/** What a new process answers: the code or the error, and whether it loaded Babel. */
async function compiled(
  cache,
  source = SOURCE,
  file = path.join(ROOT, "a.jsx"),
  options = undefined,
) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "-e", PROGRAM],
    {
      env: {
        ...process.env,
        VEGA_TEST_CACHE: cache,
        INPUT: JSON.stringify([source, file, options]),
      },
    },
  );
  return JSON.parse(stdout);
}

test("CC1: the same source in another process: the same code, without Babel", async () => {
  const cache = folder();
  const first = await compiled(cache);
  assert.equal(first.loaded, true);
  assert.match(first.code, /React\.createElement\("p"|createElement\("p"/);
  assert.match(first.code, /exports\.Box/);
  const second = await compiled(cache);
  assert.deepEqual(second, { ...first, loaded: false });
});

test("CC2: another source, file or option is compiled again", async () => {
  const cache = folder();
  await compiled(cache);
  const other = await compiled(
    cache,
    SOURCE.replace("<p ", "<div ").replace("</p>", "</div>"),
  );
  assert.equal(other.loaded, true);
  assert.match(other.code, /"div"/);
  assert.equal(
    (await compiled(cache, SOURCE, path.join(ROOT, "b.jsx"))).loaded,
    true,
  );
  const plain = "export const a = 1;\n";
  assert.equal(
    (await compiled(cache, plain, path.join(ROOT, "a.js"), { jsx: true }))
      .loaded,
    true,
  );
  assert.equal(
    (await compiled(cache, plain, path.join(ROOT, "a.js"), { jsx: false }))
      .loaded,
    true,
  );
});

test("CC2: the name of a result holds the version of Next.js, and not where the repository is", async () => {
  const { nameOf } = await import(HELPER);
  const names = [
    nameOf("s", "a.js", true, "16.0.0"),
    nameOf("s", "a.js", true, "16.0.1"),
    nameOf("s", "a.js", false, "16.0.0"),
    nameOf("s", "b.js", true, "16.0.0"),
    nameOf("t", "a.js", true, "16.0.0"),
    nameOf("sa", ".js", true, "16.0.0"),
  ];
  assert.equal(new Set(names).size, names.length);
});

test("CC3: a kept file cut short or altered is compiled again and replaced", async () => {
  const cache = folder();
  const { code } = await compiled(cache);
  const [name] = readdirSync(cache);
  const whole = readFileSync(path.join(cache, name), "utf8");
  for (const damaged of [
    "",
    whole.slice(0, -10),
    whole.replace("Box", "Bax"),
    "\n",
  ]) {
    writeFileSync(path.join(cache, name), damaged);
    assert.deepEqual(await compiled(cache), {
      code,
      error: null,
      loaded: true,
    });
    assert.equal(readFileSync(path.join(cache, name), "utf8"), whole);
  }
});

test("CC4: a folder that cannot be written: compiled all the same", async () => {
  const file = path.join(work, "a-file");
  writeFileSync(file, "");
  const answer = await compiled(path.join(file, "cache"));
  assert.equal(answer.error, null);
  assert.match(answer.code, /exports\.Box/);
});

test("CC5: a source that does not compile fails each time and is not kept", async () => {
  const cache = folder();
  const first = await compiled(cache, "export const = <p>;");
  assert.ok(first.error);
  assert.deepEqual(await compiled(cache, "export const = <p>;"), first);
  assert.equal(existsSync(cache) && readdirSync(cache).length > 0, false);
});

test("CC6: several processes at once", async () => {
  const cache = folder();
  const answers = await Promise.all(
    Array.from({ length: 4 }, () => compiled(cache)),
  );
  assert.equal(new Set(answers.map((a) => a.code)).size, 1);
  assert.equal(readdirSync(cache).length, 1);
});

test("CC7: past its limit the folder loses its oldest files", async () => {
  const cache = folder();
  mkdirSync(cache, { recursive: true });
  for (let i = 0; i < 2100; i++) {
    const file = path.join(cache, `${String(i).padStart(64, "0")}.js`);
    writeFileSync(file, "x");
    utimesSync(file, 1000 + i, 1000 + i);
  }
  await compiled(cache);
  const left = readdirSync(cache);
  assert.ok(left.length <= 2000, `${left.length} files`);
  assert.ok(left.length >= 900, `${left.length} files`);
  assert.ok(
    left.includes(`${"2099".padStart(64, "0")}.js`),
    "the newest stays",
  );
  assert.ok(!left.includes(`${"0".padStart(64, "0")}.js`), "the oldest goes");
  assert.equal((await compiled(cache)).loaded, false);
});

test("CC8: no other test of the site compiles by itself (reading a source's tree is another thing)", () => {
  const files = [
    ...readdirSync(path.join(ROOT, "tests")).map((f) => `tests/${f}`),
    ...readdirSync(path.join(ROOT, "tests/support")).map(
      (f) => `tests/support/${f}`,
    ),
  ].filter(
    (f) => f.endsWith(".mjs") && !/compile(?:-cache\.test)?\.mjs$/.test(f),
  );
  assert.deepEqual(
    files.filter((f) =>
      /\btransform(?:Sync|Async|File\w*)\s*\(/.test(
        readFileSync(path.join(ROOT, f), "utf8"),
      ),
    ),
    [],
  );
});
