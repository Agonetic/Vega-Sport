import "../../../../../../../src/match-analysis.css";
import "../../../../../../../src/research.css";
import "../../../../../../../src/competition-selector.css";
import Page from "../../../../../../../src/views/MatchesPage.jsx";
import { buildDirectoryMetadata } from "../../../../../../../src/server/entity-route.jsx";
import { renderDirectoryRoute } from "../../../../../../../src/server/directory-route.jsx";
import { viewsOf } from "../../../../../../../src/services/view-pages.js";

// One tool's own page: the directory's view, drawn at once for the tool (proxy.js, services/view-pages.js).
export const dynamic = "force-static";
export const revalidate = 300;
export const dynamicParams = false;

export function generateStaticParams() {
  return viewsOf("/matchs").map((view) => ({ view }));
}

export async function generateMetadata({ params }) {
  return buildDirectoryMetadata("match", params);
}

export default function ViewRoute({ params }) {
  return renderDirectoryRoute("matchs", Page, params);
}
