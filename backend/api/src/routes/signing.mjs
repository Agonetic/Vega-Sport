/**
 * « S'il signe là » (backend/vega/signing.py; docs/FAILURE_MODES_SIGNING.md).
 *
 * GET /api/forecasts/signing?player= — a player at each club of the five big leagues but his own: the logit of his chance of
 *   being a regular there (`z`, before the fee: `fee` moves it), what he would do per 90 minutes (`to`: expected, low, high,
 *   in the order of `stats`), what he does today (`now`), the strongest club where he would start at his value (`best`), how
 *   the past forecasts turned out (`record`) and the largest past transfers with what was said before them (`past`).
 *   `player` null when he has not played enough league football in a year, or keeps goal. `ideas`: whom to look at next.
 * GET /api/forecasts/signing?player=&club= — one of these transfers: the past ones nearest to it (`near`), and the hundred
 *   playing shares of each chance its price can give (`dots`).
 * GET /api/forecasts/signing-example[?club=] — the same two for one player the site chooses: the dearest who plays outside the
 *   five leagues. It takes no player: it is open to all, the rest belongs to a plan (dashboard/shared/plan-access.js).
 */
import { createDataVersions } from "../data-versions.mjs";
import { reject, validateParams } from "../http.mjs";
import { isWinter, LEAST, logit, MOST, percent, price, translate } from "../signing.mjs";

const PLAYER = /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/, TEAM = /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/;
const STATS = ["goals", "shots", "box_touches", "key_passes", "assists", "dribbles", "passes", "final_third_passes", "tackles", "interceptions"];
/** What each line is read on, the first the page's axis. */
const SHOWN = {
  A: ["goals", "shots", "box_touches", "key_passes", "dribbles", "passes", "tackles"],
  M: ["key_passes", "assists", "goals", "shots", "passes", "tackles", "interceptions"],
  D: ["passes", "final_third_passes", "tackles", "interceptions", "key_passes", "goals"],
};
export const TOP_FEE = 80; // the dearest price the page offers, in millions of euros
const USUAL_FEE = 15;
const NEAREST = 7, PAST = 8;
const put = (o, k, v) => (v === null || v === undefined ? o : ((o[k] = v), o));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const share = (v) => Math.min(100, Math.round(100 * v));

const READS = ["api.signing_models", "api.signing_runs", "api.signing_players", "api.signing_clubs", "api.signing_arrivals"];
const SPEC = { family: "signing", reads: [...READS, "api.internal_id"], ttl: 600 };

const PLAYER_ROW = `SELECT p.* FROM api.signing_players p WHERE p.player_key = api.internal_id('player', $1)`;
/** The dearest player of each club outside the five leagues, the dearest of them first: he is the example. */
const IDEAS = 9;
const IDEA_ROWS = `SELECT x.* FROM (
    SELECT DISTINCT ON (p.team_key) p.* FROM api.signing_players p
    WHERE NOT p.data->'league' <@ (SELECT jsonb_agg(DISTINCT c.data->'league') FROM api.signing_clubs c)
    ORDER BY p.team_key, p.market_value_eur DESC NULLS LAST, p.player_key) x
  ORDER BY x.market_value_eur DESC NULLS LAST, (x.data->>'elo')::float8 DESC, x.player_key LIMIT ${IDEAS}`;
const MODEL = `SELECT m.id, m.payload, r.as_of FROM api.signing_models m CROSS JOIN api.signing_runs r ORDER BY m.id DESC LIMIT 1`;

const person = (r) => put({ id: r.player_id, name: r.name }, "imageUrl", r.image_url);
const club = (id, name, image) => put({ id, name }, "imageUrl", image);

/** A past arrival as the page shows it. `share`: of the club's league minutes until its season's end, in %. */
const arrival = (r) => put(put({ player: person(r), from: club(r.from_id, r.from_name, r.from_image_url), to: club(r.team_id, r.team, r.team_image_url),
  openedOn: r.opened_on, share: share(r.share) }, "fee", r.fee), "said", r.said === null ? null : percent(Math.log(r.said / (1 - r.said))));

/** The largest fee of each club in the last two windows forecast, the largest of them first. */
const PAST_SQL = `SELECT x.* FROM (
    SELECT DISTINCT ON (a.team_key) a.* FROM api.signing_arrivals a
    WHERE a.model_id = $1 AND a.said IS NOT NULL
      AND a.opened_on IN (SELECT DISTINCT w.opened_on FROM api.signing_arrivals w WHERE w.model_id = $1 AND w.said IS NOT NULL ORDER BY 1 DESC LIMIT 2)
    ORDER BY a.team_key, a.fee DESC NULLS LAST, a.before_share DESC, a.player_key) x
  LEFT JOIN api.signing_clubs c ON c.team_key = x.team_key
  ORDER BY x.fee DESC NULLS LAST, (c.data->>'elo')::float8 DESC NULLS LAST, x.player_key LIMIT ${PAST}`;
/** The nearest arrivals of his line: the same chance first, then the same playing time, age and step up. */
const NEAR_SQL = `SELECT a.* FROM api.signing_arrivals a WHERE a.model_id = $1 AND a.line = $2
  ORDER BY power(a.logit - $3::float8, 2) * 25 + power(a.before_share - $4::float8, 2) * 13.7 + power((a.age - $5::float8) / 4, 2)
    + power(a.gap - $6::float8, 2) * 0.27 + CASE WHEN (extract(month FROM a.opened_on::date) = 1) = $7::boolean THEN 0 ELSE 0.64 END, a.player_key, a.opened_on DESC LIMIT 60`;

async function wanted(read, params, example) {
  validateParams(params, example ? ["club"] : ["player", "club"]);
  const id = params.get("player"), to = params.get("club");
  if ((!example && !PLAYER.test(id ?? "")) || (to !== null && !TEAM.test(to))) reject(400, "Paramètre invalide.");
  const [[model], ideas, [asked]] = await Promise.all([read(MODEL), example || to === null ? read(IDEA_ROWS) : [], example ? [] : read(PLAYER_ROW, [id])]);
  if (!model) reject(404, "Donnée indisponible.");
  return { model, row: example ? ideas[0] : asked, ideas, to };
}

/** The leagues, the strongest first by their clubs' mean. */
function leaguesOf(clubs) {
  const leagues = new Map();
  for (const c of clubs) {
    const one = leagues.get(c.competition_id) ?? { id: c.competition_id, name: c.competition, elos: [] };
    leagues.set(one.id, one).get(one.id).elos.push(c.data.elo);
  }
  const mean = ({ elos }) => elos.reduce((a, b) => a + b, 0) / elos.length;
  return [...leagues.values()].sort((a, b) => mean(b) - mean(a)).map(({ id, name }) => ({ id, name }));
}

/** The price the page opens on: his value, by steps of five; without one, a usual price. */
const opening = (value) => (value > 0 ? Math.min(TOP_FEE, 5 * Math.round(value / 5e6)) : USUAL_FEE);

async function everyClub(read, { model, row, ideas }) {
  const winter = isWinter(model.as_of), { payload } = model;
  const answer = { asOf: model.as_of, winter, player: null,
    ideas: ideas.filter((r) => r.player_id !== row?.player_id).slice(0, IDEAS - 1).map((r) => ({ ...person(r), team: r.team })) };
  if (!row) return answer;
  const [clubs, past] = await Promise.all([read(`SELECT c.* FROM api.signing_clubs c WHERE c.team_key <> $1 ORDER BY c.name`, [row.team_key]), read(PAST_SQL, [model.id])]);
  const { data } = row, millions = opening(row.market_value_eur);
  const chances = new Map(clubs.map((c) => [c, logit(payload, data, c.data, winter)]));
  const likely = (c) => Math.min(50, percent(chances.get(c) + price(payload.fee, millions)));
  const [best] = [...clubs].sort((a, b) => likely(b) - likely(a) || b.data.elo - a.data.elo);
  // A stat both his league and every club's publish.
  const stats = SHOWN[data.line].filter((s) => clubs.every((c) => translate(payload, data, c.data, STATS.indexOf(s), winter)));
  return {
    ...answer,
    player: { ...person(row), role: data.role, ...(row.birth_date && { age: Math.floor(data.age) }), share: share(data.share), price: millions,
      team: club(row.team_id, row.team, row.team_image_url) },
    stats,
    now: stats.map((s) => round(data.rates[STATS.indexOf(s)][0], 3)),
    clubs: clubs.map((c) => ({ ...club(c.team_id, c.name, c.image_url), league: c.competition_id, z: round(chances.get(c), 3),
      to: stats.map((s) => translate(payload, data, c.data, STATS.indexOf(s), winter).map((v) => round(v, 3))) })),
    leagues: leaguesOf(clubs),
    best: best?.team_id,
    fee: [payload.fee[0], payload.fee[2], payload.fee[3]].map((v) => round(v, 4)),
    record: { arrivals: payload.judged, since: payload.since, bars: payload.bars },
    past: past.map(arrival),
  };
}

async function oneClub(read, { model, row, to }) {
  if (!row) reject(404, "Donnée indisponible.");
  const [there] = await read(`SELECT c.* FROM api.signing_clubs c WHERE c.team_id = $1`, [to]);
  if (!there || there.team_key === row.team_key) reject(404, "Donnée indisponible.");
  const winter = isWinter(model.as_of), { payload } = model, { data } = row;
  const z = logit(payload, data, there.data, winter);
  // The neighbours are looked for at a usual price; the player himself is no neighbour of his.
  const found = await read(NEAR_SQL, [model.id, data.line, z + price(payload.fee, USUAL_FEE), data.share, data.age, (there.data.elo - data.elo) / 100, winter]);
  const seen = new Set([row.player_id]);
  const near = found.filter((r) => !seen.has(r.player_id) && seen.add(r.player_id)).slice(0, NEAREST);
  const low = percent(z + price(payload.fee, 0)), high = percent(z + price(payload.fee, TOP_FEE)), dots = {};
  for (let pc = Math.max(LEAST, Math.min(low, high)); pc <= Math.min(MOST, Math.max(low, high)); pc++) dots[pc] = payload.dots[pc];
  return { near: near.map(arrival).sort((a, b) => a.share - b.share), dots };
}

export function createSigningRoute(read, { versioned = createDataVersions(read) } = {}) {
  return async (req, path, params) => {
    const example = path === "/api/forecasts/signing-example";
    if (!example && path !== "/api/forecasts/signing") return undefined;
    return versioned(req, params, SPEC, async (guarded) => {
      const asked = await wanted(guarded, params, example);
      return asked.to === null ? everyClub(guarded, asked) : oneClub(guarded, asked);
    });
  };
}
