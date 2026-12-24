// The online withdrawal (docs/COMPTES_SITE.md section 15, L1 to L8): the statement is never lost, never forged into
// somebody else's cancellation, and always acknowledged.
import assert from "node:assert/strict";
import fs from "node:fs";
import { beforeEach, test } from "node:test";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";
import { orderCopy, withdrawalCopy } from "../dashboard/frontend/src/i18n/subscription-server.js";
import { __resetWithdrawalsForTests, handleWithdrawal } from "../dashboard/frontend/src/server/withdrawal.js";

const ENV = { RESEND_API_KEY: "re_x", FEEDBACK_TO_EMAILS: "team@site.example", FEEDBACK_FROM_EMAIL: "Agonetic Sport <hello@site.example>" };
const STATEMENT = { name: "Jeanne d’Arc-Dupont", account: "jeanne@mail.example", receipt: "jeanne@mail.example", own: true, lang: "fr" };
const AT = Date.UTC(2026, 11, 24, 17, 5, 9);

/** Sends a statement. `api`: the account API's answer; `mail`: Resend's status, by recipient. */
async function send(body, { api, mail = () => 200, env = ENV, headers = {}, now = () => AT } = {}) {
  const mails = [], asked = [];
  const response = await handleWithdrawal(
    new Request("https://site.example/api/retractation", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie: "session=1", "x-forwarded-for": "192.0.2.1", ...headers },
      body: JSON.stringify(body),
    }),
    {
      env,
      now,
      fetch: async (_, { body: text }) => {
        const message = JSON.parse(text), status = mail(message.to[0]);
        if (status === 200) mails.push(message);
        return new Response("{}", { status });
      },
      account: {
        features: { auth: true, sync: true },
        upstream: "https://accounts.example",
        tokenCoalescer: null,
        getToken: async () => (api ? { token: "jwt" } : { error: "missing" }),
        fetch: async (url, { method }) => (asked.push(`${method} ${new URL(url).pathname}`), Response.json(api.body, { status: api.status ?? 200 })),
      },
    },
  );
  return { status: response.status, body: await response.json(), mails, asked };
}
const DONE = { body: { outcome: "done", refunded: 523, currency: "eur" } };
beforeEach(() => {
  __resetWithdrawalsForTests();
  console.error = () => {};
});

test("L1 signed in: stopped at once, the refund said, the receipt sent with its time, the team told", async () => {
  const { status, body, mails, asked } = await send(STATEMENT, { api: DONE });
  assert.equal(status, 200);
  assert.deepEqual(asked, ["POST /account/withdrawal"]);
  assert.match(body.next, /arrêté.*5,23\s€/);
  assert.match(body.received, /24 décembre 2026.*18:05:09.*jeanne@mail\.example/);
  const [team, receipt] = mails;
  assert.deepEqual([team.to, receipt.to], [["team@site.example"], ["jeanne@mail.example"]]);
  assert.match(receipt.text, /Je renonce à mon contrat[\s\S]*Jeanne d’Arc-Dupont[\s\S]*24 décembre 2026[\s\S]*5,23/);
});

test("L2 a typed address stops nothing: without the account's session, a person handles it", async () => {
  for (const [statement, api] of [[{ ...STATEMENT, own: false }, DONE], [STATEMENT, null]]) {
    const { status, body, mails, asked } = await send(statement, { api });
    assert.deepEqual([status, asked, body.next], [200, [], withdrawalCopy("fr").byHand]);
    assert.match(mails[0].subject, /à traiter à la main/);
    assert.equal(mails.length, 2);
  }
});

test("L3 the account API down or refusing: the statement still counts, handed to the team", async () => {
  for (const status of [500, 502, 503]) {
    const { body, mails } = await send(STATEMENT, { api: { status, body: { ok: false, error: { code: "PAYMENTS_FAILED" } } } });
    assert.equal(body.next, withdrawalCopy("fr").byHand);
    assert.equal(mails.length, 2);
  }
});

test("L4 late, or nothing to stop: said as it is, never as done", async () => {
  for (const outcome of ["late", "none"]) {
    const { body, mails } = await send(STATEMENT, { api: { body: { outcome } } });
    assert.equal(body.next, withdrawalCopy("fr")[outcome]);
    assert.match(mails[0].text, new RegExp(`Résultat : ${outcome}`));
  }
});

test("L5 neither done nor told to anyone is a failure to send again; done without a mail is still done", async () => {
  const manual = { ...STATEMENT, own: false };
  assert.equal((await send(manual, { env: {} })).body.error.code, "NOT_SENT");
  assert.equal((await send(manual, { mail: (to) => (to === "team@site.example" ? 500 : 200) })).status, 502);
  const done = await send(STATEMENT, { api: DONE, env: {} });
  assert.deepEqual([done.status, done.body.received], [200, null]);
  const unacknowledged = await send(manual, { mail: (to) => (to === "team@site.example" ? 200 : 500) });
  assert.deepEqual([unacknowledged.status, unacknowledged.body.received], [200, null]);
});

test("L6 the form cannot be made to send a message: names only, plain addresses, this site only, a few times", async () => {
  for (const more of [{ name: "Visit https://evil.example" }, { name: "a".repeat(81) }, { name: "J" }, { receipt: "a@b.example, c@d.example" }, { receipt: "x" }, { account: 'a"@b.example' }, { website: "x" }])
    assert.equal((await send({ ...STATEMENT, ...more }, { api: DONE })).status, 400, JSON.stringify(more));
  assert.equal((await send(STATEMENT, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  const many = [];
  for (let i = 0; i < 6; i++) many.push((await send(STATEMENT, { api: DONE })).status);
  assert.deepEqual(many, [200, 200, 200, 200, 200, 429]);
  assert.equal((await send(STATEMENT, { api: DONE, headers: { "x-forwarded-for": "192.0.2.2" } })).status, 200);
  assert.equal((await send(STATEMENT, { api: DONE, now: () => AT + 600_000 })).status, 200);
});

test("L7 every language says the same things, with the same holes, and writes its own receipt", async () => {
  const holes = (text) => (String(text).match(/\{\w+\}/g) || []).sort().join();
  for (const copy of [orderCopy, withdrawalCopy])
    for (const lang of SUPPORTED_LANGUAGES) {
      assert.deepEqual(Object.keys(copy(lang)), Object.keys(copy("fr")), lang);
      for (const [key, text] of Object.entries(copy(lang))) {
        assert.ok(text.length, `${lang} ${key}`);
        assert.equal(holes(text), holes(copy("fr")[key]), `${lang} ${key}`);
      }
    }
  // The form is built from the sentence: its two blanks, each followed by its mark (components/WithdrawalForm.jsx).
  assert.equal(holes(withdrawalCopy("fr").letter), "{account},{name}");
  for (const lang of SUPPORTED_LANGUAGES) {
    __resetWithdrawalsForTests();
    const { mails } = await send({ ...STATEMENT, lang }, { api: DONE });
    assert.equal(mails[1].subject, withdrawalCopy(lang).mail[0]);
  }
});

test("L8 the terms' page keeps the marks by which the confirmation e-mail reads it (backend/account/src/mails.mjs)", () => {
  const view = fs.readFileSync(new URL("../dashboard/frontend/src/views/LegalPage.jsx", import.meta.url), "utf8");
  for (const mark of ['<article className="legal">', 'className="legal-facts"', 'className="legal-sibling"', '<span className="legal-heading">'])
    assert.ok(view.includes(mark), mark);
});
