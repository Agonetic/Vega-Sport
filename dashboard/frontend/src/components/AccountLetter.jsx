"use client";
// /compte: who is signed in, then what the person follows, Fantasy and the settings (docs/COMPTES_SITE.md, section 12).
import { lazy, Suspense, useRef, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeAuthError } from "../i18n/domain.js";
import { ACCOUNT_TABS } from "../services/account-page.js";
import { accountInitial } from "../services/account-summary.js";
import {
  CompetitionsChoice,
  SignOutButton,
  SyncNote,
  UnsavedNotice,
  useAccountTabs,
} from "./AccountParts.jsx";
import Boundary from "./Boundary.jsx";
import { Skeleton } from "./UI.jsx";
import AccountFantasySection from "./account/AccountFantasySection.jsx";
import AccountSettingsTab from "./account/AccountSettingsTab.jsx";
const AccountFollowTab = lazy(() =>
  import("./FollowedViews.jsx").then((m) => ({ default: m.AccountFollowTab })),
);

const LABELS = {
  follow: "account.tab.follow",
  fantasy: "account.tab.fantasy",
  settings: "account.settings",
};

/** The name, changed where it is read. */
function Name({ page }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = draft !== null;
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (draft.trim() === (page.name || "").trim()) return setDraft(null);
    setBusy(true);
    const out = await page.saveName(draft);
    setBusy(false);
    if (out.ok) setDraft(null);
    else
      setError(
        localizeAuthError(out.error, t) || t("account.profile.nameSaveFailed"),
      );
  }
  return (
    <>
      <h1 className="account-heading">
        {editing ? (
          <form onSubmit={save}>
            <input
              name="displayName"
              type="text"
              autoFocus
              maxLength={80}
              autoComplete="name"
              aria-label={t("account.profile.nameLabel")}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setDraft(null);
                  setError("");
                }
              }}
            />
            <button
              type="submit"
              disabled={busy}
              aria-label={t("account.save")}
            >
              <Check size={18} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <>
            {page.name || t("account.title")}
            <button
              type="button"
              aria-label={t("account.editName")}
              onClick={() => setDraft(page.name || "")}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </h1>
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export default function AccountLetter({ page }) {
  const { t } = useI18n();
  const { activeTab, selectTab } = useAccountTabs(page.ready);
  const tabs = useRef({});

  function onKeyDown(event, index) {
    const last = ACCOUNT_TABS.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index ? index - 1 : last,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const { id } = ACCOUNT_TABS[next];
    selectTab(id);
    tabs.current[id]?.focus({ preventScroll: true });
  }

  return (
    <div className="account">
      <header className="account-hero">
        <span className="account-initial" aria-hidden="true">
          {accountInitial(page.user)}
        </span>
        <div>
          <Name page={page} />
          <p title={page.email}>
            {page.plan && (
              <>
                <b>{page.plan}</b> ·{" "}
              </>
            )}
            {page.email}
          </p>
        </div>
        <SignOutButton page={page} />
      </header>
      <div
        className="account-tabs"
        role="tablist"
        aria-label={t("account.tabsAria")}
      >
        {ACCOUNT_TABS.map(({ id }, index) => (
          <button
            key={id}
            ref={(node) => {
              tabs.current[id] = node;
            }}
            id={`account-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            aria-controls={`account-panel-${id}`}
            tabIndex={activeTab === id ? 0 : -1}
            onClick={() => selectTab(id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {t(LABELS[id])}
          </button>
        ))}
      </div>
      <SyncNote page={page} />
      <UnsavedNotice page={page} />
      <div
        key={activeTab}
        id={`account-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`account-tab-${activeTab}`}
        className="account-tabpanel"
      >
        <Boundary
          fallback={
            <p className="account-error" role="alert">
              {t("errors.loadFailed")}{" "}
              <button
                type="button"
                className="account-link"
                onClick={() => window.location.reload()}
              >
                {t("errors.retry")}
              </button>
            </p>
          }
        >
          <Suspense
            fallback={<Skeleton label={t("account.loading")} lines={4} />}
          >
            {activeTab === "follow" && (
              <AccountFollowTab
                page={page}
                editCompetitions={<CompetitionsChoice page={page} />}
              />
            )}
            {activeTab === "fantasy" && <AccountFantasySection page={page} />}
            {activeTab === "settings" && <AccountSettingsTab page={page} />}
          </Suspense>
        </Boundary>
      </div>
    </div>
  );
}
