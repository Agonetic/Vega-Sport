"use client";
// Keep the selected account tab visible on narrow screens.
import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { ACCOUNT_TABS } from "../services/account-page.js";
import {
  SignOutButton,
  SyncNote,
  UnsavedNotice,
  useAccountTabs,
} from "./AccountParts.jsx";
import AccountProfileTab from "./account/AccountProfileTab.jsx";
import AccountFantasySection from "./account/AccountFantasySection.jsx";
import AccountSecurityTab from "./account/AccountSecurityTab.jsx";
import AccountBillingTab from "./account/AccountBillingTab.jsx";
import AccountNotificationsTab from "./account/AccountNotificationsTab.jsx";
import AccountAssistantsTab from "./account/AccountAssistantsTab.jsx";

const TAB_META = Object.freeze({
  profile: { labelKey: "account.tab.profile" },
  fantasy: { labelKey: "account.tab.fantasy" },
  security: { labelKey: "account.tab.security" },
  billing: { labelKey: "account.tab.billing" },
  notifications: { labelKey: "account.tab.notifications" },
  assistants: { labelKey: "account.tab.assistants" },
});

export default function AccountLetter({ page }) {
  const { lang, t } = useI18n();
  const { activeTab, selectTab } = useAccountTabs(page.ready);
  const tabRefs = useRef({});
  const listRef = useRef(null);
  useEffect(() => {
    const list = listRef.current;
    const tab = tabRefs.current[activeTab];
    if (!list || !tab) return;
    list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
  }, [activeTab, lang]);

  const name = (page.name || "").trim();

  function handleTabKeyDown(event, index) {
    const forward = event.key === "ArrowRight";
    const back = event.key === "ArrowLeft";
    if (!forward && !back && event.key !== "Home" && event.key !== "End")
      return;
    event.preventDefault();
    const count = ACCOUNT_TABS.length;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? count - 1
          : forward
            ? (index + 1) % count
            : (index - 1 + count) % count;
    const nextTab = ACCOUNT_TABS[nextIndex];
    selectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus({ preventScroll: true });
  }

  return (
    <div className="account account-lettre account-shell">
      <header className="account-header account-hero">
        <div className="account-identity">
          <h1 className="account-heading">{name || t("account.title")}</h1>
          <div className="account-customer">
            <span className="lettre-address" title={page.email}>
              {page.email}
            </span>
            <span className="account-plan">{page.plan}</span>
          </div>
        </div>
        <SignOutButton page={page} className="lettre-signout" />
      </header>
      <div
        ref={listRef}
        className="account-tabs"
        role="tablist"
        aria-label={t("account.tabsAria")}
        aria-orientation="horizontal"
      >
        {ACCOUNT_TABS.map((tab, index) => {
          const { labelKey } = TAB_META[tab.id];
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`account-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`account-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className="account-tab"
              onClick={() => selectTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              <span>{t(labelKey)}</span>
            </button>
          );
        })}
      </div>

      <div className="account-content">
        <SyncNote page={page} />
        <UnsavedNotice page={page} />
        <div
          key={activeTab}
          id={`account-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`account-tab-${activeTab}`}
          className="account-tabpanel"
        >
          {activeTab === "profile" && (
            <AccountProfileTab page={page} onSelectTab={selectTab} />
          )}
          {activeTab === "fantasy" && <AccountFantasySection page={page} />}
          {activeTab === "security" && <AccountSecurityTab page={page} />}
          {activeTab === "billing" && <AccountBillingTab page={page} />}
          {activeTab === "notifications" && (
            <AccountNotificationsTab page={page} />
          )}
          {activeTab === "assistants" && <AccountAssistantsTab page={page} />}
        </div>
      </div>
    </div>
  );
}
