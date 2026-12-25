/**
 * The assistant on this computer, for the site in development: node backend/assistant/src/agent/local.mjs [--fake]
 *
 * `--fake`: a scripted model (test/support-model.mjs) in place of the API, with the real tools; no key, no cost.
 * Without it, VEGA_ANTHROPIC_API_KEY pays. VEGA_READ_ORIGIN: the read API (http://127.0.0.1:8765 by default).
 * PORT (8791), LOCAL_LEVEL (the plan of whoever asks, 2 by default), VEGA_ASSISTANT_MODEL, VEGA_ASSISTANT_EFFORT.
 *
 * Nobody is verified: any X-Vega-Session is one account of LOCAL_LEVEL, its quota counted in memory. Never deployed
 * (lambda/assistant-index.mjs is), and it listens to this computer alone.
 */
import { createServer } from "node:http";
import { ASSISTANT_PLANS } from "../../../../dashboard/shared/assistant-plans.js";
import { StoreRefusal } from "../../../account/src/store-client.mjs";
import { createLocalApi } from "./local-api.mjs";
import { clientOf, createAssistant, PATH } from "./handler.mjs";
import { nodeListener } from "./http.mjs";

const level = Number(process.env.LOCAL_LEVEL ?? 2);
const port = Number(process.env.PORT ?? 8791);
const isFake = process.argv.includes("--fake");

/** The store's two commands, counted in memory: a restart gives every question back. */
function memoryStore() {
  const plan = ASSISTANT_PLANS[level];
  let used = 0;
  const day = new Date().toISOString().slice(0, 10);
  const leftOf = () => Object.fromEntries(Object.entries(plan).map(([limit, most]) => [limit, Math.max(0, most - used)]));
  return {
    async call(command, { isRefunded }) {
      if (command === "closeQuestion") {
        if (isRefunded) used -= 1;
        return { closed: true, refunded: isRefunded };
      }
      const scope = Object.keys(plan).find((limit) => used >= plan[limit]);
      if (scope) throw new StoreRefusal("QUOTA_REACHED", "no question left", { scope, limit: plan[scope], level, ...(scope !== "trial" && { resetsOn: day }) });
      used += 1;
      return { level, day, isTrial: plan.trial !== undefined, left: leftOf() };
    },
  };
}

let client;
if (isFake) {
  const { demo, startModel } = await import("../../test/support-model.mjs");
  const { url } = await startModel(demo, { delayMs: 25 });
  client = clientOf("no-key-is-needed-here", { baseURL: url });
} else {
  if (!process.env.VEGA_ANTHROPIC_API_KEY) throw new Error("VEGA_ANTHROPIC_API_KEY, or --fake");
  client = clientOf(process.env.VEGA_ANTHROPIC_API_KEY);
}

const serve = createAssistant({
  verifier: { verify: async (token) => (token ? { ok: true, accountId: "local" } : { ok: false, reason: "missing" }) },
  store: memoryStore(),
  api: createLocalApi(process.env.VEGA_READ_ORIGIN ?? "http://127.0.0.1:8765"),
  client,
  ...(process.env.VEGA_ASSISTANT_MODEL && { model: process.env.VEGA_ASSISTANT_MODEL }),
  ...(process.env.VEGA_ASSISTANT_EFFORT && { effort: process.env.VEGA_ASSISTANT_EFFORT }),
  log: console.log,
});
createServer(nodeListener(serve)).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}${PATH}, plan ${level}${isFake ? ", scripted model" : ""}`));
