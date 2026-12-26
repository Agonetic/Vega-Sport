// Lightweight zero-dependency i18n runtime (#111 / VI-62).
// Works identically in Next.js SSR, React client components, server routes, and raw Node ESM tests.
// Non-French catalogs are loaded on demand via dynamic import() to keep the base JS bundle lean.
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_META,
  localeOf,
  normalizeLanguage,
  textOf,
} from "./config.js";
import frCoreMessages from "./messages-core/fr.js";
import { loadCorePack } from "./messages-loader.js";
import { getCachedExtra, loadExtraMessages } from "./extra-registry.js";
import { regionName } from "./region-names.js";

const coreCache = new Map([["fr", frCoreMessages]]);
const coreInflight = new Map();
const mergedCache = new Map();
let activeLanguage = DEFAULT_LANGUAGE;
let activeMessages = frCoreMessages;

export { loadExtraMessages };

// On the server, the language of the page being rendered: the language provider installs a reader of its own
// context (src/i18n/I18nProvider.jsx), so every part of a page, resumed whenever its data arrives, reads its page's
// language, whatever else the process renders meanwhile. Null in the browser, outside a render (the reader can
// only read during one) and above the provider. Failure modes R1-R5: tests/render-language.test.mjs.
const rendering = () => {
  const read = globalThis.__vegaRenderLanguage?.current;
  if (typeof read !== "function") return null;
  try {
    return read() ?? null;
  } catch {
    return null;
  }
};

export function getActiveLanguage() {
  return rendering()?.lang || activeLanguage;
}

export function activeLocale() {
  return localeOf(getActiveLanguage());
}
globalThis.__vegaActiveLocale = activeLocale;

export function getActiveMessages() {
  return rendering()?.messages || activeMessages;
}

export function setActiveLocale(lang, messages) {
  const normalized = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  activeLanguage = normalized;
  if (messages && typeof messages === "object") {
    coreCache.set(normalized, messages);
    activeMessages = messages;
  } else {
    activeMessages = coreCache.get(normalized) || frCoreMessages;
  }
}

/** Loads only the core global UI catalog for `lang` (0 client JS chunk bytes for non-FR locales); null when it did not
 * come: nothing is kept then, and the next call asks again. */
export async function loadCoreMessages(lang) {
  const normalized = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  if (coreCache.has(normalized)) return coreCache.get(normalized);
  if (coreInflight.has(normalized)) return coreInflight.get(normalized);
  const promise = Promise.resolve(loadCorePack(normalized))
    .then((loaded) => {
      if (!loaded || typeof loaded !== "object") return null;
      coreCache.set(normalized, loaded);
      return loaded;
    })
    .catch(() => null)
    .finally(() => {
      coreInflight.delete(normalized);
    });
  coreInflight.set(normalized, promise);
  return promise;
}

/** Loads the complete merged catalog (core + route-only extra) for `lang`. */
export async function loadMessages(lang) {
  const normalized = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  if (mergedCache.has(normalized)) return mergedCache.get(normalized);
  const [core, extra] = await Promise.all([
    loadCoreMessages(normalized),
    loadExtraMessages(normalized),
  ]);
  const merged = Object.freeze({ ...(core || frCoreMessages), ...extra });
  if (core) mergedCache.set(normalized, merged);
  return merged;
}

export function translate(messages, key, vars, lang = getActiveLanguage()) {
  const dict = messages || getActiveMessages() || frCoreMessages;
  const raw =
    textOf(dict, key) ??
    textOf(getCachedExtra(lang), key) ??
    textOf(frCoreMessages, key) ??
    textOf(getCachedExtra(DEFAULT_LANGUAGE), key) ??
    key;
  if (!vars || typeof raw !== "string") return raw;
  return (
    raw
      .replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
        vars[name] === undefined || vars[name] === null
          ? match
          : String(vars[name]),
      )
      // A Russian date ends with its own full stop.
      .replaceAll("г..", "г.")
  );
}

export function t(key, vars) {
  return translate(getActiveMessages(), key, vars);
}

const numberFormatters = new Map();
function numberFormatKey(locale, options) {
  if (!options) return locale;
  return `${locale}|${options.style ?? ""}|${options.currency ?? ""}|${options.notation ?? ""}|${options.signDisplay ?? ""}|${options.useGrouping ?? ""}|${options.minimumFractionDigits ?? ""}|${options.maximumFractionDigits ?? ""}|${options.minimumIntegerDigits ?? ""}`;
}
export function formatLocaleNumber(
  value,
  lang = getActiveLanguage(),
  options = {},
) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  const locale = localeOf(lang);
  const key = numberFormatKey(locale, options);
  let fmt = numberFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options);
    numberFormatters.set(key, fmt);
  }
  return fmt.format(num);
}

const dateFormatters = new Map();
function dateFormatKey(locale, options) {
  if (!options) return locale;
  return `${locale}|${options.year ?? ""}|${options.month ?? ""}|${options.day ?? ""}|${options.weekday ?? ""}|${options.hour ?? ""}|${options.minute ?? ""}|${options.timeZone ?? ""}`;
}
export function formatLocaleDate(
  value,
  lang = getActiveLanguage(),
  options = {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Paris",
  },
) {
  if (!value || Number.isNaN(Date.parse(value))) return "—";
  const locale = localeOf(lang);
  const key = dateFormatKey(locale, options);
  let fmt = dateFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    dateFormatters.set(key, fmt);
  }
  return fmt.format(
    new Date(
      typeof value === "string" && !value.includes("T")
        ? `${value}T12:00:00Z`
        : value,
    ),
  );
}

/** A country's name from the site's own table, not the runtime's Intl data, which differs between the server and the
 * browsers (GH #443). */
export function formatRegionName(iso2, lang = getActiveLanguage()) {
  if (typeof iso2 !== "string" || !/^[A-Za-z]{2}$/.test(iso2.trim())) return "";
  return regionName(iso2, lang) || iso2.trim().toUpperCase();
}

export function languageMeta(lang = getActiveLanguage()) {
  return LANGUAGE_META[normalizeLanguage(lang) || DEFAULT_LANGUAGE];
}

const pluralRules = new Map();
/** The key of the text that goes with `count` in the active language (Russian has four). `digits`: the decimals shown,
 * when they are fixed (« 1.0 points », « 5,0 очка »). */
export function pluralKey(base, count, digits) {
  const locale = activeLocale();
  const id = `${locale}|${digits}`;
  let rules = pluralRules.get(id);
  if (!rules) {
    rules = new Intl.PluralRules(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    pluralRules.set(id, rules);
  }
  return `${base}_${rules.select(count)}`;
}

/** Locale-aware ordinal (1er/2e, 1st/2nd/3rd/4th, 1º, 1., 1e, 1-е). */
export function formatOrdinal(value, lang = getActiveLanguage()) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const code = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  if (code === "fr") return n === 1 ? "1er" : `${n}e`;
  if (code === "en") {
    const mod100 = Math.abs(n) % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    const mod10 = Math.abs(n) % 10;
    return `${n}${mod10 === 1 ? "st" : mod10 === 2 ? "nd" : mod10 === 3 ? "rd" : "th"}`;
  }
  if (code === "de") return `${n}.`;
  if (code === "nl") return `${n}e`;
  if (code === "ru") return `${n}-е`;
  return `${n}º`;
}
