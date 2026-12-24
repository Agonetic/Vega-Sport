"use client";
// The head of /offres (views/PlansPage.jsx): the title and the period, then the three plans, each with its price and
// the one action this visitor has: sign in, pay, manage, or nothing when the plan is already theirs.
import Link from "next/link";
import { useEffect, useState } from "react";
import { PRICES, LEVELS, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { useLevel } from "../hooks/useAccess.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import PlanOrder from "./PlanOrder.jsx";
import { signInHref } from "../services/account-links.js";
import {
  openPayment,
  refreshLevel,
  refreshSession,
} from "../services/account-state.js";
import { PLANS_PATH } from "../services/plan-access.js";
import s from "../views/PlansPage.module.css";

const INTERVALS = ["month", "year"];
const fill = (text, values) =>
  text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
/** What a year costs less than twelve months, in whole percent, the smaller of the two plans. */
const SAVED = Math.min(
  ...Object.values(PRICES).map(({ month, year }) =>
    Math.floor(100 * (1 - year / (12 * month))),
  ),
);

/** `title` and `drawings` ({ plan: svg }) are drawn by the server: they cost the browser no code. */
export default function PlanChoice({ copy, title, drawings }) {
  const { t, lang, locale } = useI18n();
  const level = useLevel();
  const [interval, setInterval] = useState("month");
  // The plan the visitor came for (?offre=), read after the first render: the page is static.
  const [asked, setAsked] = useState("plus");
  const [state, setState] = useState(null);
  // The plan whose order is being read, and what became of a payment just made: "waiting", "slow".
  const [ordering, setOrdering] = useState(null);
  const [paid, setPaid] = useState(null);
  useEffect(() => {
    // Outside the data providers nobody else reads the level.
    refreshSession().then(({ status, level }) => {
      if (status === "signed-in" && level === null) refreshLevel();
    });
    const params = new URLSearchParams(window.location.search);
    if (params.get("offre") in PRICES) setAsked(params.get("offre"));
    if (params.get("periode") === "year") setInterval("year");
    if (params.get("paiement") !== "ok") return;
    window.history.replaceState(null, "", PLANS_PATH);
    setPaid("waiting");
    // The plan opens when Stripe tells the account, a second or two after the payment.
    let isHere = true;
    (async () => {
      for (let i = 0; isHere && i < 12; i++) {
        const { status } = await refreshSession();
        if (status === "signed-in" && (await refreshLevel())?.level > 1) return;
        await new Promise((next) => setTimeout(next, 2000));
      }
      if (isHere) setPaid("slow");
    })();
    return () => {
      isHere = false;
    };
  }, []);
  const euros = (cents) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "EUR",
      minimumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);
  const name = (plan) => t(`account.plan.${plan}`);

  async function pay(plan, order) {
    setState({ plan, busy: true });
    let { ok, code } = await openPayment(order);
    // A subscriber changes plan in the customer portal: a second checkout would be a second subscription.
    if (code === "ALREADY_SUBSCRIBED") ({ ok, code } = await openPayment(null));
    if (!ok)
      setState({
        plan,
        message:
          code === "PAYMENTS_UNAVAILABLE"
            ? copy.soon
            : code === "NO_CUSTOMER"
              ? copy.current // given by hand: nothing to manage
              : copy.failed,
      });
  }

  function action(plan) {
    const own = LEVELS[plan];
    const main = plan === asked ? s.main : "";
    if (level === null) return <span className={s.waiting} />;
    if (level === "error")
      return plan === "free" ? null : (
        <button type="button" className={s.button} onClick={refreshLevel}>
          {t("errors.retry")}
        </button>
      );
    if (level === 0) {
      if (plan === "free")
        return (
          <Link
            prefetch={false}
            className={s.button}
            href={signInHref(PLANS_PATH)}
          >
            {copy.start}
          </Link>
        );
      return (
        <Link
          prefetch={false}
          className={`${s.button} ${main}`}
          href={signInHref(`${PLANS_PATH}?offre=${plan}&periode=${interval}`)}
        >
          {fill(copy.choose, { plan: name(plan) })}
        </Link>
      );
    }
    const busy = state?.plan === plan && state.busy;
    if (level === own)
      return plan === "free" ? (
        <span className={s.own}>{copy.current}</span>
      ) : (
        <button
          type="button"
          className={s.button}
          disabled={busy}
          onClick={() => pay(plan, null)}
        >
          {copy.manage}
        </button>
      );
    if (level > own) return <span className={s.own}>{copy.included}</span>;
    return (
      <button
        type="button"
        className={`${s.button} ${main}`}
        disabled={busy}
        onClick={() => {
          // A subscriber's change of plan is priced and confirmed in the customer portal.
          if (level > LEVELS.free) return pay(plan, null);
          setState(null);
          setOrdering(plan);
        }}
      >
        {fill(copy.choose, { plan: name(plan) })}
      </button>
    );
  }

  return (
    <div className={s.head}>
      <header className={s.intro}>
        {title}
        <div className={s.switch} role="group" aria-label={copy.period}>
          {INTERVALS.map((key) => (
            <button
              key={key}
              type="button"
              data-interval={key}
              aria-pressed={interval === key}
              onClick={() => setInterval(key)}
            >
              {copy[key]}
              {key === "year" && <small>−{SAVED} %</small>}
            </button>
          ))}
        </div>
        {paid && (
          <p className={s.paid} role="status">
            {level > LEVELS.free && level !== "error"
              ? fill(copy.order.opened, {
                  plan: name(level >= LEVELS.pro ? "pro" : "plus"),
                })
              : paid === "slow"
                ? copy.order.slow
                : copy.order.thanks}
          </p>
        )}
      </header>
      {Object.keys(LEVELS).map((plan) => (
        <section
          key={plan}
          className={s.plan}
          data-plan={plan}
          data-own={level === LEVELS[plan] || undefined}
          aria-labelledby={`plan-${plan}`}
        >
          {drawings[plan]}
          <h2 id={`plan-${plan}`}>{name(plan)}</h2>
          <p className={s.price}>
            <b>{euros(PRICES[plan]?.[interval] ?? 0)}</b>
            {PRICES[plan] && (
              <span>{interval === "year" ? copy.perYear : copy.perMonth}</span>
            )}
          </p>
          <p className={s.pitch}>{copy.pitch[plan]}</p>
          <div className={s.action}>
            {action(plan)}
            {state?.plan === plan && state.message && !ordering ? (
              <p role="status">{state.message}</p>
            ) : (
              plan === "plus" &&
              TRIAL_DAYS > 0 &&
              (level === 0 || level === LEVELS.free) && (
                <p>{fill(copy.trial, { days: TRIAL_DAYS })}</p>
              )
            )}
          </div>
        </section>
      ))}
      <p className={s.terms}>
        {copy.terms}{" "}
        <Link prefetch={false} href="/conditions-generales-de-vente">
          {copy.termsLink}
        </Link>
      </p>
      {ordering && (
        <PlanOrder
          copy={copy}
          plan={ordering}
          interval={interval}
          name={name(ordering)}
          locale={locale}
          fill={fill}
          euros={euros}
          busy={state?.busy}
          message={state?.message}
          onPay={(order) => pay(ordering, { ...order, locale: lang })}
          onClose={() => setOrdering(null)}
        />
      )}
    </div>
  );
}
