"use client";
// The three cards of /offres (views/PlansPage.jsx): prices by month or year, and for each plan the one action this
// visitor has: sign in, pay, manage, or nothing when the plan is already theirs.
import Link from "next/link";
import { useEffect, useState } from "react";
import { PRICES, LEVELS, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { useLevel } from "../hooks/useAccess.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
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

function Tick() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M2.2 6.4 4.9 9l5-5.8" />
    </svg>
  );
}

export default function PlanCards({ copy, plans }) {
  const { t, locale } = useI18n();
  const level = useLevel();
  const [interval, setInterval] = useState("month");
  // The plan the visitor came for (?offre=), read after the first render: the page is static.
  const [asked, setAsked] = useState("plus");
  const [state, setState] = useState(null);
  useEffect(() => {
    // Outside the data providers nobody else reads the level.
    refreshSession().then(({ status, level }) => {
      if (status === "signed-in" && level === null) refreshLevel();
    });
    const params = new URLSearchParams(window.location.search);
    if (params.get("offre") in PRICES) setAsked(params.get("offre"));
    if (params.get("periode") === "year") setInterval("year");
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
        onClick={() => pay(plan, { plan, interval })}
      >
        {fill(copy.choose, { plan: name(plan) })}
      </button>
    );
  }

  return (
    <>
      <div className={s.bar}>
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
      </div>
      <div className={s.cards}>
        {plans.map(({ plan, features }, index) => (
          <section
            key={plan}
            className={s.card}
            data-plan={plan}
            data-asked={plan === asked || undefined}
            data-own={level === LEVELS[plan] || undefined}
            aria-labelledby={`plan-${plan}`}
          >
            <h2 id={`plan-${plan}`}>{name(plan)}</h2>
            <p className={s.price}>
              <b>{euros(PRICES[plan]?.[interval] ?? 0)}</b>
              {PRICES[plan] && (
                <span>
                  {interval === "year" ? copy.perYear : copy.perMonth}
                </span>
              )}
            </p>
            <div className={s.action}>
              {action(plan)}
              {state?.plan === plan && state.message ? (
                <p role="status">{state.message}</p>
              ) : (
                plan === "plus" &&
                TRIAL_DAYS > 0 &&
                (level === 0 || level === LEVELS.free) && (
                  <p>{fill(copy.trial, { days: TRIAL_DAYS })}</p>
                )
              )}
            </div>
            <ul>
              {index > 0 && (
                <li className={s.before}>
                  {fill(copy.everything, {
                    plan: name(plans[index - 1].plan),
                  })}
                </li>
              )}
              {features.map(([key, [title, detail]]) => (
                <li key={key} data-feature={key}>
                  <Tick />
                  <span>
                    <b>{title}</b>
                    {detail}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className={s.terms}>
        {copy.terms}{" "}
        <Link prefetch={false} href="/conditions-generales-de-vente">
          {copy.termsLink}
        </Link>
      </p>
    </>
  );
}
