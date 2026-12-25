import { z } from "zod";
import { nationalTeamLabel } from "../../../../dashboard/frontend/src/services/national-flags.js";
import { reasonOf } from "./players.mjs";
import { competitionOf, editionOf, seasonOf } from "./scope.mjs";
import { clean, pages, percent, round, ROWS_MAX } from "./shape.mjs";
import { competition, limit, page, season } from "./inputs.mjs";

const POSITIONS = {
  avant_centre: "centre_forward",
  milieu_offensif: "attacking_midfielder",
  ailier: "winger",
  milieu_excentre: "wide_midfielder",
  milieu_central: "central_midfielder",
  milieu_defensif: "defensive_midfielder",
  lateral: "full_back",
  defenseur_central: "centre_back",
  gardien: "goalkeeper",
};
/** The ranking of clubs is one list of 200, not cut in pages by the read. */
const CLUBS_MAX = 200;

export const classement_agonetic = {
  title: "Classements d'Agonetic",
  description:
    "Les classements calculés par Agonetic : le Score Agonetic des joueurs (niveau sur 100, par poste si demandé), le Power Ranking des clubs et celui des sélections (Elo). À utiliser pour « qui est le meilleur », jamais pour le classement d'un championnat, que donne classement.",
  input: z.strictObject({
    liste: z.enum(["joueurs", "clubs", "selections"]),
    poste: z.enum(Object.keys(POSITIONS)).optional().describe("Pour les joueurs seulement"),
    saison: season,
    limite: limit,
    page,
  }),
  async run({ liste, poste, saison, limite = 10, page: number = 1 }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const first = (number - 1) * limite;
    if (liste === "joueurs") {
      const body = await read("/api/rankings/level", { season: label, position: poste && POSITIONS[poste], limit: limite, page: number });
      return clean({
        classement: poste ? "Score Agonetic au poste" : "Score Agonetic",
        saison: label,
        joueurs_classes: body.total,
        lignes: body.rows.map((r) =>
          clean({ rang: poste ? r.positionRank : r.rank, id: r.playerId, nom: r.name, club: r.team, poste: r.position, score: r.score, minutes: r.minutes, provisoire: reasonOf(r), page: pages.player(r.playerId) }),
        ),
      });
    }
    if (liste === "clubs") {
      const body = await read("/api/rankings/power", { kind: "clubs", season: label, limit: Math.min(CLUBS_MAX, first + limite) });
      return clean({
        classement: "Power Ranking des clubs",
        saison: label,
        lignes: body.rows.slice(first, first + limite).map((r) => clean({ rang: r.rank, id: r.teamId, nom: r.name, pays: r.country, score: r.score, elo: r.elo, evolution_elo: r.eloChange, page: pages.club(r.teamId) })),
        remarque: first >= CLUBS_MAX ? `La liste s'arrête aux ${CLUBS_MAX} premiers clubs.` : null,
      });
    }
    const { data } = await read("/api/nations", { season: label });
    const ranked = data.nations.filter((n) => n.ranking);
    return clean({
      classement: "Classement mondial des sélections",
      saison: label,
      selections_classees: ranked.length,
      lignes: ranked.slice(first, first + limite).map((n) => clean({ rang: n.ranking.rank, id: n.id, nom: nationalTeamLabel(n.name), elo: round(n.ranking.elo, 0), evolution_elo: round(n.ranking.eloChange, 1), page: pages.nation(n.id) })),
    });
  },
};

const STAGES = { win: "vainqueur", final: "finale", sf: "demi_finale", qf: "quart_de_finale", r16: "huitieme_de_finale", top8: "huit_premiers", relegated: "relegation", first: "premier" };

export const prevision_saison = {
  title: "Projection d'une saison",
  description: "Où le modèle d'Agonetic voit finir chaque club d'une compétition : points attendus, chances de titre, de podium et de dernières places, ou de passer chaque tour pour une coupe d'Europe. Ce sont des estimations, jamais un conseil de pari.",
  input: z.strictObject({ competition, saison: season }),
  async run({ competition: text, saison }, { read, catalogue }) {
    const known = await catalogue(read);
    const chosen = competitionOf(known, text);
    const wanted = seasonOf(known, saison, chosen);
    const edition = editionOf(chosen, wanted);
    const body = await read("/api/forecasts/season", { competition: chosen.id, season: edition });
    const cup = body.format === "league-phase" || body.teams.some((t) => t.stages?.win > 0);
    const share = (places, from, to) => percent((places ?? []).slice(from, to).reduce((a, b) => a + b, 0));
    const teams = [...body.teams].sort((a, b) => (cup ? (b.stages?.win ?? 0) - (a.stages?.win ?? 0) : 0) || (b.projectedPoints ?? 0) - (a.projectedPoints ?? 0));
    return clean({
      competition: chosen.name,
      saison: body.season,
      modele: body.model?.version,
      clubs: teams.slice(0, cup ? ROWS_MAX : 30).map((t) =>
        clean({
          id: t.id,
          club: t.name,
          joues: t.played,
          points: t.points,
          points_projetes: t.projectedPoints,
          chances_pourcent: cup
            ? Object.fromEntries(Object.entries(STAGES).flatMap(([key, name]) => (t.stages?.[key] > 0 ? [[name, percent(t.stages[key])]] : [])))
            : { champion: share(t.places, 0, 1), podium: share(t.places, 0, 3), cinq_premiers: share(t.places, 0, 5), trois_derniers: share(t.places, -3, undefined) },
        }),
      ),
      page: pages.competition(chosen.id),
    });
  },
};

export const ballon_or = {
  title: "Course au Ballon d'Or",
  description: "La course au Ballon d'Or calculée par Agonetic : rang, note sur 100 et ses trois critères (individuel, collectif, fair-play). C'est un calcul d'Agonetic, pas le vote officiel.",
  input: z.strictObject({ saison: season, limite: limit, page }),
  async run({ saison, limite = 10, page: number }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const body = await read("/api/rankings/award", { season: label, limit: limite, page: number });
    return clean({
      saison: label,
      joueurs_classes: body.total,
      lignes: body.rows.map((r) =>
        clean({ rang: r.rank, id: r.playerId, nom: r.name, club: r.team, poste: r.position, note: r.score, individuel: r.individualScore, collectif: r.collectiveScore, fair_play: r.fairPlayScore, page: pages.player(r.playerId) }),
      ),
    });
  },
};
