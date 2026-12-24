import { notFound } from "next/navigation";
import PlansPage, {
  plansMetadata,
} from "../../../../../src/views/PlansPage.jsx";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
} from "../../../../../src/i18n/config.js";
import { paywallMode } from "../../../../../src/services/plan-access.js";

export const revalidate = 3600;

const languageOf = async (params) =>
  normalizeLanguage((await params)?.lang) || DEFAULT_LANGUAGE;

export async function generateMetadata({ params }) {
  return paywallMode() ? plansMetadata(await languageOf(params)) : {};
}

export default async function Page({ params }) {
  // Off, the plans are not announced: the address does not exist.
  if (!paywallMode()) notFound();
  return <PlansPage lang={await languageOf(params)} />;
}
