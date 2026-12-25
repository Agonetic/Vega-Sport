import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(
  new URL("../dashboard/frontend/src/calendar.css", import.meta.url),
  "utf8",
);

// With sides of a fixed width, « Analyse » and « Aujourd’hui » overflowed onto the « next week » arrow: on phones and
// tablets a tap on it opened the day's analysis, or came back to today.
test("the calendar's toolbar gives each side the room its buttons need", () => {
  const head = css.match(/^\.calendar-head \{([^}]*)\}/m)?.[1] ?? "";
  assert.match(
    head.replace(/\s+/g, " "),
    /grid-template-columns: minmax\(max-content, 1fr\) minmax\(0, 500px\) minmax\(max-content, 1fr\);/,
  );
  assert.equal(css.match(/grid-template-columns:[^;]*500px/g).length, 1);
});
