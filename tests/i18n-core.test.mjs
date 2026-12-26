import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SUPPORTED_LANGUAGES,
  LANG_COOKIE,
  LANG_STORAGE_KEY,
  normalizeLanguage,
  browserLanguage,
  resolveLanguage,
  localeOf,
} from "../dashboard/frontend/src/i18n/config.js";
import {
  loadMessages,
  pluralKey,
  setActiveLocale,
  translate,
  formatLocaleDate,
  formatLocaleNumber,
  formatOrdinal,
} from "../dashboard/frontend/src/i18n/engine.js";
import {
  toContract,
  fromContract,
  validateContract,
} from "../dashboard/frontend/src/services/user-preferences.js";
import { mergeFirstSignIn, mergeThreeWay } from "../dashboard/frontend/src/services/account-merge.js";
import { EMPTY_RESEARCH } from "../dashboard/frontend/src/services/research-storage.js";
import { canonicalPositionCode } from "../dashboard/frontend/src/services/advanced-filters.js";
import { weekPeriodLabel } from "../dashboard/frontend/src/services/home-insights.js";
import {
  dayTitle,
  dayInSentence,
  weekTitle,
} from "../dashboard/frontend/src/services/calendar-week.js";
import { entityMetadata } from "../dashboard/frontend/src/server/seo.js";
import {
  localizeCountry,
  localizeCompetitionCountry,
} from "../dashboard/frontend/src/i18n/countries.js";
import {
  localizeMetricLabel,
  localizeMetricPreset,
  localizePositionBucket,
} from "../dashboard/frontend/src/i18n/domain.js";
import { SEASON_METRICS } from "../dashboard/frontend/src/services/season-player.js";
import { explain, glossaryTerms } from "../dashboard/frontend/src/services/glossary.js";
import { localizeResultLetter } from "../dashboard/frontend/src/i18n/formatters.js";
import { cardCopy, cardResultLetter } from "../dashboard/frontend/src/i18n/cards-server.js";
import { nationalTeamLabel } from "../dashboard/frontend/src/services/national-flags.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Russian has two plural forms more than French, and its singular (1, 21, 31) names the number as the others do.
const ownForm = (lang, key) => lang === "ru" && /_(few|many)$/.test(key);
const inFrench = (lang, key) => (lang === "ru" ? key.replace(/_(one|few|many)$/, "_other") : key);

test("I18N-1a: the language keeps its storage names; a language code is read in any case, an unknown one refused", () => {
  assert.equal(LANG_COOKIE, "vega.lang");
  assert.equal(LANG_STORAGE_KEY, "statarena.language");
  assert.equal(normalizeLanguage("PT-BR"), "pt");
  assert.equal(normalizeLanguage("ru_RU"), "ru");
  assert.equal(normalizeLanguage("ja"), null);
});

test("I18N-1b: priority order Cookie -> IP country -> EN fallback (FR when no IP header)", () => {
  // Priority 1: Cookie beats IP even when traveling to Russia
  assert.equal(resolveLanguage({ cookieLanguage: "fr", ipCountry: "RU", acceptLanguage: "ru-RU" }), "fr");
  // Priority 2: First visit (no cookie) maps IP country -> language
  assert.equal(resolveLanguage({ ipCountry: "AR" }), "es");
  assert.equal(resolveLanguage({ ipCountry: "MX" }), "es");
  assert.equal(resolveLanguage({ ipCountry: "ES" }), "es");
  assert.equal(resolveLanguage({ ipCountry: "BR" }), "pt");
  assert.equal(resolveLanguage({ ipCountry: "PT" }), "pt");
  assert.equal(resolveLanguage({ ipCountry: "DE" }), "de");
  assert.equal(resolveLanguage({ ipCountry: "AT" }), "de");
  assert.equal(resolveLanguage({ ipCountry: "IT" }), "it");
  assert.equal(resolveLanguage({ ipCountry: "NL" }), "nl");
  assert.equal(resolveLanguage({ ipCountry: "RU" }), "ru");
  assert.equal(resolveLanguage({ ipCountry: "KZ" }), "ru");
  assert.equal(resolveLanguage({ ipCountry: "FR" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "SN" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "MA" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "GB" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "US" }), "en");
  // Countries of several languages: one each
  assert.equal(resolveLanguage({ ipCountry: "BE" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "CH" }), "de");
  assert.equal(resolveLanguage({ ipCountry: "CA" }), "en");
  // Country outside the 8 languages falls back to English
  assert.equal(resolveLanguage({ ipCountry: "JP" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "PL" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "TR" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "SE" }), "en");
  // Absent IP header (local dev / automated tests) keeps French default
  assert.equal(resolveLanguage({}), "fr");
});

// Failure modes of the first visit (no cookie), written before the code (10 December 2026):
//  B1 A French speaker abroad (browser fr, address in the Netherlands) is served Dutch: the country decided alone.
//  B2 A browser in English at a French address is served French: same cause, the other way round.
//  B3 A browser that names none of the 8 languages (ja, zh) must still get the country's language, not a default.
//  B4 The browser's list is ordered by q, not by position; a language refused with q=0 is not a preference.
//  B5 A choice already made (the cookie) must keep beating the browser.
//  B6 Without any country header (local runs, the whole E2E suite) the answer stays French whatever the browser,
//     so the suite's pages do not change language with the machine that runs them.
//  B7 A country header the hosting could not fill (XX, T1) still lets the browser decide.
test("I18N-1c: on a first visit the browser's language comes before the address's country", () => {
  // B1, B2
  assert.equal(resolveLanguage({ ipCountry: "NL", acceptLanguage: "fr-FR,fr;q=0.9,en;q=0.8" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "FR", acceptLanguage: "en-US,en;q=0.9" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "US", acceptLanguage: "pt-BR,pt;q=0.9,en;q=0.8" }), "pt");
  // B3
  assert.equal(resolveLanguage({ ipCountry: "NL", acceptLanguage: "ja,zh-CN;q=0.9" }), "nl");
  assert.equal(resolveLanguage({ ipCountry: "JP", acceptLanguage: "ja" }), "en");
  assert.equal(resolveLanguage({ ipCountry: "JP", acceptLanguage: "ja,fr;q=0.5" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "DE", acceptLanguage: "*" }), "de");
  assert.equal(resolveLanguage({ ipCountry: "DE", acceptLanguage: "" }), "de");
  // B4
  assert.equal(resolveLanguage({ ipCountry: "FR", acceptLanguage: "en;q=0.5,es;q=0.9" }), "es");
  assert.equal(resolveLanguage({ ipCountry: "US", acceptLanguage: "fr;q=0,nl" }), "nl");
  assert.equal(resolveLanguage({ ipCountry: "IT", acceptLanguage: "fr;q=0" }), "it");
  // B5
  assert.equal(resolveLanguage({ cookieLanguage: "fr", ipCountry: "NL", acceptLanguage: "ru-RU,ru;q=0.9" }), "fr");
  // B6
  assert.equal(resolveLanguage({ acceptLanguage: "en-US,en;q=0.9" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: "", acceptLanguage: "de-DE" }), "fr");
  assert.equal(resolveLanguage({ ipCountry: null, acceptLanguage: "de-DE" }), "fr");
  // B7
  assert.equal(resolveLanguage({ ipCountry: "XX", acceptLanguage: "de-DE,de;q=0.9" }), "de");
  assert.equal(resolveLanguage({ ipCountry: "XX", acceptLanguage: "" }), "fr");
  // The same reading of a browser's own list (navigator.languages), for the page once loaded
  assert.equal(browserLanguage(["ja-JP", "fr-CA", "en"]), "fr");
  assert.equal(browserLanguage(["ja-JP", "zh"]), null);
  assert.equal(browserLanguage([]), null);
  assert.equal(browserLanguage("nl-BE,nl;q=0.9,fr;q=0.8"), "nl");
  assert.equal(browserLanguage(undefined), null);
});

test("I18N-2: all 8 locale message catalogs have 100% key and placeholder parity", async () => {
  const catalogs = Object.fromEntries(
    await Promise.all(SUPPORTED_LANGUAGES.map(async (lang) => [lang, await loadMessages(lang)])),
  );
  const frKeys = Object.keys(catalogs.fr).sort();
  assert.ok(frKeys.length >= 60, `Expected at least 60 core message keys, got ${frKeys.length}`);
  const placeholders = (str) => [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const lang of SUPPORTED_LANGUAGES) {
    const dict = catalogs[lang];
    const keys = Object.keys(dict).sort();
    const missing = frKeys.filter((k) => !(k in dict));
    const extra = keys.filter((k) => !(k in catalogs.fr) && !ownForm(lang, k));
    assert.deepEqual(missing, [], `Missing keys in ${lang}: ${missing.join(", ")}`);
    assert.deepEqual(extra, [], `Extra keys in ${lang}: ${extra.join(", ")}`);
    for (const key of keys) {
      assert.equal(typeof dict[key], "string", `${lang}.${key} must be a string`);
      assert.ok(dict[key].trim().length > 0, `${lang}.${key} must be non-empty`);
      assert.deepEqual(
        placeholders(dict[key]),
        placeholders(catalogs.fr[inFrench(lang, key)]),
        `Placeholder mismatch on ${lang}.${key}`,
      );
    }
  }
});

test("I18N-3: translate interpolation and Intl locale formatting work across locales", async () => {
  const en = await loadMessages("en");
  const ru = await loadMessages("ru");
  assert.equal(translate({ greeting: "Hello {name} ({count})" }, "greeting", { name: "Agonetic", count: 3 }), "Hello Agonetic (3)");
  assert.equal(translate(en, "nav.home"), "Overview");
  assert.equal(translate(ru, "nav.home"), "Обзор");
  assert.match(formatLocaleNumber(12480.5, "en", { maximumFractionDigits: 1 }), /12,480\.5/);
  assert.match(formatLocaleNumber(12480.5, "pt", { maximumFractionDigits: 1 }), /12\.480,5/);
  assert.ok(formatLocaleDate("2026-11-30", "en").includes("2026"));
  assert.ok(formatLocaleDate("2026-11-30", "ru").includes("2026"));
});

test("I18N-4: preferences contract v1 & account-merge carry language cleanly and stay backwards-compatible", () => {
  const legacy = validateContract({ v: 1, focus: "europe" });
  assert.equal(legacy.language, null);
  const invalid = validateContract({ v: 1, language: "ja" });
  assert.equal(invalid.language, null);

  const contract = toContract({ preferences: {}, research: EMPTY_RESEARCH, theme: "dark", competition: null, language: "pt" });
  assert.equal(contract.language, "pt");
  assert.equal(fromContract(contract).language, "pt");

  const { contract: mergedFirst } = mergeFirstSignIn(
    validateContract({ v: 1, language: "de" }),
    validateContract({ v: 1, language: "fr" }),
  );
  assert.equal(mergedFirst.language, "de");

  const { contract: mergedFallback } = mergeFirstSignIn(
    validateContract({ v: 1, language: null }),
    validateContract({ v: 1, language: "es" }),
  );
  assert.equal(mergedFallback.language, "es");

  const threeWay = mergeThreeWay(
    validateContract({ v: 1, language: "fr" }),
    validateContract({ v: 1, language: "ru" }),
    validateContract({ v: 1, language: "fr" }),
  );
  assert.equal(threeWay.language, "ru");
});

test("I18N-5: Cyrillic web and server font files exist", () => {
  for (const rel of [
    "dashboard/frontend/public/fonts/inter-cyrillic.woff2",
    "dashboard/frontend/public/fonts/eb-garamond-cyrillic.woff2",
    "dashboard/frontend/src/server/fonts/inter-cyrillic-400-normal.woff",
    "dashboard/frontend/src/server/fonts/inter-cyrillic-700-normal.woff",
  ]) {
    assert.ok(existsSync(path.join(ROOT, rel)), `Missing Cyrillic font asset: ${rel}`);
  }
});

test("I18N-6: Lot 0 position codes stabilize line matching independently of display language", () => {
  assert.equal(canonicalPositionCode("Gardien"), "G");
  assert.equal(canonicalPositionCode("G"), "G");
  assert.equal(canonicalPositionCode("Défenseur"), "D");
  assert.equal(canonicalPositionCode("D"), "D");
  assert.equal(canonicalPositionCode("Milieu"), "M");
  assert.equal(canonicalPositionCode("Milieu offensif"), "M");
  assert.equal(canonicalPositionCode("M"), "M");
  assert.equal(canonicalPositionCode("Attaquant"), "A");
  assert.equal(canonicalPositionCode("A"), "A");
});

test("I18N-7: formatOrdinal handles all 8 languages and weekPeriodLabel normalizes whitespace", () => {
  assert.equal(formatOrdinal(1, "fr"), "1er");
  assert.equal(formatOrdinal(2, "fr"), "2e");
  assert.equal(formatOrdinal(1, "en"), "1st");
  assert.equal(formatOrdinal(2, "en"), "2nd");
  assert.equal(formatOrdinal(3, "en"), "3rd");
  assert.equal(formatOrdinal(11, "en"), "11th");
  assert.equal(formatOrdinal(21, "en"), "21st");
  assert.equal(formatOrdinal(4, "es"), "4º");
  assert.equal(formatOrdinal(4, "de"), "4.");
  assert.equal(formatOrdinal(4, "it"), "4º");
  assert.equal(formatOrdinal(4, "nl"), "4e");
  assert.equal(formatOrdinal(4, "pt"), "4º");
  assert.equal(formatOrdinal(4, "ru"), "4-е");
  for (const lang of SUPPORTED_LANGUAGES) {
    const label = weekPeriodLabel({ start: "2026-11-23", end: "2026-11-29" }, lang);
    assert.ok(label.length > 0, `weekPeriodLabel(${lang}) must be non-empty`);
    assert.ok(
      !/[\u00a0\u2009\u202f]/.test(label),
      `weekPeriodLabel(${lang}) must normalize ICU whitespace for SSR/client hydration parity: ${JSON.stringify(label)}`,
    );
  }
});

test("I18N-8: directory metadata and calendar-week date formatters localize across all 8 languages without ICU thin-space drift", () => {
  assert.equal(entityMetadata("player", null, null).title, "Joueurs");
  assert.equal(entityMetadata("player", null, null, "en").title, "Players");
  assert.equal(entityMetadata("player", null, null, "ru").title, "Игроки");
  assert.equal(entityMetadata("club", null, null, "de").title, "Klubs");
  assert.equal(entityMetadata("match", null, null, "ru").title, "Календарь");

  for (const lang of SUPPORTED_LANGUAGES) {
    const samples = [
      dayTitle("2026-11-27", "2026-11-26", lang),
      dayTitle("2026-11-26", "2026-11-26", lang),
      dayInSentence("2026-12-02", lang),
      weekTitle({ start: "2026-11-23", end: "2026-11-29" }, lang),
    ];
    for (const s of samples) {
      assert.ok(s.length > 0, `calendar-week (${lang}) produced empty label`);
      assert.ok(
        !/[\u00a0\u2009\u202f]/.test(s),
        `calendar-week (${lang}) must normalize ICU whitespace: ${JSON.stringify(s)}`,
      );
    }
  }
});

test("I18N-9: countries, SEASON_METRICS, presets, and position buckets localize cleanly across all 8 languages", async () => {
  assert.equal(localizeCountry("Espagne", "fr"), "Espagne");
  assert.equal(localizeCountry("ESP", "en"), "Spain");
  assert.equal(localizeCountry("Espagne", "ru"), "Испания");
  assert.equal(localizeCountry("ENG", "ru"), "Англия");
  assert.equal(localizeCountry("Angleterre", "en"), "England");
  assert.equal(localizeCountry("UEFA", "ru"), "Европа");
  assert.equal(
    localizeCompetitionCountry({ id: "l_laliga", name: "LaLiga", country: "ESP" }, "ru"),
    "Испания",
  );
  assert.equal(
    localizeCompetitionCountry({ id: "l_laliga", name: "LaLiga", country: "ESP" }, "fr"),
    "Espagne",
  );

  for (const lang of SUPPORTED_LANGUAGES) {
    const messages = await loadMessages(lang);
    const t = (key, vars) => translate(messages, key, vars);
    for (const [metricKey, def] of Object.entries(SEASON_METRICS)) {
      const label = localizeMetricLabel(metricKey, t, def.label);
      assert.ok(label && !label.startsWith("metrics."), `Missing metrics.${metricKey} in ${lang}`);
      if (lang === "fr") assert.equal(label, def.label);
    }
    for (const preset of ["overview", "attack", "creation", "defence", "keeper"]) {
      const label = localizeMetricPreset(preset, t);
      assert.ok(label && !label.startsWith("metrics.preset."), `Missing metrics.preset.${preset} in ${lang}`);
    }
    for (const pos of ["Gardien", "Défenseur", "Milieu", "Milieu offensif", "Attaquant"]) {
      const label = localizePositionBucket(pos, t);
      assert.ok(label && !label.startsWith("metrics.position."), `Missing position bucket ${pos} in ${lang}`);
      if (lang !== "fr") {
        assert.notEqual(label, pos, `Position ${pos} should be translated in ${lang}`);
      }
    }
  }
});

// Every national team of GET /api/nations, as it names them (25 December 2026).
const NATIONAL_TEAMS = (
  "Afghanistan|Albania|Algeria|American Samoa|Andorra|Angola|Anguilla|Antigua and Barbuda|Argentina|Armenia|Aruba|" +
  "Australia|Austria|Azerbaijan|Bahamas|Bahrain|Bangladesh|Barbados|Belarus|Belgium|Belize|Benin|Bermuda|Bhutan|" +
  "Bolivia|Bonaire|Bosnia-Herzegovina|Botswana|Brazil|British Virgin Islands|Brunei Darussalam|Bulgaria|" +
  "Burkina Faso|Burundi|CIS|Cabo Verde|Cambodia|Cameroon|Canada|Cayman Islands|Central African Republic|Chad|Chile|" +
  "China PR|Chinese Taipei|Colombia|Comoros|Congo|Congo DR|Cook Islands|Costa Rica|Croatia|Cuba|Curaçao|Cyprus|" +
  "Czechia|Czechoslovakia|Côte d'Ivoire|Denmark|Djibouti|Dominica|Dominican Republic|Dutch East Indies|East Germany|" +
  "Ecuador|Egypt|El Salvador|England|Equatorial Guinea|Eritrea|Estonia|Eswatini|Ethiopia|Faroe Islands|Fiji|Finland|" +
  "France|French Guiana|Gabon|Gambia|Georgia|Germany|Ghana|Gibraltar|Greece|Grenada|Guadeloupe|Guam|Guatemala|" +
  "Guinea|Guinea-Bissau|Guyana|Haiti|Honduras|Hong Kong, China|Hungary|IR Iran|Iceland|India|Indonesia|Iraq|Israel|" +
  "Italy|Jamaica|Japan|Jordan|Kazakhstan|Kenya|Korea DPR|Korea Republic|Kosovo|Kuwait|Kyrgyz Republic|Laos|Latvia|" +
  "Lebanon|Lesotho|Liberia|Libya|Liechtenstein|Lithuania|Luxembourg|Macau|Madagascar|Malawi|Malaysia|Maldives|Mali|" +
  "Malta|Martinique|Mauritania|Mauritius|Mexico|Moldova|Mongolia|Montenegro|Montserrat|Morocco|Mozambique|Myanmar|" +
  "Namibia|Nepal|Netherlands|New Caledonia|New Zealand|Nicaragua|Niger|Nigeria|North Macedonia|Northern Ireland|" +
  "Norway|Oman|Pakistan|Palestine|Panama|Papua New Guinea|Paraguay|Peru|Philippines|Poland|Portugal|Puerto Rico|" +
  "Qatar|Republic of Ireland|Romania|Russia|Rwanda|Saint Martin|Samoa|San Marino|Saudi Arabia|Scotland|Senegal|" +
  "Serbia|Serbia and Montenegro|Seychelles|Sierra Leone|Singapore|Sint Maarten|Slovakia|Slovenia|Solomon Islands|" +
  "Somalia|South Africa|South Sudan|Soviet Union|Spain|Sri Lanka|St. Kitts and Nevis|St. Lucia|" +
  "St. Vincent / Grenadines|Sudan|Suriname|Sweden|Switzerland|Syria|São Tomé e Príncipe|Tahiti|Tajikistan|Tanzania|" +
  "Thailand|Timor-Leste|Togo|Tonga|Trinidad and Tobago|Tunisia|Turkmenistan|Turks and Caicos Islands|Türkiye|" +
  "US Virgin Islands|Uganda|Ukraine|United Arab Emirates|United States|Uruguay|Uzbekistan|Vanuatu|Venezuela|Vietnam|" +
  "Wales|West Germany|Yemen|Yugoslavia|Zaire|Zambia|Zimbabwe"
).split("|");

test("I18N-9b: every national team is named in the visitor's language", () => {
  const shown = (name, lang) => localizeCountry(nationalTeamLabel(name), lang);
  // A name left in French, or in the API's English, stands out in Russian: it has no Cyrillic letter.
  assert.deepEqual(NATIONAL_TEAMS.filter((name) => !/\p{Script=Cyrillic}/u.test(shown(name, "ru"))), []);
  const expected = {
    Cameroon: ["Cameroun", "Cameroon", "Camerún", "Camarões", "Kamerun", "Kameroen", "Camerun", "Камерун"],
    Jordan: ["Jordanie", "Jordan", "Jordania", "Jordânia", "Jordanien", "Jordanië", "Giordania", "Иордания"],
    "Cabo Verde": ["Cap-Vert", "Cape Verde", "Cabo Verde", "Cabo Verde", "Cabo Verde", "Kaapverdië", "Capo Verde", "Кабо-Верде"],
    // No code of their own, or a name that is not their region's.
    Scotland: ["Écosse", "Scotland", "Escocia", "Escócia", "Schottland", "Schotland", "Scozia", "Шотландия"],
    Wales: ["Pays de Galles", "Wales", "Gales", "País de Gales", "Wales", "Wales", "Galles", "Уэльс"],
    Kosovo: ["Kosovo", "Kosovo", "Kosovo", "Kosovo", "Kosovo", "Kosovo", "Kosovo", "Косово"],
    "Congo DR": ["RD Congo", "DR Congo", "RD Congo", "RD Congo", "DR Kongo", "DR Congo", "RD Congo", "ДР Конго"],
    "China PR": ["Chine", "China", "China", "China", "China", "China", "Cina", "Китай"],
    "West Germany": ["Allemagne de l’Ouest", "West Germany", "Alemania Occidental", "Alemanha Ocidental", "BR Deutschland", "West-Duitsland", "Germania Ovest", "ФРГ"],
  };
  for (const [name, labels] of Object.entries(expected))
    assert.deepEqual(["fr", "en", "es", "pt", "de", "nl", "it", "ru"].map((lang) => shown(name, lang)), labels, name);
});

test("I18N-10: all 7 static glossary JSON files have 100% key parity, clean prose, and localized suffix handling", () => {
  const canonicalKeys = glossaryTerms();
  assert.ok(canonicalKeys.length >= 250);
  for (const lang of SUPPORTED_LANGUAGES.filter((l) => l !== "fr")) {
    const file = path.join(ROOT, `dashboard/frontend/public/i18n/glossary/${lang}.json`);
    assert.ok(existsSync(file), `Missing glossary JSON: ${file}`);
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    assert.ok(parsed.terms && typeof parsed.terms === "object", `${lang} glossary missing terms`);
    assert.ok(parsed.suffixes && typeof parsed.suffixes === "object", `${lang} glossary missing suffixes`);
    assert.deepEqual(Object.keys(parsed).sort(), ["suffixes", "terms"], `${lang} glossary: a text outside \`terms\` is never read`);
    for (const suffix of [" / match", " / 90 min", " /90"]) {
      assert.ok(typeof parsed.suffixes[suffix] === "string" && parsed.suffixes[suffix].trim().length > 0, `${lang} missing suffix ${suffix}`);
    }
    const missing = canonicalKeys.filter((k) => !(k in parsed.terms));
    const extra = Object.keys(parsed.terms).filter((k) => !canonicalKeys.includes(k));
    assert.deepEqual(missing, [], `${lang} glossary missing keys`);
    assert.deepEqual(extra, [], `${lang} glossary extra keys`);
    for (const [k, text] of Object.entries(parsed.terms)) {
      assert.ok(typeof text === "string" && text.trim().length > 0, `${lang} glossary empty value for ${k}`);
      assert.ok(text.length <= 220, `${lang} glossary too long (${text.length}) for ${k}`);
      assert.doesNotMatch(text, /[=×∑Σ]/, `${lang} glossary formula symbol in ${k}`);
    }
    // The tile it explains is headed « Score Agonetic », and a match is graded out of 10.
    if (["es", "it", "pt"].includes(lang)) assert.match(explain("Niveau actuel", parsed), /Score Agonetic/, lang);
    assert.doesNotMatch(explain("Note", parsed), /100/, lang);
    const perMatch = explain("Tirs / match", parsed);
    assert.ok(perMatch && perMatch.endsWith(parsed.suffixes[" / match"]), `${lang} suffix match failed: ${perMatch}`);
    assert.notEqual(perMatch, explain("Tirs / match"), `${lang} must differ from French`);
  }
});

// The site says « pt-BR »: a word that only Portugal uses (« golos », « época », « baliza ») must not come back.
const EUROPEAN_PORTUGUESE =
  /(?<!\p{L})(?:(?:auto)?golos?|épocas?|equipas?|jornadas?|remat(?:es?|ar|ador(?:es)?)|guarda-redes|balizas?|penált(?:is?|y)|fora de jogo|suplentes?|bola corrida|pontapé de saída|quartos de final|fiabilidade|registos?|contactos?|controlo|interceç(?:ão|ões)|receç(?:ão|ões)|perspetivas?|utilizador(?:es)?|ficheiros?|palavras?-passe|telemóve(?:l|is)|ecrãs?|percentage(?:m|ns)|secç(?:ão|ões)|adeptos?|hipóteses|grelhas?|partilh\p{L}+|demasiado|até ao|para lá do|face (?:aos?|a|às?))(?!\p{L})/iu;
test("I18N-17: the Portuguese of the site is Brazilian, and a defender is not a centre-back", async () => {
  const pack = (name) =>
    JSON.parse(readFileSync(path.join(ROOT, `dashboard/frontend/public/i18n/${name}/pt.json`), "utf8"));
  const { cardCopy } = await import("../dashboard/frontend/src/i18n/cards-server.js");
  const { plansCopy } = await import("../dashboard/frontend/src/i18n/plans-server.js");
  const { orderCopy, withdrawalCopy } = await import("../dashboard/frontend/src/i18n/subscription-server.js");
  const { wikiCopy } = await import("../dashboard/frontend/src/i18n/wiki-server.js");
  const texts = {
    ...Object.fromEntries(["core", "extra", "details", "tools", "glossary"].map((name) => [name, pack(name)])),
    cards: cardCopy("pt"),
    plans: plansCopy("pt"),
    order: orderCopy("pt"),
    withdrawal: withdrawalCopy("pt"),
    wiki: wikiCopy("pt"),
  };
  const found = [];
  const read = (key, value) => {
    // The glossary's keys are French words: only what is shown is read.
    if (typeof value === "string") {
      const word = value.match(EUROPEAN_PORTUGUESE);
      if (word) found.push(`${key}: ${word[0]}`);
    } else for (const [k, v] of Object.entries(value || {})) read(`${key}.${k}`, v);
  };
  read("pt", texts);
  assert.deepEqual(found, []);
  assert.equal(texts.core["positions.D"], "Defensor");
});

// Failure modes & expected outcomes for the zero-bloat detail i18n namespace (Lot B3b):
//  D1 details-fr.js and all 7 public/i18n/details/{en,es,de,it,nl,pt,ru}.json files must exist,
//     parse as flat string dictionaries, and share 100% identical key and {placeholder} sets.
//  D2 loadServerDetails(lang) resolves French from details-fr.js and each non-FR language from
//     public/i18n/details/<lang>.json; translateDetail() interpolates {vars} and falls back cleanly.
//  D3 Zero missing static t("...") or td("...") keys across dashboard/frontend/{src,app}.
//  D4 details-server.js must never be imported by any "use client" module (0 client JS bytes).
test("I18N-11: zero-bloat detail i18n JSON packs have 100% parity, zero missing static keys, and strict server-only boundary", async () => {
  const detailsFr = (await import("../dashboard/frontend/src/i18n/details-fr.js")).default;
  const { loadServerDetails } = await import("../dashboard/frontend/src/i18n/details-server.js");
  const { translateDetail } = await import("../dashboard/frontend/src/i18n/details-client.js");
  const frMessages = (await import("../dashboard/frontend/src/i18n/messages/fr.js")).default;

  const frKeys = Object.keys(detailsFr).sort();
  assert.ok(frKeys.length > 0, "details-fr.js must contain detail keys");
  const placeholders = (str) => [...String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const lang of SUPPORTED_LANGUAGES) {
    const loaded = await loadServerDetails(lang);
    assert.ok(loaded && typeof loaded === "object", `loadServerDetails(${lang}) failed`);
    if (lang === "fr") {
      assert.deepEqual(Object.keys(loaded).sort(), frKeys);
      continue;
    }
    const file = path.join(ROOT, `dashboard/frontend/public/i18n/details/${lang}.json`);
    assert.ok(existsSync(file), `Missing detail JSON: ${file}`);
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const keys = Object.keys(parsed).sort();
    assert.deepEqual(keys.filter((k) => !ownForm(lang, k)), frKeys, `${lang} details JSON key mismatch vs details-fr.js`);
    for (const k of keys) {
      assert.ok(typeof parsed[k] === "string" && parsed[k].trim().length > 0, `${lang} details empty value for ${k}`);
      assert.deepEqual(
        placeholders(parsed[k]),
        placeholders(detailsFr[inFrench(lang, k)]),
        `${lang} details placeholder mismatch for ${k}`,
      );
    }
    assert.deepEqual(loaded, parsed, `loadServerDetails(${lang}) must match public/i18n/details/${lang}.json`);
  }

  // Fallback and interpolation contract
  assert.equal(translateDetail({ "sample.x": "Hello {name}" }, "sample.x", { name: "Agonetic" }), "Hello Agonetic");
  assert.equal(translateDetail({}, "nonexistent.key"), "nonexistent.key");

  // Walk frontend sources for static t("...") / td("...") missing keys and server-only boundary
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "messages" ? [] : walk(full);
      return /\.(js|jsx|mjs)$/.test(entry.name) ? [full] : [];
    });
  const missingT = [];
  const missingTd = [];
  const badServerImports = [];
  for (const file of [
    ...walk(path.join(ROOT, "dashboard/frontend/src")),
    ...walk(path.join(ROOT, "dashboard/frontend/app")),
  ]) {
    const src = readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    if (/^["']use client["']/.test(src.trimStart()) && /details-server/.test(src)) {
      badServerImports.push(rel);
    }
    for (const m of src.matchAll(/\b(?:t|tr)\(\s*["']([a-zA-Z0-9_.-]+)["']/g)) {
      const key = m[1];
      if (key.includes(".") && !(key in frMessages)) missingT.push(`${rel}:${key}`);
    }
    for (const m of src.matchAll(/\btd\(\s*["']([a-zA-Z0-9_.-]+)["']/g)) {
      const key = m[1];
      if (key.includes(".") && !(key in detailsFr)) missingTd.push(`${rel}:${key}`);
    }
  }
  assert.deepEqual(badServerImports, [], `Client files must not import details-server.js: ${badServerImports}`);
  assert.deepEqual(missingT, [], `Missing static t() keys: ${missingT}`);
  assert.deepEqual(missingTd, [], `Missing static td() keys: ${missingTd}`);
});

test("I18N-12: the French texts are in French and say « vous » to the visitor", async () => {
  const [fr, pt] = await Promise.all(["fr", "pt"].map(loadMessages));
  const detailsFr = (await import("../dashboard/frontend/src/i18n/details-fr.js")).default;
  const toolsFr = JSON.parse(readFileSync(path.join(ROOT, "dashboard/frontend/public/i18n/tools/fr.json"), "utf8"));
  for (const [key, text] of Object.entries({ ...fr, ...detailsFr, ...toolsFr }))
    assert.doesNotMatch(text, /(?<!\p{L})(?:(?:tu|toi|ton|ta|tes|te)(?!\p{L})|t[’']\p{L})/iu, key);
  for (const key of Object.keys(fr).filter((k) => /^fantasyClub\.ruleset\..+\.primaryKpi$/.test(k)))
    assert.notEqual(fr[key], pt[key], key);
});

const FORM = /_(one|few|many|other)$/;

test("I18N-13: a text that goes with a number has every form its language asks for, from 0 to 200", async () => {
  const pack = (name, lang) => JSON.parse(readFileSync(path.join(ROOT, `dashboard/frontend/public/i18n/${name}/${lang}.json`), "utf8"));
  let read = 0;
  try {
    for (const lang of SUPPORTED_LANGUAGES) {
      setActiveLocale(lang);
      const rules = new Intl.PluralRules(localeOf(lang));
      // `_other` is also the text of a fraction, and of a million in French, Spanish, Italian and Portuguese.
      const forms = new Set(["other", ...Array.from({ length: 201 }, (_, n) => rules.select(n))]);
      const missing = [];
      for (const name of ["core", "extra", "details", "tools"]) {
        const texts = pack(name, lang);
        const bases = new Set(Object.keys(texts).filter((k) => FORM.test(k)).map((k) => k.replace(FORM, "")));
        for (const base of bases) {
          read++;
          for (const form of forms) if (!texts[`${base}_${form}`]) missing.push(`${name} ${base}_${form}`);
          for (let n = 0; n <= 200; n++) if (!texts[pluralKey(base, n)]) missing.push(`${name} ${pluralKey(base, n)}, for ${n}`);
        }
      }
      assert.deepEqual(missing, [], lang);
    }
  } finally {
    setActiveLocale("fr");
  }
  assert.ok(read > 8 * 80, `${read} texts read`);
});

test("I18N-14: a number and its word agree in every language", async () => {
  const details = async (lang) => (await import("../dashboard/frontend/src/i18n/details-server.js")).loadServerDetails(lang);
  const words = async (lang, base, ...counts) => {
    const messages = { ...(await loadMessages(lang)), ...(await details(lang)) };
    setActiveLocale(lang);
    return counts.map((n) => translate(messages, pluralKey(base, n), { count: n, age: n, done: n, played: n, total: 38 }, lang)).join(" · ");
  };
  const { localizeFacedSummary, localizeSwapLine, localizeMatchdaySummary } = await import("../dashboard/frontend/src/i18n/details-client.js");
  const { translateDetailFrom } = await import("../dashboard/frontend/src/i18n/details-registry.js");
  try {
    assert.equal(await words("ru", "common.match", 0, 1, 2, 5, 11, 21, 22, 112, 2.5), "0 матчей · 1 матч · 2 матча · 5 матчей · 11 матчей · 21 матч · 22 матча · 112 матчей · 2.5 матча");
    assert.equal(await words("ru", "clubs.clubCount", 1, 3, 20, 21), "1 клуб · 3 клуба · 20 клубов · 21 клуб");
    assert.equal(await words("ru", "account.showMore", 21), "Показать ещё 21");
    assert.equal(await words("ru", "player.return.days", 1, 3, 7, 21), "1 день · 3 дня · 7 дней · 21 день");
    assert.equal(await words("ru", "match.roundsPlayed", 1, 4, 14), "Сыгран 1 тур из 38 · Сыграно 4 тура из 38 · Сыграно 14 туров из 38");
    assert.equal(await words("ru", "player.bio.ageYears", 21, 22, 27), "21 год · 22 года · 27 лет");
    const ru = await loadMessages("ru");
    assert.equal(translate(ru, "ranking.playersCount", { count: 3, roleSuffix: "" }), "Игроков: 3");
    assert.equal(translate(ru, "calendar.atLeastMatches", { matches: await words("ru", "common.match", 22) }), "Как минимум 22 матча");
    assert.equal(translate(ru, "home.nCompetitions", { count: 3 }), "Турниров: 3");
    assert.equal(await words("fr", "common.match", 0, 1, 1.5, 2, 1e6), "0 match · 1 match · 1.5 match · 2 matchs · 1000000 matchs");
    assert.equal(await words("fr", "match.playedOf", 1, 2), "1 joué sur 38 · 2 joués sur 38");
    assert.equal(await words("pt", "common.goal", 0, 2, 1e6), "0 gol · 2 gols · 1000000 gols");
    assert.equal(await words("es", "common.goal", 0, 1, 1e6), "0 goles · 1 gol · 1000000 goles");
    assert.equal(await words("en", "common.match", 0, 1, 1.5, 2), "0 matches · 1 match · 1.5 matches · 2 matches");

    // A figure shown with decimals: « 5,0 », in Russian, is not « 5 ».
    const faced = async (lang, prevented) => {
      const pack = await details(lang);
      setActiveLocale(lang);
      const answer = { shots: 22, goals: 3, xgot: 3 + prevented, prevented, per100: 4.5, minShots: 30 };
      const { headline, reading } = localizeFacedSummary(answer, (key, vars) => translateDetailFrom(pack, key, vars), lang, localeOf(lang));
      return `${headline} · ${reading.match(/: ([^,]+(?:,\d[^,]+)?),/)[1]}`;
    };
    assert.equal(await faced("ru", 5), "22 удара в створ · 3 пропущенных гола · +5,0 предотвращённого гола");
    assert.equal(await faced("fr", 1.5), "22 tirs cadrés subis · 3 buts encaissés · +1,5 but évité");
    assert.equal(await faced("en", 1.5), "22 shots on target faced · 3 goals conceded · +1.5 goals prevented");
    const swap = async (lang) => {
      const pack = await details(lang);
      setActiveLocale(lang);
      const td = (key, vars) => translateDetailFrom(pack, key, vars);
      const answer = {
        in: { name: "A", rate: 0.4, positionId: 1 }, out: { name: "B", rate: 0.2, positionId: 1 }, club: { name: "C", league: { name: "L", matches: 38 } },
        estimate: { pointsPerMatch: 0.12, pointsPerSeason: 5, elo: 12 },
      };
      return localizeSwapLine(answer, td, (key) => key, localeOf(lang)).text;
    };
    assert.equal(await swap("ru"), "+0,12 очка за матч в L, то есть +5,0 очка за сезон (матчей: 38).");
    assert.equal(await swap("en"), "+0.12 points per L match, or +5.0 points over 38 matches.");

    // Before its longer texts arrive, a Russian page shows them in French, never by the name of their key.
    setActiveLocale("ru");
    const line = localizeMatchdaySummary({ matches: Array(3).fill({ date: "2026-11-20", time_utc: "2026-11-20T19:45:00Z", status: "finished" }) }, (key, vars) => translateDetailFrom(null, key, vars), "ru-RU");
    assert.match(line, /3 matchs joués$/);
  } finally {
    setActiveLocale("fr");
  }
});

test("I18N-15: win, draw and loss have the same letters everywhere in a language, and none of them means « played »", async () => {
  const pack = (name, lang) => JSON.parse(readFileSync(path.join(ROOT, `dashboard/frontend/public/i18n/${name}/${lang}.json`), "utf8"));
  const letters = { fr: "VND", en: "WDL", es: "GEP", pt: "VED", de: "SUN", nl: "WGV", it: "VNP", ru: "ВНП" };
  const record = { wins: 21, draws: 11, losses: 6 };
  const seo = { name: "C", ...record, played: 38, points: 74, goalsFor: 60, goalsAgainst: 30 };
  for (const lang of SUPPORTED_LANGUAGES) {
    const core = pack("core", lang), extra = pack("extra", lang), details = pack("details", lang);
    const three = (text) => text.match(/(\p{L})(?: · |-)(\p{L})(?: · |-)(\p{L})(?: Record)?$/u).slice(1).join("");
    const after = (text) => Object.values(record).map((n) => text.match(new RegExp(`(?<!\\d)${n} ?(\\p{L})`, "u"))[1]).join("");
    const shown = {
      "recent form": ["V", "N", "D"].map((code) => localizeResultLetter(code, lang)).join(""),
      "share image": ["V", "N", "D"].map((code) => cardResultLetter(code, lang)).join(""),
      "share image, record": three(cardCopy(lang).recordWdl),
      "competition tables": ["colWon", "colDrawn", "colLost"].map((key) => core[`competitions.${key}`]).join(""),
      "club tables": ["colWon", "colDrawn", "colLost"].map((key) => details[`club.standings.${key}`]).join(""),
      "followed clubs": ["win", "draw", "loss"].map((key) => extra[`follow.${key}Short`]).join(""),
      "nation record": three(core["nations.colRecord"]),
      "club record": three(details["club.hero.wdlLegend"]),
      "club styles": three(details["club.style.colWdl"]),
      "report line": after(translate(core, "report.clubRecordLine", { ...record, matches: 38, points: 74 }).split("·")[1]),
      "page description": after(entityMetadata("club", "1", { seo, season: null }, lang).description),
    };
    assert.deepEqual(shown, Object.fromEntries(Object.keys(shown).map((place) => [place, letters[lang]])), lang);
    for (const played of [core["competitions.colPlayed"], details["club.standings.colPlayed"], details["match.preview.colMatchesShort"]])
      assert.ok(!letters[lang].includes(played), `${lang}: « ${played} » is a result and « played »`);
  }
});

test("I18N-16: the forecasts' second table heads a draw as the odds do, « N » in French and « X » elsewhere", async () => {
  const { compile, React, renderToStaticMarkup, defaultI18nContext } = await import("./support/render-component.mjs");
  const { translateDetailFrom } = await import("../dashboard/frontend/src/i18n/details-registry.js");
  const { loadServerDetails } = await import("../dashboard/frontend/src/i18n/details-server.js");
  const heads = async (lang) => {
    const pack = await loadServerDetails(lang);
    const td = (key, vars) => translateDetailFrom(pack, key, vars);
    const { ModelPanel } = await compile("components/MatchModels.jsx", {
      "../i18n/I18nProvider.jsx": { useI18n: () => ({ ...defaultI18nContext, lang, locale: localeOf(lang), td }) },
      "../services/format.js": { number: (n, digits) => n.toFixed(digits) },
      "../../../shared/inplay.js": { scoreGrid: () => null },
      "../services/forecasts.js": { isUpcomingForOdds: () => false, useMatchOdds: () => null },
      "./HomeCommon.jsx": { clubLabel: (name) => name },
      "./match-lens-styles.js": { lensStyles: "" },
    });
    const past = { points: [{ minute: 0, score: [0, 0], home: 0.5, draw: 0.3, away: 0.2 }] };
    const html = renderToStaticMarkup(React.createElement(ModelPanel, { match: { id: 1, home: { name: "A" }, away: { name: "B" } }, past }));
    return [...html.matchAll(/<th>([^<]*)<\/th>/g)].slice(-3).map((m) => m[1]).join(" ");
  };
  assert.equal(await heads("fr"), "1 N 2");
  assert.equal(await heads("en"), "1 X 2");
});
