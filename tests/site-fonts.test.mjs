// docs/FAILURE_MODES_SITE_SPEED.md, WG-3: a letter is in one file of a family, and that file is there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const site = new URL("../dashboard/frontend/", import.meta.url);
const css = fs.readFileSync(new URL("src/fonts.css", site), "utf8");
const faces = [...css.matchAll(/@font-face \{([^}]+)\}/g)].map(([, body]) => ({
  family: body.match(/font-family: "([^"]+)"/)[1],
  file: body.match(/url\("([^"]+)"\)/)[1],
  ranges: [
    ...body
      .split("unicode-range:")[1]
      .matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g),
  ].map(([, from, to]) => [parseInt(from, 16), parseInt(to || from, 16)]),
}));
const filesOf = (letter) =>
  faces
    .filter((face) => face.family === "STATARENA Inter")
    .filter((face) =>
      face.ranges.some(
        ([from, to]) =>
          letter.codePointAt(0) >= from && letter.codePointAt(0) <= to,
      ),
    )
    .map((face) => face.file);

test("every font file named is served", () => {
  assert.equal(faces.length, 7);
  for (const { file } of faces)
    assert.ok(fs.statSync(new URL(`public${file}`, site)).size > 1_000, file);
});

test("a Romanian name does not bring the large file of rare letters", () => {
  for (const letter of "ȘșȚț")
    assert.deepEqual(filesOf(letter), [
      "/fonts/inter-latin-ext-romanian.woff2",
    ]);
  for (const letter of "ăâîşţ")
    assert.ok(!filesOf(letter).includes("/fonts/inter-latin-ext.woff2"));
  // Its neighbours stay where they were.
  for (const letter of "\u0217\u021cȳə")
    assert.deepEqual(filesOf(letter), ["/fonts/inter-latin-ext.woff2"]);
  assert.ok(
    fs.statSync(new URL("public/fonts/inter-latin-ext-romanian.woff2", site))
      .size < 5_000,
  );
});
