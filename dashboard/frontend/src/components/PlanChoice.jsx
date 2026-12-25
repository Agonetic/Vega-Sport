"use client";
// The head of /offres (views/PlansPage.jsx): the title and the period, then the three plans, each with its price and
// the one action this visitor has: sign in, pay, manage, or nothing when the plan is already theirs.
import Link from "next/link";
import { useEffect, useState } from "react";
import { PRICES, LEVELS, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { saleTermsPath, saleTermsRegion } from "../content/legal-regions.js";
import { useLevel } from "../hooks/useAccess.js";
import { useAccount } from "../hooks/useAccount.js";
import { useAfterReturn } from "../hooks/useAfterReturn.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import PlanOrder from "./PlanOrder.jsx";
import { safeNext, signInHref } from "../services/account-links.js";
import {
  awaitPlan,
  fetchAccountBilling,
  openPayment,
  refreshLevel,
  refreshSession,
} from "../services/account-state.js";
import { lockedPage, PLANS_PATH } from "../services/plan-access.js";
import { fetchVisitorCountry } from "../services/visitor-country.js";
import s from "../views/PlansPage.module.css";

const INTERVALS = ["month", "year"];
/** In Russian a date ends with its own full stop. */
const fill = (text, values) =>
  text.replace(/\{(\w+)\}/g, (_, key) => values[key]).replace("г..", "г.");
/** What a year costs less than twelve months, in whole percent, the smaller of the two plans. */
const SAVED = Math.min(
  ...Object.values(PRICES).map(({ month, year }) =>
    Math.floor(100 * (1 - year / (12 * month))),
  ),
);

const PAID = `${PLANS_PATH}?paiement=ok`;
/** The address says the plan and the period: a reload, a link followed or a sign-in comes back to them. */
function remember(plan, interval) {
  const url = new URL(window.location.href);
  url.searchParams.set("offre", plan);
  url.searchParams.set("periode", interval);
  window.history.replaceState(null, "", url.pathname + url.search);
}

/** `title` and `drawings` ({ plan: svg }) are drawn by the server: they cost the browser no code. */
export default function PlanChoice({ copy, title, drawings }) {
  const { t, lang, locale } = useI18n();
  const level = useLevel();
  const { status, purchase } = useAccount();
  // The period asked for, by the address or by a click; until then a subscriber sees the prices of their own.
  const [chosen, setChosen] = useState(null);
  // The plan the visitor came for (?offre=), read after the first render: the page is static.
  const [asked, setAsked] = useState("plus");
  const [state, setState] = useState(null);
  // The plan whose order is being read, and the page whose lock led here, once the plan is open.
  const [ordering, setOrdering] = useState(null);
  const [from, setFrom] = useState(null);
  const [terms, setTerms] = useState(saleTermsPath());
  // What the account has at Stripe: undefined while it is read, null when it could not be.
  const [billing, setBilling] = useState();
  useAfterReturn(() => setState(null));
  useEffect(() => {
    // Outside the data providers nobody else reads the level.
    refreshSession().then(({ status, level }) => {
      if (status === "signed-in" && level === null) refreshLevel();
    });
    fetchVisitorCountry().then((country) =>
      setTerms(saleTermsPath(saleTermsRegion(country))),
    );
    const params = new URLSearchParams(window.location.search);
    if (params.get("offre") in PRICES) setAsked(params.get("offre"));
    if (INTERVALS.includes(params.get("periode")))
      setChosen(params.get("periode"));
    if (params.get("paiement") !== "ok") return;
    // The address keeps « paid » until the plan is open: a reload meanwhile must not sell it a second time.
    awaitPlan().then((purchase) => {
      if (purchase !== "open" || window.location.pathname !== PLANS_PATH)
        return;
      window.history.replaceState(null, "", PLANS_PATH);
      setFrom(lockedPage());
    });
  }, []);
  const isSignedIn = status === "signed-in";
  useEffect(() => {
    if (!isSignedIn || !Number.isInteger(level)) return undefined;
    let isHere = true;
    fetchAccountBilling().then((answer) => isHere && setBilling(answer));
    return () => {
      isHere = false;
    };
  }, [isSignedIn, level]);
  const euros = (cents) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "EUR",
      minimumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);
  const name = (plan) => t(`account.plan.${plan}`);

  const isPaid = Number.isInteger(level) && level > LEVELS.free;
  // Paid, not open yet: nothing is sold meanwhile.
  const isOpening = !isPaid && (purchase === "waiting" || purchase === "slow");
  // A plan given by hand has no subscription: nothing to manage, and a higher plan is bought like a first one.
  const isGiven = billing?.hasActiveSubscription === false;
  const firstPayment =
    billing?.subscription?.status === "trialing" &&
    billing.subscription.currentPeriodEnd;
  const held = isPaid && !isGiven ? billing?.subscription?.interval : null;
  const interval = chosen ?? held ?? "month";
  // Their own plan, by the other period; a change already planned is seen where it was asked for.
  const isOtherPeriod =
    Boolean(held) && held !== interval && !billing.subscription.next;
  /** What a subscriber is told under a change to `plan`: from the year to the month Stripe waits for the end. */
  const changeNote = (plan) => {
    if (
      !isPaid ||
      !(LEVELS[plan] > level || (LEVELS[plan] === level && isOtherPeriod))
    )
      return null;
    if (held === "year" && interval === "month") return copy.order.atEnd;
    return firstPayment ? copy.order.endsTrial : null;
  };

  /** `isChange`: a subscriber chose this plan, against the button that opens their own subscription. */
  async function pay(plan, order, { hasTrial, isChange } = {}) {
    setState((was) => ({ ...was, plan, busy: true, message: null }));
    const back = `${PLANS_PATH}?offre=${plan}&periode=${interval}`;
    const change = { plan, interval };
    let { ok, code } = await openPayment(order, back, {
      hasTrial,
      ...(isChange && { change }),
    });
    // A subscriber changes plan in the customer portal: a second checkout would be a second subscription.
    if (code === "ALREADY_SUBSCRIBED")
      ({ ok, code } = await openPayment(null, back, { change }));
    if (code === "TRIAL_USED")
      setState({ plan, isTrialUsed: true, message: copy.order.trialUsed });
    else if (!ok)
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
    // The accounts did not answer: said once, above.
    if (level === "error") return null;
    if (level === null || isOpening) return <span className={s.waiting} />;
    if (level === 0) {
      if (plan === "free")
        return (
          <Link
            prefetch={false}
            className={s.button}
            href={signInHref(PLANS_PATH, { create: true })}
          >
            {copy.start}
          </Link>
        );
      return (
        <Link
          prefetch={false}
          className={`${s.button} ${main}`}
          href={signInHref(`${PLANS_PATH}?offre=${plan}&periode=${interval}`, {
            create: true,
          })}
        >
          {fill(copy.choose, { plan: name(plan) })}
        </Link>
      );
    }
    const busy = state?.plan === plan && state.busy;
    if (level === own)
      return plan === "free" || isGiven ? (
        <span className={s.own}>{copy.current}</span>
      ) : (
        <button
          type="button"
          className={s.button}
          disabled={busy}
          onClick={() => pay(plan, null, { isChange: isOtherPeriod })}
        >
          {isOtherPeriod ? copy.order[interval] : copy.manage}
        </button>
      );
    if (level > own) return <span className={s.own}>{copy.included}</span>;
    return (
      <button
        type="button"
        className={`${s.button} ${main}`}
        disabled={busy}
        onClick={() => {
          setAsked(plan);
          remember(plan, interval);
          // A subscriber's change of plan is priced and confirmed in the customer portal.
          if (level > LEVELS.free && !isGiven)
            return pay(plan, null, { isChange: true });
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
              onClick={() => {
                setChosen(key);
                remember(asked, key);
              }}
            >
              {copy[key]}
              {key === "year" && <small>−{SAVED} %</small>}
            </button>
          ))}
        </div>
        {level === "error" ? (
          <p className={s.paid} role="alert">
            {t("account.plan.failed")}{" "}
            <button type="button" className={s.button} onClick={refreshLevel}>
              {t("errors.retry")}
            </button>
          </p>
        ) : null}
        {/* Always there: a region that arrives with its text is not read aloud everywhere. */}
        <div className={s.paid} role="status">
          {level === "error" ? null : purchase === "signed-out" &&
            level === 0 ? (
            <>
              {copy.order.signIn}{" "}
              <Link
                prefetch={false}
                className={s.button}
                href={signInHref(PAID)}
              >
                {t("account.signIn")}
              </Link>
            </>
          ) : purchase === "open" && isPaid ? (
            <>
              {fill(copy.order.opened, {
                plan: name(level >= LEVELS.pro ? "pro" : "plus"),
              })}{" "}
              {firstPayment &&
                fill(copy.order.first, {
                  date: new Intl.DateTimeFormat(locale, {
                    day: "numeric",
                    month: "long",
                    timeZone: "Europe/Paris",
                  }).format(new Date(firstPayment)),
                })}
              {from && (
                <Link
                  prefetch={false}
                  className={s.button}
                  href={safeNext(from)}
                >
                  {copy.order.resume}
                </Link>
              )}
              {/* The locks that showed where the paid blocks are went with the purchase: the table says it. */}
              <a className={s.button} href="#plan-table">
                {copy.table}
              </a>
            </>
          ) : (
            isOpening && (
              <>
                {copy.order[purchase === "slow" ? "slow" : "thanks"]}
                {purchase === "slow" && (
                  <button
                    type="button"
                    className={s.button}
                    onClick={() => awaitPlan()}
                  >
                    {t("errors.retry")}
                  </button>
                )}
              </>
            )
          )}
        </div>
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
            ) : changeNote(plan) ? (
              <p>{changeNote(plan)}</p>
            ) : (
              plan === "plus" &&
              TRIAL_DAYS > 0 &&
              !isOpening &&
              // Once ever: whoever had a subscription, even ended, pays from the first day.
              (level === 0 ||
                (level === LEVELS.free &&
                  billing &&
                  !billing.subscription)) && (
                <p>{fill(copy.trial, { days: TRIAL_DAYS })}</p>
              )
            )}
          </div>
        </section>
      ))}
      <p className={s.terms}>
        {copy.terms}{" "}
        <Link prefetch={false} href={terms}>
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
          isTrialUsed={state?.isTrialUsed}
          onPay={(order, hasTrial) =>
            pay(ordering, { ...order, locale: lang }, { hasTrial })
          }
          onClose={() => setOrdering(null)}
        />
      )}
    </div>
  );
}
