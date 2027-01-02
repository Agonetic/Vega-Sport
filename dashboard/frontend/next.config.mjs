import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { securityHeaders } from "./security-headers.mjs";
import {
  accountFeatures,
  buildFlags,
  paywallProblem,
} from "./src/services/account-switch.js";
import { feedbackConfigured } from "./src/server/feedback.js";
import { textsVersion } from "./src/server/texts-version.js";
import { RELAY_PATH, relayedOrigin } from "./src/services/relay.js";
const directory = path.dirname(fileURLToPath(import.meta.url));
const wrong = paywallProblem();
if (wrong) throw new Error(wrong);
function cachePolicy(source, value, has) {
  return {
    source,
    ...(has && { has }),
    headers: [{ key: "Cache-Control", value }],
  };
}

/** @type {import('next').NextConfig} */
const config = {
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
  poweredByHeader: false,
  // The site never uses next/image: its resizing address, /_next/image, stays shut (each new size asked there is billed).
  images: { unoptimized: true },
  // Accounts (VI-38): flags frozen into the bundle, never a setting's value (account-switch.js).
  env: {
    ...buildFlags(),
    // Ship only the eligible IDs. The archived names and totals load on those matches alone.
    NEXT_PUBLIC_REVIEWED_MATCHES: Object.keys(
      JSON.parse(
        readFileSync(
          path.join(directory, "public/data/reviewed-score-sheets.json"),
          "utf8",
        ),
      ).matches,
    ).join(","),
    NEXT_PUBLIC_VEGA_FEEDBACK: feedbackConfigured() ? "1" : "",
    // In the address of each text file (src/i18n/text-file.js).
    NEXT_PUBLIC_TEXTS_VERSION: textsVersion(
      path.join(directory, "public/i18n"),
    ),
  },
  // « Données & méthode » was removed (VI-41): old links land on the home page.
  // /calendrier redirects to /matchs at the edge (eliminates dynamic SSR hop).
  // When NEXT_PUBLIC_API_ORIGIN is set, also redirect public read-API routes at the CDN edge
  // so legacy/direct `/api/*` calls never wake a `cle1` serverless function just to emit a 307.
  async redirects() {
    const base = [
      { source: "/methode", destination: "/", permanent: false },
      { source: "/calendrier", destination: "/matchs", permanent: false },
      // The assistant's first address, before its name.
      ...(accountFeatures().assistant
        ? [{ source: "/assistant", destination: "/agon", permanent: false }]
        : []),
      {
        source: "/site.webmanifest",
        destination: "/manifest.webmanifest",
        permanent: true,
      },
    ];
    let apiOrigin = "";
    try {
      const raw = (process.env.NEXT_PUBLIC_API_ORIGIN || "").trim();
      if (raw) {
        const parsed = new URL(raw);
        if (
          parsed.protocol === "https:" &&
          /^d[a-z0-9]+\.cloudfront\.net$/.test(parsed.hostname)
        ) {
          apiOrigin = parsed.origin;
        }
      }
    } catch {}
    if (!apiOrigin) return base;
    const edgeApiRoutes = [
      "/api/fixtures",
      "/api/fixtures/:path*",
      "/api/standings",
      "/api/matchdays",
      "/api/read/:path*",
      "/api/rankings/:path*",
      "/api/forecasts/:path*",
      "/api/matches/:path*",
      "/api/players/:path*",
      "/api/clubs/:path*",
      "/api/nations",
      "/api/nations/:path*",
      "/api/dashboard/:path*",
      "/api/competitions",
      "/api/search",
      "/api/status",
      "/api/archives/:path*",
      "/api/cups/:path*",
      "/api/cup-index",
      "/api/cup-snapshot",
      "/api/league-history",
      "/api/club-facts",
      "/api/player-market-values",
    ];
    return [
      ...base,
      ...edgeApiRoutes.map((source) => ({
        source,
        destination: `${apiOrigin}${source}`,
        permanent: false,
      })),
    ];
  },
  // The public paths of the API's distribution through the site, for the visitors whose network cuts it
  // (src/services/relay.js). Not its operations. /relay/api/assets is a route of its own (app/relay).
  async rewrites() {
    return [
      {
        source: `${RELAY_PATH}/:kind(data|live)/:path*`,
        destination: `${relayedOrigin}/:kind/:path*`,
      },
      {
        source: `${RELAY_PATH}/api/:path((?!ops(?:/|$)).*)`,
        destination: `${relayedOrigin}/api/:path`,
      },
    ];
  },
  // Every response, pages, routes and static files alike (security-headers.mjs),
  // plus long-lived Cache-Control for static public assets.
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders() },
      {
        // The distribution checks a member's pass at each request, and its answers may be kept by any cache: the site's
        // host, which keeps what it relays, would serve a paid answer to everyone. The images are the same for all.
        source: `${RELAY_PATH}/:kind(api|live)/:path*`,
        headers: [{ key: "x-vercel-enable-rewrite-caching", value: "0" }],
      },
      cachePolicy("/fonts/:path*", "public, max-age=31536000, immutable"),
      cachePolicy(
        "/trophies/:path*",
        "public, max-age=2592000, stale-while-revalidate=86400",
      ),
      // The logos of every page (agonetic) and the sign-in scene (vega): a new drawing under the same name is seen
      // within a week.
      cachePolicy(
        "/branding/:path*",
        "public, max-age=604800, stale-while-revalidate=86400",
      ),
      // The site asks for them with their version. Asked without one, a kept copy lacks the texts added since.
      cachePolicy("/i18n/:path*", "public, max-age=0, must-revalidate"),
      // The version is a mark of the texts themselves (src/server/texts-version.js): new texts, new address.
      cachePolicy("/i18n/:path*", "public, max-age=2592000, immutable", [
        { type: "query", key: "v" },
      ]),
      // Asked at every page opened, for the name and icon of the installed site.
      cachePolicy("/manifest.webmanifest", "public, max-age=86400"),
      cachePolicy(
        "/sitemap.xml",
        "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
      ),
      cachePolicy(
        "/robots.txt",
        "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
      ),
    ];
  },
  reactStrictMode: true,
  // Pass the server's exact initURL into proxy.js so NextResponse.rewrite stays internal even
  // when Next.js is bound to `--hostname 127.0.0.1` (where fetchHostname defaults to `localhost`).
  skipProxyUrlNormalize: true,
  // Reuse visited route segments within the existing four-minute publication
  // revalidation window. Data caches and preference/generation fences still
  // own their freshness; this does not enable new route prefetch requests.
  experimental: {
    staleTimes: { dynamic: 240 },
    // Share more styles across routes while weighting small entries enough to keep
    // the match tabs off the home page (home-delivery.e2e.mjs).
    cssChunking: {
      type: "graph",
      requestCost: 1_000_000,
      weightDistribution: 1,
    },
    // Balance entry requests and shared chunks against the site-wide gzip
    // budget. Check both the home page and lazy match and scouting panels.
    turbopackChunking: {
      firstPageLoadPriority: 0.1,
      requestCost: 11_000,
      minChunkSize: 7_000,
      maxMergeChunkSize: 3_750,
    },
  },
  devIndicators: false,
  // Each icon from its own file. By the package's index, every icon used counts for four modules instead of two, and
  // past 5,000 modules the bundler numbers them on six digits: about 900 bytes more on every page.
  modularizeImports: {
    "lucide-react": {
      transform: {
        Grid2X2: "lucide-react/icons/grid-2x2",
        "(\\w+)2": "lucide-react/icons/{{ kebabCase memberMatches.[1] }}-2",
        "*": "lucide-react/icons/{{ kebabCase member }}",
      },
    },
  },
  outputFileTracingRoot: path.resolve(directory, "../.."),
  turbopack: {
    root: path.resolve(directory, "../.."),
    // In the browser, @neon/auth takes from two large packages four error helpers and one check of two fields: it gets
    // the package's own file for the first, auth-token-schema.js for the second (49 KB less for a signed-in visitor).
    resolveAlias: {
      "@supabase/auth-js": {
        browser: "@supabase/auth-js/dist/module/lib/errors.js",
      },
      zod: { browser: "./src/services/auth-token-schema.js" },
    },
  },
  // The report and Open Graph images read their fonts from disk (app/api/rapport/image, app/api/og),
  // and entity pages load non-French details from public/i18n/details/ alongside the layout’s core messages.
  outputFileTracingIncludes: {
    "/*": ["./public/i18n/**"],
    "/api/rapport/image": ["./src/server/fonts/**"],
    "/api/og": ["./src/server/fonts/**"],
    "/api/og/transfer": ["./src/server/fonts/**"],
  },
  outputFileTracingExcludes: {
    "/*": ["../../data/**/*", "../outputs/**/*", "../.env", "../.env.*"],
  },
};
export default config;
