// docs/FAILURE_MODES_SITE_SPEED.md, RD-5: what moves without end moves by opacity and transform only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../dashboard/frontend/", import.meta.url));
const files = ["src", "app"]
  .flatMap((dir) =>
    fs
      .readdirSync(path.join(site, dir), { recursive: true })
      .map((name) => path.join(dir, name)),
  )
  .filter((name) => /\.(css|jsx?)$/.test(name))
  .map((name) => ({ name, text: fs.readFileSync(path.join(site, name), "utf8") }))
  .filter(({ text }) => text.includes("@keyframes"));

/** Name of the keyframes → the properties they change. */
const keyframes = ({ text }) =>
  new Map(
    [
      ...text.matchAll(
        /@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g,
      ),
    ].map(([, name, body]) => [
      name,
      [...body.matchAll(/\{([^{}]*)\}/g)].flatMap(([, rules]) =>
        rules
          .split(";")
          .map((rule) => rule.split(":")[0].trim())
          .filter(Boolean),
      ),
    ]),
  );
const endless = files.flatMap((file) => {
  const known = keyframes(file);
  return [...file.text.matchAll(/animation:([^;}]*\binfinite\b[^;}]*)/g)].map(
    ([, value]) => {
      const name = value.split(/\s+/).find((word) => known.has(word));
      return { file: file.name, value: value.trim(), changes: known.get(name) };
    },
  );
});
const css = (name) => files.find((file) => file.name === name).text;

test("RD-5 an endless animation changes only what is not repainted at every frame", () => {
  assert.ok(endless.length >= 12, `${endless.length} endless animations read`);
  const free = new Set(["opacity", "transform", "translate", "rotate", "scale"]);
  for (const { file, value, changes } of endless) {
    assert.ok(changes, `${file}: the keyframes of « ${value} » are in the file`);
    assert.deepEqual(
      changes.filter((property) => !free.has(property)),
      [],
      `${file}: « ${value} »`,
    );
  }
});

test("RD-5 the live halo is drawn on its own, and leaves nothing behind without motion", () => {
  for (const [name, dot] of [
    ["src/home.css", '.home-tick-live[data-tone="live"] .home-tick-dot::after'],
    ["src/components/MatchLive.module.css", ".state.live i::after"],
    ["src/fantasy-club.css", ".fc-dot[data-live]::after"],
  ]) {
    const rules = [...css(name).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) =>
        selector.replace(/\/\*[^]*?\*\//g, "").trim().endsWith(dot),
      )
      .map(([, , body]) => body)
      .join("\n");
    assert.match(rules, /animation: [\w-]+ 1\.6s [\w-]+ infinite;/, name);
    // Reduced motion stops the animation (styles.css, for every element and ::after): what is left is invisible.
    assert.match(rules, /\n {2}opacity: 0;/, name);
  }
  assert.match(
    css("src/styles.css"),
    /prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{[^}]*animation: none !important;/,
  );
});
