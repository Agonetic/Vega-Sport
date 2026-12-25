import { z } from "zod";
import { ReadRefusal } from "./api.mjs";
import { competitionOf, seasonOf, ToolRefusal } from "./scope.mjs";
import { clean, pages, round, ROWS_MAX, sum } from "./shape.mjs";
import { competition, limit, page, playerId, season } from "./inputs.mjs";

/** An answer that may not exist (a player without a level, a match without grades): null. */
export const optional = (promise) =>
  promise.catch((error) => {
    if (error instanceof ReadRefusal && error.kind === "not_found") return null;
    throw error;
  });

const REASONS = {
  minutes: "pas assez de minutes cette saison",
  national: "connu par sa seule sélection",
  no_league: "son club ne joue dans aucun championnat suivi",
  league: "niveau de son championnat encore mal mesuré",
};
export const reasonOf = (row) => (row.provisional ? (REASONS[row.provisionalReason] ?? "classement provisoire") : null);

/** A player's appearances added up: a statistic nobody measured stays absent, never zero. */
function totalsOf(rows) {
  const played = rows.filter((a) => a.minutes > 0);
  const graded = played.filter((a) => a.minutes >= 20 && Number.isFinite(a.gradeZ));
  const weight = sum(graded, "minutes");
  const z = weight ? graded.reduce((total, a) => total + a.gradeZ * a.minutes, 0) / weight : null;
  return clean({
    matchs: played.length,
    titularisations: played.filter((a) => a.starter === true).length,
    minutes: sum(played, "minutes"),
    buts: sum(played, "goals"),
    passes_decisives: sum(played, "assists"),
    xg: round(sum(played, "xg"), 2),
    xa: round(sum(played, "xa"), 2),
    tirs: sum(played, "shots"),
    occasions_creees: sum(played, "chancesCreated"),
    dribbles_reussis: sum(played, "dribbles"),
    tacles: sum(played, "tackles"),
    interceptions: sum(played, "interceptions"),
    recuperations: sum(played, "recoveries"),
    arrets: sum(played, "saves"),
    // The season grade: that of the minutes-weighted mean z of the matches of 20 minutes or more.
    note_agonetic: z === null ? null : round(100 / (1 + 10 ** (-z / 4)), 1),
  });
}

export const fiche_joueur = {
  title: "Fiche d'un joueur",
  description:
    "Identité d'un joueur, ses chiffres de la saison au total et par compétition (buts, passes décisives, xG, minutes, note Agonetic sur 100), ses cinq derniers matchs et son Score Agonetic avec ses rangs.",
  input: z.strictObject({ joueur: playerId, saison: season }),
  async run({ joueur, saison }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const [profile, held, levels] = await Promise.all([
      read(`/api/players/${joueur}`),
      // The read gives 25 matches unless asked for more, and the totals are added up here: the whole season in one page.
      optional(read("/api/read/player", { player: joueur, season: label, leagues: "all", detail: "summary", page: 1, limit: 100 })),
      optional(read("/api/rankings/level/player", { player: joueur, season: label })),
    ]);
    // The market value, the contract and the foot may be Transfermarkt's: they never leave this function.
    const p = profile.data;
    const rows = held?.data?.appearances ?? [];
    const matches = new Map((held?.data?.matches ?? []).map((m) => [m.id, m]));
    const latest = [...rows].filter((a) => a.minutes > 0).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const leagues = [...new Set(rows.map((a) => a.league))];
    const level = levels?.player;
    return clean({
      id: p.id,
      nom: p.name,
      saison: label,
      club: latest[0]?.team,
      poste: level?.position,
      naissance: p.birth_date?.slice(0, 10),
      taille_cm: p.height_cm,
      saison_total: rows.length ? totalsOf(rows) : null,
      par_competition: leagues.length > 1 ? leagues.map((league) => ({ competition: league, ...totalsOf(rows.filter((a) => a.league === league)) })) : [],
      derniers_matchs: latest.slice(0, 5).map((a) => {
        const m = matches.get(a.matchId);
        return clean({
          match: a.matchId,
          date: a.date,
          rencontre: m && `${m.home.name} ${m.home.score}-${m.away.score} ${m.away.name}`,
          minutes: a.minutes,
          buts: a.goals,
          passes_decisives: a.assists,
          note_agonetic: round(a.grade, 1),
          page: pages.match(a.matchId),
        });
      }),
      score_agonetic: level && clean({ score: level.score, rang_mondial: level.rank, rang_au_poste: level.positionRank, joueurs_au_poste: level.positionCount, provisoire: reasonOf(level) }),
      remarque: rows.length ? null : `Aucun match de ce joueur en ${label} chez Agonetic.`,
      page: pages.player(p.id, saison && label !== known.defaultSeason ? label : null),
    });
  },
};

// The statistic as people say it -> the read's own key and what it is called in a row.
const METRICS = {
  buts: "goals",
  passes_decisives: "assists",
  xg: "xg",
  xg_hors_penalty: "npxg",
  xa: "xa",
  tirs: "shots",
  tirs_cadres: "shotsOnTarget",
  occasions_creees: "chancesCreated",
  grosses_occasions_creees: "bigChancesCreated",
  ballons_surface: "touchesBox",
  dribbles_reussis: "dribbles",
  passes_reussies: "passesAccurate",
  precision_passes: "passAccuracy",
  passes_dernier_tiers: "passesFinalThird",
  duels_gagnes: "duelsWon",
  tacles: "tackles",
  interceptions: "interceptions",
  recuperations: "recoveries",
  degagements: "clearances",
  arrets: "saves",
  buts_evites: "goalsPrevented",
  fautes_commises: "fouls",
  fautes_subies: "wasFouled",
  note_agonetic: "grade",
  reussite_devant_le_but: "finishingDelta",
};
const BASES = { total: "total", par_match: "perMatch", par_90: "per90" };
const LINES = { gardien: "G", defenseur: "D", milieu: "M", attaquant: "A" };

export const meilleurs_joueurs = {
  title: "Meilleurs joueurs sur une statistique",
  description:
    "Classe les joueurs d'une saison sur une statistique, au total, par match ou par 90 minutes, avec des filtres de compétition, de club, de poste et de minutes. « forme » donne les joueurs dont la note monte ou baisse le plus sur leurs cinq derniers matchs. Par 90 minutes, fixer minutes_minimum (450 par exemple) pour écarter les petits temps de jeu. « reussite_devant_le_but » est l'écart entre les buts et les xG.",
  input: z.strictObject({
    statistique: z.enum([...Object.keys(METRICS), "forme"]),
    competitions: z.array(competition).min(1).max(8).optional().describe("Sans elles, toutes les compétitions suivies"),
    saison: season,
    poste: z.enum(Object.keys(LINES)).optional(),
    club: z.string().regex(/^t_(?:[A-Za-z0-9]{6}|v\d{7})$/).optional().describe("Identifiant d'un club (t_…)"),
    base: z.enum(Object.keys(BASES)).optional().describe("total par défaut"),
    minutes_minimum: z.int().min(0).max(6000).optional(),
    ordre: z.enum(["decroissant", "croissant"]).optional(),
    limite: limit,
    page,
  }),
  async run({ statistique, competitions = [], saison, poste, club, base = "total", minutes_minimum = 0, ordre = "decroissant", limite = 10, page: number = 1 }, { read, catalogue }) {
    const known = await catalogue(read);
    const chosen = competitions.map((text) => competitionOf(known, text));
    const { label } = seasonOf(known, saison, chosen.length === 1 ? chosen[0] : null);
    const leagues = chosen.length ? chosen.map((c) => c.id).sort().join(",") : "all";
    const scope = { saison: label, competitions: chosen.map((c) => c.name) };
    if (statistique === "forme") {
      if (poste || club) throw new ToolRefusal("La forme se lit par compétition et par saison, sans filtre de poste ni de club.");
      const { data } = await read("/api/player-form", { season: label, leagues, limit: limite });
      const line = (r) => clean({ id: r.id, nom: r.name, club: r.team?.name, poste: r.position, note_5_derniers: r.grade_last, note_5_precedents: r.grade_before, ecart: r.delta, page: pages.player(r.id) });
      return clean({ ...scope, note_au: data.as_of, en_hausse: data.up.slice(0, limite).map(line), en_baisse: data.down.slice(0, limite).map(line) });
    }
    const key = METRICS[statistique];
    const { data, pagination } = await read("/api/read/players", {
      season: label,
      leagues,
      basis: BASES[base],
      sort: key,
      direction: ordre === "croissant" ? "asc" : "desc",
      pos: poste && LINES[poste],
      teams: club,
      minTotalMinutes: minutes_minimum || null,
      page: number,
      limit: limite,
    });
    return clean({
      ...scope,
      statistique,
      base: ["precision_passes", "note_agonetic"].includes(statistique) ? null : base,
      minutes_minimum: minutes_minimum || null,
      joueurs_retenus: pagination?.total,
      joueurs: data.players.slice(0, ROWS_MAX).map((r, i) =>
        clean({ rang: (number - 1) * limite + i + 1, id: r.id, nom: r.name, club: r.team, poste: r.position, [statistique]: round(r[key], 2), matchs: r.matches, minutes: r.profile?.minutes, page: pages.player(r.id) }),
      ),
    });
  },
};
