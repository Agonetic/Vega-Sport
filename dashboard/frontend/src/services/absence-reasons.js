// Why a player is out, in words. Apart from team-absences.js: the names of the injuries are long, and the pages that
// only count the absent do not need them.
import { absenceLabel } from "./injury-labels.js";

/** The reason in French; an absence the source did not class is not called an injury. */
export const absenceReason = (absence) =>
  absenceLabel(absence?.label, absence?.kind);
