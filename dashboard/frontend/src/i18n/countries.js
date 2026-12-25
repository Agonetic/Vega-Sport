// Zero-bloat country & confederation localization (#111 / VI-62).
// Uses the site's region-name table (via formatRegionName, GH #443) for ISO-3166-1 countries and a compact 8-language
// override map for the teams a region's name does not say and the continental confederations. Never imported by
// backend/Dockerfile.
import { DEFAULT_LANGUAGE, normalizeLanguage } from "./config.js";
import { formatRegionName } from "./engine.js";
import { regionCodes, regionName } from "./region-names.js";
import {
  competitionCountry,
  competitionCountryLabel,
} from "../services/competition-selector.js";

/** FIFA / UEFA / competition-selector 3-letter codes -> ISO-3166-1 alpha-2. */
const CODE_TO_ISO2 = Object.freeze({
  ARG: "AR",
  AUS: "AU",
  AUT: "AT",
  BEL: "BE",
  BOL: "BO",
  BRA: "BR",
  CAN: "CA",
  CHI: "CL",
  CHN: "CN",
  COL: "CO",
  CRO: "HR",
  CYP: "CY",
  CZE: "CZ",
  DEN: "DK",
  DEU: "DE",
  ECU: "EC",
  EGY: "EG",
  ESP: "ES",
  FIN: "FI",
  FRA: "FR",
  GBR: "GB",
  GER: "DE",
  GRE: "GR",
  IND: "IN",
  IRE: "IE",
  IRL: "IE",
  ISL: "IS",
  ISR: "IL",
  ITA: "IT",
  JPN: "JP",
  KAZ: "KZ",
  KOR: "KR",
  KSA: "SA",
  LVA: "LV",
  MAR: "MA",
  MEX: "MX",
  NED: "NL",
  NLD: "NL",
  NOR: "NO",
  NZL: "NZ",
  PAR: "PY",
  PER: "PE",
  POL: "PL",
  POR: "PT",
  QAT: "QA",
  ROU: "RO",
  RSA: "ZA",
  RUS: "RU",
  SEN: "SN",
  SRB: "RS",
  SUI: "CH",
  SVK: "SK",
  SVN: "SI",
  SWE: "SE",
  THA: "TH",
  TUN: "TN",
  TUR: "TR",
  UAE: "AE",
  UKR: "UA",
  URU: "UY",
  USA: "US",
  VEN: "VE",
  ALG: "DZ",
  CIV: "CI",
  NGA: "NG",
  BUL: "BG",
  HUN: "HU",
  BIH: "BA",
  MKD: "MK",
  ALB: "AL",
  MNE: "ME",
  GEO: "GE",
  ARM: "AM",
  AZE: "AZ",
  BLR: "BY",
  EST: "EE",
  LTU: "LT",
  LUX: "LU",
  MLT: "MT",
  MDA: "MD",
  KOS: "XK",
  CRC: "CR",
  HON: "HN",
  PAN: "PA",
  JAM: "JM",
});

/** What football names otherwise than the region table (the home nations, the Congos, the teams of the past…) and the
 *  confederations, in all 8 languages. */
const SPECIAL_REGIONS = Object.freeze({
  ENG: {
    fr: "Angleterre",
    en: "England",
    es: "Inglaterra",
    de: "England",
    it: "Inghilterra",
    nl: "Engeland",
    pt: "Inglaterra",
    ru: "Англия",
  },
  SCO: {
    fr: "Écosse",
    en: "Scotland",
    es: "Escocia",
    de: "Schottland",
    it: "Scozia",
    nl: "Schotland",
    pt: "Escócia",
    ru: "Шотландия",
  },
  WAL: {
    fr: "Pays de Galles",
    en: "Wales",
    es: "Gales",
    de: "Wales",
    it: "Galles",
    nl: "Wales",
    pt: "País de Gales",
    ru: "Уэльс",
  },
  NIR: {
    fr: "Irlande du Nord",
    en: "Northern Ireland",
    es: "Irlanda del Norte",
    de: "Nordirland",
    it: "Irlanda del Nord",
    nl: "Noord-Ierland",
    pt: "Irlanda do Norte",
    ru: "Северная Ирландия",
  },
  COD: {
    fr: "RD Congo",
    en: "DR Congo",
    es: "RD Congo",
    de: "DR Kongo",
    it: "RD Congo",
    nl: "DR Congo",
    pt: "RD Congo",
    ru: "ДР Конго",
  },
  CGO: {
    fr: "Congo",
    en: "Congo",
    es: "Congo",
    de: "Kongo",
    it: "Congo",
    nl: "Congo",
    pt: "Congo",
    ru: "Конго",
  },
  TPE: {
    fr: "Taipei chinois",
    en: "Chinese Taipei",
    es: "China Taipéi",
    de: "Chinesisch Taipeh",
    it: "Taipei Cinese",
    nl: "Chinees Taipei",
    pt: "Taipé Chinesa",
    ru: "Китайский Тайбэй",
  },
  TAH: {
    fr: "Tahiti",
    en: "Tahiti",
    es: "Tahití",
    de: "Tahiti",
    it: "Tahiti",
    nl: "Tahiti",
    pt: "Taiti",
    ru: "Таити",
  },
  BOE: {
    fr: "Bonaire",
    en: "Bonaire",
    es: "Bonaire",
    de: "Bonaire",
    it: "Bonaire",
    nl: "Bonaire",
    pt: "Bonaire",
    ru: "Бонайре",
  },
  FRG: {
    fr: "Allemagne de l’Ouest",
    en: "West Germany",
    es: "Alemania Occidental",
    de: "BR Deutschland",
    it: "Germania Ovest",
    nl: "West-Duitsland",
    pt: "Alemanha Ocidental",
    ru: "ФРГ",
  },
  GDR: {
    fr: "Allemagne de l’Est",
    en: "East Germany",
    es: "Alemania Oriental",
    de: "DDR",
    it: "Germania Est",
    nl: "Oost-Duitsland",
    pt: "Alemanha Oriental",
    ru: "ГДР",
  },
  URS: {
    fr: "URSS",
    en: "Soviet Union",
    es: "Unión Soviética",
    de: "Sowjetunion",
    it: "Unione Sovietica",
    nl: "Sovjet-Unie",
    pt: "União Soviética",
    ru: "СССР",
  },
  CIS: {
    fr: "CEI",
    en: "CIS",
    es: "CEI",
    de: "GUS",
    it: "CSI",
    nl: "GOS",
    pt: "CEI",
    ru: "СНГ",
  },
  TCH: {
    fr: "Tchécoslovaquie",
    en: "Czechoslovakia",
    es: "Checoslovaquia",
    de: "Tschechoslowakei",
    it: "Cecoslovacchia",
    nl: "Tsjecho-Slowakije",
    pt: "Tchecoslováquia",
    ru: "Чехословакия",
  },
  YUG: {
    fr: "Yougoslavie",
    en: "Yugoslavia",
    es: "Yugoslavia",
    de: "Jugoslawien",
    it: "Jugoslavia",
    nl: "Joegoslavië",
    pt: "Iugoslávia",
    ru: "Югославия",
  },
  SCG: {
    fr: "Serbie-et-Monténégro",
    en: "Serbia and Montenegro",
    es: "Serbia y Montenegro",
    de: "Serbien und Montenegro",
    it: "Serbia e Montenegro",
    nl: "Servië en Montenegro",
    pt: "Sérvia e Montenegro",
    ru: "Сербия и Черногория",
  },
  ZAI: {
    fr: "Zaïre",
    en: "Zaire",
    es: "Zaire",
    de: "Zaire",
    it: "Zaire",
    nl: "Zaïre",
    pt: "Zaire",
    ru: "Заир",
  },
  DEI: {
    fr: "Indes néerlandaises",
    en: "Dutch East Indies",
    es: "Indias Orientales Neerlandesas",
    de: "Niederländisch-Indien",
    it: "Indie Orientali Olandesi",
    nl: "Nederlands-Indië",
    pt: "Índias Orientais Holandesas",
    ru: "Голландская Ост-Индия",
  },
  UEFA: {
    fr: "Europe",
    en: "Europe",
    es: "Europa",
    de: "Europa",
    it: "Europa",
    nl: "Europa",
    pt: "Europa",
    ru: "Европа",
  },
  INT: {
    fr: "International",
    en: "International",
    es: "Internacional",
    de: "International",
    it: "Internazionale",
    nl: "Internationaal",
    pt: "Internacional",
    ru: "Международный",
  },
  WORLD: {
    fr: "Monde",
    en: "World",
    es: "Mundo",
    de: "Welt",
    it: "Mondo",
    nl: "Wereld",
    pt: "Mundo",
    ru: "Мир",
  },
  CONMEBOL: {
    fr: "Amérique du Sud",
    en: "South America",
    es: "Sudamérica",
    de: "Südamerika",
    it: "Sudamerica",
    nl: "Zuid-Amerika",
    pt: "América do Sul",
    ru: "Южная Америка",
  },
  CONCACAF: {
    fr: "Amérique du Nord et centrale",
    en: "North & Central America",
    es: "Norte y Centroamérica",
    de: "Nord- und Mittelamerika",
    it: "Nord e Centro America",
    nl: "Noord- en Midden-Amerika",
    pt: "América do Norte e Central",
    ru: "Северная и Центральная Америка",
  },
  CAF: {
    fr: "Afrique",
    en: "Africa",
    es: "África",
    de: "Afrika",
    it: "Africa",
    nl: "Afrika",
    pt: "África",
    ru: "Африка",
  },
  AFC: {
    fr: "Asie",
    en: "Asia",
    es: "Asia",
    de: "Asien",
    it: "Asia",
    nl: "Azië",
    pt: "Ásia",
    ru: "Азия",
  },
  OFC: {
    fr: "Océanie",
    en: "Oceania",
    es: "Oceanía",
    de: "Ozeanien",
    it: "Oceania",
    nl: "Oceanië",
    pt: "Oceania",
    ru: "Океания",
  },
});

const SPECIAL_ALIASES = Object.freeze({
  "INT-2": "UEFA",
  EUR: "UEFA",
  EUROPE: "UEFA",
  FIFA: "INT",
  "GB-ENG": "ENG",
  "GB-SCT": "SCO",
  "GB-WLS": "WAL",
  "GB-NIR": "NIR",
});

function foldFrench(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’`]/g, "'")
    .trim()
    .toLowerCase();
}

let frenchKeys = null;
/** The region or the special key a folded French name answers to: whatever `localizeCountry` can name. */
function frenchKey(folded) {
  frenchKeys ||= new Map([
    ...regionCodes().map((code) => [foldFrench(regionName(code, "fr")), code]),
    ...Object.entries(SPECIAL_REGIONS).map(([key, names]) => [
      foldFrench(names.fr),
      key,
    ]),
    ["republique tcheque", "CZ"],
  ]);
  return frenchKeys.get(folded);
}

/**
 * Localizes a FIFA/ISO-3/ISO-2 country code or French country/confederation label into `lang`.
 * Returns `value` unchanged when `lang === "fr"` (for non-code strings) or when unmapped.
 */
export function localizeCountry(value, lang = DEFAULT_LANGUAGE) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  const upper = raw.toUpperCase();

  const specialKey =
    SPECIAL_ALIASES[upper] || (upper in SPECIAL_REGIONS ? upper : null);
  if (specialKey) {
    return SPECIAL_REGIONS[specialKey][code] || SPECIAL_REGIONS[specialKey].fr;
  }

  if (upper in CODE_TO_ISO2) {
    const iso2 = CODE_TO_ISO2[upper];
    if (code === "fr") {
      // Preserve competition-selector's familiar French names when possible.
      const formatted = formatRegionName(iso2, "fr");
      return formatted || raw;
    }
    return formatRegionName(iso2, code) || raw;
  }

  const mapped = frenchKey(foldFrench(raw));
  if (mapped) {
    if (code === "fr") return raw;
    if (mapped in SPECIAL_REGIONS) {
      return SPECIAL_REGIONS[mapped][code] || raw;
    }
    return formatRegionName(mapped, code) || raw;
  }

  if (/^[A-Z]{2}$/.test(upper)) {
    return formatRegionName(upper, code) || raw;
  }

  return raw;
}

/** Localizes a competition's country/confederation label without touching backend-shared competition-selector.js. */
export function localizeCompetitionCountry(
  competition,
  lang = DEFAULT_LANGUAGE,
) {
  if (!competition) return "";
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  const rawLabel = competitionCountryLabel(competition);
  if (code === "fr") return rawLabel;
  const rawCode = competitionCountry(competition);
  if (rawCode) {
    const localized = localizeCountry(rawCode, code);
    if (localized && localized !== rawCode) return localized;
  }
  return localizeCountry(rawLabel, code);
}
