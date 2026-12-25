// A match block whose read failed once (hooks/useMatchSection.js, with the page's real client).
//  K1 A busy API or a cut connection: the next read of the block (« Réessayer », the page seen again) asks again. The
//     client keeps the failure, and used to answer it until the page was reloaded.
//  K2 A pass that could not be renewed: the block comes back once the accounts answer.
//  K3 A family the match does not have is not asked again.
//  K4 A block that is read keeps its answer: no request more than before.
import assert from "node:assert/strict";
import test from "node:test";
import { FootballDataClient } from "../dashboard/frontend/src/services/football-client.js";
import * as matchResources from "../dashboard/frontend/src/services/match-resources.js";
import { compile } from "./support/render-component.mjs";

const manifest = { storage: "aws-relational", publicationVersion: "g1", capabilities: { matchFamilyRoutes: true } };
const refusal = (status, code) => () => Response.json({ ok: false, error: { code, message: code } }, { status });
const served = () => Response.json({ ok: true, data: { teams: [1] } });
let matches = 0;

/** The block of a new match: `read` is one read by the page, `api.answer` what the API says from now on. */
async function block(t, answer) {
  const api = { answer, sent: 0 };
  t.mock.method(globalThis, "fetch", async () => (api.sent++, api.answer()));
  const client = new FootballDataClient({ data: { meta: { storage: "aws-relational", generation: "g1" }, competitions: [] }, manifest });
  client.configured = client.statusKnown = true;
  let loader;
  const { default: useMatchSection } = await compile("hooks/useMatchSection.js", {
    react: { useRef: (current) => ({ current }), useEffect() {} },
    "./FootballContext.jsx": { useFootball: () => ({ client, manifest, configured: true, statusKnown: true }) },
    "../services/resources.js": { useResource: (_key, load) => ((loader = load), { revalidate() {} }) },
    "../services/match-resources.js": matchResources,
  });
  useMatchSection({ id: `m_retry${++matches}` }, "momentum");
  const { signal } = new AbortController();
  return { read: () => loader({ signal }), api };
}

for (const [name, failure] of [
  ["K1 a busy API", refusal(503, "UNAVAILABLE")],
  ["K1 a cut connection", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["K2 a pass that could not be renewed", refusal(401, "PLAN_REQUIRED")],
])
  test(name, async (t) => {
    const { read, api } = await block(t, failure);
    await assert.rejects(read());
    api.answer = served;
    assert.deepEqual((await read()).data, { teams: [1] });
  });

for (const code of ["RESOURCE_NOT_FOUND", "NOT_COLLECTED"])
  test(`K3 a family the match does not have (${code})`, async (t) => {
    const { read, api } = await block(t, refusal(404, code));
    await assert.rejects(read());
    const { sent } = api;
    assert.ok(sent > 0);
    await assert.rejects(read());
    assert.equal(api.sent, sent);
  });

test("K4 a block that is read", async (t) => {
  const { read, api } = await block(t, served);
  await read();
  await read();
  assert.equal(api.sent, 1);
});
