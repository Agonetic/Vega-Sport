/** The inputs several tools share. Their descriptions are what the model reads. */
import { z } from "zod";
import { ROWS_MAX } from "./shape.mjs";

const id = (letter, what) => z.string().regex(new RegExp(`^${letter}_(?:[A-Za-z0-9]{6}|v\\d{7})$`)).describe(what);
export const playerId = id("p", "Identifiant du joueur (p_…), donné par rechercher");
export const clubId = id("t", "Identifiant du club (t_…), donné par rechercher");
export const matchId = id("m", "Identifiant du match (m_…), donné par calendrier, fiche_club ou fiche_selection");
export const season = z.string().regex(/^\d{4}(?:[/-]\d{2,4})?$/).optional().describe("Saison, par exemple 2026/2027 ; sans elle, la saison en cours");
export const competition = z.string().trim().min(2).max(60).describe("Nom ou identifiant (l_…) de la compétition, par exemple « Ligue 1 »");
export const day = z.iso.date();
export const limit = z.int().min(1).max(ROWS_MAX).optional().describe(`Nombre de lignes, ${ROWS_MAX} au plus`);
export const page = z.int().min(1).max(50).optional().describe("Page suivante de la même liste, à partir de 1");
