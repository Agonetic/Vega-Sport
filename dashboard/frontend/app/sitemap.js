import { API_ORIGIN } from "../src/api-origin.js";
import { edgeKeyHeaders } from "../src/server/api-edge-key.js";
import { currentSeason } from "../src/server/report-data.js";
import { SITE_URL, buildSitemapEntries } from "../src/server/seo.js";
import { sitemapCompetitions } from "../src/server/seo-listing.js";
import {
  BUILD_PHASE,
  describeFailures,
  readSitemap,
} from "../src/server/sitemap-reads.js";

export const revalidate = 3600;

const origin = process.env.NEXT_PUBLIC_API_ORIGIN || API_ORIGIN;

const get = (path, signal) =>
  fetch(origin + path, {
    next: { revalidate: 3600 },
    headers: { Accept: "application/json", ...edgeKeyHeaders() },
    signal,
  });

export default async function sitemap() {
  // What a failed read becomes: src/server/sitemap-reads.js.
  const read = await readSitemap(get, {
    building: process.env.NEXT_PHASE === BUILD_PHASE,
    fallbackSeason: currentSeason(),
  });
  if (read.failures.length) {
    const failed = describeFailures(read.failures);
    if (read.keep)
      throw new Error(`${failed} The sitemap already published stays.`);
    console.error(`${failed} The sitemap is published without them.`);
  }
  return buildSitemapEntries({
    baseUrl: SITE_URL,
    competitions: sitemapCompetitions(read.manifest, read.season, {
      [read.cupKind]: read.cupIndex,
    }),
    clubs: read.clubs,
    players: read.players,
    nations: read.nations,
    matches: read.matches,
  });
}
