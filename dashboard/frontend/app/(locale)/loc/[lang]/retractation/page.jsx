import WithdrawalPage, {
  withdrawalMetadata,
} from "../../../../../src/views/WithdrawalPage.jsx";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
} from "../../../../../src/i18n/config.js";

export const revalidate = 3600;

const languageOf = async (params) =>
  normalizeLanguage((await params)?.lang) || DEFAULT_LANGUAGE;

export async function generateMetadata({ params }) {
  return withdrawalMetadata(await languageOf(params));
}

export default async function Page({ params }) {
  return <WithdrawalPage lang={await languageOf(params)} />;
}
