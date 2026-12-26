/**
 * The API reads of the pages the server draws (entity-, home- and directory-bootstrap.js), kept between two makings
 * of a page: a failure of the API gives back its last answer, where the page used to be made again without its data and
 * served empty to everyone, even after the API was back (docs/FAILURE_MODES_SITE_SPEED.md, KP-1 to KP-12).
 *
 * `unstable_cache` rather than `fetch`'s own cache: both renew an old answer while a static page is made, but only the
 * first falls back on the one it had when the renewal throws.
 */
import { unstable_cache } from "next/cache.js";
import { after } from "next/server.js";

/** What a page may still take, once its reads are cut, to be made with the answers kept (bootstrap-deadline.js). */
export const KEPT_GRACE_MS = 400;

/** Refusals that say nothing of the address: the door before the API or its key, asked too early, too often, too slowly. */
const REFUSED = new Set([401, 403, 408, 425, 429]);

/** One answer of the API. Throws when it gave none: an outage, a refusal to be asked again, a cut or late answer. */
async function ask(url, init) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const { status } = response;
  if (status >= 500 || REFUSED.has(status))
    throw new Error(`Initial data unavailable (${status})`);
  return {
    at: Date.now(),
    status,
    date: response.headers.get("date"),
    age: response.headers.get("age"),
    body: response.ok ? await response.json() : null,
  };
}

/**
 * Next puts the text of the function it keeps into the key, and the minifier names its variables anew: the same address
 * was kept under several keys in one build, and lost its last answer at the next. One text for all (KP-12).
 */
const named = (read) =>
  Object.defineProperty(read, "toString", { value: () => "page-read" });

/** Lets a read end once the page is sent: the hosting stops a function that has answered. */
function finishAfterPage(read) {
  try {
    if (process.env.NEXT_RUNTIME) after(() => read);
  } catch {
    // A host that cannot wait: the read is made again with the next page.
  }
}

/**
 * Reads `path` with `fetchJson` (pageReader) beside the page's own reads, `budgetMs` long at most. The page waits for it
 * `waitMs` at most, from now: the function returned gives the answer (null when the API has none for this address),
 * else the last one kept, else undefined. Neither is ever older than `keptS` seconds, an outage included. A late answer
 * is kept for the next making of the page. `revalidate`: as pageReader.
 */
export function readBeside(
  fetchJson,
  path,
  { waitMs, budgetMs, keptS, revalidate },
) {
  let answer, readAt;
  const read = fetchJson(path, {
    signal: AbortSignal.timeout(budgetMs),
    ...(revalidate && { revalidate }),
    onKept: (at) => {
      readAt = at;
    },
  }).then(
    (body) => {
      if (!(Date.now() - readAt > keptS * 1000)) answer = body ?? null;
    },
    () => {},
  );
  const late = new Promise((resolve) => setTimeout(resolve, waitMs));
  const kept = fetchJson.kept?.(path, keptS);
  return async () => {
    await Promise.race([read, late]);
    if (answer !== undefined) return answer;
    finishAfterPage(read);
    return kept;
  };
}

/** Outside Next (the tests), nothing is kept. */
const nextKeep = (read, key, options) =>
  process.env.NEXT_RUNTIME ? unstable_cache(read, key, options) : read;

/**
 * A page's reader: `(path, { revalidate, signal, onHeaders, onKept })` gives the answer's body, or null on a 404.
 * Another refusal, or a failure with nothing kept, throws.
 *
 * `onHeaders`: the answer's `date` and `age`, as sent then. `onKept(at)`: the answer is older than `revalidate`, it was
 * read at `at`; the page must not pass it off as new.
 *
 * `kept(path, maxAge)`: the body of the last answer, `maxAge` seconds old at most, without asking the API; undefined
 * without one.
 */
export function pageReader({
  origin,
  headers,
  budgetMs,
  revalidate: usual,
  keep = nextKeep,
}) {
  // The key holds the format of what `ask` gives (another list of fields, another number) and the address, never the
  // server's own key to the API.
  const keyOf = (url) => ["page-1", url];
  async function read(
    path,
    { revalidate = usual, signal, onHeaders, onKept } = {},
  ) {
    const init = {
      headers: { Accept: "application/json", ...headers() },
      signal: signal || AbortSignal.timeout(budgetMs),
    };
    const url = origin + path;
    const answer = await keep(
      named(() => ask(url, init)),
      keyOf(url),
      { revalidate },
    )();
    if (Date.now() - answer.at > revalidate * 1000) onKept?.(answer.at);
    if (answer.status === 404) return null;
    if (answer.status >= 300)
      throw new Error(`Initial data refused (${answer.status})`);
    onHeaders?.(
      new Headers(
        ["date", "age"].flatMap((name) =>
          answer[name] == null ? [] : [[name, answer[name]]],
        ),
      ),
    );
    return answer.body;
  }
  read.kept = async (path, maxAge) => {
    // Without one, the refusal is not kept: the next read asks.
    const answer = await keep(
      named(() => Promise.reject(new Error("Nothing kept"))),
      keyOf(origin + path),
      { revalidate: false },
    )().catch(() => null);
    return answer && Date.now() - answer.at <= maxAge * 1000
      ? answer.body
      : undefined;
  };
  return read;
}

/**
 * The same reader for one page made at `now`, and that page's own time: `now`, or when the oldest kept answer it was
 * given was read. The browser counts the age of what it was sent from there, and reads it again at once.
 */
export function pageReads(fetchJson, now) {
  let madeAt = now;
  const onKept = (at) => {
    madeAt = Math.min(madeAt, at);
  };
  return {
    read: (path, options) => fetchJson(path, { ...options, onKept }),
    madeAt: () => madeAt,
  };
}
