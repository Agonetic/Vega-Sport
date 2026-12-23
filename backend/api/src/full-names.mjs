import { foldText, likeText, normalizedSql } from "./publication.mjs";

/**
 * The season's players stored as "J. Last" whom a full name means, for the directory and the global search. A fuller name another source
 * gave them decides: it holds the text, or it has the first name typed and goes with the whole surname; `name` is that one, folded. When no
 * player, club or competition of the season has the text, the whole surname is enough (likely, `name` null) for a player nobody names more
 * fully, or whose first name starts as typed ("ben" for Benjamin).
 */
const FULL_NAME = /^(\p{L}[\p{L}'’-]+)\s+(\S.+)$/u;
const NAMED_SQL = `/*vega:v2:players:named*/
WITH short AS MATERIALIZED (
 SELECT k.player_id,k.search_name=$2 OR starts_with(k.search_name,$2||' ') whole FROM api.player_keys k
 WHERE k.search_name LIKE $3 AND EXISTS(SELECT 1 FROM api.player_list_editions r WHERE r.season_id=$1::smallint AND r.player_id=k.player_id)
), told AS MATERIALIZED (
 SELECT s.player_id,(array_agg(f.name ORDER BY f.name LIKE $4 DESC,length(f.name),f.name)
   FILTER (WHERE f.name LIKE $4 OR s.whole AND ' '||f.name||' ' LIKE $5||' %'))[1] name,
  s.whole AND coalesce(bool_or(' '||f.name LIKE $5||'%'),true) likely
 FROM short s LEFT JOIN (SELECT n.player_id,${normalizedSql("n.name")} name FROM api.player_full_names n
   WHERE n.player_id=ANY(ARRAY(SELECT player_id FROM short))) f ON f.player_id=s.player_id
 GROUP BY s.player_id,s.whole
)
SELECT t.player_id,t.name FROM told t WHERE t.name IS NOT NULL OR (t.likely
 AND NOT EXISTS(SELECT 1 FROM told WHERE name IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM api.player_keys k WHERE k.search_name LIKE $4
   AND EXISTS(SELECT 1 FROM api.player_list_editions r WHERE r.season_id=$1::smallint AND r.player_id=k.player_id))
 AND NOT EXISTS(SELECT 1 FROM api.team_keys t WHERE t.search_name LIKE $4)
 AND NOT EXISTS(SELECT 1 FROM api.edition_keys e WHERE e.season_id=$1::smallint AND ${normalizedSql("e.league")} LIKE $4))
ORDER BY 1`;
export async function namedPlayers(read, q, seasonId) {
  const [, first, last] = foldText(q).match(FULL_NAME) ?? [];
  if (!first || seasonId == null) return [];
  const surname = last.replace(/\s+/g, " "), short = `${[...first][0]}. ${surname}`;
  return read(NAMED_SQL, [seasonId, short, `${likeText(short)}%`, `%${likeText(`${first} ${surname}`)}%`, `% ${likeText(first)}`]);
}
