// The assistant's page (/assistant), served only when it is on (services/account-switch.js, `assistant`): the title and
// the conversation (components/AssistantChat.jsx). A server component, outside the data providers as the plans' page.
import AssistantChat from "../components/AssistantChat.jsx";
import LegalShell from "../components/LegalShell.jsx";
import { DEFAULT_LANGUAGE } from "../i18n/config.js";
import { assistantCopy } from "../i18n/assistant-server.js";

export const ASSISTANT_PATH = "/assistant";

export function assistantMetadata(lang = DEFAULT_LANGUAGE) {
  const { title, metaDescription } = assistantCopy(lang);
  return {
    title,
    description: metaDescription,
    alternates: { canonical: ASSISTANT_PATH },
    robots: { index: false },
  };
}

export default function AssistantPage({ lang = DEFAULT_LANGUAGE }) {
  const { metaDescription: _, ...copy } = assistantCopy(lang);
  return (
    <LegalShell path={ASSISTANT_PATH} lang={lang}>
      <AssistantChat copy={copy} />
    </LegalShell>
  );
}
