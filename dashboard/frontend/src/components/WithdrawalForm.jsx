"use client";
// The statement of withdrawal (views/WithdrawalPage.jsx), sent to POST /api/retractation.
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { refreshSession } from "../services/account-state.js";
import s from "../views/PlansPage.module.css";

const MESSAGES = { INVALID_REQUEST: "invalid", RATE_LIMITED: "limited" };

export default function WithdrawalForm({ copy }) {
  const { lang } = useI18n();
  const form = useRef(null);
  // The signed-in account's e-mail, read after the first render: the page is static.
  const email = useRef(null);
  const [isOwn, setIsOwn] = useState(false);
  const [state, setState] = useState(null);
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
    });
  }, []);

  async function send(event) {
    event.preventDefault();
    const statement = Object.fromEntries(new FormData(event.currentTarget));
    setState("busy");
    try {
      const response = await fetch("/api/retractation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...statement, own: isOwn, lang }),
      });
      const result = await response.json();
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
      <div className={s.done} role="status">
        <p>{state.next}</p>
        {state.received && <p>{state.received}</p>}
      </div>
    );
  const field = (key, type, autoComplete) => (
    <label>
      {copy[key]}
      <input
        name={key}
        type={type}
        autoComplete={autoComplete}
        required
        minLength={2}
        maxLength={type === "email" ? 254 : 80}
      />
    </label>
  );
  return (
    <form ref={form} className={s.form} onInput={compare} onSubmit={send}>
      {field("name", "text", "name")}
      {field("account", "email", "email")}
      {field("receipt", "email", "email")}
      <input name="website" tabIndex={-1} autoComplete="off" hidden />
      <p className={s.statement}>{copy.statement}</p>
      <button
        type="submit"
        className={`${s.button} ${s.main}`}
        disabled={state === "busy"}
      >
        {state === "busy" ? copy.sending : copy.confirm}
      </button>
      <p role="status">
        {state?.error ?? (isOwn ? copy.signedIn : copy.signedOut)}
      </p>
    </form>
  );
}
