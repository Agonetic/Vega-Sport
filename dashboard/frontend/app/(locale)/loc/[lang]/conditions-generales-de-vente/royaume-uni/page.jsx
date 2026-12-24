// /conditions-generales-de-vente/royaume-uni: one regional version of the terms of sale (src/content/legal-regions.js),
// binding in English. Static, outside the data providers (route-data.js STATIC_PAGES). Text: src/content/legal-sale-uk.jsx.
import LegalPage, {
  legalMetadata,
} from "../../../../../../src/views/LegalPage.jsx";
import { saleUk } from "../../../../../../src/content/legal-sale-uk.jsx";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
} from "../../../../../../src/i18n/config.js";

export const revalidate = 3600;

export async function generateMetadata({ params }) {
  const lang = normalizeLanguage((await params)?.lang) || DEFAULT_LANGUAGE;
  return legalMetadata(saleUk, lang);
}

export default async function Page({ params }) {
  const lang = normalizeLanguage((await params)?.lang) || DEFAULT_LANGUAGE;
  return <LegalPage page={saleUk} lang={lang} />;
}
