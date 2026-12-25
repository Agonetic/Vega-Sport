import { notFound } from "next/navigation";
import AssistantPage, {
  assistantMetadata,
} from "../../../../../src/views/AssistantPage.jsx";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
} from "../../../../../src/i18n/config.js";
import { assistantOn } from "../../../../../src/services/account-switch.js";

const languageOf = async (params) =>
  normalizeLanguage((await params)?.lang) || DEFAULT_LANGUAGE;

export async function generateMetadata({ params }) {
  return assistantOn() ? assistantMetadata(await languageOf(params)) : {};
}

export default async function Page({ params }) {
  // Off, the assistant is not announced: the address does not exist.
  if (!assistantOn()) notFound();
  return <AssistantPage lang={await languageOf(params)} />;
}
