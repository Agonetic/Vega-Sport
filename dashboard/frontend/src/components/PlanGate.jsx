"use client";
// What a block shows when the visitor's plan does not open it (docs/COMPTES_SITE.md section 14). With the paywall off,
// PlanGate renders its children and the marks render nothing. A locked block is never mounted, so it asks nothing.
import Link from "next/link";
import { useId, useState } from "react";
import { PRICES, TRIAL_DAYS } from "../../../shared/plan-access.js";
import { useAccess, useLevel } from "../hooks/useAccess.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useTools } from "../i18n/tools.js";
import { signInHref } from "../services/account-links.js";
import { refreshLevel } from "../services/account-state.js";
import { keepLockedPage, PLANS_PATH, planOf } from "../services/plan-access.js";
import { askAnalysis } from "../services/reserved-analysis.js";
import { download } from "../services/resources.js";
import { Missing, Skeleton } from "./UI.jsx";
import s from "./PlanGate.module.css";

/** To the plans, the one that opens this block first; the page is kept, to come back to once it is open. */
export function PlansLink({ plan, ...rest }) {
  return (
    <Link
      prefetch={false}
      href={`${PLANS_PATH}?offre=${plan}`}
      onClick={keepLockedPage}
      {...rest}
    />
  );
}

export function LockIcon({ size = 11 }) {
  return (
    <svg
      className={s.lock}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      aria-hidden="true"
    >
      <path d="M3.6 5.4V3.7a2.4 2.4 0 0 1 4.8 0v1.7" />
      <rect x="2" y="5.4" width="8" height="5.6" rx="1.5" />
    </svg>
  );
}

function PlanBadge({ plan }) {
  const { t } = useI18n();
  return (
    <span className={s.badge}>
      <LockIcon />
      {t(`account.plan.${plan}`)}
    </span>
  );
}

/** The lock beside a tab, a topic or a button whose content the visitor's plan does not open. */
export function LockMark({ feature }) {
  const { t } = useI18n();
  const access = useAccess(feature);
  if (access !== "locked") return null;
  const plan = t(`account.plan.${planOf(feature)}`);
  return (
    <span className={s.mark} data-plan-mark={feature}>
      <LockIcon />
      <span className="sr-only">{t("account.plan.only", { plan })}</span>
    </span>
  );
}

/* The drawings are figures of nothing: no team, no player, no number that could be taken for a real one. */
const NODES = [
  [10, 34],
  [28, 12],
  [25, 27],
  [25, 42],
  [30, 57],
  [46, 22],
  [44, 45],
  [62, 34],
  [74, 11],
  [76, 56],
  [88, 33],
];
const LINKS = [
  [0, 2, 1],
  [0, 3, 2],
  [2, 1, 1],
  [2, 5, 3],
  [3, 6, 4],
  [3, 4, 1],
  [6, 5, 2],
  [6, 7, 3],
  [5, 8, 1],
  [7, 8, 2],
  [7, 9, 1],
  [7, 10, 2],
  [4, 9, 1],
];
function Network({ fit }) {
  return (
    <svg viewBox="-2 -2 109 72" preserveAspectRatio={fit}>
      <g className={s.line}>
        <path d="M0 0H105V68H0ZM52.5 0V68M0 13.85h16.5v40.3H0M105 13.85H88.5v40.3H105" />
        <circle cx="52.5" cy="34" r="9.15" />
      </g>
      <g className={s.link}>
        {LINKS.map(([a, b, n]) => (
          <path
            key={`${a}-${b}`}
            d={`M${NODES[a]}L${NODES[b]}`}
            strokeWidth={n * 0.45}
          />
        ))}
      </g>
      <g className={s.dot}>
        {NODES.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={i === 6 ? 3.2 : 2.2} />
        ))}
      </g>
    </svg>
  );
}
const ORBIT = [
  [16, 40],
  [16, 165],
  [25, 285],
  [25, 95],
  [34, 215],
  [34, 330],
  [34, 135],
  [34, 20],
];
function Orbit({ fit }) {
  return (
    <svg viewBox="-52 -36 104 72" preserveAspectRatio={fit}>
      <g className={s.line}>
        {[16, 25, 34].map((r) => (
          <circle key={r} r={r} />
        ))}
      </g>
      <g className={s.dot}>
        {ORBIT.map(([r, deg], i) => {
          const a = (deg * Math.PI) / 180;
          return (
            <circle
              key={i}
              cx={(r * Math.cos(a)).toFixed(2)}
              cy={(r * Math.sin(a)).toFixed(2)}
              r={i < 2 ? 2.6 : 1.8}
              opacity={r === 34 ? 0.6 : 1}
            />
          );
        })}
      </g>
      <circle className={s.heart} r="4.4" />
    </svg>
  );
}
const BARS = [74, 61, 52, 38, 31, 22];
function Bars({ fit }) {
  return (
    <svg viewBox="0 0 104 68" preserveAspectRatio={fit}>
      <path className={s.line} d="M8 2V66M34 2V66M60 2V66M86 2V66" />
      {BARS.map((width, i) => (
        <rect
          key={width}
          className={s.bar}
          x="8"
          y={5 + i * 10.4}
          width={width}
          height="5"
          rx="2.5"
          opacity={1 - i * 0.13}
        />
      ))}
    </svg>
  );
}
const ART = { network: Network, orbit: Orbit, bars: Bars };
/** `cover`: fills its box, cropped, as the card does; else drawn whole. */
export function LockArt({ kind = "bars", cover = false }) {
  const Art = ART[kind];
  return <Art fit={cover ? "xMidYMid slice" : undefined} />;
}

/**
 * The card in the place of a locked block. `title` names what is behind it, `says` is its row on /offres, whose sentence
 * explains it, `parts` the blocks it stands for when there are several. `level` "error": the accounts did not answer, so it offers to ask again instead of selling a plan.
 */
export function PlanLock({
  feature,
  title,
  says,
  parts,
  art = "bars",
  className,
}) {
  const { t, locale } = useI18n();
  const { tl } = useTools();
  const heading = useId();
  const level = useLevel();
  const plan = planOf(feature);
  const name = t(`account.plan.${plan}`);
  const price = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "EUR",
  }).format(PRICES[plan].month / 100);
  const monthly = t("account.plan.month", { price });
  return (
    <section
      className={`${s.card} ${className || ""}`}
      aria-labelledby={heading}
      data-plan-lock={feature}
      data-state={level === "error" ? "error" : "locked"}
    >
      <div className={s.art} aria-hidden="true">
        <LockArt kind={art} cover />
      </div>
      <div className={s.copy}>
        <PlanBadge plan={plan} />
        <h3 id={heading}>{title}</h3>
        <p className={s.says}>{tl(`lock.${says}`)}</p>
        {parts && (
          <ul>
            {parts.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
        )}
        {level === "error" ? (
          <div className={s.actions}>
            <button type="button" className={s.cta} onClick={refreshLevel}>
              {t("errors.retry")}
            </button>
            <span role="alert">{t("account.plan.failed")}</span>
          </div>
        ) : (
          <div className={s.actions}>
            <PlansLink className={s.cta} plan={plan}>
              {t("account.plan.upgrade", { plan: name })}
            </PlansLink>
            <span>
              {(level === 0 &&
                plan === "plus" &&
                tl("lock.trial", { days: TRIAL_DAYS, price: monthly })) ||
                monthly}
            </span>
            {level === 0 && <SignInLink />}
          </div>
        )}
      </div>
    </section>
  );
}

/** Back to this very page once signed in: the address is read at the click, the tabs change it without a render. */
function SignInLink() {
  const { t } = useI18n();
  return (
    <a
      className={s.signIn}
      href={signInHref("/")}
      onClick={(event) => {
        const { pathname, search, hash } = window.location;
        event.currentTarget.href = signInHref(pathname + search + hash);
      }}
    >
      {t("account.signIn")}
    </a>
  );
}

/**
 * The CSV button of a block; without the plan it leads to the plans, with its lock. The site's server makes the file
 * and refuses it without the plan (server/reserved-analyses.js): `kind`, and `question()`, the figures to write.
 */
export function ExportButton({ kind, name, question, ...rest }) {
  const { t } = useI18n();
  const access = useAccess("exports");
  const [state, setState] = useState("");
  const locked = access === "locked";
  const unread = access === "error";
  const icon = (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />
    </svg>
  );
  if (!locked)
    return (
      <>
        <button
          type="button"
          aria-label="CSV"
          title="CSV"
          disabled={access === "pending" || state === "busy"}
          onClick={async () => {
            if (unread) return refreshLevel();
            setState("busy");
            try {
              const file = await askAnalysis(kind, JSON.stringify(question()));
              download(name, file, "text/csv;charset=utf-8");
              setState("");
            } catch (error) {
              setState("failed");
              // The plan has ended since the page read it: the button becomes the lock.
              if (error.status === 401 || error.status === 403) refreshLevel();
            }
          }}
          {...rest}
        >
          {icon}
        </button>
        <span role="status" className={s.failed}>
          {unread
            ? t("account.plan.failed")
            : state === "failed" && t("csv.exportUnavailable")}
        </span>
      </>
    );
  const plan = planOf("exports");
  return (
    <PlansLink
      className={s.tool}
      plan={plan}
      title={`CSV · ${t("account.plan.only", { plan: t(`account.plan.${plan}`) })}`}
      {...rest}
    >
      {icon}
      <span className="sr-only">CSV</span>
      <LockMark feature="exports" />
    </PlansLink>
  );
}

/** One line in the place of a small locked block (a fold inside a card). */
export function PlanRow({ feature, title }) {
  const { t } = useI18n();
  const plan = planOf(feature);
  // The accounts did not answer: it may be theirs already, so it asks again and sells nothing.
  if (useLevel() === "error")
    return (
      <button
        type="button"
        className={s.row}
        data-plan-lock={feature}
        data-state="error"
        onClick={refreshLevel}
      >
        <span>{title}</span>
        <small>
          {t("account.plan.failed")} {t("errors.retry")}
        </small>
      </button>
    );
  return (
    <PlansLink className={s.row} plan={plan} data-plan-lock={feature}>
      <span>{title}</span>
      <PlanBadge plan={plan} />
    </PlansLink>
  );
}

const NOTHING = { value: null };
/** `children` when the visitor's plan opens `feature`, else the lock; `none`: there is nothing behind it, so none is sold. */
export default function PlanGate({
  feature,
  children,
  row = false,
  none = false,
  lines = 4,
  ...lock
}) {
  const access = useAccess(feature);
  if (access === "open") return children;
  if (access === "pending")
    return row ? null : <Skeleton lines={lines} data-plan-pending="" />;
  if (none) return <Missing read={NOTHING} title={lock.title} />;
  return row ? (
    <PlanRow feature={feature} title={lock.title} />
  ) : (
    <PlanLock feature={feature} {...lock} />
  );
}
