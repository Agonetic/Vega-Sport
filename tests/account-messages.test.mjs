// The messages of the account screens, read in French (VI-38, docs/COMPTES_SITE.md O5, O8):
//  O5 sign-in and sign-up errors of Better Auth / Neon (codes, statuses, transport codes) read as plain French and
//     never repeat the address typed.
//  O8 the deletion's refusals (503 DELETION_UNAVAILABLE, 409 SUBSCRIPTION_ACTIVE, 502 IDENTITY_DELETE_FAILED) in
//     plain words; an end nobody knows is never told as « nothing was erased ».
import test from "node:test";
import assert from "node:assert/strict";
import { localizeAuthError, localizeDeletionError } from "../dashboard/frontend/src/i18n/domain.js";
import fr from "../dashboard/frontend/src/i18n/messages/fr.js";
import { AccountApiError } from "../dashboard/frontend/src/services/account-sync.js";

const t = (key) => fr[key];
const authErrorMessage = (error) => localizeAuthError(error, t);
const deletionMessage = (error) => localizeDeletionError(error, t);

test("O5 sign-in and sign-up errors in plain French", () => {
  const cases = [
    [{ status: 401, code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }, /adresse ou mot de passe incorrect/i],
    [{ status: 422, code: "USER_ALREADY_EXISTS", message: "User already exists" }, /existe déjà/],
    [{ status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }, /existe déjà/],
    [{ status: 400, code: "PASSWORD_TOO_SHORT" }, /8 caractères/],
    [{ status: 400, code: "PASSWORD_TOO_LONG" }, /trop long/],
    [{ status: 400, code: "INVALID_EMAIL" }, /adresse e-mail/],
    [{ status: 429 }, /trop de tentatives/i],
    [{ status: 502, code: "NETWORK_DNS" }, /injoignable/],
    [{ status: 403, code: "INVALID_ORIGIN" }, /injoignable|indisponible/],
    [{ status: 500 }, /indisponible/],
    [new TypeError("fetch failed"), /injoignable/],
    [{ status: 403, code: "EMAIL_NOT_VERIFIED" }, /confirmer/],
    [{ status: 400, code: "PROVIDER_NOT_FOUND" }, /Google/],
  ];
  // @neon/auth 0.8.2's client shape (createHttpResponseError): a normalized Supabase-style `code` and `status`,
  // and Better Auth's raw answer as `.error` ({ code, message, status }), read first.
  const neon = (status, raw, normalized) => ({ status, code: normalized, message: "x", error: { status, ...(raw && { code: raw }) } });
  cases.push(
    [neon(401, "INVALID_EMAIL_OR_PASSWORD", "invalid_credentials"), /adresse ou mot de passe incorrect/i],
    [neon(422, "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "user_already_exists"), /existe déjà/],
    [neon(400, "PASSWORD_TOO_SHORT", "weak_password"), /8 caractères/],
    [neon(401, null, "invalid_credentials"), /adresse ou mot de passe incorrect/i],
    [neon(422, null, "email_exists"), /existe déjà/],
    [neon(400, null, "email_address_invalid"), /adresse e-mail/],
    [neon(429, null, "over_request_rate_limit"), /trop de tentatives/i],
    [neon(404, null, "oauth_provider_not_supported"), /Google/],
  );
  for (const [error, pattern] of cases) assert.match(authErrorMessage(error), pattern, JSON.stringify(error));
  // The address typed is never repeated.
  assert.doesNotMatch(authErrorMessage({ status: 400, message: "person@example.com is invalid" }), /person@example\.com/);
});

test("O8 the deletion's refusals in plain words", () => {
  const error = (status, code, extra = {}) => new AccountApiError(status, { ok: false, ...extra, error: { code, message: "m", retry: false } });
  assert.match(deletionMessage(error(503, "DELETION_UNAVAILABLE")), /pas encore possible/);
  assert.match(deletionMessage(error(409, "SUBSCRIPTION_ACTIVE")), /abonnement/);
  assert.match(deletionMessage(error(502, "IDENTITY_DELETE_FAILED", { erased: true })), /Réessayez/);
  assert.match(deletionMessage(error(503, "SYNC_UNAVAILABLE")), /pas encore possible/);
  assert.match(deletionMessage(new AccountApiError(0, null)), /n’a pas répondu à temps/);
});

test("O8 a deletion whose end nobody knows is not said to have erased nothing", () => {
  const error = (status, code) => new AccountApiError(status, code && { ok: false, error: { code, message: "m", retry: true } });
  const cases = [
    [error(0), "unreachable"], // no network
    [error(504), "unreachable"], // the host stopped the relay
    [error(502, "ACCOUNT_UNREACHABLE"), "unreachable"], // the relay stopped waiting
    [error(503, "STORE_UNAVAILABLE"), "unreachable"], // erased, and the answer lost
    [error(500, "INTERNAL"), "unreachable"],
    [error(502, "PAYMENTS_FAILED"), "failed"], // Stripe comes first: nothing was erased
    [error(401, "SESSION_EXPIRED"), "failed"],
  ];
  for (const [given, key] of cases) {
    assert.equal(localizeDeletionError(given, (name) => name), `account.del.${key}`, given.code);
    assert.match(deletionMessage(given), key === "failed" ? /Rien n'a été effacé/ : /peut-être abouti/, given.code);
  }
});
