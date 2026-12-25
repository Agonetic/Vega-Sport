/**
 * The site's same-origin relay of the assistant (backend/assistant/README.md): app/api/assistant/route.js. The browser
 * posts its question to /api/assistant; this adds the Neon session's JWT, which never reaches the browser, and passes
 * the answer on as it is written, event by event. Nothing is read, kept or logged here. Tests:
 * tests/assistant-proxy.test.mjs. Refusals have the account API's envelope (account-proxy.js).
 */
import { failure, refuseWrite } from "./account-proxy.js";
import { readBounded } from "./feedback.js";

/** A question and six turns of a thousand characters and more, in the widest script. */
export const MAX_BODY = 128 * 1024;
/** How long the assistant may take to accept or refuse a question; the answer then takes the time it needs. */
const ACCEPT_MS = 20_000;
const HEADERS = {
  "cache-control": "no-store, no-transform",
  "x-content-type-options": "nosniff",
};

/**
 * `features`: accountFeatures(); `upstream`: the assistant's origin; `getToken()`: { token } | { error }. A person who
 * leaves or stops closes the request, and so the assistant's own: nothing more is written, nor paid.
 */
export async function handleAssistantRequest(
  request,
  {
    features,
    upstream,
    getToken,
    fetch: ask = globalThis.fetch,
    acceptMs = ACCEPT_MS,
  },
) {
  if (!features?.assistant || !upstream) return failure("NOT_FOUND");
  if (request.method !== "POST")
    return failure("METHOD_NOT_ALLOWED", { allow: "POST" });
  if (new URL(request.url).search) return failure("INVALID_REQUEST");
  const refusal = refuseWrite(request);
  if (refusal) return refusal;
  const body = await readBounded(request, MAX_BODY);
  if (body === null) return failure("BODY_TOO_LARGE");

  const found = await getToken().catch(() => null);
  if (typeof found?.token !== "string" || !found.token)
    return failure(
      found?.error === "missing" ? "SESSION_REQUIRED" : "AUTH_UNAVAILABLE",
    );

  const controller = new AbortController();
  const stop = () => controller.abort();
  if (request.signal?.aborted) stop();
  request.signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, acceptMs);
  let response;
  try {
    response = await ask(`${upstream}/assistant/ask`, {
      method: "POST",
      headers: {
        accept: "text/event-stream",
        "content-type": "application/json",
        "x-vega-session": found.token,
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
  } catch {
    return failure("ASSISTANT_UNREACHABLE");
  } finally {
    clearTimeout(timer);
  }
  const type = response.headers.get("content-type") ?? "";
  const isStream = response.ok && /^text\/event-stream/i.test(type);
  if (!isStream && !(/^application\/json/i.test(type) && !response.ok)) {
    stop();
    return failure("ASSISTANT_UNREACHABLE");
  }
  return new Response(response.body, {
    status: response.status,
    headers: { ...HEADERS, "content-type": type },
  });
}
