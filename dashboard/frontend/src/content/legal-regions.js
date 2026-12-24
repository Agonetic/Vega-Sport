// The terms of sale by region (24 December 2026): which version applies to a buyer, from the country they live in.
// One commercial rule everywhere (14 days to withdraw, cancel any time); each version cites the law of its area.
// The payment page links the buyer's version (saleTermsUrl); the legal pages show the switcher (LegalPage.jsx).
import { SITE_URL } from "../brand-config.js";

export const SALE_TERMS_REGIONS = Object.freeze([
  { id: "eu", path: "/conditions-generales-de-vente", language: "fr" },
  {
    id: "uk",
    path: "/conditions-generales-de-vente/royaume-uni",
    language: "en",
  },
  {
    id: "us",
    path: "/conditions-generales-de-vente/etats-unis",
    language: "en",
  },
  {
    id: "intl",
    path: "/conditions-generales-de-vente/international",
    language: "en",
  },
]);

// EU member states, the other EEA states, and the French overseas territories (ISO 3166-1 alpha-2).
const EU = new Set(
  (
    "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK " +
    "IS LI NO " +
    "GP MQ GF RE YT PM BL MF WF PF NC TF"
  ).split(" "),
);
const UK = new Set(["GB", "IM", "JE", "GG"]);
const US = new Set(["US", "PR", "GU", "VI", "AS", "MP", "UM"]);

/** The version for a country code; an unknown or malformed code gets the European one (the most protective). */
export function saleTermsRegion(country) {
  const code = typeof country === "string" ? country.trim().toUpperCase() : "";
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return "eu";
  if (EU.has(code)) return "eu";
  if (UK.has(code)) return "uk";
  if (US.has(code)) return "us";
  return "intl";
}

/** The address of a version, by its id. */
export function saleTermsPath(region) {
  return (
    SALE_TERMS_REGIONS.find((r) => r.id === region) || SALE_TERMS_REGIONS[0]
  ).path;
}

/** The absolute address of the buyer's version, for the payment page (shown outside the site). */
export function saleTermsUrl(country) {
  return `${SITE_URL}${saleTermsPath(saleTermsRegion(country))}`;
}
