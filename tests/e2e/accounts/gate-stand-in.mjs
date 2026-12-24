// The gate on a local port (E2E only; never shipped): what CloudFront runs before its cache, that is
// backend/account/src/gate.mjs with the shipped rules, in front of `data`, which only gets what the gate lets through.
import http from "node:http";
import { ACCESS_RULES } from "../../../backend/account/src/access-rules.mjs";
import { compileRules, decide } from "../../../backend/account/src/gate.mjs";
import { createKeyring } from "../../../backend/account/src/pass.mjs";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };

/** `seen`: every reserved read that came, with its answer. */
export async function startGate({ data, port = 8766 }) {
  const seen = [];
  const rules = compileRules(ACCESS_RULES);
  const keyring = createKeyring({ current: "p1", keys: { p1: Buffer.alloc(32, 7) } }); // that of account-api-stand-in.mjs
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const verdict = decide(
      { method: req.method, path: url.pathname, params: [...url.searchParams.keys()], headers: req.headers },
      { rules, keyring, now: Math.floor(Date.now() / 1000) },
    );
    const reserved = verdict.minimum > 0 || [401, 403].includes(verdict.status);
    if (reserved && req.method === "GET") seen.push({ path: url.pathname, status: verdict.status ?? 200 });
    if (verdict.action !== "forward") {
      res.writeHead(verdict.status, { ...CORS, "content-type": "application/json" });
      return res.end(verdict.body ? (typeof verdict.body === "string" ? verdict.body : JSON.stringify(verdict.body)) : "");
    }
    try {
      const answer = await fetch(data + req.url);
      const body = Buffer.from(await answer.arrayBuffer());
      res.writeHead(answer.status, { ...Object.fromEntries([...answer.headers].filter(([k]) => !/encoding|length|connection|keep-alive/.test(k))), ...CORS });
      res.end(body);
    } catch {
      res.writeHead(502, CORS);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { seen, origin: `http://127.0.0.1:${port}`, close: () => server.close() };
}
