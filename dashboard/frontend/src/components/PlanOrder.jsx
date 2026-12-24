"use client";
// The last word before the payment page: what is bought, when it is paid, how it ends. One block, then a button that
// says it commits to pay (docs/COMPTES_SITE.md section 15). Opened by PlanChoice.jsx.
import Link from "next/link";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { PRICES, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { saleTermsPath, saleTermsRegion } from "../content/legal-regions.js";
import { fetchAccountBilling } from "../services/account-state.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { fetchVisitorCountry } from "../services/visitor-country.js";
import s from "../views/PlansPage.module.css";

/** « e-mail » is never cut at its hyphen. */
const whole = (text) => text.replaceAll("e-mail", "e\u2060-\u2060mail");

/**
 * `onPay({ plan, interval, terms }, hasTrial)` leaves for the payment page; `message` says why it could not.
 * `isTrialUsed`: Stripe knows of an earlier subscription of this person that the account does not.
 */
export default function PlanOrder({
  copy,
  plan,
  interval,
  name,
  locale,
  fill,
  euros,
  busy,
  message,
  isTrialUsed,
  onPay,
  onClose,
}) {
  const { t } = useI18n();
  const box = useRef(null);
  const heading = useRef(null);
  // The region of the terms, and whether the free days are still to be had: one trial per person, ever. Without the
  // account's answer nothing is said nor sold: the first payment would be announced on the wrong day.
  const [known, setKnown] = useState(null);
  const read = useCallback(() => {
    setKnown(null);
    Promise.all([fetchVisitorCountry(), fetchAccountBilling()]).then(
      ([country, billing]) =>
        box.current &&
        setKnown(
          billing
            ? {
                terms: saleTermsRegion(country),
                isNew: !billing.subscription,
              }
            : "failed",
        ),
    );
  }, []);
  // A layout effect: the dialog is closed while still in the page, so the focus goes back to the plan's button.
  useLayoutEffect(() => {
    const dialog = box.current;
    dialog.showModal();
    heading.current.focus();
    read();
    return () => dialog.close();
  }, [read]);
  const close = () => !busy && onClose();
  const isFailed = known === "failed";

  const order = copy.order;
  const hasTrial =
    plan === "plus" && TRIAL_DAYS > 0 && known?.isNew && !isTrialUsed;
  const isReady = known && !isFailed;
  const first = new Date(Date.now() + TRIAL_DAYS * 86_400_000);
  // Paris, as the e-mails and the receipt: one date everywhere.
  const day = (options) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: "Europe/Paris",
      ...options,
    }).format(first);
  const values = {
    price: euros(PRICES[plan][interval]),
    date: day({ dateStyle: "long" }),
  };
  const when = interval === "year" ? "Year" : "Month";
  const lines = [
    order.tax,
    order.cancel,
    <>
      {hasTrial ? order.withdrawTrial : order.withdraw}{" "}
      <Link prefetch={false} href="/retractation" target="_blank">
        {order.how}
      </Link>
    </>,
    [hasTrial && order.reminderTrial, order[`reminder${when}`], order.change]
      .filter(Boolean)
      .join(" "),
  ];
  return (
    <dialog
      ref={box}
      className={s.order}
      aria-labelledby="plan-order"
      aria-describedby="plan-order-due"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => event.target === box.current && close()}
    >
      <div>
        <h2 id="plan-order" ref={heading} tabIndex={-1}>
          {name}
        </h2>
        {isFailed ? (
          <p className={s.due} id="plan-order-due" role="alert">
            {t("account.plan.failed")}{" "}
            <button type="button" className={s.button} onClick={read}>
              {t("errors.retry")}
            </button>
          </p>
        ) : known ? (
          <p className={s.due} id="plan-order-due">
            {fill(order[`${hasTrial ? "trial" : "now"}${when}`], values)}
          </p>
        ) : (
          <p className={s.due} id="plan-order-due" aria-busy="true">
            <span className={s.waiting} />
          </p>
        )}
        <ul>
          {lines.map((line, i) => (
            <li key={i}>{typeof line === "string" ? whole(line) : line}</li>
          ))}
          <li>
            <Link
              prefetch={false}
              href={saleTermsPath(isReady ? known.terms : undefined)}
              target="_blank"
            >
              {copy.termsLink}
            </Link>
          </li>
        </ul>
        <div className={s.orderActions}>
          <button
            type="button"
            className={`${s.button} ${s.main}`}
            disabled={!isReady || busy}
            onClick={() =>
              onPay({ plan, interval, terms: known.terms }, hasTrial)
            }
          >
            {busy
              ? order.leaving
              : hasTrial
                ? fill(order.payTrial, {
                    date: day({ day: "numeric", month: "short" }),
                  })
                : order.pay}
          </button>
          <button
            type="button"
            className={s.button}
            disabled={busy}
            onClick={close}
          >
            {order.back}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </dialog>
  );
}
