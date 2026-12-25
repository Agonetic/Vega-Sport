import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localizeServiceError } from "../dashboard/frontend/src/i18n/domain.js";

const source = (path) =>
  readFileSync(
    new URL(`../dashboard/frontend/src/${path}`, import.meta.url),
    "utf8",
  );

// The menus and the footer are part of the page, and the page waits for its first read: when that read failed,
// one line and a button were left on an empty screen.
test("a first read that fails keeps the site's header and footer", () => {
  assert.match(
    source("hooks/FootballContext.jsx"),
    /pageResource\.error && !pageResource\.loading \? \(\s*<LoadingPage href=\{navigationHref\}>\{page\}<\/LoadingPage>/,
  );
  const frame = source("components/LoadingPage.jsx");
  assert.match(frame, /aria-busy=\{!children\}/);
  assert.match(frame, /\{children \|\|/);
});

test("a cut connection is told in the visitor's language, whatever the browser", () => {
  const t = (key) => key;
  for (const words of [
    "Failed to fetch",
    "Load failed",
    "NetworkError when attempting to fetch resource.",
    "signal timed out",
    "The operation was aborted due to timeout",
  ])
    assert.equal(
      localizeServiceError(new TypeError(words), t),
      "errors.loadFailed",
    );
  assert.equal(
    localizeServiceError("Données indisponibles (HTTP 503)", t),
    "errors.dataUnavailableHttp",
  );
});
