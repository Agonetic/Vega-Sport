import { z } from "zod";
import { nationalFlagCode, nationalTeamLabel } from "../../../../dashboard/frontend/src/services/national-flags.js";
import { nationOf, seasonOf, fold, ToolRefusal } from "./scope.mjs";
import { clean, pages } from "./shape.mjs";
import { CLUB_ID, PLAYER_ID, season } from "./inputs.mjs";

const CLUBS_MAX = 5;
/** What people call a club when its name in the base does not hold those letters, and what to look for instead. */
const NICKNAMES = new Map(
  Object.entries({
    om: "Olympique de Marseille", marsella: "Marseille", ol: "Olympique Lyonnais", psg: "Paris Saint-Germain", "paris sg": "Paris Saint-Germain", asse: "Saint-Étienne", losc: "Lille", rennes: "Stade Rennais", auxerre: "Auxerroise", asm: "AS Monaco", rcl: "Racing Club de Lens",
    barca: "Barcelona", barcelone: "Barcelona", atleti: "Atlético de Madrid", bilbao: "Athletic Club", seville: "Sevilla", majorque: "Mallorca", valence: "Valencia", gerone: "Girona", grenade: "Granada", saragosse: "Zaragoza",
    spurs: "Tottenham", wolves: "Wolverhampton", "man utd": "Manchester United",
    naples: "Napoli", napoles: "Napoli", milan: "AC Milan", rome: "Roma", bologne: "Bologna", turin: "Torino", florence: "Fiorentina", genes: "Genoa",
    munich: "München", gladbach: "Mönchengladbach", nuremberg: "Nürnberg", cologne: "Köln", colonia: "Köln", hamburgo: "Hamburg", francfort: "Frankfurt", fribourg: "Freiburg", hambourg: "Hamburg", breme: "Bremen", mayence: "Mainz",
    salzbourg: "Salzburg", bale: "Basel", gand: "Gent", belgrade: "Beograd", prague: "Praha", varsovie: "Warszawa", bucarest: "București", oporto: "Porto", brujas: "Brugge",
    bruges: "Brugge", anvers: "Antwerp", copenhague: "København", olympiacos: "Olympiakos", "sporting lisbonne": "Sporting Clube de Portugal", "sporting lisbon": "Sporting Clube de Portugal", "sporting cp": "Sporting Clube de Portugal",
  }),
);
const WOMENS = /\b(?:wom[ae]n(?: s)?|womens|wfc|ladies|feminin\w*|femenin\w*|femminil\w*|frauen|vrouwen|dames)\b/g;
const isWomens = (text) => fold(text).search(WOMENS) >= 0;
const wordsOf = (text) => fold(text).split(" ");
/** How many of the words asked begin a word of the name, as asked or as a nickname: « Lyon » is in Lyonnais, not « Lens » in St Helens. */
const heldBy = (name, asked) => {
  const begins = (word) => wordsOf(name).some((own) => own.startsWith(word));
  return asked.filter((word) => begins(word) || (NICKNAMES.has(word) && wordsOf(NICKNAMES.get(word)).every(begins))).length;
};

/** Whether a name holds every word asked, whole or begun, wherever it stands. */
const holdsAll = (name, text) => heldBy(name, wordsOf(text)) === wordsOf(text).length;

/**
 * The player a tool was asked about by name: { id, others }, `others` being those the name could also mean. It costs one
 * search here instead of a call the model would write, wait for and read. Nobody is guessed: a name several players
 * share is refused with who they are, unless `club` tells them apart, and so is one that only a team or an initial answers.
 */
export async function playerOf(text, saison, { read, catalogue }, club = null) {
  if (PLAYER_ID.test(text)) return { id: text, others: [] };
  const { label } = seasonOf(await catalogue(read), saison);
  const search = (q) => read("/api/search", { q, season: label, team: "club" });
  let found = await search(text);
  // « Vitinha PSG »: the search knows his club by its name, not by what people call it.
  const spelled = fold(text).split(" ").map((word) => NICKNAMES.get(word) ?? word).join(" ");
  if (!found.players.length && spelled !== fold(text)) found = await search(spelled);
  const { players, playersHasMore } = found;
  if (club && players.length) {
    const spelledClub = NICKNAMES.get(fold(club)) ?? club;
    const his = (list) => list.filter((p) => p.rank < 2 && p.meta && (holdsAll(p.meta, club) || holdsAll(club, p.meta)));
    let [one, another] = his(players);
    if (!one && playersHasMore) [one, another] = his((await search(`${text} ${spelledClub}`)).players);
    if (one && !another) return { id: one.id, others: [] };
  }
  if (!players.length) throw new ToolRefusal(`Aucun joueur de ce nom en ${label} chez Agonetic : essayer une autre orthographe, ou la saison où il jouait.`);
  const [first, ...rest] = players;
  // The search lists a well-known player before those whose whole name it is (Cristiano before a Ronaldo): he is not alone either.
  const isAlone = !rest.some((p) => p.rank <= first.rank) && !(playersHasMore && first.rank === 2);
  const line = (p) => clean({ id: p.id, nom: p.name, club: p.meta });
  if (!isAlone || (first.rank === 2 && !holdsAll(`${first.name} ${first.meta}`, text)))
    throw new ToolRefusal(isAlone ? "Aucun joueur de ce nom exact : reprendre avec l'identifiant si c'est bien lui." : "Plusieurs joueurs répondent à ce nom : reprendre avec l'identifiant du bon, ou demander lequel.", {
      joueurs: players.map(line),
      suite: playersHasMore ? "D'autres joueurs portent ce nom : préciser le prénom ou le club." : undefined,
    });
  return { id: first.id, others: rest.filter((p) => p.rank < 2).map(line) };
}

/** Countries whose name is a club's first: AS Monaco, Granada CF, FC Andorra. */
const ALSO_CLUBS = new Set(["monaco", "grenade", "andorre", "andorra"]);

/**
 * The club a tool was asked about by name: { id, others, isNear }. The strongest of those the name means, as « rechercher »
 * lists them, `others` the next ones; `isNear`: its name does not hold every word asked (« Bayern Munich » is München).
 */
export async function clubOf(text, saison, { read, catalogue }) {
  if (CLUB_ID.test(text)) return { id: text, others: [], isNear: false };
  if (nationalFlagCode(text) && !ALSO_CLUBS.has(fold(text))) throw new ToolRefusal(`« ${nationalTeamLabel(text)} » est une équipe nationale : appeler fiche_selection, qui donne aussi ses matchs.`);
  const { label } = seasonOf(await catalogue(read), saison);
  const { clubs } = await read("/api/search", { q: text, season: label, only: "clubs" });
  const [first, ...rest] = await clubsOf(text, { clubs, players: [] }, { read, label });
  const line = (c) => clean({ id: c.id, nom: c.name, competition: c.meta });
  // Held 0: the letters are inside a word (« Rome » in Kroměříž), which names no club.
  if (!first?.held)
    throw new ToolRefusal(`Aucun club de ce nom en ${label} chez Agonetic : essayer un autre nom, ou fiche_selection pour une équipe nationale.`, first && { clubs: [first, ...rest].slice(0, CLUBS_MAX).map(line) });
  return { id: first.id, others: rest.slice(0, 3).map(line), isNear: !NICKNAMES.has(fold(text)) && !holdsAll(first.name, fold(text).replace(WOMENS, "").trim()) };
}
/** What the model is told of a name's other meanings, beside the answer; nothing when there is no doubt. */
export const doubtOf = ({ others, isNear = false }) => ({
  homonymes: others,
  nom_approchant: isNear ? "Club le plus proche du nom demandé : vérifier que c'est le bon." : null,
});

/**
 * The clubs a name means, the strongest first. The site's search gives four, by the alphabet: « Lyon » is Lyon La Duchère
 * before Olympique Lyonnais, and « Nice » leaves OGC Nice out. So its answer is completed with the clubs' directory,
 * which holds the Power Ranking, and those that answer the most words are kept.
 */
async function clubsOf(name, found, { read, label }) {
  // The women's clubs have a Power Ranking of their own, so a rank does not say which of two clubs is meant.
  const wantsWomen = isWomens(name);
  const texte = (wantsWomen && fold(name).replace(WOMENS, "").trim()) || name;
  const nickname = NICKNAMES.get(fold(texte));
  const isPerson = !found.clubs.length && found.players.some((p) => p.rank < 2);
  if (!nickname && (isPerson || fold(texte).length < 3)) return found.clubs;
  const directory = async (q) => (await read("/api/read/clubs", { q, season: label, sort: "matches", direction: "desc", page: 1, limit: 100 })).data.clubs;
  const asked = wordsOf(nickname ?? texte);
  // The search's own clubs do without the directory; a nickname has nothing else.
  let listed = await (found.clubs.length && !nickname ? directory(texte).catch(() => []) : directory(nickname ?? texte));
  let least = 0;
  // « Man City », « Atlético Madrid », « Al-Nassr »: not in the base as written. One of its words finds them, the longest first.
  if (!listed.length && !found.clubs.length && asked.length > 1) {
    least = 1;
    for (const word of asked.filter((w) => w.length > 2).sort((a, b) => b.length - a.length).slice(0, 3)) {
      listed = (await directory(NICKNAMES.get(word) ?? word)).filter((c) => heldBy(c.name, asked));
      if (listed.length) break;
    }
  }
  const clubs = new Map(nickname ? [] : found.clubs.map((c) => [c.id, { ...c, held: c.rank === 0 ? asked.length : heldBy(c.name, asked) }]));
  for (const c of listed) clubs.set(c.id, { id: c.id, name: c.name, meta: c.league, power: c.power?.rank, held: Math.max(clubs.get(c.id)?.held ?? 0, heldBy(c.name, asked)) });
  const best = Math.max(least, ...[...clubs.values()].map((c) => c.held));
  const isOther = (c) => Number(isWomens(`${c.name} ${c.meta}`) !== wantsWomen);
  // Two that no ranking holds: the one whose name is exactly this, a national team most often.
  const isLonger = (c) => Number(fold(c.name) !== fold(texte));
  return [...clubs.values()].filter((c) => c.held === best).sort((a, b) => isOther(a) - isOther(b) || (a.power ?? 1e9) - (b.power ?? 1e9) || isLonger(a) - isLonger(b));
}

export const rechercher = {
  title: "Rechercher",
  description:
    "Dit quels joueurs, clubs, sélections et compétitions portent un nom, avec leurs identifiants. Pour un nom dont on ne sait pas qui il désigne : les autres outils prennent directement le nom d'un joueur ou d'un club. Un nom à la fois, sans phrase. Les clubs viennent du plus fort au moins fort.",
  input: z.strictObject({ texte: z.string().trim().min(2).max(80).describe("Nom cherché, par exemple « Mbappé » ou « Marseille »"), saison: season }),
  async run({ texte, saison }, { read, catalogue }) {
    const known = await catalogue(read);
    const { label } = seasonOf(known, saison);
    const [found, listed] = await Promise.all([read("/api/search", { q: texte, season: label, team: "club" }), read("/api/nations", { season: label }).catch(() => null)]);
    const clubs = await clubsOf(texte, found, { read, label });
    const nation = nationOf(listed?.data?.nations ?? [], texte);
    const wanted = fold(texte);
    const competitions = known.competitions.filter((c) => wanted.length > 2 && fold(c.name).includes(wanted)).slice(0, 6);
    return clean({
      saison: label,
      joueurs: found.players.map((p) => clean({ id: p.id, nom: p.name, club: p.meta, page: pages.player(p.id, saison && label) })),
      clubs: clubs.slice(0, CLUBS_MAX).map((c) => clean({ id: c.id, nom: c.name, competition: c.meta, page: pages.club(c.id, saison && label) })),
      selections: nation ? [{ id: nation.id, nom: nationalTeamLabel(nation.name), page: pages.nation(nation.id, saison && label) }] : [],
      competitions: competitions.map((c) => ({ id: c.id, nom: c.name, pays: c.country, page: pages.competition(c.id, saison && label) })),
      suite: found.playersHasMore ? "D'autres joueurs portent ce nom : préciser le prénom ou le club." : null,
    });
  },
};
