"use client";
import SiteFooter from "../../../../src/components/SiteFooter.jsx";
import { useI18n } from "../../../../src/i18n/I18nProvider.jsx";
export default function ErrorPage() {
  const { t } = useI18n();
  return (
    <div className="route-error-shell">
      <div className="route-error-body">
        <main className="route-error">
          <h1>{t("errors.loadFailed")}</h1>
          {/* The whole page again: code that did not load stays failed for a mere second drawing (CN-7,
              docs/FAILURE_MODES_TOOLS.md). */}
          <button
            className="button button-primary"
            onClick={() => window.location.reload()}
          >
            {t("errors.retry")}
          </button>
        </main>
      </div>
      <SiteFooter />
    </div>
  );
}
