// The online withdrawal from a subscription (/retractation): always there, signed in or not, paywall on or off, since
// a subscription may outlive both (docs/COMPTES_SITE.md section 15). Server component around the form.
import LegalShell from "../components/LegalShell.jsx";
import { LegalAsterisk } from "../components/Legal.jsx";
import WithdrawalForm from "../components/WithdrawalForm.jsx";
import { SITE_URL } from "../brand-config.js";
import { DEFAULT_LANGUAGE } from "../i18n/config.js";
import { withdrawalCopy } from "../i18n/subscription-server.js";
import "../legal.css";
import s from "./WithdrawalPage.module.css";

const PATH = "/retractation";

export function withdrawalMetadata(lang = DEFAULT_LANGUAGE) {
  const { title, meta } = withdrawalCopy(lang);
  return {
    title,
    description: meta,
    alternates: { canonical: PATH },
    openGraph: { title, description: meta, url: `${SITE_URL}${PATH}` },
  };
}

export default function WithdrawalPage({ lang = DEFAULT_LANGUAGE }) {
  const { mail: _, meta: __, ...copy } = withdrawalCopy(lang);
  return (
    <LegalShell path={PATH} lang={lang}>
      <article className={s.page}>
        <header className={s.head}>
          <h1>
            {copy.title}
            <LegalAsterisk />
          </h1>
          <p>{copy.intro}</p>
        </header>
        <WithdrawalForm copy={copy} />
      </article>
    </LegalShell>
  );
}
