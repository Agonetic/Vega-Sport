/**
 * What the clubs' board and the first rows of it in the page's HTML (server/first-clubs.js) have in common: the rows,
 * their order and the texts, so that nothing changes when the whole board arrives.
 */
import { PREFERENCES_KEY } from "../../../shared/competition-scope.js";

export const firstClubsKey = (season) => `clubs:first:${season}`;

/** The texts of the table that come with the club's longer texts, which the browser reads after the page. */
export const CLUB_TABLE_TEXTS = [
  "club.standings.compFallback",
  "club.standings.colPos",
  "club.standings.colPlayed",
  "club.metric.ppm",
  "club.metric.xg",
  "club.metric.xga",
  "club.style.colWdl",
];

/** The European pool's clubs with their Club Force (`ranking`: the rows of the clubs' power ranking). */
export function ratedClubs(clubs, ranking) {
  const scores = new Map(ranking?.map((row) => [row.teamId, row.score]));
  return clubs.map((club) => ({ ...club, score: scores.get(club.id) }));
}

/** Sorts in place: a club without the value last, then the place in the league. */
export function sortClubs(rows, sort, direction) {
  const value = (club) => (sort === "score" ? club.score : club.values[sort]);
  return rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return (
      (x == null) - (y == null) ||
      (x != null && direction * (x - y)) ||
      (a.leaguePosition ?? 0) - (b.leaguePosition ?? 0)
    );
  });
}

/**
 * Runs in the page's HTML, before its code. A visitor who opens the page on something else (another view or season, a
 * country of their own, their saved clubs) keeps the skeleton: the rows would give way to theirs a moment later. So does
 * everyone once the page is too old (`until`).
 */
export const firstClubsScript = (season, until) =>
  `try{var g=function(s,k){return JSON.parse(s.getItem(k)||"null")||{}},p=g(localStorage,${JSON.stringify(PREFERENCES_KEY)}),r=g(localStorage,"statarena.research.v1"),d=${JSON.stringify(season)},s=g(sessionStorage,"statarena:page-seasons:v1")["/clubs"]||p.defaultSeason;if(Date.now()>${Number(until)}||/[?&](clubsView|clubTeam|season|id|v)=./.test(location.search)||/^[A-Z]{3}$/.test(p.homeCountry)||s&&s!==d||(r.lists||[]).some(function(l){return(l.entries||[]).some(function(e){return e.kind==="clubs"})}))document.documentElement.dataset.ownClubs=""}catch{}`;
