import "../../../../../../../src/research.css";
import Page from "../../../../../../../src/views/PlayersPage.jsx";
import { buildDirectoryMetadata } from "../../../../../../../src/server/entity-route.jsx";
import { renderDirectoryRoute } from "../../../../../../../src/server/directory-route.jsx";
import { transferMetadata } from "../../../../../../../src/server/transfer-share.js";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
} from "../../../../../../../src/i18n/config.js";
import {
  pageTransfer,
  viewsOf,
} from "../../../../../../../src/services/view-pages.js";

// One tool's own page: the directory's view, drawn at once for the tool (proxy.js, services/view-pages.js). A transfer
// that an address names has the same page, made when it is first asked for: its head alone differs.
export const dynamic = "force-static";
export const revalidate = 300;
export const dynamicParams = true;

export function generateStaticParams() {
  return viewsOf("/joueurs").map((view) => ({ view }));
}

export async function generateMetadata({ params }) {
  const { lang, view } = await params;
  const transfer = pageTransfer(view);
  const own =
    transfer &&
    (await transferMetadata(
      transfer,
      normalizeLanguage(lang) || DEFAULT_LANGUAGE,
    ));
  if (own) return own;
  return buildDirectoryMetadata("player", params);
}

export default function ViewRoute({ params }) {
  return renderDirectoryRoute("joueurs", Page, params);
}
