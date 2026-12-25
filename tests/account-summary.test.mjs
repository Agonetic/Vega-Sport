// What /compte says about the account (VI-38, docs/COMPTES_SITE.md S1 to S3). Written before
// dashboard/frontend/src/services/account-summary.js:
//  S1 the monogram is one capital from the name, else from the address; nothing readable gives "".
//  S2 a null or damaged contract gives an empty summary and never throws.
//  S3 counts are per kind of distinct ids over every list.
import test from "node:test";
import assert from "node:assert/strict";
import { accountInitial, accountSummary } from "../dashboard/frontend/src/services/account-summary.js";

const entry = (kind, id, name = id) => ({ kind, id, name, season: "", imageUrl: "" });
const contract = (patch = {}) => ({
  v: 1,
  leagues: [],
  country: null,
  theme: null,
  lists: [{ id: "main", name: "Ma sélection", entries: [] }],
  views: [],
  templates: [],
  ...patch,
});

test("S1 the monogram is one capital from the name, else from the address", () => {
  assert.equal(accountInitial({ name: "hugo lemonnier", email: "x@example.test" }), "H");
  assert.equal(accountInitial({ name: "", email: "zoe.martin@example.test" }), "Z");
  assert.equal(accountInitial({ name: "  ", email: "élodie@example.test" }), "É");
  assert.equal(accountInitial({ name: "", email: "_.7up@example.test" }), "7");
  assert.equal(accountInitial({ name: "", email: "@example.test" }), "");
  assert.equal(accountInitial({ name: "", email: "" }), "");
  assert.equal(accountInitial(null), "");
  assert.equal(accountInitial({ name: 4, email: {} }), "");
});

test("S2 a null or damaged contract gives an empty summary", () => {
  for (const value of [null, undefined, "x", 3, [], { lists: "no" }, { lists: [null, { entries: "no" }, { entries: [null, 3, {}] }] }]) {
    const out = accountSummary(value);
    assert.deepEqual(out.counts, { clubs: 0, nations: 0, players: 0, matches: 0 });
  }
});

test("S3 counts are per kind of distinct ids over every list", () => {
  const out = accountSummary(
    contract({
      lists: [
        { id: "main", name: "Ma sélection", entries: [entry("clubs", "t_1"), entry("players", "p_1"), entry("nations", "t_9"), entry("matches", "m_1")] },
        { id: "b", name: "B", entries: [entry("clubs", "t_1"), entry("clubs", "t_2"), entry("players", "p_2"), entry("teams", "t_3"), { kind: "clubs" }] },
      ],
    }),
  );
  assert.deepEqual(out.counts, { clubs: 2, nations: 1, players: 2, matches: 1 });
});
