/**
 * GET /api/search — players and clubs of a season by name, same parameters and same
 * response as relational-discovery.js on main.
 *
 * A player is found by a name containing every term (the terms may also match his
 * team or league in the season), or by a curated alias equal to a term; a club by
 * its name or its initials. Only players and clubs present in the season are returned
 * (six and four, with a "has more" flag). Differences with the legacy read: aliases come
 * from core.entity_names; a club's main edition is the one where it played most matches;
 * players are ranked by how well their name answers the terms, not by its first letters.
 *
 * Players, most relevant first, judged on their names and aliases alone (the season
 * decides who is shown, never in which order):
 *  0. the exact name, word for word (accents, case and separators aside), or an alias
 *     typed whole ("cr7");
 *  1. every term a whole word of the name or an alias, wherever it stands ("messi":
 *     Lionel Messi, Messi Bouli, Rayane Messi);
 *  2. every term in the name: the larger share of the words they fall in first ("messi"
 *     is 5/7 of Messias, 5/8 of Messineo), then the more terms beginning their word;
 *  3. terms left to the team or the league: the fewest first, then as in 2.
 * A player stored as "J. Last" whose fuller name answers (full-names.mjs) is judged on that name. One nobody names more fully is a
 * guess (tier 4), given only when no other player answers.
 * Then the name, then the id. A player's rank in the response is 0, 1, or 2 for the rest
 * (2 to 4). Clubs: 0 exact name or initials, 1 prefix, 2 other.
 */
import { createHash } from "node:crypto";
import { inEuropeFocus } from "../../../../dashboard/shared/competition-scope.js";
import { namedPlayers } from "../full-names.mjs";
import { matchesEtag, reject, send, validateParams } from "../http.mjs";

const LIMITS = { players: 6, clubs: 4 };
const normalized = (value) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
// Players and clubs are compared on their stored search names (057): the same folding.
const textSql = (column) => `regexp_replace(normalize(lower(${column}),NFD),'[̀-ͯ]','','g')`;
// What separates two words of a query (JavaScript's white space, the hyphen, both
// apostrophes and the dot); then the same characters one by one, which the SQL turns
// into spaces to cut a name into the same words as the terms.
export const WORD_SPLIT = /[\s\-'’.]+/;
export const WORD_SEPARATORS =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff-'’.";
// v2: players ranked by relevance (an answer kept under v1 had the prefix order). v3: those stored as "J. Last" answer their full name.
const searchTag = (version, season, needle) =>
  `W/"search-v3-${createHash("sha256").update(JSON.stringify([version, season, needle])).digest("hex")}"`;

// $1 needle, $2 season, $3 %needle%, $4 needle%, $5 %term% patterns, $6 terms, $7 the
// season's id (bound, so only that season's partitions are planned and read), $8 the
// needle's words in order, $9 WORD_SEPARATORS, $10 as many spaces.
//
// A short needle matches thousands of names and the season holds a million appearances,
// so the season is read as little as possible:
//  - a term never holds a separator, so it matches "name team league" exactly when it
//    matches one of the three. What a candidate's own name and aliases leave unmatched
//    (missing) can only be matched by a club or a league: the clubs and the season's
//    editions each term names are found once (term_teams, term_leagues), by name;
//  - a candidate whose missing terms no club and no league name is dropped without
//    reading the season; the others are checked on their appearances' ids
//    (api.player_match_keys): the club first, the match's edition only when a league
//    names a term;
//  - the candidates are sorted first (relevance, name), then checked in that order, and
//    the check stops at the seventh that passes. The inner ORDER BY ... OFFSET 0 keeps the
//    sorted list as it is (PostgreSQL does not merge it into the outer query), and the
//    CASE is evaluated per row, in order.
//
// A candidate's relevance is read on his name alone, in the scan: its words (w), and for
// each term (t) its fit, the best word holding it as 2 × the word's length + 1 when the
// term does not begin it (a whole word is 2 × the term's length; an alias equal to the
// term counts as one; none when the term is missing). The subqueries end with OFFSET 0 so
// that each is computed once per candidate and term, not once per use. Every step of the
// order (candidates, those kept, the seven, the response) sorts on the same keys: tier,
// missed (terms left to the context), coverage (the terms' letters over their words'),
// prefixes (terms beginning their word), the name, and the public id once it is known.
// The scan lists those keys before the name: thousands of candidates are sorted on them,
// and behind a text column each comparison would walk the row to find them (measured on
// 40,000 names: "an" in 96 ms instead of 120, the same order).
//
// full: the players a full name means, $14 their ids and $15 the names they are judged on (null: a guess). Without any, which is every
// other search, the statement does not mention them. At equal relevance they follow those shown under the name typed: a millionth of
// coverage, less than any two shares of a name differ by.
//
// Judging a name costs ten times what reading it costs, and only seven are shown. The names are first put in steps that need no
// judgement (step): every term a whole word, then (a term alone, $12 and $13) that word one or two letters longer, then the others with
// every term, then those that leave one, two, ... terms to the season. A step never holds a player who comes before one of a step above,
// so the sort on (step, the order above) is an incremental one and the names of a step are judged only while seven players are still
// wanted. What a name leaves unmatched is a mask (missing, one bit a term); a mask that no club and no league of the season answer
// together drops its name at once (answerable). $11 a term as a whole word.
const SEPARATOR = `[${WORD_SEPARATORS.replace("-", "")}-]`, LETTER = SEPARATOR.replace("[", "[^");
const inWord = (term) => term.replace(/[\\^$*+?()[\]{}|]/g, "\\$&"), word = (forms) => `(^|${SEPARATOR})(${forms})($|${SEPARATOR})`;
const MAX_TERMS = 8, BITS = Array.from({ length: MAX_TERMS }, (_, i) => i);
const searchSql = (full) => {
  const judged = full ? "coalesce(f.name,k.search_name)" : "k.search_name";
  const guess = "f.player_id IS NOT NULL AND f.name IS NULL";
  const judgement = full
    ? `CASE WHEN p.guess THEN 4 ELSE r.tier END AS tier,bit_count(p.missing::bit(${MAX_TERMS})) AS missed,
    r.coverage-p.fuller::int*1e-6 AS coverage,r.prefixes,p.player_id,p.name AS label,p.missing`
    : `r.tier,bit_count(p.missing::bit(${MAX_TERMS})) AS missed,r.coverage,r.prefixes,p.player_id,p.name AS label,p.missing`;
  return `/*vega:v2:search*/
WITH alias_hits AS MATERIALIZED (
 SELECT DISTINCT a.player_id,x.pattern FROM api.player_search_aliases a
 CROSS JOIN LATERAL unnest($6::text[],$5::text[]) AS x(term,pattern)
 WHERE x.term=ANY(string_to_array(a.search_aliases,' '))
), term_teams AS MATERIALIZED (
 SELECT x.pattern,t.team_id,1<<(x.n::int-1) AS bit FROM unnest($5::text[]) WITH ORDINALITY AS x(pattern,n) JOIN api.team_keys t ON t.search_name LIKE x.pattern
), term_leagues AS MATERIALIZED (
 SELECT x.pattern,e.competition_season_id,1<<(x.n::int-1) AS bit FROM unnest($5::text[]) WITH ORDINALITY AS x(pattern,n)
 JOIN api.edition_keys e ON e.season_id=$7::smallint AND ${textSql("e.league")} LIKE x.pattern
), answerable AS MATERIALIZED (
 SELECT DISTINCT m.mask FROM (SELECT DISTINCT t.mask|l.mask AS mask
   FROM (SELECT 0 AS mask UNION SELECT bit_or(bit) FROM term_teams GROUP BY team_id) t
   CROSS JOIN (SELECT 0 AS mask UNION SELECT bit_or(bit) FROM term_leagues GROUP BY competition_season_id) l) c
 JOIN generate_series(0,(1<<cardinality($5::text[]))-1) AS m(mask) ON m.mask & ~c.mask=0
), player_candidates AS MATERIALIZED (
 SELECT c.player_id,k.public_id AS id,c.label AS name,k.image_url,least(c.tier,2) AS rank,c.tier,c.missed,c.coverage,c.prefixes FROM (
  SELECT n.player_id,n.label,n.step,n.tier,n.missed,n.coverage,n.prefixes FROM (
   SELECT p.step,${judgement}
   FROM (
    SELECT k.player_id,k.name,${judged} AS judged,${full ? `${guess} AS guess,f.player_id IS NOT NULL AS fuller,CASE WHEN ${guess} THEN 0 ELSE m.missing END AS missing` : "m.missing"},
     CASE ${full ? `WHEN ${guess} THEN 99 ` : ""}WHEN cardinality($5::text[])-m.missed=1 THEN 4*m.missed+CASE
        WHEN ${judged} ~ ($11::text[])[m.held] OR (k.player_id,($5::text[])[m.held]) IN (SELECT player_id,pattern FROM alias_hits) THEN 0
        WHEN ${judged} ~ $12::text THEN 1 WHEN ${judged} ~ $13::text THEN 2 ELSE 3 END
      WHEN m.missing<>0 THEN 4*m.missed WHEN ${judged} ~ ALL($11::text[]) THEN 0
      WHEN k.player_id IN (SELECT player_id FROM alias_hits) THEN (SELECT CASE WHEN bool_and(${judged} ~ x.whole OR (k.player_id,x.pattern) IN (SELECT player_id,pattern FROM alias_hits)) THEN 0 ELSE 3 END
        FROM unnest($5::text[],$11::text[]) AS x(pattern,whole))
      ELSE 3 END AS step
    FROM (SELECT player_id,name,search_name FROM api.player_keys WHERE search_name LIKE ANY($5::text[])
     UNION ALL
     SELECT player_id,name,search_name FROM api.player_keys WHERE player_id IN (SELECT player_id FROM alias_hits${full ? " UNION SELECT unnest($14::int[])" : ""})
      AND (search_name LIKE ANY($5::text[])) IS NOT TRUE) k${full ? " LEFT JOIN unnest($14::int[],$15::text[]) AS f(player_id,name) ON f.player_id=k.player_id" : ""}
    CROSS JOIN LATERAL (SELECT ${BITS.map((i) => `coalesce((coalesce(${judged},'') NOT LIKE ($5::text[])[${i + 1}])::int*${1 << i},0)`).join("+")} AS missing OFFSET 0) b
    CROSS JOIN LATERAL (SELECT a.missing,bit_count(a.missing::bit(${MAX_TERMS}))::int AS missed,
      bit_count((((1<<cardinality($5::text[]))-1& ~a.missing)-1)::bit(32))::int+1 AS held FROM (SELECT CASE WHEN b.missing<>0 AND k.player_id IN (SELECT player_id FROM alias_hits)
      THEN b.missing & ~(SELECT bit_or(1<<(x.n::int-1)) FROM unnest($5::text[]) WITH ORDINALITY AS x(pattern,n) WHERE (k.player_id,x.pattern) IN (SELECT player_id,pattern FROM alias_hits))
      ELSE b.missing END AS missing OFFSET 0) a OFFSET 0) m
    WHERE (${full ? `(${guess}) OR ` : ""}m.missing=0 OR m.missing IN (SELECT mask FROM answerable))
    ORDER BY step OFFSET 0) p
   CROSS JOIN LATERAL (SELECT array_remove(string_to_array(translate(p.judged,$9,$10),' '),'') AS words OFFSET 0) w
   CROSS JOIN LATERAL (
    SELECT CASE WHEN p.judged=$1 OR w.words=$8::text[] OR (cardinality($8::text[])=1 AND bool_or(t.alias)) THEN 0
      WHEN bool_and(coalesce(t.fit=2*length(t.term),false)) THEN 1 WHEN bool_and(t.fit IS NOT NULL) THEN 2 ELSE 3 END AS tier,
     coalesce(sum(length(t.term)) FILTER (WHERE t.fit IS NOT NULL)::float8/sum(t.fit/2),0) AS coverage,
     count(*) FILTER (WHERE t.fit%2=0) AS prefixes
    FROM (SELECT u.term,u.pattern,u.alias,CASE WHEN u.alias THEN 2*length(u.term) WHEN p.judged LIKE u.pattern
       THEN coalesce((SELECT min(2*length(y)+(strpos(y,u.term)>1)::int) FROM unnest(w.words) AS y WHERE strpos(y,u.term)>0),
         2*length(p.judged)+1) END AS fit
     FROM (SELECT x.term,x.pattern,(p.player_id,x.pattern) IN (SELECT player_id,pattern FROM alias_hits) AS alias
       FROM unnest($6::text[],$5::text[]) AS x(term,pattern) OFFSET 0) u OFFSET 0) t) r
   ORDER BY step,tier,missed,coverage DESC,prefixes DESC,label OFFSET 0) n
  WHERE CASE
   WHEN n.missing=0 THEN (SELECT true FROM api.player_match_keys a
     WHERE a.player_id=n.player_id AND a.season_id=$7::smallint LIMIT 1)
   ELSE (SELECT true FROM api.player_match_keys a
     WHERE a.player_id=n.player_id AND a.season_id=$7::smallint
     AND (NOT EXISTS (SELECT 1 FROM unnest($5::text[]) WITH ORDINALITY AS term(pattern,n)
         WHERE n.missing>>(term.n::int-1)&1=1 AND ((term.pattern,a.team_id) IN (SELECT pattern,team_id FROM term_teams)) IS NOT TRUE)
       OR (n.missing&(SELECT coalesce(bit_or(bit),0) FROM term_leagues)<>0 AND NOT EXISTS (SELECT 1 FROM unnest($5::text[]) WITH ORDINALITY AS term(pattern,n)
         WHERE n.missing>>(term.n::int-1)&1=1 AND ((term.pattern,a.team_id) IN (SELECT pattern,team_id FROM term_teams)) IS NOT TRUE
           AND ((term.pattern,a.competition_season_id) IN (SELECT pattern,competition_season_id FROM term_leagues)) IS NOT TRUE)))
     LIMIT 1)
   END
  ORDER BY n.step,n.tier,n.missed,n.coverage DESC,n.prefixes DESC,n.label FETCH FIRST 7 ROWS WITH TIES) c
 JOIN api.player_keys k ON k.player_id=c.player_id
 ORDER BY c.tier,c.missed,c.coverage DESC,c.prefixes DESC,c.label,k.public_id LIMIT 7
), players AS (
 SELECT c.id,c.rank,c.tier,c.missed,c.coverage,c.prefixes,c.name,c.image_url,a.team,a.league_id,a.league,a.country
 FROM player_candidates c
 CROSS JOIN LATERAL (SELECT a.team,a.league_id,a.league,a.country FROM api.player_appearances a
   WHERE a.player_id=c.player_id AND a.season_id=$7::smallint
   ORDER BY a.date DESC NULLS LAST,a.kickoff_at DESC NULLS LAST,a.match_id DESC LIMIT 1) a
), club_names AS MATERIALIZED (
 SELECT t.team_id,t.public_id AS id,t.name,t.image_url,t.country,
 CASE WHEN t.search_name=$1 OR t.search_initials=$1 THEN 0 WHEN t.search_name LIKE $4 THEN 1 ELSE 2 END AS rank
 FROM api.team_keys t
 WHERE t.search_name LIKE $3 OR t.search_initials LIKE $4
), preferred_clubs AS MATERIALIZED (
 SELECT c.* FROM club_names c WHERE c.rank<2 AND EXISTS (SELECT 1 FROM api.team_editions e WHERE e.team_id=c.team_id AND e.season=$2)
 ORDER BY c.rank,c.name,c.id LIMIT 5
), other_clubs AS MATERIALIZED (
 SELECT c.* FROM club_names c WHERE c.rank=2 AND EXISTS (SELECT 1 FROM api.team_editions e WHERE e.team_id=c.team_id AND e.season=$2)
 ORDER BY c.name,c.id LIMIT (SELECT 5-count(*) FROM preferred_clubs)
), clubs AS (
 SELECT c.id,c.rank,c.name,c.image_url,c.country,e.league_id,e.league,e.league_country
 FROM (SELECT * FROM preferred_clubs UNION ALL SELECT * FROM other_clubs) c
 CROSS JOIN LATERAL (SELECT e.league_id,e.league,e.league_country FROM api.team_editions e
   WHERE e.team_id=c.team_id AND e.season=$2 ORDER BY e.matches DESC,e.league_id LIMIT 1) e
)
SELECT g.generation::text AS version,
 coalesce((SELECT json_agg(p ORDER BY p.tier,p.missed,p.coverage DESC,p.prefixes DESC,p.name,p.id) FROM players p),'[]'::json) AS players,
 coalesce((SELECT json_agg(t ORDER BY t.rank,t.name,t.id) FROM clubs t),'[]'::json) AS clubs
FROM api.publication g`;
};
const SEARCH = searchSql(false), SEARCH_FULL_NAMES = searchSql(true);

function result(rows, kind) {
  return rows.slice(0, LIMITS[kind]).map((row) => ({
    kind,
    id: row.id,
    name: row.name,
    imageUrl: row.image_url,
    meta: (kind === "players" ? row.team : row.league) || "",
    outside: !inEuropeFocus({ id: row.league_id, name: row.league, country: row.league_country || row.country }),
    rank: Number(row.rank),
  }));
}

export function createSearchRoute(read) {
  return async (req, path, params) => {
    if (path !== "/api/search") return null;
    if (!["GET", "HEAD"].includes(req.method)) reject(405, "Méthode non autorisée.");
    validateParams(params, ["q", "season"]);
    const raw = params.get("q") || "",
      season = params.get("season");
    if (raw.length > 100 || /[\u0000-\u001f\u007f]/.test(raw) || !/^\d{4}(?:\/\d{4})?$/.test(season || "")) reject(400, "Recherche invalide.");
    const needle = normalized(raw);
    if (needle.length < 2) return send(req, { players: [], clubs: [], playersHasMore: false, clubsHasMore: false }, 200);
    const words = needle.split(WORD_SPLIT).filter(Boolean);
    const terms = [...new Set(words)];
    if (terms.length > MAX_TERMS) reject(400, "La recherche accepte huit termes au maximum.");
    // The season's id is resolved before the search and bound: a season the database does
    // not know has no player (null matches no partition).
    const [state] = await read(
      "SELECT (SELECT generation::text FROM api.publication) AS version,(SELECT k.season_id FROM api.season_keys k WHERE k.season=$1) AS season_id",
      [season],
    );
    if (state?.version == null) reject(503, "Catalogue indisponible.");
    const conditional = req.headers.get("if-none-match");
    if (req.method === "HEAD" || conditional) {
      const etag = searchTag(state.version, season, needle);
      if (req.method === "HEAD" || matchesEtag(conditional, etag)) return send(req, null, 200, { etag, ttl: 240, maxBytes: 32 * 1024 });
    }
    const escape = (value) => value.replace(/[\\%_]/g, "\\$&"), only = inWord(terms[0] ?? "");
    const full = await namedPlayers(read, needle, state.season_id);
    const [row] = await read(full.length ? SEARCH_FULL_NAMES : SEARCH, [
      needle,
      season,
      `%${escape(needle)}%`,
      `${escape(needle)}%`,
      terms.map((t) => `%${escape(t)}%`),
      terms,
      state.season_id,
      words,
      WORD_SEPARATORS,
      " ".repeat(WORD_SEPARATORS.length),
      terms.map((term) => word(inWord(term))),
      // Among several terms one letter more is not the same share of each: these two steps are those of a term alone.
      terms.length === 1 ? word(`${LETTER}${only}|${only}${LETTER}`) : null,
      terms.length === 1 ? word(`${LETTER}{2}${only}|${LETTER}${only}${LETTER}|${only}${LETTER}{2}`) : null,
      ...(full.length ? [full.map((player) => player.player_id), full.map((player) => player.name)] : []),
    ]);
    if (row?.version == null) reject(503, "Catalogue indisponible.");
    // Guesses come last: given alone, or not at all.
    const sure = row.players.filter((player) => player.tier < 4), players = sure.length ? sure : row.players;
    const body = {
      players: result(players, "players"),
      clubs: result(row.clubs, "clubs"),
      playersHasMore: players.length > LIMITS.players,
      clubsHasMore: row.clubs.length > LIMITS.clubs,
      generation: row.version,
      season,
    };
    return send(req, body, 200, { etag: searchTag(row.version, season, needle), ttl: 240, maxBytes: 32 * 1024 });
  };
}
