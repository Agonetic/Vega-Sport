// A stand-in for the two servers behind an account, for the pages' own tests and preview: it keeps one made-up
// person's state in memory and reaches nothing. The real ones: tests/e2e/accounts/.
export const EMAIL = "lea.martin@example.test";
export const PASSWORD = "assez-long-1";
const agent = (os) =>
  `Mozilla/5.0 (${os}) AppleWebKit/605.1.15 Safari/605.1.15`;

/** The two servers of an account, in memory: { state, auth, account }. `any`: every password and code is right. */
export function accountStandIn({ email = EMAIL, any = false } = {}) {
  const now = new Date().toISOString();
  const state = {
    session: false,
    name: "",
    contract: null,
    revision: 0,
    erased: false,
    onboarded: true,
    others: 1,
    calls: [],
  };
  const user = () => ({
    id: "u1",
    email,
    name: state.name,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const session = (id, os) => ({
    id,
    token: `token-${id}`,
    userId: "u1",
    createdAt: now,
    updatedAt: now,
    userAgent: agent(os),
    expiresAt: new Date(Date.now() + 6e8).toISOString(),
  });
  const mine = session("s1", "Macintosh; Intel Mac OS X 10_15_7");
  const refuse = (code, message) => [{ code, message }, 400];
  const auth = {
    "get-session": () => [
      state.session ? { user: user(), session: mine } : null,
    ],
    "sign-up/email": () => [{ user: user(), token: null }],
    "sign-in/email": ({ password }) => {
      if (!any && password !== PASSWORD)
        return [{ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid" }, 401];
      state.session = true;
      return [{ user: user(), token: "token-s1", redirect: false }];
    },
    "email-otp/verify-email": ({ otp }) => {
      if (!any && otp !== "123456") return refuse("INVALID_OTP", "Invalid OTP");
      state.session = true;
      return [{ status: true, user: user(), token: "token-s1" }];
    },
    "sign-out": () => {
      state.session = false;
      return [{ success: true }];
    },
    "list-accounts": () => [
      [{ id: "a", providerId: "credential", accountId: "u1" }],
    ],
    "list-sessions": () => [
      [
        mine,
        ...(state.others
          ? [session("s2", "iPhone; CPU iPhone OS 18_0 like Mac OS X")]
          : []),
      ],
    ],
    "revoke-session": () => {
      state.others = 0;
      return [{ status: true }];
    },
    "update-user": ({ name }) => {
      state.name = name;
      return [{ status: true }];
    },
  };
  const account = {
    "POST session": () => [
      { accountId: "u1", level: 1, isOnboarded: state.onboarded },
    ],
    "POST onboarding": () => {
      state.onboarded = true;
      return [{ isOnboarded: true }];
    },
    "GET preferences": () => [
      { contract: state.contract, revision: state.revision },
    ],
    "PUT preferences": (contract) => {
      state.contract = contract;
      state.revision += 1;
      return [{ contract, revision: state.revision }];
    },
    "GET billing": () => [{ level: 1 }],
    "GET export": () => [
      { format: "vega-account-export", preferences: state.contract },
    ],
    "DELETE ": () => {
      state.erased = true;
      return [{ erased: true }];
    },
  };
  const base = { auth: "/api/auth/", account: "/api/account/" };
  return {
    state,
    /** The answer to a request of the site, [status, body], or null when it is not about an account. */
    answer(method, pathname, body) {
      const path = `${pathname}/`;
      const auths = path.startsWith(base.auth);
      if (!auths && !path.startsWith(base.account)) return null;
      const name = auths
        ? path.slice(base.auth.length, -1)
        : `${method} ${path.slice(base.account.length, -1)}`;
      state.calls.push(name);
      const [value, status = 200] = (auths ? auth : account)[name]?.(
        body ?? {},
      ) ?? [{ code: "NOT_FOUND" }, 404];
      return [status, value];
    },
  };
}
