import { z } from "zod";
import { optional } from "./players.mjs";
import { competitionOf, seasonOf, ToolRefusal } from "./scope.mjs";
import { clean, fixtureOf, pages, percent, recordOf, round, statusOf } from "./shape.mjs";
import { clubId, competition, day, limit, matchId, season } from "./inputs.mjs";

const STATS = {
  BallPossesion: "possession",
  expected_goals: "xg",
  total_shots: "tirs",
  ShotsOnTarget: "tirs_cadres",
  big_chance: "grosses_occasions",
  accurate_passes: "passes_reussies",
  touches_opp_box: "ballons_surface_adverse",
  corners: "corners",
  fouls: "fautes",
  yellow_cards: "cartons_jaunes",
  red_cards: "cartons_rouges",
};
const EVENTS = { goal: "but", yellowcard: "carton jaune", redcard: "carton rouge", secondyellow: "deuxième carton jaune" };

function statsOf(body) {
  const whole = body?.data?.periods?.find((p) => p.period === "All");
  const items = (whole?.groups ?? []).flatMap((g) => g.items);
  return Object.fromEntries(
    Object.entries(STATS).flatMap(([key, name]) => {
      const item = items.find((i) => i.key === key);
      return item ? [[name, { domicile: item.home, exterieur: item.away }]] : [];
    }),
  );
}

const lineupOf = (side) => side && clean({ systeme: side.formation, entraineur: side.coach?.name, titulaires: side.starters?.map((p) => p.name), remplacants: side.subs?.map((p) => p.name) });

/** What two clubs did against each other, from their own fixtures. */
function meetingsOf(body, home) {
  const played = (body?.data?.matches ?? []).filter((m) => m.status === "finished").sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!played.length) return null;
  const record = recordOf(played, (m) => (m.home_team.id === home.id ? [m.score_home, m.score_away] : [m.score_away, m.score_home]));
  return { bilan_pour: home.name, ...record, derniers: played.slice(0, 5).map(fixtureOf) };
}

export const match = {
  title: "Un match",
  description:
    "Tout sur un match. Terminé : score, buteurs et cartons, statistiques principales, compositions et meilleures notes Agonetic. À venir : date, stade, confrontations passées et onze probable quand il existe. Pour les chances de victoire, appeler prevision_match.",
  input: z.strictObject({ match: matchId }),
  async run({ match: id }, { read }) {
    const { data: m } = await read(`/api/matches/${id}`);
    const head = {
      id,
      competition: m.league?.name,
      saison: m.season,
      journee: m.round_name,
      date: m.date,
      heure_utc: m.time_utc?.slice(11, 16),
      stade: m.stadium,
      arbitre: m.referee,
      statut: statusOf(m.status),
      domicile: { id: m.home_team.id, nom: m.home_team.name },
      exterieur: { id: m.away_team.id, nom: m.away_team.name },
      page: pages.match(id),
    };
    if (m.status === "not_started") {
      const [meetings, probable] = await Promise.all([
        optional(read("/api/fixtures", { teams: `${m.home_team.id},${m.away_team.id}`, status: "played", order: "desc", limit: 20 })),
        optional(read(`/api/matches/${id}/lineups/probable`)),
      ]);
      const eleven = (side) => side && clean({ systeme: side.formation, titulaires: (side.starters ?? side.players)?.map((p) => p.name) });
      return clean({
        ...head,
        confrontations: meetingsOf(meetings, m.home_team),
        onze_probable: probable?.data && clean({ remarque: "Estimation d'Agonetic, pas la composition officielle", domicile: eleven(probable.data.home), exterieur: eleven(probable.data.away) }),
      });
    }
    const [events, stats, lineups, grades] = await Promise.all([
      optional(read(`/api/matches/${id}/events`)),
      optional(read(`/api/matches/${id}/stats`)),
      optional(read(`/api/matches/${id}/lineups`)),
      optional(read("/api/rankings/match", { match: id })),
    ]);
    const sideOf = (teamId) => (teamId === m.home_team.id ? m.home_team.name : m.away_team.name);
    return clean({
      ...head,
      score: Number.isFinite(m.score_home) ? `${m.score_home}-${m.score_away}` : null,
      tirs_au_but: Number.isFinite(m.score_penalty_home) ? `${m.score_penalty_home}-${m.score_penalty_away}` : null,
      evenements: (events?.data?.events ?? [])
        .filter((e) => EVENTS[e.event_type])
        .slice(0, 30)
        .map((e) => clean({ minute: e.minute_added ? `${e.minute}+${e.minute_added}` : e.minute, type: EVENTS[e.event_type], equipe: sideOf(e.team_id), joueur: e.player?.name, id: e.event_type === "goal" ? e.player?.id : null, penalty: e.is_penalty || null, contre_son_camp: e.is_own_goal || null })),
      statistiques: statsOf(stats),
      compositions: lineups?.data && clean({ domicile: lineupOf(lineups.data.home), exterieur: lineupOf(lineups.data.away) }),
      meilleures_notes_agonetic: (grades?.grades ?? []).slice(0, 6).map((g) => clean({ joueur: g.name, id: g.playerId, equipe: g.team, note: g.grade, minutes: g.minutes, buts: g.goals || null, passes_decisives: g.assists || null })),
    });
  },
};

/** By day, then by kick-off: the reads put a day's matches in no order a reader would know. */
const kickOff = (m) => `${m.date} ${m.time_utc ?? "9"}`;

export const calendrier = {
  title: "Calendrier et résultats",
  description:
    "Liste de matchs avec leurs scores ou leurs dates, filtrée par compétition, par période, ou entre deux clubs. Pour les matchs d'un seul club, donner club ; pour les confrontations, donner club et adversaire. Sans période ni statut, donne les prochains matchs.",
  input: z.strictObject({
    competition: competition.optional(),
    club: clubId.optional(),
    adversaire: clubId.optional().describe("Identifiant d'un deuxième club, pour leurs confrontations toutes saisons"),
    du: day.optional().describe("Premier jour, AAAA-MM-JJ"),
    au: day.optional().describe("Dernier jour, AAAA-MM-JJ"),
    statut: z.enum(["tous", "joues", "a_venir"]).optional(),
    saison: season,
    limite: limit,
  }),
  async run({ competition: text, club, adversaire, du, au, statut, saison, limite = 15 }, { read, catalogue, today }) {
    if (adversaire && !club) throw new ToolRefusal("Donner aussi club : adversaire seul ne suffit pas.");
    if (du && au && du > au) throw new ToolRefusal("La période est à l'envers : du est après au.");
    const known = await catalogue(read);
    const chosen = text ? competitionOf(known, text) : null;
    const { label, year } = seasonOf(known, saison, chosen);
    const wanted = statut ?? (du || au || adversaire ? "tous" : "a_venir");
    const status = { tous: "all", joues: "played", a_venir: "upcoming" }[wanted];
    // Played matches from the latest, the others from the nearest.
    const order = wanted === "joues" || (adversaire && wanted === "tous") ? "desc" : "asc";
    const from = du ?? (wanted === "a_venir" ? today : null);
    let rows,
      more = false;
    if (club && !adversaire) {
      const { data } = await read("/api/read/club", { team: club, season: label, leagues: chosen ? chosen.id : "all", detail: "summary", page: 1, limit: 100 });
      rows = data.fixtures.filter((f) => (status === "all" || f.status === (status === "played" ? "finished" : "not_started")) && (!from || f.date >= from) && (!au || f.date <= au));
    } else {
      const body = await read("/api/fixtures", {
        ...(adversaire ? { teams: `${club},${adversaire}` } : { seasons: `${label},${year}` }),
        league: chosen?.id,
        status,
        from,
        to: au,
        order,
        // More than asked: the first of a day is known once the day is whole.
        limit: 100,
      });
      rows = body.data.matches;
      more = Boolean(body.pagination?.nextCursor);
    }
    more ||= rows.length > limite;
    rows = rows.toSorted((a, b) => kickOff(a).localeCompare(kickOff(b)) * (order === "desc" ? -1 : 1)).slice(0, limite);
    return clean({
      saison: adversaire ? null : label,
      competition: chosen?.name,
      matchs: rows.map(fixtureOf),
      remarque: rows.length ? null : "Aucun match pour ces critères.",
      suite: more ? "D'autres matchs correspondent : resserrer la période pour les voir." : null,
    });
  },
};

export const prevision_match = {
  title: "Prévision d'un match",
  description: "Les chances de victoire, de nul et de défaite d'un match à venir selon le modèle d'Agonetic, ses buts attendus et ses scores les plus probables. Ce sont des estimations statistiques, jamais un conseil de pari.",
  input: z.strictObject({ match: matchId }),
  async run({ match: id }, { read }) {
    const [{ data: m }, body] = await Promise.all([read(`/api/matches/${id}`), optional(read("/api/forecasts/match", { match: id }))]);
    const forecast = body?.forecast;
    const scores = (forecast?.grid ?? [])
      .flatMap((row, home) => row.map((share, away) => ({ score: `${home}-${away}`, pourcent: percent(share) })))
      .sort((a, b) => b.pourcent - a.pourcent)
      .slice(0, 5);
    return clean({
      match: id,
      rencontre: `${m.home_team.name} - ${m.away_team.name}`,
      date: m.date,
      statut: statusOf(m.status),
      chances_pourcent: forecast && { domicile: percent(forecast.home), nul: percent(forecast.draw), exterieur: percent(forecast.away) },
      buts_attendus: forecast && { domicile: round(forecast.homeGoals, 2), exterieur: round(forecast.awayGoals, 2) },
      score_le_plus_probable: scores.length ? null : forecast?.score?.join("-"),
      scores_probables: scores,
      remarque: forecast ? (m.status === "finished" ? "Prévision faite avant le match." : null) : "Pas de prévision d'Agonetic pour ce match.",
      modele: body?.model?.version,
      page: pages.match(id),
    });
  },
};
