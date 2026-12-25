/**
 * What a question names, turned into what the read API takes: a season, a competition, a national team.
 * People and models write « Ligue 1 », « 2026 » or « Espagne »; the reads take ids and Agonetic's season labels.
 */
import { sameNationalTeam } from "../../../../dashboard/frontend/src/services/national-flags.js";

/** A question the tool cannot answer as asked, said to the model with what would work. */
export class ToolRefusal extends Error {
  constructor(message, details = {}) {
    super(message);
    this.details = details;
  }
}

const MANIFEST_TTL_MS = 5 * 60 * 1000;
export const fold = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// The names people give the competitions whose name in the base is another, or is shared by several countries.
const ALIASES = Object.entries({
  "Champions League": ["ligue des champions", "ldc", "c1", "ucl", "uefa champions league"],
  "Europa League": ["ligue europa", "c3", "uel", "uefa europa league"],
  "Conference League": ["ligue conference", "c4", "uecl", "europa conference league", "uefa conference league"],
  "World Cup": ["coupe du monde", "mondial", "fifa world cup"],
  LaLiga: ["liga", "la liga", "championnat d espagne", "liga espagnole"],
  "Liga Portugal": ["liga portugaise", "championnat du portugal", "primeira liga"],
}).flatMap(([name, words]) => words.map((word) => [word, { name }]));
const BY_COUNTRY = Object.entries({
  "premier league": ["Premier League", "ENG"],
  epl: ["Premier League", "ENG"],
  "serie a": ["Serie A", "ITA"],
  "serie b": ["Serie B", "ITA"],
  bundesliga: ["Bundesliga", "GER"],
  "super lig": ["Super Lig", "INT"],
}).map(([word, [name, country]]) => [word, { name, country }]);
const KNOWN = new Map([...ALIASES, ...BY_COUNTRY]);

/** The catalogue of seasons and competitions, read once in a while: public, the same for everyone. */
export function createCatalogue({ now = Date.now } = {}) {
  let held = null;
  return async function catalogue(read) {
    if (held && held.until > now()) return held.value;
    const { defaultSeason, seasons, competitions } = await read("/api/dashboard/manifest");
    held = { value: { defaultSeason, seasons, competitions }, until: now() + MANIFEST_TTL_MS };
    return held.value;
  };
}

const COMPETITION_ID = /^l_(?:[A-Za-z0-9]{6}|v\d{7})$/;
const describe = (c) => ({ id: c.id, nom: c.name, pays: c.country });

/** The competition named or identified by `text`; several or none are said with the closest names. */
export function competitionOf({ competitions }, text) {
  if (COMPETITION_ID.test(text)) {
    const found = competitions.find((c) => c.id === text);
    if (found) return found;
    throw new ToolRefusal("Aucune compétition avec cet identifiant.");
  }
  const wanted = fold(text);
  const known = KNOWN.get(wanted);
  if (known) {
    const found = competitions.find((c) => c.name === known.name && (!known.country || c.country === known.country));
    if (found) return found;
  }
  const exact = competitions.filter((c) => fold(c.name) === wanted || fold(`${c.name} ${c.country}`) === wanted);
  if (exact.length === 1) return exact[0];
  const near = exact.length ? exact : competitions.filter((c) => wanted && (fold(c.name).includes(wanted) || wanted.includes(fold(c.name))));
  if (near.length === 1) return near[0];
  throw new ToolRefusal(near.length ? "Plusieurs compétitions portent ce nom : reprendre avec l'identifiant de la bonne." : "Compétition inconnue d'Agonetic.", {
    competitions: (near.length ? near : competitions).slice(0, 60).map(describe),
  });
}

const SEASON = /^(\d{4})(?:[/-](\d{4}|\d{2}))?$/;

/**
 * The season asked for, in Agonetic's label (« 2026/2027 »; a calendar year of a league is the season that starts in
 * it), and its two spellings for the reads that take either. Without one: the current season.
 */
export function seasonOf({ defaultSeason, seasons }, text, competition = null) {
  const asked = SEASON.exec(text ?? defaultSeason);
  if (!asked) throw new ToolRefusal("Saison attendue sous la forme 2026/2027.");
  const year = Number(asked[1]);
  let label = `${year}/${year + 1}`;
  if (competition) {
    // An edition played in one calendar year may be filed in the season that ends in it (a summer's World Cup).
    const startsIn = (season) => {
      const chunk = seasons.find((s) => s.id === season)?.chunks.find((c) => c.leagueId === competition.id);
      return chunk?.meta?.startDate?.startsWith(String(year));
    };
    const previous = `${year - 1}/${year}`;
    if (competition.seasons.includes(String(year)) && !startsIn(label) && startsIn(previous)) label = previous;
  }
  return { label, year: String(year) };
}

/** The edition of a competition for a season, in that competition's own label, or a refusal naming those Agonetic holds. */
export function editionOf(competition, season) {
  const label = competition.seasons.find((s) => s === season.label || s === season.year);
  if (label) return label;
  throw new ToolRefusal(`Agonetic n'a pas la saison ${season.label} de cette compétition.`, { competition: competition.name, saisons: competition.seasons });
}

const TEAM_ID = /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/;

/** The national team named in any language the site knows, or identified, among the season's list. */
export function nationOf(nations, text) {
  if (TEAM_ID.test(text)) return nations.find((n) => n.id === text) ?? null;
  return nations.find((n) => sameNationalTeam(n.name, text)) ?? nations.find((n) => fold(n.name) === fold(text)) ?? null;
}
