/**
 * What a tool hands to the model: a few useful fields under plain French names, never a raw answer (a club's season
 * weighs 330 KB) and never a photo, a crest or a provider's address.
 */
import { nationalTeamLabel } from "../../../../dashboard/frontend/src/services/national-flags.js";

/** The most rows any tool gives. */
export const ROWS_MAX = 20;

/** The object without its empty fields. */
export function clean(object) {
  return Object.fromEntries(
    Object.entries(object).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length) && !(v?.constructor === Object && !Object.keys(v).length)),
  );
}
export const round = (value, digits = 1) => (Number.isFinite(value) ? Math.round(value * 10 ** digits) / 10 ** digits : null);
export const percent = (share) => (Number.isFinite(share) ? Math.round(share * 1000) / 10 : null);
export const sum = (rows, key) => {
  const known = rows.map((r) => r[key]).filter(Number.isFinite);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/** The site's own pages: a path, which the site opens in the reader's language and the MCP server completes with its address. */
const pageOf = (path) => (id, season) => `${path}?id=${id}${season ? `&season=${season}` : ""}`;
export const pages = {
  player: pageOf("/joueurs/"),
  club: pageOf("/clubs/"),
  match: (id) => pageOf("/matchs/")(id),
  competition: pageOf("/competitions/"),
  nation: (id) => pageOf("/nations/")(id),
};

const STATUS = { finished: "terminé", not_started: "à venir", in_play: "en cours", suspended: "interrompu", postponed: "reporté", canceled: "annulé", awarded: "gagné sur tapis vert" };
export const statusOf = (status) => STATUS[status] ?? status;

const score = (home, away, homePenalties, awayPenalties) =>
  Number.isFinite(home) && Number.isFinite(away) ? `${home}-${away}${Number.isFinite(homePenalties) && Number.isFinite(awayPenalties) ? ` (t.a.b. ${homePenalties}-${awayPenalties})` : ""}` : null;

/** One match of a list, from /api/fixtures' own row. */
export function fixtureOf(m) {
  return clean({
    match: m.id,
    date: m.date,
    heure_utc: m.time_utc?.slice(11, 16),
    competition: m.league?.name,
    journee: m.round_name,
    domicile: m.home_team?.name,
    exterieur: m.away_team?.name,
    score: score(m.score_home, m.score_away, m.score_penalty_home, m.score_penalty_away),
    statut: statusOf(m.status),
    page: m.id && pages.match(m.id),
  });
}

/** One match of a national team, its sides under their French names. */
export function nationMatchOf(m) {
  return clean({
    match: m.id,
    date: m.date,
    competition: m.competition,
    tour: m.round,
    domicile: nationalTeamLabel(m.home?.name),
    exterieur: nationalTeamLabel(m.away?.name),
    score: score(m.homeScore, m.awayScore, m.homePenalties, m.awayPenalties),
    statut: statusOf(m.status),
    page: m.id && pages.match(m.id),
  });
}

/** W/D/L of the finished matches of one side; `side(match)` says which. */
export function recordOf(matches, side) {
  const out = { joues: 0, victoires: 0, nuls: 0, defaites: 0, buts_pour: 0, buts_contre: 0 };
  for (const m of matches) {
    const [own, other] = side(m);
    if (!Number.isFinite(own) || !Number.isFinite(other)) continue;
    out.joues += 1;
    out.buts_pour += own;
    out.buts_contre += other;
    out[own > other ? "victoires" : own < other ? "defaites" : "nuls"] += 1;
  }
  return out;
}
