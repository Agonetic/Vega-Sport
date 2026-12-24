// The plans' page (/offres), served only when the paywall is on (services/plan-access.js): the grid of
// dashboard/shared/plan-access.js as three cards. Server component; the cards know the visitor (PlanCards.jsx).
import AccountArt from "../components/AccountArt.jsx";
import LegalShell from "../components/LegalShell.jsx";
import { LegalAsterisk } from "../components/Legal.jsx";
import PlanCards from "../components/PlanCards.jsx";
import { FEATURES, LEVELS } from "../../../shared/plan-access.js";
import { BRAND_NAME, BRAND_SHARE_IMAGE, SITE_URL } from "../brand-config.js";
import { DEFAULT_LANGUAGE, LANGUAGE_META } from "../i18n/config.js";
import { FREE_FEATURES, plansCopy } from "../i18n/plans-server.js";
import { PLANS_PATH } from "../services/plan-access.js";
import "../legal.css";
import s from "./PlansPage.module.css";

/** [{ plan, features: [[key, [title, detail]]] }], each plan with what it adds to the one before. */
export function planList(copy) {
  const named = (keys) => keys.map((key) => [key, copy.features[key]]);
  return Object.entries(LEVELS).map(([plan, level]) => ({
    plan,
    features: named(
      level === LEVELS.free
        ? FREE_FEATURES
        : Object.keys(FEATURES).filter((key) => FEATURES[key].level === level),
    ),
  }));
}

export function plansMetadata(lang = DEFAULT_LANGUAGE) {
  const { title, metaDescription } = plansCopy(lang);
  return {
    title,
    description: metaDescription,
    alternates: { canonical: PLANS_PATH },
    openGraph: {
      type: "website",
      locale: LANGUAGE_META[lang]?.ogLocale || "fr_FR",
      siteName: BRAND_NAME,
      title: `${title} · ${BRAND_NAME}`,
      description: metaDescription,
      url: `${SITE_URL}${PLANS_PATH}`,
      images: [{ url: BRAND_SHARE_IMAGE, width: 1200, height: 630 }],
    },
  };
}

export default function PlansPage({ lang = DEFAULT_LANGUAGE }) {
  const copy = plansCopy(lang);
  const { features: _, metaDescription: __, ...labels } = copy;
  return (
    <LegalShell path={PLANS_PATH} lang={lang}>
      <article className={s.page}>
        <header className={`legal-hero ${s.hero}`}>
          <AccountArt />
          <div className="legal-hero-copy">
            <h1 className="legal-title">
              {copy.title}
              <LegalAsterisk />
            </h1>
          </div>
        </header>
        <PlanCards copy={labels} plans={planList(copy)} />
      </article>
    </LegalShell>
  );
}
