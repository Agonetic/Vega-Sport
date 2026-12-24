/**
 * The address of a page's share image (/api/og), in one spelling: the language is always named, French included, so the
 * image no longer depends on the visitor's cookie and the CDN keeps one copy for everyone (src/i18n/cards-server.js,
 * cardCacheHeaders).
 */
const FIRST_YEAR = 1850;

/** Two years in a row, up to the season after the current one: the only seasons a page can name. */
function isSeason(value, now) {
  const [, first, second] = /^(\d{4})\/(\d{4})$/.exec(value || "") || [];
  return (
    Number(second) === Number(first) + 1 &&
    Number(first) >= FIRST_YEAR &&
    Number(first) <= now.getUTCFullYear() + 1
  );
}

export function shareImageUrl(kind, id, season, lang, now = new Date()) {
  const params = new URLSearchParams({ kind, id });
  if (isSeason(season, now)) params.set("season", season);
  params.set("lang", lang);
  return `/api/og?${params}`;
}

/** Whether a request's address is the one above. Its season's slash may be whole: a link written by hand, or a robot
 * that reads and writes the address again. */
export function isShareImageUrl(url, address) {
  const search = address.slice(address.indexOf("?"));
  return url.search === search || url.search === search.replace("%2F", "/");
}
