"use client";
// /connexion (VI-38): sign in or create an account with an e-mail and a password, or with Google, through the
// SDK's own methods (no prebuilt UI). ?next= brings the person back, same-origin paths only (account-links.js).
// Standalone account entry screen. Both entry modes share one form and keep the typed address.
// Three more steps live here (section 8): the address confirmation, the forgotten password and the new password, each
// through a six-digit code sent by e-mail. A reload keeps a code step and its address, never a password (R12).
import "../account.css";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CircleAlert, Eye, EyeOff, X } from "lucide-react";
import AgoneticLogo from "../components/StatarenaLogo.jsx";
import Boundary from "../components/Boundary.jsx";
import ConsentSettingsLink from "../components/ConsentSettingsLink.jsx";
import LanguagePicker from "../components/LanguagePicker.jsx";
import { useAccount } from "../hooks/useAccount.js";
import { useResearch } from "../hooks/ResearchContext.jsx";
import { authClient } from "../services/auth-client.js";
import { expectSession, sessionChanged } from "../services/account-state.js";
import { safeNext } from "../services/account-links.js";
import { googleReturn, returnError } from "../services/account-return.js";
import {
  CODE_LENGTH,
  RESEND_WAIT_SECONDS,
  cleanCode,
  codeReady,
  isUnverified,
  keepStep,
  keptStep,
  needsConfirmation,
  requestPasswordReset,
} from "../services/account-code.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useI18nExtra } from "../i18n/extra-client.js";
import { localizeAuthError, localizeReturnError } from "../i18n/domain.js";
import { Media } from "../components/UI.jsx";
import { sceneStyles } from "../components/signin-scene-styles.js";

// V1: beside the form, never before it.
const view = (name) =>
  lazy(() =>
    import("../components/FollowedViews.jsx").then((m) => ({
      default: m[name],
    })),
  );
const SignInScene = view("SignInScene");
const ClubChoice = view("ClubChoice");
/** The shortest password an account takes. */
const PASSWORD_LENGTH = 8;

const STEP_KEYS = {
  "sign-in": { title: "signin.titleSignIn", submit: "signin.submitSignIn" },
  "sign-up": { title: "signin.titleSignUp", submit: "signin.submitSignUp" },
  confirm: { title: "signin.titleConfirm", submit: "signin.submitConfirm" },
  forgot: { title: "signin.titleForgot", submit: "signin.submitForgot" },
  reset: { title: "signin.titleReset", submit: "signin.submitReset" },
};
const MODES = { creer: "sign-up", oubli: "forgot" };
const CODE_ERRORS = ["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"];
const codeError = (error) => {
  const code = error?.error?.code ?? error?.code;
  return CODE_ERRORS.includes(code) && code;
};

export default function SignInPage() {
  useI18nExtra();
  const params = useSearchParams();
  // A link may be opened in an existing session, including on another device.
  if (params.get("mode") === "reinitialisation") return <PasswordRecovery />;
  return <SignInSteps params={params} />;
}

function SignInSteps({ params }) {
  const { t } = useI18n();
  const router = useRouter();
  const account = useAccount();
  const next = safeNext(params.get("next"));
  const [mode, setMode] = useState(MODES[params.get("mode")] ?? "sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  // The error of Google's return is not the fields': they are not marked (section 9).
  const [fromGoogle, setFromGoogle] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  // Neon does not say that an address already has an account, and sends it no code: said once one was asked for.
  const [isCreated, setCreated] = useState(false);
  // V4: the club chosen while creating an account, followed only once the account is asked for.
  const [club, setClub] = useState(null);
  const research = useResearch();
  const followClub = () => {
    const followed = research?.data?.lists?.some((list) =>
      list.entries.some((e) => e.kind === "clubs" && e.id === club?.id),
    );
    if (club && !followed) research?.toggleFavorite(club);
  };
  const form = useRef(null);
  const mounted = useRef(false);
  // The refusal that ended the code: Neon answers « wrong code » to anything typed after it (R4).
  const ended = useRef(null);
  const stepKeys = STEP_KEYS[mode];
  const step = {
    title: t(stepKeys.title),
    label: mode === "sign-in" ? t("signin.submitSignIn") : t(stepKeys.title),
    submit: t(stepKeys.submit),
  };
  const signUp = mode === "sign-up";
  const entry = mode === "sign-in" || signUp;
  const coded = mode === "confirm" || mode === "reset";
  const address = email.trim();

  // This page always asks (W6): a browser without the hint may still hold the session's cookie.
  useEffect(() => {
    sessionChanged();
  }, []);
  // Section 9 (G2 to G4): a return from Google that Neon refused, read once on arrival, then out of the address.
  useEffect(() => {
    const returned = returnError(window.location.search);
    if (!returned.present) return;
    setError(localizeReturnError(returned.code, t));
    setFromGoogle(true);
    // Through the router: a bare history.replaceState is overwritten by the router's own first commit.
    router.replace(`${window.location.pathname}${returned.search}`, {
      scroll: false,
    });
    // Only the address the page opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (account.status === "signed-in") router.replace(next);
  }, [account.status, next, router]);
  // R12: leaving the page forgets the step, a reload finds it again.
  useEffect(() => {
    const kept = keptStep();
    if (!kept) return;
    setMode(kept.mode);
    setEmail(kept.email);
    setCreated(kept.isCreated);
  }, []);
  useEffect(() => {
    keepStep(coded ? { mode, email: address, isCreated } : null);
    return () => keepStep(null);
  }, [coded, mode, address, isCreated]);
  // A new step puts the focus in its first empty field (R13); the first screen leaves it where the browser put it.
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const fields = [...(form.current?.querySelectorAll("input") ?? [])];
    (fields.find((field) => !field.value) ?? fields[0])?.focus();
  }, [mode]);
  // The wait before another code (R5).
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = window.setTimeout(() => setWait((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const focus = (name) => form.current?.elements[name]?.focus();

  /** Runs one call of the auth client: its answer, or null with the error shown (`refused` gets the raw error). */
  async function run(work, refused) {
    setBusy(true);
    setError("");
    setFromGoogle(false);
    setNote("");
    try {
      const client = await authClient();
      const out = await work(client);
      if (out?.error) throw out.error;
      return out ?? {};
    } catch (failure) {
      if (!refused?.(failure)) setError(localizeAuthError(failure, t));
      setBusy(false);
      return null;
    }
  }

  /** Another step: the address stays; the code, the error and (unless kept for R6) the password go (R11). */
  function change(to, { keepPassword = false, said = "" } = {}) {
    ended.current = null;
    setMode(to);
    if (!keepPassword) setPassword("");
    setCode("");
    setError("");
    setFromGoogle(false);
    setNote(said);
    setBusy(false);
  }

  /** The session after a sign-in, a confirmation or a reset; the effect above then leaves for ?next=. */
  async function enter() {
    const state = await sessionChanged();
    setPassword("");
    setCode("");
    setBusy(false);
    return state.status === "signed-in";
  }

  async function submitEntry() {
    const empty = !address ? "email" : !password ? "password" : "";
    if (empty) return focus(empty);
    let unverified = false;
    const done = await run(
      (client) =>
        signUp
          ? client.signUp.email({ email: address, password, name: "" })
          : client.signIn.email({ email: address, password }),
      (failure) => (unverified = !signUp && isUnverified(failure)),
    );
    if (unverified) {
      // R2: the step, and one code asked for by the site.
      change("confirm", { keepPassword: true });
      await resend({ first: true });
      return undefined;
    }
    if (!done) return undefined;
    if (signUp) followClub();
    if (signUp && needsConfirmation(done)) {
      // R1: Neon sent the code with the sign-up.
      change("confirm", { keepPassword: true });
      setCreated(true);
      setWait(RESEND_WAIT_SECONDS);
      return undefined;
    }
    return enter();
  }

  async function submitConfirm() {
    if (!codeReady(code)) return focus("code");
    const done = await run(
      (client) => client.emailOtp.verifyEmail({ email: address, otp: code }),
      refuseCode,
    );
    if (!done) return undefined;
    // R6: no session from the confirmation itself: the password held since the previous step opens one.
    const held = password;
    if (await enter()) return undefined;
    if (held) {
      const signedIn = await run((client) =>
        client.signIn.email({ email: address, password: held }),
      );
      if (signedIn && (await enter())) return undefined;
    }
    return change("sign-in", { said: t("signin.emailConfirmed") });
  }

  async function submitForgot() {
    if (!address) return focus("email");
    const done = await run((client) => requestPasswordReset(client, address));
    if (!done) return undefined;
    change("reset");
    setWait(RESEND_WAIT_SECONDS);
    return undefined;
  }

  async function submitReset() {
    if (!codeReady(code)) return focus("code");
    if (!password) return focus("password");
    const fresh = password;
    const done = await run(
      (client) =>
        client.emailOtp.resetPassword({
          email: address,
          otp: code,
          password: fresh,
        }),
      refuseCode,
    );
    if (!done) return undefined;
    // R10: signed in at once with the new password.
    const signedIn = await run((client) =>
      client.signIn.email({ email: address, password: fresh }),
    );
    if (signedIn && (await enter())) return undefined;
    return change("sign-in", { said: t("signin.passwordUpdated") });
  }

  /** R4: a refused code empties its field, which takes the focus; an ended one is said until another is sent. */
  function refuseCode(failure) {
    const refusal = codeError(failure);
    if (!refusal) return false;
    if (refusal !== "INVALID_OTP") {
      ended.current = failure;
      setWait(0);
    }
    setError(localizeAuthError(ended.current ?? failure, t));
    setCode("");
    focus("code");
    return true;
  }

  /** Another code (R5), or the first one of a confirmation the site opens itself (R2: whatever the wait, unsaid). */
  async function resend({ first = false } = {}) {
    if (wait > 0 && !first) return;
    const done = await run((client) =>
      mode === "reset"
        ? requestPasswordReset(client, address)
        : client.emailOtp.sendVerificationOtp({
            email: address,
            type: "email-verification",
          }),
    );
    if (!done) return;
    ended.current = null;
    setBusy(false);
    setWait(RESEND_WAIT_SECONDS);
    if (first) return;
    setNote(t("signin.codeResent"));
    focus("code");
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    ({
      "sign-in": submitEntry,
      "sign-up": submitEntry,
      confirm: submitConfirm,
      forgot: submitForgot,
      reset: submitReset,
    })[mode]();
  }

  async function google() {
    if (busy) return;
    const done = await run((client) =>
      client.signIn.social({
        provider: "google",
        ...googleReturn(window.location.origin, next),
      }),
    );
    if (done?.data?.url) {
      if (signUp) followClub();
      expectSession();
      window.location.assign(done.data.url);
    }
  }

  const cells = Array.from(
    { length: CODE_LENGTH },
    (_, index) => code[index] ?? "",
  );
  return (
    <SignInFrame
      next={next}
      label={step.label}
      mode={mode}
      club={club}
      onClub={setClub}
    >
      {entry ? (
        <>
          <div className="signin-switch">
            {signUp && (
              <button
                type="button"
                disabled={busy}
                onClick={() => change("sign-in")}
              >
                {t("signin.signInAction")}
              </button>
            )}
            <h1 className="signin-title">{step.title}</h1>
            {!signUp && (
              <button
                type="button"
                disabled={busy}
                onClick={() => change("sign-up")}
              >
                {t("signin.createAccountAction")}
              </button>
            )}
          </div>
          <button
            className="signin-google"
            type="button"
            onClick={google}
            disabled={busy}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9h-4v3.1A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1z"
              />
              <path
                fill="#EA4335"
                d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z"
              />
            </svg>
            {t("signin.withGoogle")}
          </button>
          <div className="signin-divider" role="separator">
            {t("signin.or")}
          </div>
        </>
      ) : (
        <h1 className="signin-title">{step.title}</h1>
      )}
      {coded && <p className="signin-address">{address}</p>}
      <form className="signin-form" onSubmit={submit} noValidate ref={form}>
        <div className="signin-box">
          {!coded && (
            <label className="signin-field">
              <span>{t("signin.email")}</span>
              <input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck="false"
                required
                placeholder=" "
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={error && !fromGoogle ? true : undefined}
              />
            </label>
          )}
          {coded && (
            <label className="signin-field">
              <span>{t("signin.emailCode")}</span>
              <span className="signin-code" data-filled={code.length}>
                <input
                  type="text"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={64}
                  required
                  value={code}
                  onChange={(e) => setCode(cleanCode(e.target.value))}
                  aria-invalid={error && !fromGoogle ? true : undefined}
                />
                {cells.map((digit, index) => (
                  <span
                    key={index}
                    className="signin-code-cell"
                    data-next={
                      index === Math.min(code.length, CODE_LENGTH - 1) ||
                      undefined
                    }
                    aria-hidden="true"
                  >
                    {digit}
                  </span>
                ))}
              </span>
            </label>
          )}
          {(entry || mode === "reset") && (
            <div className="signin-field">
              <div className="signin-password-row">
                <label htmlFor="signin-password">
                  {mode === "reset"
                    ? t("signin.titleReset")
                    : t("signin.password")}
                </label>
              </div>
              <PasswordInput
                key={mode}
                current={mode === "sign-in"}
                password={password}
                setPassword={setPassword}
                invalid={Boolean(error && !fromGoogle)}
              />
            </div>
          )}
        </div>
        {error && (
          <p className="signin-error" role="alert">
            <CircleAlert size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        {note && !error && (
          <p className="signin-note" role="status">
            <Check size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>{note}</span>
          </p>
        )}
        {signUp && club && (
          <div className="signin-club">
            <Media className="crest" name={club.name} url={club.imageUrl} />
            <p>
              <b>{club.label}</b>
              {t("signin.followedOnCreate")}
            </p>
            <button
              type="button"
              aria-label={t("signin.removeClub", {
                name: club.label,
              })}
              onClick={() => setClub(null)}
            >
              <X size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
        )}
        <button
          className="signin-submit account-submit"
          type="submit"
          disabled={busy}
          data-busy={busy || undefined}
        >
          <span>{step.submit}</span>
        </button>
      </form>
      {mode === "sign-in" && (
        <button
          className="signin-forgot"
          disabled={busy}
          type="button"
          onClick={() => change("forgot")}
        >
          {t("signin.forgotLink")}
        </button>
      )}
      {!entry && (
        <p className="signin-steps">
          <button
            className="signin-back"
            disabled={busy}
            type="button"
            onClick={() => change("sign-in")}
          >
            <ArrowLeft size={15} strokeWidth={1.7} aria-hidden="true" />
            {t("signin.back")}
          </button>
          {coded && (
            <button
              className="signin-resend"
              type="button"
              onClick={() => resend()}
              disabled={busy || wait > 0}
            >
              {wait > 0
                ? t("signin.resendCodeWait", { seconds: wait })
                : t("signin.resendCode")}
            </button>
          )}
        </p>
      )}
      {mode === "confirm" && isCreated && (
        <p className="signin-known">
          {t("signin.noCode")}{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => change("sign-in")}
          >
            {t("signin.signInAction")}
          </button>
        </p>
      )}
    </SignInFrame>
  );
}

function SignInFrame({ next, label, mode, club, onClub, children }) {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <main className="signin" id="main" data-mode={mode}>
      <section className="signin-stage" aria-label={t("signin.scene")}>
        <Link
          className="signin-wordmark"
          href="/"
          prefetch={false}
          aria-label={t("nav.brandAria")}
        >
          <AgoneticLogo width={150} height={33} />
        </Link>
        {ready && (
          <Boundary>
            <Suspense fallback={null}>
              <style href="vega-signin-scene" precedence="signin">
                {sceneStyles}
              </style>
              {mode === "sign-up" ? (
                <ClubChoice club={club} onPick={onClub} />
              ) : (
                <SignInScene />
              )}
            </Suspense>
          </Boundary>
        )}
      </section>
      <section className="signin-panel" aria-label={label}>
        <div className="signin-column" data-step={mode}>
          {children}
        </div>
        <footer className="signin-footer">
          <LanguagePicker variant="footer" />
          <Link href="/conditions-utilisation" prefetch={false}>
            {t("footer.terms")}
          </Link>
          <Link href="/confidentialite" prefetch={false}>
            {t("footer.privacy")}
          </Link>
          <ConsentSettingsLink className="signin-cookies">
            Cookies
          </ConsentSettingsLink>
        </footer>
      </section>
      <Link
        prefetch={false}
        className="signin-close"
        href={next}
        aria-label={t("signin.close")}
      >
        <X size={20} strokeWidth={1.6} aria-hidden="true" />
      </Link>
    </main>
  );
}

function PasswordInput({ current = false, password, setPassword, invalid }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  return (
    <span className="signin-secret">
      <input
        type={shown ? "text" : "password"}
        id="signin-password"
        name="password"
        autoComplete={current ? "current-password" : "new-password"}
        autoCapitalize="none"
        spellCheck="false"
        minLength={current ? undefined : PASSWORD_LENGTH}
        required
        placeholder=" "
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={current ? undefined : "signin-length"}
      />
      {!current && (
        <span
          id="signin-length"
          className="signin-length"
          role="img"
          data-ok={password.length >= PASSWORD_LENGTH || undefined}
          aria-label={t("signin.passwordLength", {
            count: Math.min(password.length, PASSWORD_LENGTH),
          })}
        >
          {Array.from({ length: PASSWORD_LENGTH }, (_, i) => (
            <i key={i} data-on={i < password.length || undefined} />
          ))}
        </span>
      )}
      <button
        className="signin-eye"
        type="button"
        aria-pressed={shown}
        aria-label={shown ? t("signin.hidePassword") : t("signin.showPassword")}
        onClick={() => setShown((value) => !value)}
      >
        {shown ? (
          <EyeOff size={17} strokeWidth={1.7} aria-hidden="true" />
        ) : (
          <Eye size={17} strokeWidth={1.7} aria-hidden="true" />
        )}
      </button>
    </span>
  );
}

// Neon owns the link, password validation and session revocation. Keep the
// credential in this component only, never in navigation state or storage.
function PasswordRecovery() {
  const { t } = useI18n();
  const account = useAccount();
  const token = useRef(null);
  const [status, setStatus] = useState("loading");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const busy = status === "saving";
  const signedIn = account.status === "signed-in";

  useEffect(() => {
    if (token.current !== null) return;
    const fragment = window.location.hash.slice(1);
    window.history.replaceState(
      window.history.state,
      "",
      "/connexion?mode=reinitialisation",
    );
    try {
      token.current = decodeURIComponent(fragment);
    } catch {
      token.current = "";
    }
    setStatus(token.current ? "ready" : "invalid");
    sessionChanged();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (status !== "ready" || !token.current) return;
    setStatus("saving");
    setError("");
    try {
      const client = await authClient();
      const result = await client.resetPassword({
        token: token.current,
        newPassword: password,
      });
      if (result.error) throw result.error;
      token.current = "";
      setPassword("");
      setStatus("done");
      sessionChanged();
    } catch (failure) {
      const code = failure?.error?.code ?? failure?.code;
      if (code === "INVALID_TOKEN" || code === "TOKEN_EXPIRED") {
        token.current = "";
        setPassword("");
        setStatus("invalid");
        return;
      }
      setError(localizeAuthError(failure, t));
      setStatus("ready");
    }
  }

  const title = t("signin.titleReset");
  const security = "/compte#securite";
  const invalid = status === "invalid";
  return (
    <SignInFrame
      next={signedIn ? security : "/connexion"}
      label={title}
      mode="recovery"
    >
      <h1 className="signin-title" id="recovery-title">
        {title}
      </h1>
      {invalid || status === "done" ? (
        <>
          <p
            role={invalid ? "alert" : "status"}
            className={invalid ? "signin-error" : "signin-note"}
          >
            {invalid
              ? t("signin.resetLinkInvalid")
              : t("signin.passwordUpdated")}
          </p>
          <a
            className="signin-submit"
            href={
              invalid
                ? signedIn
                  ? security
                  : "/connexion?mode=oubli"
                : "/connexion"
            }
          >
            {invalid
              ? signedIn
                ? t("account.tab.security")
                : t("signin.forgotLink")
              : t("signin.signInAction")}
          </a>
        </>
      ) : status === "loading" ? null : (
        <form className="signin-form" onSubmit={submit}>
          <div className="signin-box">
            <div className="signin-field">
              <div className="signin-password-row">
                <label htmlFor="signin-password">{t("signin.password")}</label>
              </div>
              <PasswordInput
                password={password}
                setPassword={setPassword}
                invalid={Boolean(error)}
              />
            </div>
          </div>
          {error && (
            <p className="signin-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="signin-submit" disabled={busy}>
            {t("signin.submitReset")}
          </button>
        </form>
      )}
    </SignInFrame>
  );
}
