/**
 * The read API as production gives it, over an address that has no gate (a local API, a replay): the decision of
 * the edge (backend/account/src/gate.mjs) is taken here, on the same rules, so a reserved read is refused here too.
 * With VEGA_PASS_KEYS set, the passes are the real ones and the real gate has the last word.
 */
import { randomBytes } from "node:crypto";
import { ACCESS_RULES } from "../../../account/src/access-rules.mjs";
import { compileRules, decide } from "../../../account/src/gate.mjs";
import { keyringOf } from "../../../account/src/front.mjs";
import { createKeyring } from "../../../account/src/pass.mjs";
import { createApi } from "../tools/api.mjs";

export function createLocalApi(origin, { env = process.env, fetch: ask = fetch } = {}) {
  const keyring = env.VEGA_PASS_KEYS ? keyringOf(env) : createKeyring({ current: "local", keys: { local: randomBytes(32).toString("base64url") } });
  const rules = compileRules(ACCESS_RULES);
  return createApi({
    origin,
    keyring,
    fetch: async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      const judged = decide({ method: "GET", path: pathname, params: [...searchParams.keys()], headers: init.headers }, { rules, keyring, now: Math.floor(Date.now() / 1000) });
      return judged.action === "forward" ? ask(url, init) : new Response(judged.body, { status: judged.status, headers: judged.headers });
    },
  });
}
