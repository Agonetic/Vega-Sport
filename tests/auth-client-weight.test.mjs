// docs/FAILURE_MODES_SITE_SPEED.md, WG-1: the browser's @neon/auth gets two small files in place of @supabase/auth-js and
// zod. A new version that asks more of them must fail here, not on the sign-in page.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import small from "../dashboard/frontend/src/services/auth-token-schema.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireLocal = createRequire(path.join(root, "dashboard/package.json"));
const neon = path.dirname(
  path.dirname(requireLocal.resolve("@neon/auth/next")),
);
const read = (file) => fs.readFileSync(path.join(neon, file), "utf8");
const FROM = /(?:from|import)\s*\(?\s*"([^"]+)"/g;

/** The files of @neon/auth the browser's client is made of, and what they import from elsewhere. */
function graph(entry) {
  const files = new Set(),
    outside = new Map();
  const visit = (file) => {
    if (files.has(file)) return;
    files.add(file);
    for (const [, name] of read(file).matchAll(FROM))
      if (name.startsWith(".")) visit(path.join(path.dirname(file), name));
      else outside.set(name, [...(outside.get(name) || []), file]);
  };
  visit(entry);
  return outside;
}

test("the config gives the browser alone the two small files, and they exist", async () => {
  const { default: config } =
    await import("../dashboard/frontend/next.config.mjs");
  const alias = config.turbopack.resolveAlias;
  assert.deepEqual(Object.keys(alias).sort(), ["@supabase/auth-js", "zod"]);
  for (const target of Object.values(alias))
    assert.deepEqual(Object.keys(target), ["browser"]);
  assert.ok(
    fs.existsSync(path.join(root, "dashboard/frontend", alias.zod.browser)),
  );
  assert.ok(requireLocal.resolve(alias["@supabase/auth-js"].browser));
});

test("the browser's client asks @supabase/auth-js for its four error helpers only", async () => {
  const outside = graph("next/index.js");
  assert.deepEqual(outside.get("@supabase/auth-js"), [
    "better-auth-helpers.js",
  ]);
  const [, names] = read("better-auth-helpers.js").match(
    /import \{([^}]+)\} from "@supabase\/auth-js"/,
  );
  assert.deepEqual(
    names
      .split(",")
      .map((name) => name.trim())
      .sort(),
    ["AuthApiError", "AuthError", "isAuthApiError", "isAuthError"],
  );
  const whole = requireLocal("@supabase/auth-js");
  const errors = await import(
    pathToFileURL(
      requireLocal.resolve("@supabase/auth-js/dist/module/lib/errors.js"),
    )
  );
  for (const kind of ["AuthError", "AuthApiError"]) {
    const [a, b] = [whole, errors].map(
      (from) => new from[kind]("No.", 401, "invalid_credentials"),
    );
    assert.deepEqual(
      { ...b, message: b.message, name: b.name },
      { ...a, message: a.message, name: a.name },
    );
    for (const check of ["isAuthError", "isAuthApiError"]) {
      assert.equal(errors[check](b), whole[check](a));
      for (const other of [null, undefined, "No.", new Error("No."), {}])
        assert.equal(errors[check](other), whole[check](other));
    }
  }
});

test("the browser's client asks zod for one check of two fields, answered as zod does", () => {
  const outside = graph("next/index.js");
  assert.deepEqual(outside.get("zod"), ["adapter-core.js"]);
  const source = read("adapter-core.js");
  assert.match(source, /import z from "zod";/);
  // Every use of `z.` and of the schema it makes.
  assert.deepEqual(
    [...source.matchAll(/\bz\.(\w+)/g)].map(([, name]) => name),
    ["object", "string", "number"],
  );
  assert.deepEqual(
    [...source.matchAll(/anonymousTokenResponseSchema\.(\w+)/g)].map(
      ([, name]) => name,
    ),
    ["safeParse"],
  );
  const zod = requireLocal("zod").z;
  const schema = (z) => z.object({ token: z.string(), expires_at: z.number() });
  for (const value of [
    { token: "a", expires_at: 1 },
    { token: "a", expires_at: 1, more: true },
    { token: "", expires_at: 0 },
    { token: "a", expires_at: "1" },
    { token: "a", expires_at: NaN },
    { token: "a", expires_at: Infinity },
    { token: null, expires_at: 1 },
    { token: "a" },
    {},
    [],
    null,
    undefined,
    "a",
  ]) {
    const { success, data } = schema(zod).safeParse(value);
    const mine = schema(small).safeParse(value);
    assert.equal(mine.success, success, JSON.stringify(value));
    assert.deepEqual(mine.data, data);
  }
});
