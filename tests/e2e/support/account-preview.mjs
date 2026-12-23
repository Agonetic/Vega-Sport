// The site with a made-up person signed in, to look at /connexion and /compte without any account server:
//   node tests/e2e/support/account-preview.mjs [site origin] [port] [new]
// `new`: nobody is signed in; an account created there is empty, and is welcomed (docs/COMPTES_SITE.md, section 11).
// Everything goes to the site as it is, except its calls about an account, answered here in memory.
import http from "node:http";
import { readFileSync } from "node:fs";
import { toContract } from "../../../dashboard/frontend/src/services/user-preferences.js";
import { accountStandIn } from "./account-stand-in.mjs";

const [site = "http://127.0.0.1:3306", port = "3307", start = ""] =
  process.argv.slice(2);
const seed = JSON.parse(
  readFileSync(
    new URL("../accounts/capture-seed.json", import.meta.url),
    "utf8",
  ),
);
const { state, answer } = accountStandIn({ any: true });
state.session = start !== "new";
state.name = "Léa Martin";
state.contract = toContract({
  preferences: seed["orion.preferences.v1"],
  research: seed["statarena.research.v1"],
});
state.revision = 1;

const target = new URL(site);
const read = async (request) => {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
};
http
  .createServer(async (request, response) => {
    const { pathname } = new URL(request.url, site);
    const body = await read(request);
    let json = null;
    try {
      json = JSON.parse(body);
    } catch {}
    if (pathname === "/api/auth/sign-up/email")
      Object.assign(state, {
        onboarded: false,
        contract: null,
        revision: 0,
        name: json?.name ?? "",
      });
    const own = answer(request.method, pathname, json);
    if (own) {
      response.writeHead(own[0], {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      return response.end(JSON.stringify(own[1]));
    }
    const forward = http.request(
      {
        host: target.hostname,
        port: target.port,
        path: request.url,
        method: request.method,
        headers: { ...request.headers, host: target.host },
      },
      (reply) => {
        response.writeHead(reply.statusCode, reply.headers);
        reply.pipe(response);
      },
    );
    forward.on("error", () => {
      response.writeHead(502);
      response.end();
    });
    forward.end(body);
  })
  .listen(Number(port), "127.0.0.1", () =>
    console.log(`http://127.0.0.1:${port}/compte`),
  );
