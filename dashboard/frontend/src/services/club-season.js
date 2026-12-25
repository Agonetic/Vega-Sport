/**
 * The season of a club that plays a calendar-year one. From January to June the site is on 2026/2027 while Palmeiras plays 2027, filed under
 * 2027/2028: the manifest names the clubs already playing there (`clubsAhead`, backend/api/src/routes/system.mjs). Without it, every season
 * below is the one given. docs/audits/2026-12-25/FAILURE_MODES_CLUB_CALENDAR_YEAR.md.
 */

/** The season a club's page opens on, for a visitor on `season`. A past season is kept. */
export function clubSeason(manifest, id, season) {
  const ahead = manifest?.clubsAhead,
    site = manifest?.defaultSeason;
  if (!ahead || (season !== site && season !== ahead.season)) return season;
  return ahead.clubs.includes(id) ? ahead.season : site;
}

/** The season a page shows: the address's, else the one remembered for the page or the site's, by the club when it is one's (`club`). */
export function pageSeason(manifest, { asked, remembered, club }) {
  const valid = (value) => manifest?.seasons.some((s) => s.id === value);
  if (valid(asked)) return asked;
  const season = valid(remembered) ? remembered : manifest?.defaultSeason;
  return club ? clubSeason(manifest, club, season) : season;
}

/** Whether a page's season is remembered for the next one: not the one its club alone is on. */
export function keepsSeason(manifest, { club, season }) {
  return !(club && season === manifest?.clubsAhead?.season);
}

/**
 * The season a link carries, from a page on `season` (`club`: the one whose page is open). Another club opens on its own season, a list on
 * the site's; a season the visitor chose for the open club stays.
 */
export function linkSeason(manifest, { season, page, id, club }) {
  const ahead = manifest?.clubsAhead;
  if (!ahead || (club && clubSeason(manifest, club, season) !== season))
    return season;
  if (id) return page === "/clubs" ? clubSeason(manifest, id, season) : season;
  return club && season === ahead.season ? manifest.defaultSeason : season;
}

/**
 * The club's own ground: that of its last home match in its league. A final on neutral ground names a « home »
 * side too (PSG in Qatar, 16 Dec 2026); without a league match, the last home match.
 */
export function clubGround(rows, league) {
  const home = rows.filter((row) => row.side === "home" && row.match.stadium);
  return (
    (home.findLast((row) => row.match.leagueId === league?.id) || home.at(-1))
      ?.match.stadium ?? null
  );
}
