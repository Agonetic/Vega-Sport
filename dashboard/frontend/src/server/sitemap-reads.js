/**
 * The sitemap's reads of the Read API (app/sitemap.js), and what becomes of the sitemap
 * when one of them fails.
 *
 * Found on 15 December 2026. A read that failed gave an empty list and said nothing, and
 * the sitemap is kept an hour:
 *  - a 503 took the read's pages out (the players' two reads: 400 of the 1,062 addresses),
 *    and so did an answer slower than 3 s where Next's cache held none for the read (every
 *    read: 13 addresses left, the fixed pages);
 *  - the finished matches were asked with `status=finished`, which the API refuses (HTTP
 *    400: it reads `played`): none was ever listed.
 *
 * Now a read is tried twice (the second time with what is left of the run), a failure is
 * always named, and what the sitemap does with it depends on the failure:
 *  - refused (the request itself is wrong: the same one would be refused again), or an
 *    answer without what it is read for: the sitemap is published without it, and says so;
 *  - anything else (no answer in time, the network, a 5xx, a 429): the sitemap already
 *    published stays. The route throws: Next keeps the last one it generated and tries
 *    again on a later request. While the site is being built there is none to keep, and
 *    a slow API must not fail a build: it is published without the list, and says so.
 */

/** The first attempt's limit; the last one has what is left of the run. */
export const READ_TIMEOUT_MS = 3000;
export const READ_ATTEMPTS = 2;
/** Between two attempts. Asked again at once, Next's cached fetch hands back the answer it is
 *  still putting away (a 503 came back as the same 503, and the API was asked once). */
export const RETRY_PAUSE_MS = 300;
/** The whole run's limit. No visitor waits on the sitemap: it is made again in the background.
 *  An answer in 3.5 s, asked twice, comes in. */
export const RUN_TIMEOUT_MS = 9000;

/** What `next build` writes in NEXT_PHASE (next/constants: PHASE_PRODUCTION_BUILD), and nothing else does. */
export const BUILD_PHASE = "phase-production-build";

// The statuses that say the request is wrong, whoever asks and whenever.
const REFUSED = new Set([400, 404, 405, 410, 413, 414, 422]);

const list = (found) => (Array.isArray(found) ? found : null);
const rows = (json) => list(json?.rows);
const matches = (json) => list(json?.data?.matches);
const record = (json) =>
  json && typeof json === "object" && !Array.isArray(json) ? json : null;

const MANIFEST = {
  path: "/api/dashboard/manifest",
  pick: (json) => (list(json?.competitions) ? json : null),
};

/** The reads that follow the manifest: each one's address, and what its answer is read for. */
export function sitemapReads(season, cupKind) {
  const qs = encodeURIComponent(season);
  return {
    // The cup index the competitions' page reads (the worker's where the manifest says it is
    // served): with the season's chunks it tells which competitions that page can open.
    cupIndex: { path: `/api/cup-index?kind=${cupKind}`, pick: record },
    clubs: {
      path: `/api/rankings/power?kind=clubs&season=${qs}&limit=200`,
      pick: rows,
    },
    playersFirst: {
      path: `/api/rankings/level?season=${qs}&limit=200&page=1`,
      pick: rows,
    },
    playersSecond: {
      path: `/api/rankings/level?season=${qs}&limit=200&page=2`,
      pick: rows,
    },
    nations: {
      path: `/api/nations?season=${qs}`,
      pick: (json) => list(json?.data?.nations),
    },
    // The last hundred played (the API's own order is the oldest first) and the next hundred.
    played: {
      path: `/api/fixtures?season=${qs}&status=played&order=desc&limit=100`,
      pick: matches,
    },
    upcoming: {
      path: `/api/fixtures?season=${qs}&status=upcoming&limit=100`,
      pick: matches,
    },
  };
}

// The limit is kept here, whatever the fetch does with its signal. Next's cached fetch leaves
// the signal out when it refreshes an answer it already holds (next/dist/server/lib/
// patch-fetch.js, « don't pass through signal when revalidating »): every read of a sitemap
// made again, and of a build that starts from the last build's cache. The route's own 3 s
// limit did not hold there. Measured on 15 December 2026, two reads held back: 20 s, the
// sitemap was made again in 20 s; 70 s during such a build, the build gave /sitemap.xml its
// 60 s three times and failed. A read left behind goes on, and Next keeps its answer for the
// next run.
const within = (signal, started) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
    started.then(resolve, reject);
  });

// `timeoutMs` null: the run's limit alone.
async function attempt(get, { path, pick }, timeoutMs, deadline) {
  const signal =
    timeoutMs === null
      ? deadline
      : AbortSignal.any([AbortSignal.timeout(timeoutMs), deadline]);
  try {
    const answer = await within(
      signal,
      Promise.resolve()
        .then(() => get(path, signal))
        .then(async (response) =>
          response.ok
            ? { json: await response.json() }
            : { status: response.status },
        ),
    );
    if (!("json" in answer))
      return {
        reason: `HTTP ${answer.status}`,
        refused: REFUSED.has(answer.status),
      };
    const value = pick(answer.json);
    if (value !== null) return { value };
    return { reason: "an answer without what it is read for", refused: true };
  } catch (error) {
    if (error?.name !== "TimeoutError")
      return { reason: error?.message || String(error), refused: false };
    return {
      reason: deadline.aborted
        ? "no answer before the run's limit"
        : `no answer in ${timeoutMs} ms`,
      refused: false,
    };
  }
}

const pause = (ms, deadline) =>
  within(deadline, new Promise((resolve) => setTimeout(resolve, ms))).catch(
    () => {},
  );

// One read, its attempts included: `{ value }`, or `{ failure }`.
async function read(
  get,
  source,
  { attempts, timeoutMs, retryPauseMs, deadline },
) {
  let last = {
    reason: "not asked: the run's limit had passed",
    refused: false,
  };
  for (let tried = 1; tried <= attempts; tried++) {
    if (tried > 1) await pause(retryPauseMs, deadline);
    if (deadline.aborted) break;
    const limit = tried < attempts ? timeoutMs : null;
    last = await attempt(get, source, limit, deadline);
    if ("value" in last) return last;
    if (last.refused) break;
  }
  return { failure: { path: source.path, ...last } };
}

/** Whether these failures leave the sitemap already published in place. */
export const keepsPublished = (failures, building) =>
  !building && failures.some((failure) => !failure.refused);

/**
 * Every list of the sitemap, read through `get(path, signal)` (a fetch's Response), and the
 * reads that failed. `keep`: nothing to publish, the sitemap already published stays (the
 * reads still to make are then left out).
 */
export async function readSitemap(
  get,
  {
    building = false,
    fallbackSeason,
    attempts = READ_ATTEMPTS,
    timeoutMs = READ_TIMEOUT_MS,
    retryPauseMs = RETRY_PAUSE_MS,
    runTimeoutMs = RUN_TIMEOUT_MS,
  } = {},
) {
  const limits = {
    attempts,
    timeoutMs,
    retryPauseMs,
    deadline: AbortSignal.timeout(runTimeoutMs),
  };
  const first = await read(get, MANIFEST, limits);
  const manifest = first.value ?? null;
  // The failures in the reads' own order, whichever ended first.
  const failures = first.failure ? [first.failure] : [];
  const season = manifest?.defaultSeason || fallbackSeason;
  const cupKind =
    manifest?.capabilities?.cupWorkerIndex === true ? "worker" : "supplemental";
  const found = {};
  if (!keepsPublished(failures, building)) {
    const sources = Object.entries(sitemapReads(season, cupKind));
    const results = await Promise.all(
      sources.map(([, source]) => read(get, source, limits)),
    );
    results.forEach((result, index) => {
      if (result.failure) failures.push(result.failure);
      else found[sources[index][0]] = result.value;
    });
  }
  return {
    manifest,
    season,
    cupKind,
    cupIndex: found.cupIndex || null,
    clubs: found.clubs || [],
    players: [...(found.playersFirst || []), ...(found.playersSecond || [])],
    nations: found.nations || [],
    matches: [...(found.played || []), ...(found.upcoming || [])],
    failures,
    keep: keepsPublished(failures, building),
  };
}

/** The failed reads, in one line of the log. */
export function describeFailures(failures) {
  const named = failures.map(({ path, reason }) => `${path} (${reason})`);
  return `[sitemap] ${failures.length} of its reads failed: ${named.join("; ")}.`;
}
