/**
 * Between a Lambda Function URL (payload 2.0, answered whole) and a web handler. The function's address is not the
 * public one: the site's `/mcp` hands requests over, and the path is the only part of the address the server reads.
 */
const BODILESS = new Set(["GET", "HEAD"]);

export function lambdaHandler(serve) {
  return async function handler(event) {
    const method = event?.requestContext?.http?.method;
    if (event?.version !== "2.0" || typeof method !== "string" || typeof event.rawPath !== "string") return { statusCode: 400, headers: { "content-type": "application/json" }, body: '{"error":"INVALID_REQUEST"}' };
    let request;
    try {
      const url = new URL("https://function.invalid");
      url.pathname = event.rawPath;
      request = new Request(url, {
        method,
        headers: Object.entries(event.headers ?? {}).filter(([, value]) => typeof value === "string"),
        body: BODILESS.has(method) || typeof event.body !== "string" ? undefined : Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8"),
      });
    } catch {
      return { statusCode: 400, headers: { "content-type": "application/json" }, body: '{"error":"INVALID_REQUEST"}' };
    }
    const response = await serve(request);
    return { statusCode: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
  };
}
