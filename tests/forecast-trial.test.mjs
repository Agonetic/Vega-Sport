// Authentication failures must never reach Modal, cache private reads, disclose the token
// or forward arbitrary origins, URLs, credentials or upstream errors. Stale data must clear.
import test from "node:test";
import assert from "node:assert/strict";
import {
  GET,
  POST,
  DELETE,
} from "../dashboard/frontend/app/api/forecast-trial/route.js";
import {
  reportState,
  percentages,
} from "../dashboard/frontend/src/services/forecast-trial.js";

const target = "https://vegasport.vercel.app/api/forecast-trial";
const request = (method, key, origin = "https://vegasport.vercel.app") =>
  new Request(target, {
    method,
    headers: {
      origin,
      "content-type": "application/json",
      cookie: "vega_trial=" + key,
    },
    ...(method === "POST" ? { body: JSON.stringify({ key }) } : {}),
  });

test("reject anonymous, invalid or cross-site access before fetching", async () => {
  let calls = 0;
  const previous = global.fetch;
  global.fetch = async () => {
    calls++;
    throw Error("unexpected upstream call");
  };
  try {
    for (const input of [
      await GET(request("GET", "")),
      await GET(request("GET", "x".repeat(43))),
      await POST(request("POST", "x".repeat(43))),
      await POST(request("POST", "x", "https://elsewhere.test")),
    ]) {
      assert.ok([401, 403].includes(input.status));
      assert.match(input.headers.get("cache-control"), /no-store/);
      assert.doesNotMatch(await input.text(), /matches|unexpected|xxxx/);
    }
    assert.equal(calls, 0);
    const logout = await DELETE(request("DELETE", ""));
    assert.match(logout.headers.get("set-cookie"), /Max-Age=0/i);
  } finally {
    global.fetch = previous;
  }
});
test("no stale live percentage or historical win probability fallback", () => {
  const now = Date.parse("2026-12-19T13:15:00Z");
  const m = {
    kickoff: "2026-12-19T12:30:00Z",
    pre: { current: [0.5, 0.25, 0.25] },
    live: { fresh: "2026-12-19T13:14:00Z" },
  };
  assert.equal(reportState(m, now), "live");
  assert.equal(reportState(m, now + 180000), "waiting");
  assert.equal(reportState({ ...m, live: null }, now), "waiting");
  assert.equal(reportState({ ...m, score: [0, 0] }, now), "finished");
  assert.equal(reportState({ ...m, excluded: true }, now), "excluded");
  assert.equal(reportState({ ...m, live: null }, now - 3600000), "prematch");
  assert.deepEqual(percentages([0.333, 0.333, 0.334]), [33.3, 33.3, 33.4]);
  assert.equal(percentages([-0.5, 0.2, 1.3]), null);
});
test("two remaining tenths go to different outcomes", () => {
  assert.deepEqual(percentages([0.3338, 0.3337, 0.3325]), [33.4, 33.4, 33.2]);
});

// A missing Content-Length cannot bypass the 256 byte limit. Reject invalid media types too.
test("bounds login requests before parsing, including chunked input", async () => {
  const oversized = request("POST", "x".repeat(300));
  assert.equal(oversized.headers.get("content-length"), null);
  assert.equal((await POST(oversized)).status, 400);
  const wrong = request("POST", "x");
  wrong.headers.set("content-type", "application/jsonp");
  assert.equal((await POST(wrong)).status, 400);
});
