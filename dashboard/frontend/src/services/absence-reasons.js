// Why a player is out, in words. Apart from team-absences.js: the names of the injuries are long, and the pages that
// only count the absent do not need them.
import { absenceLabel } from "./injury-labels.js";
import {
  absenceCompetition,
  absenceDate,
  absenceKind,
} from "./team-absences.js";

/** The reason in French; an absence the source did not class is not called an injury. */
export const absenceReason = (absence) =>
  absenceLabel(absence?.label, absence?.kind);

/** The title of an absent player's mark: why, and until when. */
export function absenceTitle(absence, asOf) {
  const reason = absenceReason(absence);
  if (absenceKind(absence) === "suspension") {
    const n = absence.matchesRemaining;
    const competition = absenceCompetition(absence);
    const where = competition ? ` en ${competition}` : "";
    return n
      ? `${reason} · ${n} match${n > 1 ? "s" : ""} à purger${where}`
      : `${reason}${where}`;
  }
  return absence.expectedReturn
    ? `${reason} · retour prévu le ${absenceDate(absence.expectedReturn, asOf)}`
    : `${reason} · retour inconnu`;
}
