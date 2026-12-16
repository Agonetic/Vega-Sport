"use client";
// Show delivery status next to each preference, including missing clubs, leagues or device permissions.
import Link from "next/link";
import { Bell, BellRing, Info, ShieldCheck } from "lucide-react";
import { ToggleSwitch } from "../AccountParts.jsx";
import { IconTile } from "./AccountUI.jsx";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { pluralKey } from "../../i18n/engine.js";

function DeliveryStatus({ state, children }) {
  return (
    <p role="status" className="account-delivery" data-state={state}>
      {children}
    </p>
  );
}

export default function AccountNotificationsTab({ page }) {
  const { t } = useI18n();
  const { f, notifications, followedClubsCount, fantasyCount = 0 } = page;
  const { prefs, devicePush, effective, setChannel, setDevicePush } =
    notifications;
  const pushLabel = t("account.notif.colPush");
  const emailLabel = t("account.notif.colEmail");

  const fantasySummary = () => {
    switch (effective.fantasyDeadline) {
      case "no_fantasy":
        return (
          <>
            {t("account.notif.receiveFantasyNoLeague")}{" "}
            <a href="#fantasy" className="account-link-accent">
              {t("account.notif.linkFantasyLink")}
            </a>
          </>
        );
      case "push_and_email":
        return t("account.notif.receiveFantasyBoth");
      case "push":
        return t("account.notif.receiveFantasyPush");
      case "email":
        return t("account.notif.receiveFantasyEmail");
      case "push_needs_device":
        return t("account.notif.receiveFantasyPushNeedsDevice");
      default:
        return t("account.notif.receiveFantasyOff");
    }
  };

  const matchReportSummary = () => {
    switch (effective.matchReports) {
      case "no_teams":
        return (
          <>
            {t("account.notif.receiveMatchNoTeams")}{" "}
            <Link
              prefetch={false}
              href={f.href("/clubs/")}
              className="account-link-accent"
            >
              {t("account.notif.followClubLink")}
            </Link>
          </>
        );
      case "push_and_email":
        return t("account.notif.receiveMatchBoth");
      case "push":
        return t("account.notif.receiveMatchPush");
      case "email":
        return t("account.notif.receiveMatchEmail");
      case "push_needs_device":
        return t("account.notif.receiveMatchPushNeedsDevice");
      default:
        return t("account.notif.receiveMatchOff");
    }
  };

  return (
    <section
      id="notifications"
      className="account-stack"
      aria-labelledby="account-sec-notif"
    >
      <div className="account-note" role="note">
        <Info size={15} strokeWidth={1.8} aria-hidden="true" />
        <p>{t("account.notif.rolloutNotice")}</p>
      </div>

      {/* PUSH ON THIS DEVICE */}
      <div
        className="account-card account-device-card"
        data-on={devicePush ? "true" : undefined}
      >
        <div className="account-row">
          <IconTile
            icon={devicePush ? BellRing : Bell}
            tone={devicePush ? "accent" : undefined}
          />
          <div className="account-row-body">
            <h2 id="account-sec-notif" className="account-row-title">
              {t("account.notif.devicePushTitle")}
            </h2>
          </div>
          <ToggleSwitch
            id="account-device-push"
            checked={devicePush}
            onChange={setDevicePush}
            label={t("account.notif.devicePushTitle")}
          />
        </div>
      </div>

      {/* WHAT YOU GET NOTIFIED ABOUT */}
      <div className="account-card">
        <div
          className="account-matrix"
          role="table"
          aria-label={t("account.notif.matrixTitle")}
        >
          <div className="account-matrix-row account-matrix-head" role="row">
            <div role="columnheader" className="account-matrix-title">
              <h3>{t("account.notif.matrixTitle")}</h3>
            </div>
            <div role="columnheader" className="account-matrix-col">
              {pushLabel}
            </div>
            <div role="columnheader" className="account-matrix-col">
              {emailLabel}
            </div>
          </div>

          <div className="account-matrix-row" role="row">
            <div role="cell" className="account-matrix-desc">
              <p className="account-row-title">
                {t("account.notif.matchReportsTitle")}
              </p>
              <p className="account-hint">
                {t("account.notif.matchReportsDesc")}
              </p>
              {followedClubsCount > 0 && (
                <p className="account-matrix-meta">
                  {t(
                    pluralKey(
                      "account.notif.followingClubs",
                      followedClubsCount,
                    ),
                    { count: followedClubsCount },
                  )}
                </p>
              )}
              <DeliveryStatus state={effective.matchReports}>
                {matchReportSummary()}
              </DeliveryStatus>
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {pushLabel}
              </span>
              <ToggleSwitch
                checked={prefs.matchReports.push}
                onChange={(value) => setChannel("matchReports", "push", value)}
                label={`${t("account.notif.matchReportsTitle")} — ${pushLabel}`}
              />
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {emailLabel}
              </span>
              <ToggleSwitch
                checked={prefs.matchReports.email}
                onChange={(value) => setChannel("matchReports", "email", value)}
                label={`${t("account.notif.matchReportsTitle")} — ${emailLabel}`}
              />
            </div>
          </div>

          <div className="account-matrix-row" role="row">
            <div role="cell" className="account-matrix-desc">
              <p className="account-row-title">
                {t("account.notif.fantasyTitle")}
              </p>
              <p className="account-hint">{t("account.notif.fantasyDesc")}</p>
              {fantasyCount > 0 && (
                <p className="account-matrix-meta">
                  {t(pluralKey("account.notif.linkedFantasy", fantasyCount), {
                    count: fantasyCount,
                  })}
                </p>
              )}
              <DeliveryStatus state={effective.fantasyDeadline}>
                {fantasySummary()}
              </DeliveryStatus>
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {pushLabel}
              </span>
              <ToggleSwitch
                checked={Boolean(prefs.fantasyDeadline?.push)}
                onChange={(value) =>
                  setChannel("fantasyDeadline", "push", value)
                }
                label={`${t("account.notif.fantasyTitle")} — ${pushLabel}`}
              />
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {emailLabel}
              </span>
              <ToggleSwitch
                checked={Boolean(prefs.fantasyDeadline?.email)}
                onChange={(value) =>
                  setChannel("fantasyDeadline", "email", value)
                }
                label={`${t("account.notif.fantasyTitle")} — ${emailLabel}`}
              />
            </div>
          </div>

          <div className="account-matrix-row" role="row">
            <div role="cell" className="account-matrix-desc">
              <p className="account-row-title">
                {t("account.notif.newsletterTitle")}
              </p>
              <p className="account-hint">
                {t("account.notif.newsletterDesc")}
              </p>
              <DeliveryStatus state={effective.newsletter}>
                {t(
                  effective.newsletter === "email"
                    ? "account.notif.receiveNewsletterEmail"
                    : "account.notif.receiveNewsletterOff",
                )}
              </DeliveryStatus>
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {pushLabel}
              </span>
              <span className="account-dash" aria-hidden="true">
                —
              </span>
            </div>
            <div role="cell" className="account-matrix-col">
              <span aria-hidden="true" className="account-channel-label">
                {emailLabel}
              </span>
              <ToggleSwitch
                checked={prefs.newsletter.email}
                onChange={(value) => setChannel("newsletter", "email", value)}
                label={`${t("account.notif.newsletterTitle")} — ${emailLabel}`}
              />
            </div>
          </div>
        </div>
      </div>

      <p className="account-footnote">
        <ShieldCheck size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>{t("account.notif.transactionalFootnote")}</span>
      </p>
    </section>
  );
}
