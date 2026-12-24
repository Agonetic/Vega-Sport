"use client";
// The last word before the payment page: what is bought, when it is paid, how it ends. One block, then a button that
// says it commits to pay (docs/COMPTES_SITE.md section 15). Opened by PlanChoice.jsx.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PRICES, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { saleTermsPath, saleTermsRegion } from "../content/legal-regions.js";
import { fetchAccountBilling } from "../services/account-state.js";
import { fetchVisitorCountry } from "../services/visitor-country.js";
import s from "../views/PlansPage.module.css";

/** « e-mail » is never cut at its hyphen. */
const whole = (text) => text.replaceAll("e-mail", "e\u2060-\u2060mail");

/** `onPay({ plan, interval, terms })` leaves for the payment page; `message` says why it could not. */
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
  onPay,
  onClose,
}) {
  const box = useRef(null);
  // The region of the terms, and whether the free days are still to be had: one trial per person, ever.
  const [known, setKnown] = useState(null);
  useEffect(() => {
    const dialog = box.current;
    dialog.showModal();
    let isHere = true;
    Promise.all([fetchVisitorCountry(), fetchAccountBilling()]).then(
      ([country, billing]) =>
        isHere &&
        setKnown({
          terms: saleTermsRegion(country),
          isNew: !billing?.subscription,
        }),
    );
    return () => {
      isHere = false;
      dialog.close();
    };
  }, []);

  const order = copy.order;
  const hasTrial = plan === "plus" && TRIAL_DAYS > 0 && known?.isNew;
  const first = new Date(Date.now() + TRIAL_DAYS * 86_400_000);
  const values = {
    price: euros(PRICES[plan][interval]),
    date: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(first),
  };
  const when = interval === "year" ? "Year" : "Month";
  const lines = [
    order.tax,
    order.cancel,
    <>
      {order.withdraw}{" "}
      <Link prefetch={false} href="/retractation">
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
      onCancel={onClose}
      onClick={(event) => event.target === box.current && onClose()}
    >
      <div>
        <h2 id="plan-order">{name}</h2>
        {known ? (
          <p className={s.due}>
            {fill(order[`${hasTrial ? "trial" : "now"}${when}`], values)}
          </p>
        ) : (
          <p className={s.due} aria-busy="true">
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
              href={saleTermsPath(known?.terms)}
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
            disabled={!known || busy}
            onClick={() => onPay({ plan, interval, terms: known.terms })}
          >
            {hasTrial
              ? fill(order.payTrial, {
                  date: new Intl.DateTimeFormat(locale, {
                    day: "numeric",
                    month: "short",
                  }).format(first),
                })
              : order.pay}
          </button>
          <button type="button" className={s.button} onClick={onClose}>
            {order.back}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </dialog>
  );
}
