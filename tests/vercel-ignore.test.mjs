// The site is built again only when something it is made of changed (dashboard/frontend/vercel.json, ignoreCommand).
// Failure modes: docs/audits/2026-12-25/FAILURE_MODES_CI_AND_DEPLOY_STATE.md, C.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FRONTEND = path.join(ROOT, "dashboard/frontend");
const { ignoreCommand } = JSON.parse(
  readFileSync(path.join(FRONTEND, "vercel.json"), "utf8"),
);
const work = mkdtempSync(path.join(tmpdir(), "vercel-ignore-"));
after(() => rmSync(work, { recursive: true, force: true }));

const env = {
  PATH: process.env.PATH,
  HOME: work,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "T",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "T",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

let made = 0;
/** A repository of the shape of this one, the site's command in it. */
function repository() {
  const dir = path.join(work, `origin-${made++}`);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  const commit = (files, message = "change") => {
    for (const [name, text] of Object.entries(files)) {
      const target = path.join(dir, name);
      if (text === null) rmSync(target);
      else {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  mkdirSync(path.join(dir, "dashboard/frontend"), { recursive: true });
  copyFileSync(
    path.join(FRONTEND, "vercel-ignore.sh"),
    path.join(dir, "dashboard/frontend/vercel-ignore.sh"),
  );
  const first = commit({
    "dashboard/frontend/app/page.jsx": "1",
    "dashboard/shared/pages": "1",
    "backend/vega/worker": "1",
    "NOTES.md": "1",
  });
  return { dir, commit, first };
}

/** The command as Vercel runs it: a clone of ten commits, in the site's folder, by a shell. */
function decision(repo, previous, change = () => {}) {
  const clone = path.join(work, `clone-${made++}`);
  git(work, "clone", "-q", "--depth=10", pathToFileURL(repo.dir).href, clone);
  change(clone);
  const done = spawnSync("sh", ["-c", ignoreCommand], {
    cwd: path.join(clone, "dashboard/frontend"),
    env:
      previous === undefined
        ? env
        : { ...env, VERCEL_GIT_PREVIOUS_SHA: previous },
    encoding: "utf8",
  });
  assert.ok([0, 1].includes(done.status), `${done.status}: ${done.stderr}`);
  return done.status === 0 ? "cancelled" : "built";
}

test("C1: the server, its deployment, the tests and the notes alone: no build", () => {
  const repo = repository();
  repo.commit({
    "backend/vega/worker": "2",
    "infra/aws/deploy": "2",
    "docs/audits/note": "2",
    "tests/a": "2",
    ".github/workflows/ci": "2",
    ".claude/settings": "{}",
    ".git-blame-ignore-revs": "2",
    "NOTES.md": "2",
  });
  assert.equal(decision(repo, repo.first), "cancelled");
  repo.commit({ "backend/vega/worker": null });
  assert.equal(decision(repo, repo.first), "cancelled");
});

test("C2: the site changed since the deployment in service, whatever the last commit changes: build", () => {
  for (const name of [
    "dashboard/frontend/app/page.jsx",
    "dashboard/shared/pages",
    "dashboard/frontend/public/new.svg",
    "dashboard/frontend/README.md",
    "dashboard/scripts/tool",
    "dashboard/bun.lock",
  ]) {
    const repo = repository();
    repo.commit({ [name]: "2" });
    repo.commit({ "backend/vega/worker": "2" });
    assert.equal(decision(repo, repo.first), "built", name);
  }
});

test("C3: no previous deployment, a commit out of the clone, no history: build", () => {
  const repo = repository();
  for (let i = 0; i < 12; i++) repo.commit({ "backend/vega/worker": `${i}` });
  assert.equal(decision(repo, undefined), "built", "no previous deployment");
  assert.equal(decision(repo, ""), "built", "an empty one");
  assert.equal(decision(repo, repo.first), "built", "older than the clone");
  assert.equal(decision(repo, "f".repeat(40)), "built", "an unknown commit");
  assert.equal(decision(repo, "HEAD~1"), "built", "not a commit's name");
  assert.equal(decision(repo, "--help"), "built", "an option");
  const recent = git(repo.dir, "rev-parse", "HEAD~3");
  assert.equal(decision(repo, recent), "cancelled", "the same, in the clone");
  assert.equal(
    decision(repo, recent, (clone) =>
      rmSync(path.join(clone, ".git"), { recursive: true }),
    ),
    "built",
    "no history",
  );
  assert.equal(
    decision(repo, recent, (clone) =>
      rmSync(path.join(clone, "dashboard/frontend/vercel-ignore.sh")),
    ),
    "built",
    "no script",
  );
});

test("C4, C5, C6: the same commit again, a file nobody classified, a file moved out of the site: build", () => {
  const repo = repository();
  assert.equal(decision(repo, repo.first), "built", "the same commit");
  for (const name of ["package.json", ".vercelignore", "data/x.json"]) {
    const other = repository();
    other.commit({ [name]: "{}" });
    assert.equal(decision(other, other.first), "built", name);
  }
  repo.commit({
    "dashboard/shared/pages": null,
    "backend/pages": "1",
  });
  assert.equal(decision(repo, repo.first), "built", "moved out");
});

// --- What the build reads ---------------------------------------------------------------------------------------------

/** The strings of a source without its comments, each with the code before it: [{ value, before }]. */
function strings(source) {
  const found = [];
  let code = "";
  for (let i = 0; i < source.length;) {
    const two = source.slice(i, i + 2);
    if (two === "//") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (two === "/*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (`"'\``.includes(source[i])) {
      const quote = source[i];
      const start = ++i;
      while (
        i < source.length &&
        source[i] !== quote &&
        (quote === "`" || source[i] !== "\n")
      )
        i += source[i] === "\\" ? 2 : 1;
      found.push({ value: source.slice(start, i), before: code.slice(-120) });
      code += '""';
      i++;
    } else code += source[i++];
  }
  return found;
}

const MODULE =
  /(?:\bfrom|\bimport|\b(?:import|require|require\.resolve|import\.meta\.resolve)\s*\()\s*$/;
// The same on a line that is no comment, whatever the strings before it (an apostrophe in a text, a quote in a regular expression).
const LINE =
  /^(?!\s*(?:\/\/|\/?\*)).*?\b(?:from|import|require)\s*\(?\s*(["'])(\.\.?\/[^"'\n]+)\1/gm;
const FILE =
  /\b(?:URL|\w*[rR]ead\w*|open|join|resolve)\s*\((?:[^()]|\([^()]*\))*$/; // the innermost call still open

/** What a file of the site names outside dashboard/: its imports, its style sheets', the files it opens. */
function outside(file, source) {
  const out = new Set();
  const site = path.join(ROOT, "dashboard") + path.sep;
  const check = (name, from = path.dirname(file)) => {
    const target = path.resolve(from, name.split(/[?#]/)[0]);
    if (!`${target}${path.sep}`.startsWith(site)) out.add(name);
  };
  if (file.endsWith(".css")) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, , name] of css.matchAll(
      /(?:@import\s+|url\(\s*)(["']?)([^"')\s;]+)\1/g,
    ))
      if (/^\.\.?\//.test(name)) check(name);
    return [...out];
  }
  for (const { value, before } of strings(source)) {
    if (MODULE.test(before)) {
      if (/^\.\.?(?:\/|$)/.test(value)) check(value);
      else {
        const name = value
          .split("/")
          .slice(0, value.startsWith("@") ? 2 : 1)
          .join("/");
        // An alias, an absolute path, a package nobody installs: not a module this check can follow.
        if (value && !packages.has(name) && !value.startsWith("node:"))
          out.add(value);
      }
    } else if (/^(?:\.\.\/|\.\.$)/.test(value)) {
      const call = FILE.exec(before)?.[0];
      if (call)
        check(value, call.includes("process.cwd()") ? FRONTEND : undefined);
    }
  }
  for (const [, , name] of source.matchAll(LINE)) check(name);
  return [...out];
}

// The packages of dashboard/bun.lock, installed for the build, and Node's own modules.
const packages = new Set([
  ...builtinModules,
  ...[
    ...readFileSync(path.join(ROOT, "dashboard/bun.lock"), "utf8").matchAll(
      /^ {4}"([^"]+)": \[/gm,
    ),
  ].map(([, name]) => name),
]);

test("C7: the site reads nothing outside dashboard/", () => {
  const seen = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (/^(?:node_modules|\.next(?:-dev)?|public)$/.test(entry.name))
        continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:[cm]?[jt]sx?|css)$/.test(entry.name)) {
        const names = outside(file, readFileSync(file, "utf8"));
        for (const name of names)
          seen.push(`${path.relative(ROOT, file)}: ${name}`);
        walk.files++;
      }
    }
  };
  walk.files = 0;
  walk(FRONTEND);
  walk(path.join(ROOT, "dashboard/shared"));
  assert.ok(walk.files > 400, `${walk.files} files read`);
  assert.deepEqual(
    seen.sort(),
    // The repository's root, where Next looks for modules: what it takes there is what the files above import.
    ["dashboard/frontend/next.config.mjs: ../.."],
    "read by the build and ignored by dashboard/frontend/vercel-ignore.sh: the site would go stale",
  );
});

test("C7: the check sees every way to read a file outside the site", () => {
  const file = path.join(FRONTEND, "src/services/x.js");
  const names = (source, name = file) => outside(name, source);
  for (const source of [
    'import a from "../../../../backend/api/src/a.mjs";',
    'export { a } from "../../../../backend/a.mjs";',
    'import "../../../../docs/a.css";',
    'const a = await import("../../../../tests/a.mjs");',
    'const a = require("../../../../infra/a.json");',
    'const a = new URL("../../../../backend/a.json", import.meta.url);',
    'readFileSync(path.join(process.cwd(), "../../backend/a.json"));',
    'const glob = "/*"; import a from "../../../../backend/a.mjs"; // */',
    "<p>`</p>;\nimport a from '../../../../backend/a.mjs';",
    'import a from "@/a.js";',
    'import a from "left-out";',
  ])
    assert.equal(names(source).length, 1, source);
  for (const source of [
    'import a from "../../../shared/pages.js";',
    'import { a } from "next/navigation";',
    'import a from "node:path";',
    '// import a from "../../../../backend/a.mjs";',
    '/* import a from "../../../../backend/a.mjs"; */',
    'const a = new URL("https://example.com/a");',
    'const a = new URL("/api/a", origin);',
    'const text = "from the ../../../../ of it";',
  ])
    assert.deepEqual(names(source), [], source);
  const sheet = path.join(FRONTEND, "src/a.css");
  assert.equal(names('a { b: url("../../../docs/a.svg") }', sheet).length, 1);
  assert.equal(names("a { b: url(../public/a.svg) }", sheet).length, 0);
});

test("C8: Vercel keeps the clone's history for the command", () => {
  // The files .vercelignore names are removed before the command runs, .git included.
  const lines = readFileSync(path.join(ROOT, ".vercelignore"), "utf8")
    .split("\n")
    .map((line) => line.trim());
  assert.deepEqual(
    lines.filter((line) => /^\/?\.git\/?$|^\.?\*+$/.test(line)),
    [],
  );
  assert.ok(lines.includes("docs/") && lines.includes("tests/"));
});
