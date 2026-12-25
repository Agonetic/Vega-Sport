import { compareText, normalizeText } from "../model.js";
import { competitionCountryLabel } from "./competition-selector.js";
import { listedCompetitions, mergeCupCatalog } from "./cup-catalog.js";
import { liftFavourites } from "./preference-effects.js";
import { inEuropeFocus } from "../../../shared/competition-scope.js";

/**
 * Navbar search: one compact index per competition catalogue, built on first
 * use, whatever competitions the pages are filtered on. Records outside the
 * Top 7 + UEFA scope are flagged so links can widen the scope.
 */
const INDEXES = new WeakMap();
const LIMITS = { players: 6, clubs: 4, competitions: 3 };
const CATEGORIES = Object.keys(LIMITS);
const EMPTY_WORDS = [];
// The names Europe's cups go by where the catalogue has only the English one.
const OTHER_NAMES = {
  l_0bfbkO: [
    "Ligue des champions",
    "Liga de Campeones",
    "Liga dos Campeões",
    "Лига чемпионов",
  ],
  l_38d9HA: ["Ligue Europa", "Лига Европы"],
  l_2WZ2tt: ["Ligue Conférence", "Лига конференций"],
};
const searchText = (value) => normalizeText(value).replace(/[’‘]/g, "'").trim();

/** Use the same cup catalogue as the competitions page, once per identity. */
export function globalCompetitionCatalog(native = [], supplemental) {
  const seen = new Set();
  return listedCompetitions(
    mergeCupCatalog(native, supplemental).filter((item) => {
      if (!item?.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }),
  );
}

/**
 * One entry per competition: several sources file the same cup under ids of their own (« Coupe de France », three times).
 * The first in the catalogue's order holds the most seasons and stays. An entry without a country (« International ») is
 * a double only of the one country that has its name: three countries have a « Premier League ».
 */
function withoutDoubles(competitions) {
  const byName = new Map();
  for (const c of competitions) {
    const name = searchText(c.name);
    byName.set(name, [...(byName.get(name) || []), c]);
  }
  return [...byName.values()].flatMap((named) => {
    if (named.length < 2) return named;
    const countries = new Set(named.map((c) => c.country).filter(Boolean));
    if (countries.size > 1)
      return named.filter(
        (c, i) =>
          !c.country || named.findIndex((o) => o.country === c.country) === i,
      );
    const country = [...countries][0];
    return [country ? { ...named[0], country } : named[0]];
  });
}

export function searchedEdition(item, query) {
  if (item?.kind !== "competitions") return "";
  const year = /(?:^|\D)((?:19|20)\d{2})(?!\d)/.exec(String(query || ""))?.[1];
  return year
    ? (item.seasons || []).find(
        (season) => String(season).slice(0, 4) === year,
      ) || ""
    : "";
}

function entry(kind, id, name, extra) {
  const key = searchText(name),
    words = key.split(/[\s\-'’.]+/).filter(Boolean),
    aliases = extra.aliases || EMPTY_WORDS,
    aliasWords = aliases.length
      ? aliases.flatMap((name) => name.split(/[\s\-'’.]+/).filter(Boolean))
      : EMPTY_WORDS;
  return {
    kind,
    id,
    name,
    key,
    words,
    aliases,
    aliasWords,
    // "psg", "fcb": initials of multi-word club and competition names.
    initials:
      kind !== "players" && words.length > 1
        ? words.map((word) => word[0]).join("")
        : "",
    ...extra,
  };
}

/** The competitions of the catalogue; the players and clubs are /api/search's. */
export function buildSearchIndex(competitions) {
  const cached = INDEXES.get(competitions);
  if (cached) return cached;
  const index = {
    players: [],
    clubs: [],
    competitions: withoutDoubles(competitions).map((c) =>
      entry("competitions", c.id, c.name, {
        imageUrl: c.imageUrl,
        meta: competitionCountryLabel(c),
        aliases: [...(c.aliases || []), ...(OTHER_NAMES[c.id] || EMPTY_WORDS)]
          .map(searchText)
          .filter(Boolean),
        seasons: c.seasons || [],
        context: searchText(
          [competitionCountryLabel(c), ...(c.seasons || [])].join(" "),
        ),
        // At equal relevance, the great leagues and Europe's cups first.
        weight: inEuropeFocus(c) ? 1 : 0,
        outside: !inEuropeFocus(c),
      }),
    ),
  };
  INDEXES.set(competitions, index);
  return index;
}

/** Lower is better; null when the record does not match every search word. */
function score(item, needle, tokens) {
  if (item.key === needle || item.aliases.includes(needle)) return 0;
  if (item.key.startsWith(needle) || item.initials === needle) return 1;
  // A competition's other name comes after those that bear the name: « ligue » is Ligue 1 before the Champions League.
  if (item.aliases.some((name) => name.startsWith(needle)))
    return item.kind === "competitions" ? 1.5 : 1;
  // Prefix of the initials too, so that narrowing "ps" → "psg" keeps PSG.
  if (
    item.words.some((word) => word.startsWith(needle)) ||
    item.aliasWords.some((word) => word.startsWith(needle)) ||
    item.initials.startsWith(needle)
  )
    return 2;
  if (
    item.key.includes(needle) ||
    item.aliases.some((name) => name.includes(needle))
  )
    return 3;
  // "mbappe real": every word must appear in the name or its context.
  if (
    tokens.length > 1 &&
    tokens.every(
      (token) =>
        item.words.some((word) => word.startsWith(token)) ||
        item.aliasWords.some((word) => word.startsWith(token)) ||
        item.context.includes(token),
    )
  )
    return 4;
  return null;
}

/**
 * A matched player's relevance, as /api/search ranks players: tier 0 the exact
 * name (word for word) or an alias; 1 every word typed is a whole word of the
 * name or an alias, wherever it stands; 2 every word is in the name (else in an
 * alias), the larger share of the words they fall in first ("messi" is 5/7 of
 * Messias), then the more words beginning theirs; 3 words left to the club,
 * the fewest first. Ties go by name, then id, not by minutes played.
 */
function relevance(item, needle, tokens, terms) {
  if (
    item.key === needle ||
    item.aliases.includes(needle) ||
    (item.words.length === tokens.length &&
      item.words.every((word, i) => word === tokens[i]))
  )
    return { tier: 0, missed: 0, coverage: 1, prefixes: terms.length };
  let missed = 0,
    whole = 0,
    letters = 0,
    span = 0,
    prefixes = 0;
  for (const term of terms) {
    const fit = item.aliasWords.includes(term)
      ? 2 * term.length
      : (fitOf(item.words, term) ?? fitOf(item.aliasWords, term));
    if (fit === undefined) {
      missed++;
      continue;
    }
    letters += term.length;
    span += fit >> 1;
    if (!(fit & 1)) prefixes++;
    if (fit === 2 * term.length) whole++;
  }
  return {
    tier: missed ? 3 : terms.length && whole === terms.length ? 1 : 2,
    missed,
    coverage: span ? letters / span : 0,
    prefixes,
  };
}

/**
 * 2 × the length of the shortest word holding the term, + 1 when the term does
 * not begin it; undefined when no word holds it.
 */
function fitOf(words, term) {
  let fit;
  for (const word of words) {
    const at = word.indexOf(term);
    if (at < 0) continue;
    const value = 2 * word.length + (at > 0 ? 1 : 0);
    if (fit === undefined || value < fit) fit = value;
  }
  return fit;
}

// Effect 7 (#69, preference-effects.js): at equal relevance, a favourite first; relevance itself is unchanged.
const favouriteFirst = (set, a, b) =>
  set?.size ? Number(set.has(b.id)) - Number(set.has(a.id)) : 0;
const byScore = (set) => (a, b) =>
  a[0] - b[0] ||
  favouriteFirst(set, a[1], b[1]) ||
  b[1].weight - a[1].weight ||
  a[1].name.localeCompare(b[1].name, "fr");
const byRelevance =
  (set) =>
  ([, a, x], [, b, y]) =>
    x.tier - y.tier ||
    x.missed - y.missed ||
    y.coverage - x.coverage ||
    y.prefixes - x.prefixes ||
    favouriteFirst(set, a, b) ||
    compareText(a.name, b.name) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const queryParts = (query) => {
  const needle = searchText(query)
    .replace(/([a-z])((?:19|20)\d{2})\b/g, "$1 $2")
    .replace(/\s+/g, " ");
  const tokens = needle.split(/[\s\-'’.]+/).filter(Boolean);
  return { needle, tokens, terms: [...new Set(tokens)] };
};

const answered = (kind, item) =>
  entry(kind, item.id, item.name || "", {
    aliases: item.aliases || EMPTY_WORDS,
    context: "",
  });

/** The category holding the closest name comes first ("psg" → clubs). */
const closestFirst = (best) =>
  [...CATEGORIES].sort(
    (a, b) =>
      best[a] - best[b] || CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b),
  );

/** The same order when the players and clubs are the server's. One it found by more than the name comes last. */
export function categoryOrder(results, query) {
  const { needle, tokens } = queryParts(query);
  const best = {};
  for (const kind of CATEGORIES)
    best[kind] = Math.min(
      ...results[kind].map(
        (item) => score(answered(kind, item), needle, tokens) ?? 5,
      ),
    );
  return closestFirst(best);
}

/**
 * Effect 7 on the server's answer (/api/search ranks players and clubs itself): its order is kept, and within each
 * run of equal relevance as the site computes it (players: the relevance tiers; clubs: the score) favourites come
 * first. `items`: { id, name }.
 */
export function liftFavouriteResults(kind, items, query, favourites) {
  if (!favourites?.size || !items?.length) return items || [];
  const { needle, tokens, terms } = queryParts(query);
  const keyOf = (item) => {
    const e = answered(kind, item);
    if (kind === "players") {
      const r = relevance(e, needle, tokens, terms);
      return `${r.tier}:${r.missed}:${r.coverage}:${r.prefixes}`;
    }
    return String(score(e, needle, tokens));
  };
  return liftFavourites(items, keyOf, (item) => favourites.has(item.id));
}

const previous = { index: null, needle: "", tokens: 0, candidates: null };

export function searchIndex(index, query, { favourites = null } = {}) {
  const needle = searchText(query)
    .replace(/([a-z])((?:19|20)\d{2})\b/g, "$1 $2")
    .replace(/\s+/g, " ");
  const empty = {
    needle,
    players: [],
    clubs: [],
    competitions: [],
    total: 0,
    order: CATEGORIES,
  };
  if (!index || needle.length < 2) return empty;
  const tokens = needle.split(/[\s\-'’.]+/).filter(Boolean);
  // Typing one more letter of the same word only narrows the previous matches.
  const narrowing =
    previous.index === index &&
    previous.needle &&
    previous.tokens === tokens.length &&
    needle.startsWith(previous.needle);
  const result = { needle, total: 0 },
    candidates = {},
    best = {},
    terms = [...new Set(tokens)];
  for (const kind of CATEGORIES) {
    const source = narrowing ? previous.candidates[kind] : index[kind];
    const matched = [];
    let closest = Infinity;
    for (const item of source) {
      const s = score(item, needle, tokens);
      if (s === null) continue;
      matched.push([
        s,
        item,
        kind === "players" ? relevance(item, needle, tokens, terms) : null,
      ]);
      if (s < closest) closest = s;
    }
    candidates[kind] = matched.map(([, item]) => item);
    // What matches is decided as before (score) for every kind; players are
    // then ranked as /api/search ranks them, clubs and competitions as before.
    const set = favourites?.[kind === "players" ? "players" : "clubs"];
    matched.sort(
      kind === "players"
        ? byRelevance(set)
        : byScore(kind === "clubs" ? set : null),
    );
    result[kind] = matched.slice(0, LIMITS[kind]).map(([, item]) => item);
    // The category order still compares the closest name of each.
    best[kind] = closest;
    result[`${kind}Count`] = matched.length;
    result.total += result[kind].length;
  }
  result.order = closestFirst(best);
  previous.index = index;
  previous.needle = needle;
  previous.tokens = tokens.length;
  previous.candidates = candidates;
  return result;
}
