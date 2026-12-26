/**
 * A report of a player, a club or a match (/rapport/?id=…), shared by the page and the
 * server's images (src/server/report-cards.jsx): the titles, the addresses of the report
 * and of its images, and the file names. The text of the thread on X is
 * localizeReportThread's (src/i18n/details-client.js).
 */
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
 * The numbers of the images a report can fill: six, but a match to come has only itself and its forecast, and a
 * goalkeeper or a player without a level has no profile by phase of play. No empty image goes out under a professional's name.
 */
export function reportImages(report) {
  if (report.kind === "match" && report.match.home.score == null)
    return report.before ? [1, 5] : [1];
  return [1, 2, 3, 4, 5, 6].filter(
    (n) =>
      n !== 3 || report.kind !== "player" || report.power?.phases?.length > 0,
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

/** « PSG 2–1 Nice », « PSG – Nice » before the match. */
export const reportMatchTitle = (m) =>
  m.home.score == null
    ? `${m.home.name} – ${m.away.name}`
    : `${m.home.name} ${m.home.score}–${m.away.score ?? ""} ${m.away.name}`;
