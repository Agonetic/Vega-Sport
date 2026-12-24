import "../../../../../../src/match-analysis.css";
import "../../../../../../src/research.css";
import "../../../../../../src/competition-selector.css";
import Page from "../../../../../../src/views/MatchesPage.jsx";
import {
  buildDirectoryMetadata,
  buildDynamicEntityMetadata,
  renderEntityRoute,
} from "../../../../../../src/server/entity-route.jsx";

const first = (value) => (Array.isArray(value) ? value[0] : value) || "";

export async function generateMetadata({ params, searchParams }) {
  if (first((await searchParams)?.rewind) === "1")
    return buildDirectoryMetadata("match", params);
  return buildDynamicEntityMetadata("match", params, searchParams);
}

export default async function MatchDynamicPage({ params, searchParams }) {
  const [resolved, values] = await Promise.all([params, searchParams]);
  return renderEntityRoute("match", Page, {
    lang: resolved?.lang,
    // Resolve from the query on the client so the score stays out of the
    // initial page and its structured data, including during hydration.
    id: first(values?.rewind) === "1" ? "" : first(values?.id),
    season: first(values?.season),
    v: first(values?.v),
  });
}
