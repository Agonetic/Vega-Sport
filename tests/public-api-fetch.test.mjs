import test from "node:test";
import assert from "node:assert/strict";
import {
  createPublicApiTransport,
  PUBLIC_API_CONCURRENCY,
  PUBLIC_IMAGE_CONCURRENCY,
} from "../dashboard/frontend/src/services/public-api-fetch.js";
import { createResourceCache } from "../dashboard/frontend/src/services/resource-cache.js";
import { readCompactPages } from "../dashboard/frontend/src/services/compact-reads.js";
import { readPages } from "../dashboard/frontend/src/season_data.js";

const turn = () => new Promise((resolve) => setImmediate(resolve));
function pendingFetcher() {
  const started = [];
  const fetcher = (url, { signal } = {}) =>
    new Promise((resolve, reject) => {
      const item = { url, signal, finish: () => resolve(new Response("ok")) };
      signal?.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      started.push(item);
    });
  return { fetcher, started };
}

test("a page sends eight reads at once, four of them images at most", () => {
  assert.deepEqual([PUBLIC_API_CONCURRENCY, PUBLIC_IMAGE_CONCURRENCY], [8, 4]);
});

test("one shared budget bounds API bursts and reserves capacity for interactive data", async () => {
  const transport = createPublicApiTransport({ concurrency: 4, imageConcurrency: 2 }),
    { fetcher, started } = pendingFetcher();
  const jobs = ["i1", "i2", "i3", "i4", "d1", "d2", "d3"].map((name) =>
    transport.read(name, {}, fetcher, name.startsWith("i") ? "image" : "data"),
  );
  await turn();
  assert.deepEqual(
    started.map((x) => x.url),
    ["i1", "i2", "d1", "d2"],
  );
  assert.deepEqual(transport.pending(), { active: 4, images: 2, queued: 3 });
  started[0].finish();
  await turn();
  assert.equal(started[4].url, "d3", "data jumps ahead of queued crest reads");
  assert.equal(transport.pending().active, 4);
  for (let i = 1; i < jobs.length; i++) {
    started[i].finish();
    await turn();
    assert.ok(transport.pending().active <= 4);
    assert.ok(transport.pending().images <= 2);
  }
  await Promise.all(jobs);
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
});

test("abandoned queued reads never start and active abort returns the permit", async () => {
  const transport = createPublicApiTransport({
    concurrency: 1,
    imageConcurrency: 1,
  });
  const { fetcher, started } = pendingFetcher(),
    active = new AbortController(),
    queued = new AbortController();
  const first = transport.read("active", { signal: active.signal }, fetcher);
  const second = transport.read("queued", { signal: queued.signal }, fetcher);
  const firstRejected = assert.rejects(first, { name: "AbortError" });
  const secondRejected = assert.rejects(second, { name: "AbortError" });
  await turn();
  queued.abort();
  active.abort();
  await Promise.all([firstRejected, secondRejected]);
  assert.deepEqual(
    started.map((x) => x.url),
    ["active"],
  );
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
  assert.equal(
    (await transport.read("retry", {}, async () => new Response("ok"))).status,
    200,
  );
});

test("a queued burst has a finite backlog and an overflow does not start fetch", async () => {
  const transport = createPublicApiTransport({
    concurrency: 1,
    imageConcurrency: 1,
    maxQueued: 1,
  });
  const { fetcher, started } = pendingFetcher();
  const one = transport.read("1", {}, fetcher),
    two = transport.read("2", {}, fetcher);
  await assert.rejects(transport.read("3", {}, fetcher), {
    code: "CLIENT_QUEUE_FULL",
  });
  await turn();
  started[0].finish();
  await turn();
  started[1].finish();
  await Promise.all([one, two]);
  assert.deepEqual(
    started.map((x) => x.url),
    ["1", "2"],
  );
});

test("429 retry is bounded, cancels rejected bodies and honors Retry-After", async () => {
  const waits = [],
    bodies = [],
    transport = createPublicApiTransport({
      random: () => 0,
      sleep: async (ms) => waits.push(ms),
    });
  let calls = 0;
  const response = await transport.read("/api/search", {}, async () => {
    calls++;
    return {
      status: 429,
      headers: new Headers({ "Retry-After": "1.5" }),
      body: { cancel: async () => bodies.push(calls) },
    };
  });
  assert.equal(response.status, 429);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1500, 1500]);
  assert.deepEqual(bodies, [1, 2]);
});

test("Retry-After HTTP dates are respected and longer waits are not shortened", async () => {
  const now = Date.UTC(2026, 10, 7, 8),
    waits = [];
  const transport = createPublicApiTransport({
    now: () => now,
    random: () => 0,
    sleep: async (ms) => waits.push(ms),
  });
  let calls = 0;
  await transport.read("/api/search", {}, async () =>
    ++calls === 1
      ? new Response(null, {
          status: 429,
          headers: { "Retry-After": new Date(now + 2000).toUTCString() },
        })
      : new Response("ok"),
  );
  assert.deepEqual(waits, [2000]);
  calls = 0;
  waits.length = 0;
  const response = await transport.read("/api/search", {}, async () => {
    calls++;
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "60" },
    });
  });
  assert.equal(response.status, 429);
  assert.equal(calls, 1);
  assert.deepEqual(waits, []);
});

test("503 retry requires a throttle signal; malformed sources and network errors are not retried", async () => {
  const waits = [],
    transport = createPublicApiTransport({
      random: () => 0,
      sleep: async (ms) => waits.push(ms),
    });
  for (const headers of [
    { "Retry-After": "1" },
    { "X-Amzn-ErrorType": "TooManyRequestsException" },
  ]) {
    let calls = 0;
    const result = await transport.read("/api/read/player", {}, async () =>
      ++calls === 1
        ? new Response(null, { status: 503, headers })
        : new Response("ok"),
    );
    assert.equal(result.status, 200);
    assert.equal(calls, 2);
  }
  for (const [status, headers] of [
    [503, {}],
    [503, { "Retry-After": "invalid" }],
    [500, { "Retry-After": "1" }],
    [404, {}],
    [409, {}],
  ]) {
    let calls = 0;
    const result = await transport.read("/api/read/player", {}, async () => {
      calls++;
      return new Response(null, { status, headers });
    });
    assert.equal(result.status, status);
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(
    transport.read("/api/read/player", {}, async () => {
      calls++;
      throw new TypeError("Failed to fetch");
    }),
    /Failed to fetch/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
});

test("unsafe methods are not retried and HEAD retains the bounded safe retry", async () => {
  const transport = createPublicApiTransport({
    random: () => 0,
    sleep: async () => {},
  });
  for (const [method, expected] of [
    ["POST", 1],
    ["HEAD", 3],
  ]) {
    let calls = 0;
    await transport.read("/api/status", { method }, async () => {
      calls++;
      return new Response(null, { status: 429 });
    });
    assert.equal(calls, expected);
  }
});

test("abort during backoff stops retry and lets the next queued read proceed", async () => {
  const transport = createPublicApiTransport({
    concurrency: 1,
    imageConcurrency: 1,
  });
  const controller = new AbortController();
  let calls = 0;
  const first = transport.read(
    "/api/search",
    { signal: controller.signal },
    async () => {
      calls++;
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "1" },
      });
    },
  );
  const rejection = assert.rejects(first, { name: "AbortError" });
  const second = transport.read(
    "/api/status",
    {},
    async () => new Response("ok"),
  );
  await turn();
  controller.abort();
  await rejection;
  assert.equal((await second).status, 200);
  assert.equal(calls, 1);
});

test("shared resource subscribers retain their independent cancellation ownership", async () => {
  const transport = createPublicApiTransport(),
    cache = createResourceCache();
  const { fetcher, started } = pendingFetcher(),
    first = new AbortController();
  const loader = async ({ signal }) =>
    (await transport.read("/api/read/player", { signal }, fetcher)).text();
  const a = cache.read("publication:player", loader, { signal: first.signal });
  const b = cache.read("publication:player", loader);
  const rejected = assert.rejects(a, { name: "AbortError" });
  await turn();
  first.abort();
  await rejected;
  assert.equal(started.length, 1);
  assert.equal(started[0].signal.aborted, false);
  started[0].finish();
  assert.equal(await b, "ok");
  assert.equal(cache.value("publication:player"), "ok");
});

test("native image admission shares limits and gives queued data priority", async () => {
  const transport = createPublicApiTransport({ concurrency: 4, imageConcurrency: 2 });
  const { fetcher, started } = pendingFetcher();
  const first = await transport.imagePermit();
  const second = await transport.imagePermit();
  let thirdAdmitted = false;
  const third = transport.imagePermit().then((release) => {
    thirdAdmitted = true;
    return release;
  });
  const reads = ["one", "two", "three"].map((name) =>
    transport.read(name, {}, fetcher),
  );
  await turn();
  assert.deepEqual(transport.pending(), { active: 4, images: 2, queued: 2 });
  first();
  await turn();
  assert.deepEqual(
    started.map((item) => item.url),
    ["one", "two", "three"],
  );
  assert.equal(
    thirdAdmitted,
    false,
    "interactive data precedes the queued image",
  );
  started[0].finish();
  await turn();
  assert.equal(thirdAdmitted, true);
  assert.deepEqual(transport.pending(), { active: 4, images: 2, queued: 0 });
  started[1].finish();
  started[2].finish();
  await Promise.all(reads);
  assert.deepEqual(transport.pending(), { active: 2, images: 2, queued: 0 });
  second();
  (await third)();
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
});

test("native image admission aborts before or after acquisition without a permit leak", async () => {
  const transport = createPublicApiTransport({
    concurrency: 1,
    imageConcurrency: 1,
  });
  const active = new AbortController();
  const release = await transport.imagePermit({ signal: active.signal });
  const queued = new AbortController();
  const pending = transport.imagePermit({ signal: queued.signal });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  queued.abort();
  await rejected;
  assert.deepEqual(transport.pending(), { active: 1, images: 1, queued: 0 });
  active.abort();
  release();
  release();
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
  const racing = new AbortController();
  const admitted = transport.imagePermit({ signal: racing.signal });
  racing.abort();
  await assert.rejects(admitted, { name: "AbortError" });
  assert.deepEqual(transport.pending(), { active: 0, images: 0, queued: 0 });
});

test("higher-level page recovery cannot multiply a throttle or ignore a longer Retry-After", async () => {
  for (const status of [429, 503]) {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return Response.json(
        { error: { message: "Capacity unavailable" } },
        {
          status,
          headers: { "Retry-After": "60" },
        },
      );
    };
    await assert.rejects(
      readCompactPages(
        "players",
        { limit: 20 },
        { fetcher, parallelPages: true },
      ),
      /Capacity unavailable/,
    );
    assert.equal(
      calls,
      1,
      "compact cohort recovery preserves the transport stop",
    );
    calls = 0;
    await assert.rejects(
      readPages("/api/seasons/partition", {}, fetcher),
      /HTTP/,
    );
    assert.equal(
      calls,
      1,
      "legacy page-size reduction is not a throttle retry",
    );
  }
});

// The connection cuts a read in the visitor's browser (docs/audits/2026-12-25/FAILURE_MODES_LOST_CONNECTION.md).
const cut = () => {
  throw new TypeError("Failed to fetch");
};
/** A transport with a visitor's patience, a line that answers `line(url, method, n)`, and its waits. */
function visitor(line, now = Date.now) {
  const waits = [],
    sent = [];
  const transport = createPublicApiTransport({
    patient: true,
    random: () => 0.5,
    now,
    sleep: async (ms) => waits.push(ms),
  });
  const fetcher = async (url, { method = "GET" } = {}) => {
    sent.push(`${method} ${url}`);
    return line(url, method, sent.length);
  };
  return { transport, fetcher, waits, sent };
}

test("LC-9 a read that the connection cut is sent again once the line is back", async () => {
  const v = visitor((url, method, n) => (n < 4 ? cut() : Response.json({ url })));
  const response = await v.transport.read("/api/a", {}, v.fetcher);
  assert.deepEqual(await response.json(), { url: "/api/a" });
  assert.deepEqual(v.sent, ["GET /api/a", "HEAD /api/a", "HEAD /api/a", "HEAD /api/a", "GET /api/a"]);
  assert.deepEqual(v.waits, [200, 500, 1000]);
});

test("LC-9 an answer whose end is lost on the way is sent again", async () => {
  const half = () => new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('{"a":')); stream.error(new TypeError("network error")); } }));
  const v = visitor((url, method, n) => (n === 1 ? half() : Response.json({ a: 1 }, { headers: { etag: '"1"' } })));
  const response = await v.transport.read("/api/a", {}, v.fetcher);
  assert.equal(response.headers.get("etag"), '"1"');
  assert.deepEqual(await response.json(), { a: 1 });
  assert.equal(v.sent.length, 3);
});

test("LC-10 one request asks for all the reads that wait, and a line that stays down fails them all", async () => {
  const v = visitor(cut);
  const reads = Array.from({ length: 20 }, (_, i) => v.transport.read(`/api/${i}`, {}, v.fetcher));
  for (const read of await Promise.allSettled(reads)) {
    assert.match(read.reason.message, /Failed to fetch/);
    assert.equal(read.reason.final, true);
  }
  assert.equal(v.sent.filter((line) => line.startsWith("GET")).length, 20, "no read is sent twice to an API that nobody reaches");
  assert.equal(v.sent.filter((line) => line.startsWith("HEAD")).length, 5);
  assert.equal(v.waits.reduce((sum, ms) => sum + ms), 6700);
  assert.deepEqual(v.transport.pending(), { active: 0, images: 0, queued: 0 });
});

test("LC-10 a block that reads a second time as soon as the first has failed does not wait a second time", async () => {
  let clock = 0;
  const v = visitor(cut, () => clock);
  const turns = () => v.sent.filter((line) => line.startsWith("HEAD")).length;
  await assert.rejects(v.transport.read("/api/a", {}, v.fetcher), /Failed to fetch/);
  assert.equal(turns(), 5);
  await assert.rejects(v.transport.read("/api/a", {}, v.fetcher), { final: true });
  assert.equal(turns(), 5);
  clock = 5000;
  await assert.rejects(v.transport.read("/api/a", {}, v.fetcher), /Failed to fetch/);
  assert.equal(turns(), 10);
});

test("LC-11 an answer is final, whatever it says, and what is not a cut is not sent again", async () => {
  for (const status of [400, 403, 404, 409, 429, 500, 502, 503, 504]) {
    const v = visitor(() => new Response(null, { status, headers: { "Retry-After": "60" } }));
    assert.equal((await v.transport.read("/api/a", {}, v.fetcher)).status, status);
    assert.equal(v.sent.length, 1, `HTTP ${status}`);
  }
  const wrong = visitor(() => { throw new Error("something else"); });
  await assert.rejects(wrong.transport.read("/api/a", {}, wrong.fetcher), /something else/);
  assert.equal(wrong.sent.length, 1);
  const written = visitor(cut);
  await assert.rejects(written.transport.read("/api/a", { method: "POST" }, written.fetcher), /Failed to fetch/);
  assert.equal(written.sent.length, 1);
});

test("LC-11 a read that is cut again and again is sent three times at most", async () => {
  const v = visitor((url, method) => (method === "HEAD" ? new Response(null) : cut()));
  await assert.rejects(v.transport.read("/api/a", {}, v.fetcher), /Failed to fetch/);
  assert.equal(v.sent.filter((line) => line.startsWith("GET")).length, 3);
});

test("LC-12 a read that its caller gives up while the line is down is not sent again", async () => {
  const gone = new AbortController();
  const v = visitor((url, method) => { if (method === "HEAD") { gone.abort(); return new Response(null); } return cut(); });
  await assert.rejects(v.transport.read("/api/a", { signal: gone.signal }, v.fetcher), { name: "AbortError" });
  assert.deepEqual(v.sent, ["GET /api/a", "HEAD /api/a"]);
});

test("LC-13 the browser's word that it is online again ends the wait", async () => {
  const heard = [],
    before = globalThis.addEventListener;
  globalThis.addEventListener = (type, act) => heard.push([type, act]);
  try {
    let back = false;
    const sent = [],
      transport = createPublicApiTransport({ patient: true, sleep: () => new Promise(() => {}) });
    const read = transport.read("/api/a", {}, async (url, { method = "GET" } = {}) => {
      sent.push(method);
      return back ? new Response("ok") : cut();
    });
    await turn();
    assert.deepEqual(sent, ["GET"]);
    assert.deepEqual(heard.map(([type]) => type), ["online"]);
    back = true;
    heard[0][1]();
    assert.equal(await (await read).text(), "ok");
    assert.deepEqual(sent, ["GET", "HEAD", "GET"]);
  } finally {
    globalThis.addEventListener = before;
  }
});

test("a tool's own second and third tries do not add to a read that has waited for the line", async () => {
  const { again } = await import("../dashboard/frontend/src/services/again.js");
  const v = visitor(cut);
  await assert.rejects(again(() => v.transport.read("/api/a", {}, v.fetcher), { sleep: async () => {} }), /Failed to fetch/);
  assert.equal(v.sent.filter((line) => line.startsWith("GET")).length, 1);
});
