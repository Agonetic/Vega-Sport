import { cache } from "react";
import { preload } from "react-dom";
import { notFound } from "next/navigation";
import Providers from "../../app/providers.jsx";
import { prepareDirectoryBootstrap } from "./directory-bootstrap.js";
import { readFirstClubs } from "./first-clubs.js";
import { keptUrl } from "../services/finds-list.js";
import { viewQuery } from "../services/view-pages.js";
import { DEFAULT_LANGUAGE, normalizeLanguage } from "../i18n/config.js";

const loadDirectoryBootstrap = cache(async (kind, rows) =>
  prepareDirectoryBootstrap(kind, undefined, undefined, { rows }),
);

/** `view`: the page of one view of the directory (services/view-pages.js), drawn at once for it. */
export async function renderDirectoryRoute(kind, Page, params) {
  const { lang, view } = (await params) || {};
  const staticQuery = view ? viewQuery(`/${kind}`, view) : "";
  if (view && !staticQuery) notFound();
  const withFirstClubs = kind === "clubs" && !view && readFirstClubs(lang);
  // The comparison shows the directory's first players: the other tools read none of its rows.
  let bootstrap = await loadDirectoryBootstrap(
    kind,
    !view || view === "compare",
  );
  if (withFirstClubs) bootstrap = await withFirstClubs(bootstrap);
  // What a tool asks for once its code is there, asked with the page: its texts, and the list the site keeps for
  // the season in progress (another season's address asks for its own).
  if (view) {
    const season = bootstrap?.resources.manifest.defaultSeason,
      list = { finds: "finds", styles: "styles" }[view];
    for (const url of [
      `/i18n/tools/${normalizeLanguage(lang) || DEFAULT_LANGUAGE}.json`,
      season && list && keptUrl(list, season, view === "finds" && "O"),
    ])
      if (url) preload(url, { as: "fetch", crossOrigin: "anonymous" });
  }
  // These pages are static (force-static, ISR): their HTML is made without the query, at this time (GH #439).
  return (
    <Providers
      scoped
      bootstrap={bootstrap}
      renderedAt={bootstrap?.now ?? Date.now()}
      staticQuery={staticQuery}
    >
      {/* With the page's head: the tool that names it (ToolView.jsx) is drawn later. */}
      {view && (
        <link
          rel="stylesheet"
          href="/styles/analysis-tools.css"
          precedence="match-summary"
        />
      )}
      <Page />
    </Providers>
  );
}
