/**
 * The twelve reading tools, the same for the site's assistant and for the MCP server. Each reads Agonetic's public API
 * with the reader's own pass and gives a short answer. Nothing here writes, and none takes an address, a path or SQL.
 *
 * Left out of every tool on purpose (FAILURE_MODES.md, section 6): bookmakers' odds, Transfermarkt's values, contracts,
 * transfers and injuries, football-data.co.uk's archives, UEFA's and FIFA's coefficients, photos and crests, the
 * operators' routes, and any read in bulk.
 */
import { z } from "zod";
import { ReadRefusal } from "./api.mjs";
import { rechercher } from "./search.mjs";
import { fiche_joueur, meilleurs_joueurs } from "./players.mjs";
import { classement, fiche_club, fiche_selection } from "./teams.mjs";
import { calendrier, match, prevision_match } from "./matches.mjs";
import { ballon_or, classement_agonetic, prevision_saison } from "./rankings.mjs";
import { ToolRefusal } from "./scope.mjs";

// The order is part of the prompt's cached prefix: a new tool goes at the end.
export const TOOLS = Object.freeze({
  rechercher,
  fiche_joueur,
  fiche_club,
  fiche_selection,
  match,
  calendrier,
  classement,
  classement_agonetic,
  meilleurs_joueurs,
  prevision_match,
  prevision_saison,
  ballon_or,
});

/** A tool's input as JSON Schema. */
export function inputSchemaOf(tool) {
  const { $schema: _, ...schema } = z.toJSONSchema(tool.input, { io: "input" });
  return schema;
}

const PLANS = { 1: "gratuite", 2: "Plus", 3: "Pro", 4: "Fondateur" };
const REFUSALS = {
  not_found: () => ({ erreur: "Agonetic n'a pas cette donnée." }),
  invalid: () => ({ erreur: "Demande refusée : vérifier les identifiants et les filtres." }),
  busy: () => ({ erreur: "Donnée momentanément indisponible. Réessayer dans un instant." }),
  reserved: ({ level }) => ({ erreur: `Donnée réservée à l'offre ${PLANS[level] ?? "supérieure"}.`, reserve: true }),
};

/**
 * Runs one tool: `{ ok, value }`, `value` being what the model reads, a refusal included. Only a fault of our own
 * code or a cancelled question is thrown. `context`: { read, catalogue, today, redistributes }.
 */
export async function runTool(name, input, context) {
  if (!Object.hasOwn(TOOLS, name)) return { ok: false, value: { erreur: "Outil inconnu." } };
  const tool = TOOLS[name];
  const parsed = tool.input.safeParse(input);
  if (!parsed.success)
    return { ok: false, value: { erreur: "Paramètres invalides.", details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "entrée"} : ${i.message}`) } };
  try {
    return { ok: true, value: await tool.run(parsed.data, context) };
  } catch (error) {
    if (error instanceof ToolRefusal) return { ok: false, value: { erreur: error.message, ...error.details } };
    if (error instanceof ReadRefusal) return { ok: false, value: REFUSALS[error.kind](error) };
    throw error;
  }
}
