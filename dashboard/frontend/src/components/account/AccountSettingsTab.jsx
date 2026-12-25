"use client";
// « Paramètres »: everything of the account that is not football, on one page. The former tabs' addresses lead to
// their part (docs/COMPTES_SITE.md, F11).
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Laptop, Smartphone, Tablet } from "lucide-react";
import { pluralKey } from "../../i18n/engine.js";
import { localizePlanLabel } from "../../i18n/domain.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { useTools } from "../../i18n/tools.js";
import { AI_CONNECTIONS } from "../../services/account-page.js";
import {
  CountryChoice,
  DeleteAction,
  ExportAction,
  PasswordResetAction,
  ThemeChoice,
  ToggleSwitch,
} from "../AccountParts.jsx";
import ConsentSettingsLink from "../ConsentSettingsLink.jsx";
import LanguagePicker from "../LanguagePicker.jsx";
import { Skeleton } from "../UI.jsx";
import { AssistantMark } from "./AccountUI.jsx";

import { useAfterReturn } from "../../hooks/useAfterReturn.js";
import { saleTermsPath, saleTermsRegion } from "../../content/legal-regions.js";
import { openPayment } from "../../services/account-state.js";
import { PLANS_PATH, paywallMode } from "../../services/plan-access.js";
import { mcpOn } from "../../services/account-switch.js";
import { fetchVisitorCountry } from "../../services/visitor-country.js";

const AccountKeys = lazy(() => import("./AccountKeys.jsx"));

const PARTS = [
  ["parametres", "account.display"],
  ["notifications", "account.tab.notifications"],
  ["securite", "account.tab.security"],
  ["abonnement", "account.plan"],
  ["assistants", "account.tab.assistants"],
  ["donnees", "account.data"],
];
const DEVICES = { mobile: Smartphone, tablet: Tablet, desktop: Laptop };

function Row({ title, note, tone, icon, className = "", children }) {
  return (
    <div className={`settings-row ${className}`}>
      {icon}
      <div className="settings-text">
        <b>{title}</b>
        {note && <small data-tone={tone}>{note}</small>}
      </div>
      {children}
    </div>
  );
}

function Display({ page }) {
  const { t } = useI18n();
  return (
    <>
      <Row title={t("account.theme")}>
        <ThemeChoice page={page} />
      </Row>
      <Row title={t("account.language")}>
        <div className="account-language">
          <LanguagePicker variant="account" id="account-language" />
        </div>
      </Row>
      <Row title={t("account.country")}>
        <CountryChoice page={page} />
      </Row>
    </>
  );
}

function Alerts({ page }) {
  const { t } = useI18n();
  const { notifications, followedClubsCount, fantasyCount } = page;
  const { prefs, devicePush, effective, setChannel, setDevicePush } =
    notifications;
  const channels = [
    ["push", t("account.notif.colPush")],
    ["email", t("account.notif.colEmail")],
  ];
  const needsDevice = [effective.matchReports, effective.fantasyDeadline].some(
    (state) => state === "push_needs_device",
  );
  const kinds = [
    [
      "matchReports",
      t("account.notif.matchReportsTitle"),
      followedClubsCount
        ? t(pluralKey("account.notif.followingClubs", followedClubsCount), {
            count: followedClubsCount,
          })
        : t("account.notif.receiveMatchNoTeams"),
    ],
    [
      "fantasyDeadline",
      t("account.notif.fantasyTitle"),
      fantasyCount
        ? t(pluralKey("account.notif.linkedFantasy", fantasyCount), {
            count: fantasyCount,
          })
        : t("account.notif.receiveFantasyNoLeague"),
    ],
    ["newsletter", t("account.notif.newsletterTitle"), ""],
  ];
  return (
    <>
      <div className="settings-alert settings-head">
        <small>{t("account.notif.rolloutNotice")}</small>
        {channels.map(([key, label]) => (
          <span key={key} aria-hidden="true">
            {label}
          </span>
        ))}
      </div>
      {kinds.map(([kind, title, note]) => (
        <div className="settings-alert" key={kind}>
          <div className="settings-text">
            <b>{title}</b>
            {note && <small>{note}</small>}
          </div>
          {channels.map(([key, label]) =>
            kind === "newsletter" && key === "push" ? (
              <span key={key} />
            ) : (
              <ToggleSwitch
                key={key}
                checked={Boolean(prefs[kind]?.[key])}
                onChange={(value) => setChannel(kind, key, value)}
                label={`${title} — ${label}`}
              />
            ),
          )}
        </div>
      ))}
      <div className="settings-alert">
        <div className="settings-text">
          <b>{t("account.notif.devicePushTitle")}</b>
          {needsDevice && (
            <small>{t("account.notif.receiveMatchPushNeedsDevice")}</small>
          )}
        </div>
        <ToggleSwitch
          checked={devicePush}
          onChange={setDevicePush}
          label={t("account.notif.devicePushTitle")}
        />
        <span />
      </div>
    </>
  );
}

function methodName(provider, t) {
  if (provider === "credential")
    return t("account.security.methodEmailPassword");
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function Security({ page }) {
  const { t, formatDate } = useI18n();
  const { sessions } = page;
  const icon = (item) => {
    const Icon = DEVICES[item?.parsed?.device] || Laptop;
    return (
      <span className="settings-icon" aria-hidden="true">
        <Icon size={17} strokeWidth={1.7} />
      </span>
    );
  };
  return (
    <>
      <Row
        className="settings-stack"
        title={t("account.security.passwordTitle")}
        note={
          page.password === true
            ? ""
            : page.password === false
              ? t("account.security.oauthOnlyNote")
              : t("account.security.passwordUnknown")
        }
      >
        {page.password === true && (
          <PasswordResetAction key={page.email} email={page.email} />
        )}
      </Row>
      {page.providers.length > 0 && (
        <Row
          title={t("account.security.methodsTitle")}
          note={page.providers.map((p) => methodName(p, t)).join(", ")}
        />
      )}
      <Row
        icon={icon(sessions.current)}
        title={
          sessions.current?.parsed?.label ||
          t("account.security.currentDeviceFallback")
        }
        note={t("account.sessions.thisDevice")}
        tone="ok"
      />
      {sessions.others.map((item) => {
        const at = item.updatedAt || item.createdAt;
        return (
          <Row
            key={item.key}
            icon={icon(item)}
            title={item.parsed?.label || t("account.sessions.unknownDevice")}
            note={
              at && t("account.sessions.lastActive", { date: formatDate(at) })
            }
          >
            <button
              type="button"
              className="account-btn-outline"
              disabled={
                !item.token ||
                sessions.busyToken === item.token ||
                sessions.revokingAll
              }
              onClick={() => sessions.revoke(item.token)}
            >
              {t("account.sessions.revoke")}
            </button>
          </Row>
        );
      })}
      {(sessions.others.length > 1 ||
        sessions.actionError ||
        (sessions.loaded && sessions.error)) && (
        <div className="settings-row settings-end">
          {(sessions.actionError || sessions.error) && (
            <p className="account-error" role="alert">
              {t(
                sessions.error
                  ? "account.sessions.loadError"
                  : "account.sessions.revokeFailed",
              )}
            </p>
          )}
          {sessions.error && (
            <button
              type="button"
              className="account-btn-outline"
              onClick={sessions.refresh}
            >
              {t("errors.retry")}
            </button>
          )}
          {sessions.others.length > 1 && (
            <button
              type="button"
              className="account-btn-danger-outline"
              disabled={sessions.revokingAll}
              onClick={sessions.revokeOthers}
            >
              {t("account.sessions.revokeOthers")}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Plan({ page }) {
  const { t, formatDate, locale } = useI18n();
  const { tl, ready } = useTools();
  const { billing } = page;
  const [portal, setPortal] = useState(null);
  useAfterReturn(() => {
    setPortal(null);
    page.rereadBilling();
  });
  // The terms the visitor's country is under, as on the plans' page.
  const [terms, setTerms] = useState(saleTermsPath());
  useEffect(() => {
    fetchVisitorCountry().then((country) =>
      setTerms(saleTermsPath(saleTermsRegion(country))),
    );
  }, []);
  const date = billing.periodEnd ? formatDate(billing.periodEnd) : "";
  const kind = billing.bannerKind;
  const { price, next } = billing;
  const paid = ({ amount, interval }) =>
    tl(`sub.${interval}`, {
      price: new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "EUR",
        minimumFractionDigits: amount % 100 ? 2 : 0,
      }).format(amount / 100),
    });
  // What the subscription asks to know: a payment due, an end, a trial, else its renewal or the change to come.
  const state = kind
    ? `${t(`account.billing.banner.${kind}.title`)}. ${
        date
          ? t(`account.billing.banner.${kind}.copyWithDate`, { date })
          : t(`account.billing.banner.${kind}.copy`)
      }`
    : billing.status === "active" && date
      ? next && ready
        ? `${tl("sub.next", { plan: localizePlanLabel(next.level, t), date })} ${paid(next)}`
        : t("account.billing.renewsOn", { date })
      : `${
          billing.status === "canceled" && date
            ? `${t("account.billing.ended", { date })} `
            : ""
        }${t(`account.billing.planDesc.${billing.planKey}`)}`;
  const note =
    !price || !ready || kind === "canceling"
      ? state
      : kind
        ? `${state} ${paid(price)}`
        : `${paid(price)} ${state}`;
  // A past subscriber still finds their invoices there; an unpaid one, the card to change.
  const manage =
    billing.hasActiveSubscription || kind === "past_due"
      ? t("account.plan.manage")
      : billing.portalAvailable && tl("sub.invoices");
  return (
    <>
      {page.billingState === "read" ? (
        <Row
          className="settings-plan"
          title={page.plan}
          note={note}
          tone={kind && kind !== "trialing" ? "danger" : undefined}
        >
          {!["free", "canceled"].includes(billing.status) && (
            <span className="settings-tag">
              {t(`account.billing.status.${billing.status}`)}
            </span>
          )}
          {manage && (
            <button
              type="button"
              className="account-btn-outline"
              disabled={portal === "busy"}
              onClick={async () => {
                setPortal("busy");
                const { ok } = await openPayment(null, "/compte#abonnement");
                if (!ok) setPortal("failed");
              }}
            >
              {manage}
            </button>
          )}
          {paywallMode() && billing.planKey !== "founder" && (
            <Link
              prefetch={false}
              className="account-btn-outline"
              href={PLANS_PATH}
            >
              {t("account.plan.see")}
            </Link>
          )}
        </Row>
      ) : page.billingState === "failed" ? (
        <Row
          className="settings-plan"
          title={page.plan || t("account.plan")}
          note={t("account.plan.failed")}
          tone="danger"
        >
          <button
            type="button"
            className="account-btn-outline"
            onClick={page.rereadBilling}
          >
            {t("errors.retry")}
          </button>
        </Row>
      ) : (
        <div className="settings-row" data-plan-pending="">
          <Skeleton label={t("account.loading")} lines={1} />
        </div>
      )}
      {portal === "failed" && (
        <p className="account-error" role="alert">
          {t("account.plan.manageFailed")}
        </p>
      )}
      <Row title={t("account.billing.termsLink")}>
        <Link prefetch={false} className="account-btn-outline" href={terms}>
          {t("account.open")}
        </Link>
      </Row>
      {billing.hasActiveSubscription && (
        <Row title={t("footer.withdraw")}>
          <Link
            prefetch={false}
            className="account-btn-outline"
            href="/retractation"
          >
            {t("account.open")}
          </Link>
        </Row>
      )}
    </>
  );
}

function Assistants() {
  const { t } = useI18n();
  if (mcpOn())
    return (
      <Suspense
        fallback={
          <div className="settings-row">
            <Skeleton label={t("account.loading")} lines={1} />
          </div>
        }
      >
        <AccountKeys />
      </Suspense>
    );
  return AI_CONNECTIONS.map((one) => (
    <Row key={one.id} icon={<AssistantMark id={one.id} />} title={one.name}>
      {one.status === "ready" ? (
        <button type="button" className="account-btn-outline">
          {t("account.ai.connectAction")}
        </button>
      ) : (
        <span className="settings-tag">{t("account.ai.comingSoon")}</span>
      )}
    </Row>
  ));
}

function Data({ page }) {
  const { t, formatDate } = useI18n();
  return (
    <>
      <Row title="Cookies">
        <ConsentSettingsLink className="account-btn-outline">
          {t("account.edit")}
        </ConsentSettingsLink>
      </Row>
      {page.sync && (
        <>
          <Row
            className="account-data settings-stack"
            title={t("account.exportData")}
            note={t("account.security.exportSubtitle")}
          >
            <ExportAction>{t("account.download")}</ExportAction>
          </Row>
          <Row
            className="account-data settings-stack"
            title={t("account.deleteAccount")}
            note={
              page.billing.status === "canceling" && page.billing.periodEnd
                ? t("account.danger.endingSubscriptionCopy", {
                    date: formatDate(page.billing.periodEnd),
                  })
                : page.billing.hasActiveSubscription
                  ? t("account.danger.activeSubscriptionCopy")
                  : t("account.danger.description")
            }
          >
            <DeleteAction
              page={page}
              buttonClassName="account-btn-danger-outline"
            />
          </Row>
        </>
      )}
    </>
  );
}

const VIEWS = {
  parametres: Display,
  notifications: Alerts,
  securite: Security,
  abonnement: Plan,
  assistants: Assistants,
  donnees: Data,
};

/** The part being read, for the menu beside it. */
function useReading(root) {
  const [reading, setReading] = useState(PARTS[0][0]);
  useEffect(() => {
    const read = () => {
      const parts = [...(root.current?.querySelectorAll("section") ?? [])];
      const { scrollHeight } = document.documentElement;
      const ended =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= scrollHeight - 4;
      const at = ended
        ? parts.at(-1)
        : parts.findLast((p) => p.getBoundingClientRect().top < 160);
      setReading(at?.id ?? PARTS[0][0]);
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    return () => window.removeEventListener("scroll", read);
  }, [root]);
  return reading;
}

export default function AccountSettingsTab({ page }) {
  const { t } = useI18n();
  const root = useRef(null);
  const menu = useRef(null);
  const reading = useReading(root);
  useEffect(() => {
    const list = menu.current,
      link = list?.querySelector("[aria-current]");
    if (link && list.scrollWidth > list.clientWidth)
      list.scrollLeft =
        link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2;
  }, [reading]);
  return (
    <div className="settings">
      <nav ref={menu} aria-label={t("account.settings")}>
        {PARTS.map(([id, key]) => (
          <a
            key={id}
            href={`#${id}`}
            aria-current={reading === id ? "true" : undefined}
          >
            {t(key)}
          </a>
        ))}
      </nav>
      <div ref={root}>
        {PARTS.map(([id, key]) => {
          const View = VIEWS[id];
          return (
            <section key={id} id={id} aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`}>{t(key)}</h2>
              <View page={page} />
            </section>
          );
        })}
      </div>
    </div>
  );
}
