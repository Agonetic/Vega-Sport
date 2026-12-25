/**
 * A report of a player, a club or a match (/rapport/?id=…), shared by the page and the
 * server's images (src/server/report-cards.jsx): the titles, the addresses of the report
 * and of its images, the file names and the text of the thread on X.
 */
import { matchGradeForDisplay } from "./grades.js";
import { SITE_HOST } from "../brand-config.js";

export const REPORT_TITLES = {
  player: [
    "Le joueur",
    "La saison en chiffres",
    "Profil par phase de jeu",
    "Match par match",
    "Valeur marchande",
    "Ses meilleurs matchs",
  ],
  club: [
    "Le club",
    "La forme",
    "xG pour et contre",
    "Les meilleurs joueurs",
    "La fin de saison",
    "À venir",
  ],
  match: [
    "Le match",
    "Les statistiques",
    "Probabilité de victoire",
    "Les meilleures notes",
    "Avant le match",
    "Le joueur du match",
  ],
};

export { reportImageUrl, reportUrl } from "./report-urls.js";

/**
 * The numbers of the images a report can fill: six, but a match to come has only itself and its forecast, and a player
 * whose phases of play were not read has no profile. No empty image goes out under a professional's name.
 */
export function reportImages(report) {
  if (report.kind === "match" && report.match.home.score == null)
    return report.before ? [1, 5] : [1];
  return [1, 2, 3, 4, 5, 6].filter(
    (n) =>
      n !== 3 || report.kind !== "player" || report.power?.blocks?.length > 0,
  );
}

export function reportSlug(report) {
  const name = (report?.title || "rapport")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `vega-${name || "rapport"}`;
}

const fr = (value, digits = 0) =>
  value == null
    ? "—"
    : Number(value).toLocaleString("fr-FR", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });

/** « PSG 2–1 Nice », « PSG – Nice » before the match. */
export const reportMatchTitle = (m) =>
  m.home.score == null
    ? `${m.home.name} – ${m.away.name}`
    : `${m.home.name} ${m.home.score}–${m.away.score ?? ""} ${m.away.name}`;

/** The text that goes with the images: a few facts, then the site's address. */
export function reportThread(report) {
  if (!report) return "";
  let text = "";
  const count = reportImages(report).length;
  const inImages = count > 1 ? `en ${count} images` : "en une image";
  if (report.kind === "player") {
    const p = report.player,
      s = report.seasonStats,
      power = report.power;
    text =
      `${p.name}${p.team ? ` (${p.team.name})` : ""} ${inImages}. ` +
      (power?.score != null
        ? `Score Agonetic ${fr(power.score)}/100, ${power.rank}e du classement. `
        : "") +
      `${fr(s.totals.goals)} but${s.totals.goals > 1 ? "s" : ""} et ${fr(s.totals.assists)} passe${s.totals.assists > 1 ? "s" : ""} décisive${s.totals.assists > 1 ? "s" : ""} en ${s.matches} matchs cette saison.`;
  } else if (report.kind === "club") {
    const r = report.record,
      power = report.power,
      o = report.outlook;
    text =
      `${report.club.name} ${inImages}. ` +
      (power?.score != null
        ? `Score Agonetic ${fr(power.score)}/100, ${power.rank}e du Power Ranking. `
        : "") +
      `${r.wins} victoires, ${r.draws} nuls, ${r.losses} défaites cette saison.` +
      (o ? ` ${fr(o.title)} % de chances de titre selon nos simulations.` : "");
  } else {
    const m = report.match,
      best = report.playerOfMatch;
    text =
      `${reportMatchTitle(m)} ${inImages}.` +
      (report.xg
        ? ` xG ${fr(report.xg.home, 2)}–${fr(report.xg.away, 2)}.`
        : "") +
      (best
        ? ` Joueur du match : ${best.name}, ${fr(matchGradeForDisplay(best))}/100.`
        : "");
  }
  return `${text}\n${SITE_HOST}`;
}
