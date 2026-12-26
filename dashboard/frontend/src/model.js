import { foldLetters } from "../../shared/fold-letters.js";
import { playerSearchAliases } from "./services/player-aliases.js";

const currentLocale = () =>
  typeof globalThis.__vegaActiveLocale === "function"
    ? globalThis.__vegaActiveLocale()
    : "fr-FR";

/** Pure, null-aware helpers shared by the views and regression tests. */
export const isNumber = (value) =>
  typeof value === "number" && Number.isFinite(value);
export const normalizeText = (value) =>
  foldLetters(
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("fr"),
  );
const collator = new Intl.Collator("fr");
/** Same order as `a.localeCompare(b, "fr")`, without building a collator per call. */
export const compareText = (a, b) => collator.compare(a, b);
// Search text is normalised once per distinct string and once per record:
// typing in the search box must not re-normalise ~170k rows per keystroke.
const normalizedParts = new Map();
function normalizedPart(value) {
  const text = String(value);
  let result = normalizedParts.get(text);
  if (result === undefined) {
    if (normalizedParts.size > 250000) normalizedParts.clear();
    result = normalizeText(text);
    normalizedParts.set(text, result);
  }
  return result;
}
const searchTexts = new WeakMap();
function searchText(record, parts) {
  let text = searchTexts.get(record);
  if (text === undefined) {
    text = parts(record).map(normalizedPart).join(" ");
    searchTexts.set(record, text);
  }
  return text;
}
const appearanceParts = (row) => [
  row.name,
  row.team,
  row.league,
  ...playerSearchAliases(row.playerId),
];
const matchParts = (match) => [match.home.name, match.away.name, match.league];
// Calendar-year competitions are grouped by their starting year in the UI;
// the original season remains unchanged on every source record. A provider's two-year
// season written with a hyphen (« 2026-2027 ») is the site's « 2026/2027 »: the manifest
// files it there and the Read API's strict routes refuse the hyphen (HTTP 400).
export const seasonLabel = (value) => {
  const text = String(value ?? "");
  return /^\d{4}$/.test(text)
    ? `${text}/${Number(text) + 1}`
    : text.replace(/^(\d{4})-(\d{4})$/, "$1/$2");
};
const seasonLabels = new Map();
function cachedSeasonLabel(value) {
  let label = seasonLabels.get(value);
  if (label === undefined) {
    label = seasonLabel(value);
    seasonLabels.set(value, label);
  }
  return label;
}
// One formatter per locale & precision: constructing Intl formatters is costly and
// tables and charts format thousands of values per render.
const numberFormats = new Map();
export const formatNumber = (value, digits = 0, locale = currentLocale()) => {
  if (!isNumber(value)) return "—";
  const key = `${locale}:${digits}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    numberFormats.set(key, format);
  }
  return format.format(value);
};

export function filterAppearances(appearances, filters) {
  const search = normalizeText(filters.query).trim();
  const minutes = Number(filters.minutes) || 0;
  return appearances.filter(
    (row) =>
      (!filters.match ||
        filters.match === "all" ||
        row.matchId === filters.match) &&
      (filters.league === "all" || row.leagueId === filters.league) &&
      (filters.season === "all" ||
        cachedSeasonLabel(row.season) === filters.season) &&
      (minutes === 0 || (isNumber(row.minutes) && row.minutes >= minutes)) &&
      (!filters.test || filters.test(row)) &&
      (!search || searchText(row, appearanceParts).includes(search)),
  );
}

export function filterMatches(matches, appearances, filters) {
  const search = normalizeText(filters.query).trim();
  const playerMatches = new Set();
  if (search)
    for (const row of appearances)
      if (searchText(row, appearanceParts).includes(search))
        playerMatches.add(row.matchId);
  return matches.filter(
    (match) =>
      (!filters.match ||
        filters.match === "all" ||
        match.id === filters.match) &&
      (filters.league === "all" || match.leagueId === filters.league) &&
      (filters.season === "all" ||
        cachedSeasonLabel(match.season) === filters.season) &&
      (!search ||
        searchText(match, matchParts).includes(search) ||
        playerMatches.has(match.id)),
  );
}
