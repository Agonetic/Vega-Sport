// A short failure of the API must not empty a page that was good (docs/FAILURE_MODES_SITE_SPEED.md, KP-1 to KP-12).
// Written before the code: on main, a page made again during an outage came without its data, and was kept so.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

// As Next's server does before anything else is loaded: its storages are made from it.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { workAsyncStorage } =
  await import("../dashboard/node_modules/next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } =
  await import("../dashboard/node_modules/next/dist/server/app-render/work-unit-async-storage.external.js");
const { unstable_cache } =
  await import("../dashboard/node_modules/next/cache.js");
const { KEPT_GRACE_MS, pageReader, pageReads } =
  await import("../dashboard/frontend/src/server/page-read.js");
const { runWithDeadline } =
  await import("../dashboard/frontend/src/server/bootstrap-deadline.js");
const { prepareEntityBootstrap } =
  await import("../dashboard/frontend/src/server/entity-bootstrap.js");
const { prepareDirectoryBootstrap } =
  await import("../dashboard/frontend/src/server/directory-bootstrap.js");
const { prepareHomeBootstrap } =
  await import("../dashboard/frontend/src/server/home-bootstrap.js");

const ORIGIN = "https://api.test";

/** Next's own `unstable_cache`, as a static page being made runs it, over a store kept from one making to the next. */
function site() {
  const store = new Map();
  let clock = 0;
  const incrementalCache = {
    generateSimpleCacheKey: async (key) => key,
    get: async (key, { revalidate }) => {
      const entry = store.get(key);
      return (
        entry && {
          value: entry.value,
          isStale: clock - entry.at > revalidate * 1000,
        }
      );
    },
    set: async (key, value) => void store.set(key, { value, at: clock }),
  };
  return {
    store,
    /** Later, by the cache's clock. */
    later: (ms) => (clock += ms),
    make: async (work) => {
      const page = { incrementalCache, route: "/loc/[lang]/matchs/e/[id]" };
      const made = await workAsyncStorage.run(page, () =>
        workUnitAsyncStorage.run(
          { type: "prerender-legacy", revalidate: 300, tags: null },
          work,
        ),
      );
      await Promise.all(Object.values(page.pendingRevalidates || {}));
      return made;
    },
  };
}

/** The API's answers, one function for all addresses; `asked` lists what it was asked. */
async function withApi(answer, run) {
  const real = globalThis.fetch,
    log = console.error,
    asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), init });
    init.signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal.reason), {
        once: true,
      });
      Promise.resolve()
        .then(() => answer(String(url)))
        .then(resolve, reject);
    });
  };
  // Next writes each failed renewal in the log.
  console.error = () => {};
  try {
    return await run(asked);
  } finally {
    globalThis.fetch = real;
    console.error = log;
  }
}

const reader = (options = {}) =>
  pageReader({
    origin: ORIGIN,
    headers: () => ({}),
    budgetMs: 500,
    revalidate: 60,
    keep: unstable_cache,
    ...options,
  });
const DOWN = () =>
  new Response('{"error":"DATA_UNAVAILABLE"}', { status: 503 });

test("KP-1: an outage gives back the last answer, and the API's return a new one", async () => {
  const next = site(),
    read = reader();
  const page = (answer) =>
    withApi(answer, () => next.make(() => read("/api/x")));
  assert.deepEqual(await page(() => Response.json({ n: 1 })), { n: 1 });
  next.later(61_000);
  for (const failure of [
    DOWN,
    () => new Response("", { status: 500 }),
    () => new Response("slow down", { status: 429 }),
    // The door before the API, or its key while it changes: nothing about the address.
    () => new Response("", { status: 401 }),
    () => new Response("", { status: 403 }),
    () => new Response('{"n":', { status: 200 }),
    () => Promise.reject(new TypeError("fetch failed")),
  ])
    assert.deepEqual(await page(failure), { n: 1 });
  assert.deepEqual(await page(() => Response.json({ n: 2 })), { n: 2 });
});

test("KP-2: while an answer is recent, the API is not asked", async () => {
  const next = site(),
    read = reader();
  await withApi(
    () => Response.json({ n: 1 }),
    async (asked) => {
      await next.make(() => read("/api/x"));
      next.later(59_000);
      await next.make(() => read("/api/x"));
      assert.equal(asked.length, 1);
    },
  );
});

test("KP-3: nothing kept, the failure stays a failure (a first visit, a build without the API)", async () => {
  const next = site(),
    read = reader();
  await withApi(DOWN, () =>
    assert.rejects(
      next.make(() => read("/api/x")),
      /503/,
    ),
  );
  assert.equal(next.store.size, 0, "a failure is never kept");
});

test("KP-4: what the API says of an address replaces what was kept", async () => {
  const next = site(),
    read = reader();
  const page = (answer) =>
    withApi(answer, () => next.make(() => read("/api/x")));
  await page(() => Response.json({ n: 1 }));
  next.later(61_000);
  assert.equal(await page(() => new Response("{}", { status: 404 })), null);
  assert.equal(await page(DOWN), null, "the match withdrawn stays withdrawn");
  next.later(61_000);
  await assert.rejects(
    page(() => new Response("{}", { status: 400 })),
    /400/,
  );
});

test("KP-5: a page given old answers says so, with the oldest one's time", async () => {
  const next = site(),
    now = Date.now(),
    seen = [];
  const old = now - 3_600_000;
  const read = reader({
    keep: (ask, key, options) => async () => {
      const answer = await unstable_cache(ask, key, options)();
      return key[1].endsWith("/old") ? { ...answer, at: old } : answer;
    },
  });
  await withApi(
    () => Response.json({ n: 1 }),
    () =>
      next.make(async () => {
        const page = pageReads(read, now);
        await page.read("/api/new");
        assert.equal(page.madeAt(), now);
        await page.read("/api/old", {
          onHeaders: (headers) => seen.push(headers.get("date")),
        });
        assert.equal(page.madeAt(), old);
      }),
  );
  assert.deepEqual(seen, [null]);
});

test("KP-6: the answer's own dates are kept with it", async () => {
  const next = site(),
    read = reader(),
    date = "Thu, 24 Dec 2026 20:00:00 GMT";
  const page = (answer) =>
    withApi(answer, () =>
      next.make(async () => {
        let seen;
        await read("/api/x", {
          onHeaders: (headers) =>
            (seen = [headers.get("date"), headers.get("age")]),
        });
        return seen;
      }),
    );
  const first = await page(() =>
    Response.json({ n: 1 }, { headers: { date, age: "12" } }),
  );
  assert.deepEqual(first, [date, "12"]);
  next.later(61_000);
  assert.deepEqual(await page(DOWN), first);
});

test("KP-7: the server's key to the API is sent, never kept", async () => {
  const next = site(),
    key = "secret-".repeat(6),
    read = reader({ headers: () => ({ "X-Vega-Edge-Key": key }) });
  await withApi(
    () => Response.json({ n: 1 }),
    async (asked) => {
      await next.make(() => read("/api/x"));
      assert.equal(asked[0].init.headers["X-Vega-Edge-Key"], key);
    },
  );
  assert.equal(next.store.size, 1);
  assert.ok(!JSON.stringify([...next.store]).includes(key));
});

test("KP-8: a slow API: the page is made with what was kept, within its budget and the grace", async () => {
  const next = site(),
    read = reader();
  const page = (answer) =>
    withApi(answer, () =>
      next.make(() =>
        runWithDeadline(
          // The second address depends on the first answer, as a club's exact read on its manifest.
          async (signal) => {
            const { n } = await read("/api/x", { signal });
            return [n, await read(`/api/y?n=${n}`, { signal })];
          },
          80,
          null,
          { graceMs: KEPT_GRACE_MS },
        ),
      ),
    );
  const good = await page((url) =>
    Response.json(url.includes("/y") ? { y: 1 } : { n: 1 }),
  );
  assert.deepEqual(good, [1, { y: 1 }]);
  next.later(61_000);
  const started = Date.now();
  assert.deepEqual(await page(() => new Promise(() => {})), good);
  assert.ok(
    Date.now() - started < 80 + KEPT_GRACE_MS,
    "the second read does not start a budget of its own",
  );
});

test("KP-9: a slow API and nothing kept: the page does not wait for the grace", async () => {
  const next = site(),
    read = reader(),
    started = Date.now();
  const made = await withApi(
    () => new Promise(() => {}),
    () =>
      next.make(() =>
        runWithDeadline((signal) => read("/api/x", { signal }), 60, "empty", {
          graceMs: 5_000,
        }),
      ),
  );
  assert.equal(made, "empty");
  assert.ok(Date.now() - started < 1_000);
  // Work that hears nothing is still cut, at the end of the grace.
  assert.equal(
    await runWithDeadline(() => new Promise(() => {}), 20, "empty", {
      graceMs: 20,
    }),
    "empty",
  );
});

test("KP-11: what is kept names its format: another one is never read as this one", async () => {
  const keys = [];
  const kept = [];
  const read = reader({
    keep: (ask, key) => async () => {
      keys.push(key);
      const answer = await ask();
      kept.push(Object.keys(answer));
      return answer;
    },
  });
  await withApi(
    () => Response.json({ n: 1 }),
    () => read("/api/x"),
  );
  // Another list of fields needs another number: a deployment reads what the one before it kept.
  assert.deepEqual(kept, [["at", "status", "date", "age", "body"]]);
  assert.deepEqual(keys, [["page-1", `${ORIGIN}/api/x`]]);
});

const MANIFEST = {
  storage: "aws-relational",
  publicationVersion: "77",
  retrievedAt: "2026-12-24T12:00:00Z",
  defaultSeason: "2026/2027",
  capabilities: {
    compactReads: { home: true, club: true, player: true, clubs: true },
    versionedReads: { home: true, club: true, player: true, clubs: true },
    actorSummary: true,
  },
  competitions: [{ id: "l_3FJFUl", name: "Ligue 1", country: "FRA" }],
  seasons: [{ id: "2026/2027", chunks: [{ leagueId: "l_3FJFUl" }] }],
};
const MATCH = {
  id: "m_111111",
  status: "finished",
  season: "2026/2027",
  date: "2026-10-12",
  league: "Ligue 1",
  home: { id: "t_0tnX1I", name: "Paris SG", score: 2 },
  away: { id: "t_222222", name: "Lyon", score: 0 },
};
const answers = (url) =>
  url.endsWith("/api/dashboard/manifest")
    ? Response.json(MANIFEST)
    : /\/api\/matches\/[^/]+\/summary$/.test(url)
      ? Response.json({ data: { match: MATCH } })
      : /\/api\/read\/(home|clubs|club)\?/.test(url)
        ? Response.json({
            data: {
              matches: [],
              teams: [{ id: "t_0tnX1I", name: "Paris SG" }],
            },
            meta: { generation: "77" },
            pagination: { pages: 1 },
          })
        : new Response("{}", { status: 404 });

test("KP-10: a match's, a club's, a list's page and the home, made during an outage, are the ones made before it", async () => {
  // The three bootstraps read with Next's cache only where Next runs them.
  const prior = process.env.NEXT_RUNTIME;
  process.env.NEXT_RUNTIME = "nodejs";
  try {
    const now = Date.now();
    const pages = {
      match: (at) =>
        prepareEntityBootstrap(
          "match",
          new URLSearchParams("id=m_111111"),
          undefined,
          at,
        ),
      club: (at) =>
        prepareEntityBootstrap(
          "club",
          new URLSearchParams("id=t_0tnX1I&season=2026/2027"),
          undefined,
          at,
        ),
      clubs: (at) => prepareDirectoryBootstrap("clubs", undefined, at),
      home: (at) =>
        prepareHomeBootstrap(
          new URLSearchParams("season=2026/2027"),
          null,
          undefined,
          at,
        ),
    };
    for (const [name, make] of Object.entries(pages)) {
      const next = site();
      const good = await withApi(answers, () => next.make(() => make(now)));
      assert.ok(good?.resources?.manifest, name);
      assert.equal(good.createdAt, now, name);
      next.later(3_600_000);
      const kept = await withApi(DOWN, () => next.make(() => make(now)));
      assert.deepEqual(kept, good, name);
    }
    assert.equal(
      await withApi(DOWN, () => site().make(() => pages.match(now))),
      null,
      "nothing kept: as before",
    );
  } finally {
    if (prior === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = prior;
  }
});

test("KP-12: the key names the address and the format, never the code, whose letters each build changes", async () => {
  const next = site(),
    read = reader();
  await withApi(
    () => Response.json({ n: 1 }),
    () => next.make(() => read("/api/x")),
  );
  assert.deepEqual(
    [...next.store.keys()],
    [`page-read-page-1,${ORIGIN}/api/x-[]`],
  );
});
