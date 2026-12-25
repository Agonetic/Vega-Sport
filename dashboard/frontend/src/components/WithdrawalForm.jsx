"use client";
// The statement of withdrawal (views/WithdrawalPage.jsx), sent to POST /api/retractation. The sentence is the form: the
// name and the address are typed in it. The receipt goes to the same address until another one is typed.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  fetchAccountBilling,
  refreshSession,
} from "../services/account-state.js";
import s from "../views/WithdrawalPage.module.css";

const MESSAGES = { INVALID_REQUEST: "invalid", RATE_LIMITED: "limited" };
const FIELDS = ["name", "account", "receipt"];

/** The answer takes the form's place, whose button had the focus: it is brought into view and read aloud. */
const land = (node) => node?.focus();

export default function WithdrawalForm({ copy }) {
  const { lang, t } = useI18n();
  const form = useRef(null);
  // The signed-in account's e-mail, read after the first render: the page is static.
  const email = useRef(null);
  const [isOwn, setIsOwn] = useState(false);
  // Read before the click: nothing to withdraw from is said at once.
  const [hasNothing, setHasNothing] = useState(false);
  const [state, setState] = useState(null);
  const [wrong, setWrong] = useState([]);
  const compare = () =>
    setIsOwn(
      email.current !== null &&
        form.current.elements.account.value.trim().toLowerCase() ===
          email.current.toLowerCase(),
    );
  useEffect(() => {
    refreshSession().then(({ status, user }) => {
      const fields = form.current?.elements;
      if (!fields || status !== "signed-in" || !user?.email) return;
      email.current = user.email;
      // What is already typed stays: the inputs are the form's own, readable before this code runs.
      fields.name.value ||= user.name || "";
      fields.account.value ||= user.email;
      fields.receipt.value ||= user.email;
      compare();
      fetchAccountBilling().then(
        (billing) =>
          form.current &&
          setHasNothing(billing?.hasActiveSubscription === false),
      );
    });
  }, []);

  function edit(event) {
    const { account, receipt } = form.current.elements;
    if (event.target === receipt) receipt.dataset.own = "";
    // An address emptied is no choice of another one.
    const isCopied =
      event.target === account && !("own" in receipt.dataset && receipt.value);
    if (isCopied) receipt.value = account.value;
    // What was refused is being corrected.
    setState((now) => (now?.error ? null : now));
    setWrong((names) =>
      names.filter(
        (name) =>
          name !== event.target.name && !(isCopied && name === "receipt"),
      ),
    );
    compare();
  }

  async function send(event) {
    event.preventDefault();
    if (state === "busy") return;
    const fields = form.current.elements;
    fields.receipt.value ||= fields.account.value;
    const refused = FIELDS.filter((name) => !fields[name].checkValidity());
    setWrong(refused);
    if (refused.length) {
      fields[refused[0]].focus();
      setState({ error: copy.invalid });
      return;
    }
    const statement = Object.fromEntries(new FormData(form.current));
    setState("busy");
    try {
      const response = await fetch("/api/retractation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...statement, own: isOwn, lang }),
      });
      const result = await response.json();
      const refused = result.error?.fields ?? [];
      setWrong(refused);
      if (refused.length) fields[refused[0]]?.focus();
      setState(
        result.ok
          ? result
          : { error: copy[MESSAGES[result.error?.code] ?? "failed"] },
      );
    } catch {
      setState({ error: copy.failed });
    }
  }

  if (state?.ok)
    return (
      <div className={s.done} role="status" tabIndex={-1} ref={land}>
        <p className={s.next}>{state.next}</p>
        {state.isLate && (
          <p className={s.received}>
            <Link prefetch={false} href="/compte">
              {t("account.title")}
            </Link>
          </p>
        )}
        {state.received && <p className={s.received}>{state.received}</p>}
      </div>
    );
  const field = (key, type, autoComplete, hint = copy[key]) => (
    <input
      className={s.blank}
      name={key}
      type={type}
      autoComplete={autoComplete}
      autoCapitalize={type === "email" ? "none" : "words"}
      spellCheck="false"
      aria-label={copy[key]}
      placeholder={hint}
      aria-invalid={wrong.includes(key) || undefined}
      required
      maxLength={type === "email" ? 254 : 80}
    />
  );
  const blanks = {
    name: field("name", "text", "name"),
    account: field("account", "email", "email"),
  };
  return (
    <form
      ref={form}
      className={s.form}
      onInput={edit}
      onSubmit={send}
      noValidate
    >
      <p className={s.letter}>
        {copy.letter.split(/(\{\w+\}\S*)/).map((part) => {
          const [, key, mark] = /^\{(\w+)\}(.*)/.exec(part) ?? [];
          // The mark after a blank stays on its line, however long the address.
          return key ? (
            <span key={key} className={s.slot}>
              {blanks[key]}
              {mark}
            </span>
          ) : (
            part
          );
        })}
      </p>
      <label className={s.receipt}>
        <span>{copy.receipt}</span>
        {field("receipt", "email", "email", copy.account)}
      </label>
      <input name="website" tabIndex={-1} autoComplete="off" hidden />
      <div className={s.send}>
        <button type="submit" className={s.confirm} disabled={state === "busy"}>
          {state === "busy" ? copy.sending : copy.confirm}
        </button>
        <p role="status" data-error={state?.error ? "" : undefined}>
          {state?.error ??
            (isOwn
              ? hasNothing
                ? copy.nothing
                : copy.signedIn
              : email.current
                ? copy.other.replace("{email}", email.current)
                : copy.signedOut)}
          {!state?.error && !isOwn && !email.current && (
            <>
              {" "}
              <Link prefetch={false} href="/connexion?next=/retractation">
                {t("account.signIn")}
              </Link>
            </>
          )}
        </p>
      </div>
    </form>
  );
}
