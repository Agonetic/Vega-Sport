-- vega:brief-lock
-- « bodo » finds Bodø (with 281). The stored search names of 057 lose their accents and keep the letters Unicode does not decompose
-- (ø, ł, ı, đ, ð, ß, æ, œ, þ). A search now compares them with these letters written out, worked out as they are read: no row is
-- rewritten (a new stored expression would write both tables again, their readers kept out meanwhile).
-- The indexes are 189's, on that text. Readers go on while they are built; the worker's writes wait: 0.4 s for 120,000 players here.
-- 189's stay for the read API of the previous Deploy. Once this Deploy's is in service nothing reads players_search_name_trgm,
-- teams_search_name_trgm and teams_search_initials any more: a later migration can drop them.
SET LOCAL lock_timeout = '3s';

-- The letters of foldSql (backend/api/src/publication.mjs) and of dashboard/shared/fold-letters.js, which folds the text typed.
-- Nearly every name is ASCII by then and is given back at once. An index keeps what this function said when it was built: another
-- letter needs another function and other indexes. No SET here: a function with a setting is called for each row, never inlined.
CREATE FUNCTION core.fold_letters(name text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN octet_length(name) = length(name) THEN name ELSE
    translate(replace(replace(replace(replace(name, 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'þ', 'th'), 'øłıđð', 'olidd') END
$$;

CREATE INDEX players_search_key_trgm ON core.players USING gin (core.fold_letters(search_name) gin_trgm_ops) WITH (fastupdate = off);
CREATE INDEX teams_search_key_trgm ON core.teams USING gin (core.fold_letters(search_name) gin_trgm_ops) WITH (fastupdate = off);
CREATE INDEX teams_initials_key ON core.teams (core.fold_letters(search_initials) text_pattern_ops);
