import { z } from "zod";
import { nationalTeamLabel } from "../../../../dashboard/frontend/src/services/national-flags.js";
import { nationOf, seasonOf, fold } from "./scope.mjs";
import { clean, pages } from "./shape.mjs";
import { season } from "./inputs.mjs";

export const rechercher = {
  title: "Rechercher",
  description:
    "Trouve l'identifiant d'un joueur, d'un club, d'une sélection ou d'une compétition à partir de son nom. À appeler avant fiche_joueur et fiche_club, qui demandent un identifiant. Un nom à la fois, sans phrase.",
  input: z.strictObject({ texte: z.string().trim().min(2).max(80).describe("Nom cherché, par exemple « Mbappé » ou « Marseille »"), saison: season }),
  async run({ texte, saison }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const [found, listed] = await Promise.all([read("/api/search", { q: texte, season: label }), read("/api/nations", { season: label }).catch(() => null)]);
    const nation = nationOf(listed?.data?.nations ?? [], texte);
    const wanted = fold(texte);
    const competitions = known.competitions.filter((c) => wanted.length > 2 && fold(c.name).includes(wanted)).slice(0, 6);
    return clean({
      saison: label,
      joueurs: found.players.map((p) => clean({ id: p.id, nom: p.name, club: p.meta, page: pages.player(p.id) })),
      clubs: found.clubs.map((c) => clean({ id: c.id, nom: c.name, competition: c.meta, page: pages.club(c.id) })),
      selections: nation ? [{ id: nation.id, nom: nationalTeamLabel(nation.name), page: pages.nation(nation.id) }] : [],
      competitions: competitions.map((c) => ({ id: c.id, nom: c.name, pays: c.country, page: pages.competition(c.id) })),
      suite: found.playersHasMore ? "D'autres joueurs portent ce nom : préciser le prénom ou le club." : null,
    });
  },
};
