// Compiles a source of the site for a test: JSX to createElement, imports to require. Each result is kept on disk, so that
// a component is compiled once, not once in each of the test files that draw it (a third of the suite's time).
// Failure modes: docs/audits/2026-12-25/FAILURE_MODES_TEST_COMPILE_CACHE.md.
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const requireLocal = createRequire(path.join(root, "dashboard/package.json"));
const folder =
  process.env.VEGA_TEST_CACHE ||
  path.join(root, "dashboard/node_modules/.cache/vega-tests");
const FORMAT = "1"; // another one when compile() below changes
const LIMIT = 2000;
const digest = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts)
    hash.update(`${Buffer.byteLength(part)}:`).update(part);
  return hash.digest("hex");
};

/** The name of a result: everything that makes it. `file` is relative to the repository, whatever its worktree. */
export const nameOf = (source, file, jsx, next) =>
  `${digest(FORMAT, next, String(jsx), file, source)}.js`;

let babel;
function compile(source, filename, jsx) {
  babel ??= {
    core: requireLocal("next/dist/compiled/babel/core"),
    react: requireLocal("next/dist/compiled/babel/preset-react"),
    commonjs: requireLocal(
      "next/dist/compiled/babel/plugin-transform-modules-commonjs",
    ),
  };
  return babel.core.transformSync(source, {
    presets: jsx ? [[babel.react, { runtime: "classic" }]] : [],
    plugins: [babel.commonjs],
    babelrc: false,
    configFile: false,
    filename,
  }).code;
}

/** The kept code, or null when there is none or it is not whole: its first line is the digest of the rest. */
function kept(file) {
  try {
    const text = readFileSync(file, "utf8");
    const end = text.indexOf("\n");
    const code = text.slice(end + 1);
    return end > 0 && text.slice(0, end) === digest(code) ? code : null;
  } catch {
    return null;
  }
}

function keep(file, code) {
  const writing = `${file}.${randomUUID()}`;
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(writing, `${digest(code)}\n${code}`);
    renameSync(writing, file); // whole or absent, for the other processes
    const files = readdirSync(folder);
    if (files.length <= LIMIT) return;
    const aged = files
      .map((name) => [statSync(path.join(folder, name)).mtimeMs, name])
      .sort((a, b) => b[0] - a[0]);
    for (const [, name] of aged.slice(LIMIT / 2))
      rmSync(path.join(folder, name), { force: true });
  } catch {
    // Nothing is kept: the next process compiles again.
    try {
      rmSync(writing, { force: true });
    } catch {}
  }
}

/** The compiled code of `source`, the text of `filename`. `jsx: false` for a file without JSX. */
export function compileSource(source, filename, { jsx = true } = {}) {
  const { version } = requireLocal("next/package.json");
  const file = path.join(
    folder,
    nameOf(source, path.relative(root, filename), jsx, version),
  );
  const found = kept(file);
  if (found !== null) return found;
  const code = compile(source, filename, jsx);
  keep(file, code);
  return code;
}
