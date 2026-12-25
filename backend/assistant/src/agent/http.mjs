/** The assistant behind its two doors: the Lambda's Function URL in production, a plain Node server for local runs. */

const lowered = (headers) => Object.fromEntries(Object.entries(headers ?? {}).flatMap(([name, value]) => (typeof value === "string" ? [[name.toLowerCase(), value]] : [])));

/** Sends what `serve` gave into a writable; `open(status, headers)` gives it. */
async function send(out, open, leave) {
  const writable = open(out.status, out.headers);
  // A reader gone closes the stream before its end: writing on would throw, and the model would answer nobody.
  writable.on("error", leave);
  writable.on("close", leave);
  const write = (text) => {
    if (!writable.destroyed && !writable.writableEnded) writable.write(text);
  };
  if (out.stream) await out.stream(write);
  else write(out.body);
  if (!writable.destroyed) writable.end();
}

/** The handler given to awslambda.streamifyResponse; `from`: awslambda.HttpResponseStream.from. Payload format 2.0. */
export function lambdaHandler(serve, from) {
  return async function handler(event, responseStream) {
    const gone = new AbortController();
    const http = event?.requestContext?.http;
    const body = typeof event?.body === "string" ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8") : Buffer.alloc(0);
    const out = await serve({ method: http?.method, path: event?.rawPath, headers: lowered(event?.headers), body }, { signal: gone.signal });
    await send(out, (statusCode, headers) => from(responseStream, { statusCode, headers }), () => gone.abort());
  };
}

/** The listener of a node:http server. */
export function nodeListener(serve, { maxBytes = 256 * 1024 } = {}) {
  return async function listener(request, response) {
    const gone = new AbortController();
    const parts = [];
    let size = 0;
    for await (const chunk of request) if ((size += chunk.length) <= maxBytes) parts.push(chunk);
    const out = await serve({ method: request.method, path: new URL(request.url, "http://local").pathname, headers: lowered(request.headers), body: Buffer.concat(parts) }, { signal: gone.signal });
    await send(out, (status, headers) => response.writeHead(status, headers), () => gone.abort());
  };
}
