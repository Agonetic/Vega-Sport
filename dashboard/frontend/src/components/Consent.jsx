"use client";
// The audience and speed measurement waits for the visitor's « Accepter » in Europe (src/services/consent.js).
// Mounted once by app/layout.jsx in place of <Analytics /> and <SpeedInsights />. The server's HTML never holds the
// banner: it shows only once the browser knows it must ask and finds no valid choice.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { publicPathname } from "../services/route-data.js";
import {
  CONSENT_OPEN_EVENT,
  CONSENT_REGION_PATH,
  PRIVACY_HREF,
  readConsent,
  readConsentRegion,
  setMeasurementGranted,
  writeConsent,
  writeConsentRegion,
} from "../services/consent.js";

export { default as ConsentSettingsLink } from "./ConsentSettingsLink.jsx";

// Read by both tools at every send: a refusal in this page stops what their scripts would still send.
let granted = false;
/** The time the chosen side is shown before the bar leaves. */
const SHOWN_MS = 320;
/** Its distance to the screen's edge (consent.css). */
const EDGE = 20;
const keepIfGranted = (event) => (granted ? event : null);

export default function Consent() {
  const { t } = useI18n();
  // pending: not known yet (nothing loads); ask: no valid choice where one is needed; settled: measurement on or off.
  const [state, setState] = useState({
    phase: "pending",
    measurement: false,
    chosen: false,
  });
  const [reopened, setReopened] = useState(false);
  const [dismissedOn, setDismissedOn] = useState(null);
  // The side just chosen, until the bar leaves; the measurement does not wait for it.
  const [leaving, setLeaving] = useState(false);
  const asker = useRef(null);
  const pathname = publicPathname(usePathname());
  const card = useRef(null);

  const settle = (measurement, chosen) => {
    granted = measurement;
    setMeasurementGranted(measurement);
    setState({ phase: "settled", measurement, chosen });
  };

  useEffect(() => {
    const saved = readConsent();
    if (saved) return settle(saved.measurement, true);
    const cachedRegion = readConsentRegion();
    if (cachedRegion === "none") return settle(true, false);
    if (cachedRegion === "required") {
      setState({ phase: "ask", measurement: false, chosen: false });
      return undefined;
    }
    const controller = new AbortController();
    fetch(CONSENT_REGION_PATH, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        const decision = body?.consent === "none" ? "none" : "required";
        if (body?.consent === "none" || body?.consent === "required") {
          writeConsentRegion(decision);
        }
        if (decision === "none") settle(true, false);
        else setState({ phase: "ask", measurement: false, chosen: false });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ phase: "ask", measurement: false, chosen: false });
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const reopen = () => {
      asker.current = document.activeElement;
      setReopened(true);
      setDismissedOn(null);
    };
    window.addEventListener(CONSENT_OPEN_EVENT, reopen);
    return () => window.removeEventListener(CONSENT_OPEN_EVENT, reopen);
  }, []);

  // Closed without a choice (Escape): no consent, and the banner returns on the next page.
  const shown =
    (reopened || state.phase === "ask" || leaving) && dismissedOn !== pathname;

  // Closed by the keyboard or after a choice: the footer's button that opened it takes the focus back.
  const giveBack = () => {
    asker.current?.focus?.({ preventScroll: true });
    asker.current = null;
  };

  // While open, the page can scroll its last lines clear of the bar, and the bar stays above the footer it was
  // opened from; nothing above them moves.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!shown || !card.current) return;
    const measure = () => {
      const footer = document
        .querySelector(".site-footer")
        ?.getBoundingClientRect();
      const height = card.current?.offsetHeight || 0,
        room = window.innerHeight - height - EDGE;
      // Above the footer when it would cover it, and never off the screen: a page still empty has its footer high up.
      const lift =
        footer?.bottom > room
          ? Math.min(window.innerHeight - footer.top, room - EDGE)
          : 0;
      root.style.setProperty("--consent-h", `${height}px`);
      root.style.setProperty(
        "--consent-up",
        `${Math.max(0, Math.round(lift))}px`,
      );
    };
    root.dataset.consent = "open";
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(card.current);
    // The page may still be filling: the footer moves without a scroll.
    observer?.observe(document.body);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      delete root.dataset.consent;
      root.style.removeProperty("--consent-h");
      root.style.removeProperty("--consent-up");
    };
  }, [shown]);

  const choose = (measurement) => {
    if (leaving) return;
    writeConsent(measurement);
    settle(measurement, true);
    setLeaving(true);
    window.setTimeout(() => {
      setLeaving(false);
      setReopened(false);
      giveBack();
    }, SHOWN_MS);
  };
  const current =
    (reopened || leaving) && state.phase === "settled"
      ? state.measurement
      : null;

  return (
    <>
      <div className="consent-live" aria-live="polite">
        {shown && (
          <section
            ref={card}
            className="consent"
            data-leaving={leaving || undefined}
            aria-label={t("consent.title")}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setReopened(false);
                setDismissedOn(pathname);
                giveBack();
              }
            }}
          >
            <p className="consent-text">
              <span className="consent-body">{t("consent.body")}</span>
              <span className="consent-short">{t("consent.short")}</span>{" "}
              <Link href={PRIVACY_HREF} prefetch={false}>
                {t("consent.privacy")}
              </Link>
            </p>
            <div
              className="consent-actions"
              role="group"
              aria-label={t("consent.title")}
              data-choice={current == null ? undefined : String(current)}
            >
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  className="consent-button"
                  aria-pressed={current == null ? undefined : current === value}
                  onClick={() => choose(value)}
                >
                  {t(value ? "consent.accept" : "consent.refuse")}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {state.phase === "settled" && state.measurement && (
        <>
          <SpeedInsights beforeSend={keepIfGranted} />
          <Analytics beforeSend={keepIfGranted} />
        </>
      )}
    </>
  );
}
