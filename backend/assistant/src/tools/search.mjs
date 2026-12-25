import { z } from "zod";
import { nationalTeamLabel } from "../../../../dashboard/frontend/src/services/national-flags.js";
import { nationOf, seasonOf, fold } from "./scope.mjs";
import { clean, pages } from "./shape.mjs";
import { season } from "./inputs.mjs";

const CLUBS_MAX = 5;
/** What people call a club when its name in the base does not hold those letters, and what to look for instead. */
const NICKNAMES = new Map(
  Object.entries({
    om: "Olympique de Marseille", ol: "Olympique Lyonnais", psg: "Paris Saint-Germain", asse: "Saint-Étienne", losc: "Lille", rennes: "Stade Rennais", auxerre: "Auxerroise", asm: "AS Monaco", rcl: "Racing Club de Lens",
    barca: "Barcelona", barcelone: "Barcelona", atleti: "Atlético de Madrid", bilbao: "Athletic Club", seville: "Sevilla", majorque: "Mallorca",
    spurs: "Tottenham", wolves: "Wolverhampton", naples: "Napoli",
    cologne: "Köln", francfort: "Frankfurt", fribourg: "Freiburg", hambourg: "Hamburg", breme: "Bremen", mayence: "Mainz",
    bruges: "Brugge", anvers: "Antwerp", copenhague: "København", olympiacos: "Olympiakos", lisbonne: "Sporting Clube de Portugal",
  }),
);
const wordsOf = (text) => fold(text).split(" ");
/** How many of the words asked begin a word of the name: « Lyon » is in Lyonnais, not « Lens » in St Helens. */
const heldBy = (name, asked) => asked.filter((word) => wordsOf(name).some((own) => own.startsWith(word))).length;

/**
 * The clubs a name means, the strongest first. The site's search gives four, by the alphabet: « Lyon » is Lyon La Duchère
 * before Olympique Lyonnais, and « Nice » leaves OGC Nice out. So its answer is completed with the clubs' directory,
 * which holds the Power Ranking, and those that answer the most words are kept.
 */
async function clubsOf(texte, found, { read, label }) {
  const nickname = NICKNAMES.get(fold(texte));
  const isPerson = !found.clubs.length && found.players.some((p) => p.rank < 2);
  if (!nickname && (isPerson || fold(texte).length < 3)) return found.clubs;
  const directory = async (q) => (await read("/api/read/clubs", { q, season: label, sort: "matches", direction: "desc", page: 1, limit: 100 })).data.clubs;
  const asked = wordsOf(nickname ?? texte);
  // The search's own clubs do without the directory; a nickname has nothing else.
  let listed = await (found.clubs.length && !nickname ? directory(texte).catch(() => []) : directory(nickname ?? texte));
  let least = 0;
  // « Man City », « Atlético Madrid », « Al-Nassr »: not in the base as written. Its longest word finds them.
  if (!listed.length && !found.clubs.length && asked.length > 1) {
    const longest = asked.reduce((a, b) => (b.length > a.length ? b : a));
    listed = await directory(NICKNAMES.get(longest) ?? longest);
    least = 1;
  }
  const clubs = new Map(nickname ? [] : found.clubs.map((c) => [c.id, { ...c, held: c.rank === 0 ? asked.length : heldBy(c.name, asked) }]));
  for (const c of listed) clubs.set(c.id, { id: c.id, name: c.name, meta: c.league, power: c.power?.rank, held: Math.max(clubs.get(c.id)?.held ?? 0, heldBy(c.name, asked)) });
  const best = Math.max(least, ...[...clubs.values()].map((c) => c.held));
  return [...clubs.values()].filter((c) => c.held === best).sort((a, b) => (a.power ?? 1e9) - (b.power ?? 1e9));
}

export const rechercher = {
  title: "Rechercher",
  description:
    "Trouve l'identifiant d'un joueur, d'un club, d'une sélection ou d'une compétition à partir de son nom. À appeler avant fiche_joueur et fiche_club, qui demandent un identifiant. Un nom à la fois, sans phrase. Les clubs viennent du plus fort au moins fort : pour un nom connu, prendre le premier.",
  input: z.strictObject({ texte: z.string().trim().min(2).max(80).describe("Nom cherché, par exemple « Mbappé » ou « Marseille »"), saison: season }),
  async run({ texte, saison }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const [found, listed] = await Promise.all([read("/api/search", { q: texte, season: label }), read("/api/nations", { season: label }).catch(() => null)]);
    const clubs = await clubsOf(texte, found, { read, label });
    const nation = nationOf(listed?.data?.nations ?? [], texte);
    const wanted = fold(texte);
    const competitions = known.competitions.filter((c) => wanted.length > 2 && fold(c.name).includes(wanted)).slice(0, 6);
    return clean({
      saison: label,
      joueurs: found.players.map((p) => clean({ id: p.id, nom: p.name, club: p.meta, page: pages.player(p.id) })),
      clubs: clubs.slice(0, CLUBS_MAX).map((c) => clean({ id: c.id, nom: c.name, competition: c.meta, page: pages.club(c.id) })),
      selections: nation ? [{ id: nation.id, nom: nationalTeamLabel(nation.name), page: pages.nation(nation.id) }] : [],
      competitions: competitions.map((c) => ({ id: c.id, nom: c.name, pays: c.country, page: pages.competition(c.id) })),
      suite: found.playersHasMore ? "D'autres joueurs portent ce nom : préciser le prénom ou le club." : null,
    });
  },
};
