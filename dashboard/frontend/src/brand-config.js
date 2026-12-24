// Centralized brand and site URL configuration (OPT-3C).
// Changing this file (or NEXT_PUBLIC_SITE_URL) updates metadata, SEO, OG/report cards, and legal links in one place.

export const DEFAULT_SITE_URL = "https://app.agonetic.com";

export function resolveSiteUrl(env = process.env) {
  const raw =
    typeof env?.NEXT_PUBLIC_SITE_URL === "string"
      ? env.NEXT_PUBLIC_SITE_URL.trim()
      : "";
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {}
  }
  return DEFAULT_SITE_URL;
}

export const SITE_URL = resolveSiteUrl();
export const SITE_HOST = new URL(SITE_URL).host;

export const ORGANIZATION_NAME = "Agonetic";
export const BRAND_PRODUCT_NAME = "Agonetic Sport";
export const BRAND_NAME = BRAND_PRODUCT_NAME;
export const BRAND_SHORT_NAME = "Agonetic";
export const BRAND_TAGLINE_EN = "Sports Analytics";
export const BRAND_SHARE_IMAGE = "/branding/agonetic/og.png";
export const BRAND_TITLE_TEMPLATE = `%s — ${BRAND_NAME}`;
