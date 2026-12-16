import { createHash, timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 40;

const ENDPOINT =
  "https://production-1--vega-sport-trial-dashboard.us-east.modal.run/";
// A non-reversible verifier for one random 256-bit capability. The original key
// exists only with the reader. Modal verifies it independently on every request.
const verifier = Buffer.from(
  "d98bda7c26a88c1b3bc7fd6a8c1f3cde52fb2a4910fafe65d82df60fb5b29578",
  "hex",
);
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vercel-CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie",
};
const cookie = (key, age) =>
  "vega_trial=" +
  key +
  "; Path=/api/forecast-trial; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
  age;
const denied = (status = 401) => Response.json({}, { status, headers });

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  return (
    origin === url.origin ||
    (origin === url.protocol + "//" + request.headers.get("host") &&
      request.headers.get("sec-fetch-site") === "same-origin")
  );
}

async function read(key, login = false) {
  if (
    typeof key !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(key) ||
    !timingSafeEqual(createHash("sha256").update(key).digest(), verifier)
  )
    return denied();
  try {
    const response = await fetch(ENDPOINT, {
      headers: { Authorization: "Bearer " + key },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(28000),
    });
    if (!response.ok) return denied(response.status === 401 ? 401 : 503);
    const data = await response.json();
    if (!Array.isArray(data.matches) || !Array.isArray(data.results))
      return denied(503);
    return Response.json(data, {
      headers: login
        ? { ...headers, "Set-Cookie": cookie(key, 864000) }
        : headers,
    });
  } catch {
    return denied(503);
  }
}

export function GET(request) {
  const key = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)vega_trial=([^;]*)/)?.[1];
  return read(key);
}

export async function POST(request) {
  if (!sameOrigin(request)) return denied(403);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json" ||
    !request.body ||
    Number(request.headers.get("content-length")) > 256
  )
    return denied(400);
  // Enforce the limit on the stream too, even without a declared length.
  const reader = request.body.getReader();
  const bytes = Buffer.alloc(256);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) {
        await reader.cancel();
        return denied(400);
      }
      bytes.set(value, length);
      length += value.length;
    }
    const input = JSON.parse(bytes.toString("utf8", 0, length));
    return read(input?.key, true);
  } catch {
    return denied(400);
  } finally {
    reader.releaseLock();
  }
}

export function DELETE(request) {
  if (!sameOrigin(request)) return denied(403);
  return new Response(null, {
    status: 204,
    headers: { ...headers, "Set-Cookie": cookie("", 0) },
  });
}
